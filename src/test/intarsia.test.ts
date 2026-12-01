import { describe, expect, it } from 'vitest'
import {
  buildSegments,
  colForWork,
  colorName,
  deriveBobbinStates,
  planIntarsia,
  stitchInfoAt,
  totalStitches,
  validateChart,
  type ColorChart,
} from '../domain/intarsia'
import {
  buildIntarsiaFloatLimit,
  buildIntarsiaSplitMerge,
  buildIntarsiaStripes,
} from '../domain/examples'
import {
  confirmIntarsiaStitch,
  finishIntarsiaSession,
  intarsiaView,
  isIntarsiaSessionStale,
  reopenIntarsiaSession,
  startIntarsiaSession,
  undoIntarsiaStitch,
  upcomingChange,
  IntarsiaError,
} from '../domain/intarsiaSession'

function chart(grid: string[][], maxFloat: number): ColorChart {
  return {
    id: 'c',
    name: 'test',
    revision: 1,
    rows: grid.length,
    cols: grid[0]?.length ?? 0,
    grid,
    colors: [
      { id: 'R', name: '红', hex: '#c0392b' },
      { id: 'B', name: '蓝', hex: '#2f6fb0' },
    ],
    maxFloat,
    createdAt: '',
    updatedAt: '',
  }
}

describe('working-order mapping', () => {
  it('正面行从右往左、反面行从左往右映射到物理列', () => {
    // 5 columns. RS: work pos 0 → physical col 4 (right edge); WS: work 0 → col 0.
    expect(colForWork('RS', 5, 0)).toBe(4)
    expect(colForWork('RS', 5, 4)).toBe(0)
    expect(colForWork('WS', 5, 0)).toBe(0)
    expect(colForWork('WS', 5, 4)).toBe(4)
  })

  it('反面行按反向工作次序取色', () => {
    // Physical row: R R B ; on a WS row the work order is col0,col1,col2 = R,R,B.
    // On an RS row the same physical row is worked col2,col1,col0 = B,R,R.
    const c = chart(
      [
        ['R', 'R', 'B'],
        ['R', 'R', 'B'],
      ],
      5,
    )
    const segs = buildSegments(c)
    expect(segs[0][0].color).toBe('B') // RS: starts at right-most physical col (blue)
    expect(segs[0][0].colLo).toBe(2)
    expect(segs[1][0].color).toBe('R') // WS: starts at left-most physical col (red)
    expect(segs[1][0].colLo).toBe(0)
  })

  it('色块按工作顺序切分，入口/出口是实际针位列', () => {
    const c = chart([['R', 'R', 'B', 'B', 'R']], 5)
    const segs = buildSegments(c)[0]
    // RS working order: cols 4(R),3(B),2(B),1(R),0(R)
    expect(segs.map((s) => s.color)).toEqual(['R', 'B', 'R'])
    expect(segs[0]).toMatchObject({ entryCol: 4, exitCol: 4, length: 1 })
    expect(segs[1]).toMatchObject({ entryCol: 3, exitCol: 2, length: 2 })
    expect(segs[2]).toMatchObject({ entryCol: 1, exitCol: 0, length: 2 })
  })
})

describe('float limit: continue vs cut', () => {
  it('同色位置差恰等于上限：接续（continue），浮线=上限', () => {
    const c = buildIntarsiaFloatLimit()
    const plan = planIntarsia(c)
    expect(plan.status).toBe('complete')
    // Red walk: row0 col 8, row1 col 5 (distance 3 == maxFloat 3) → continue.
    const redRow1 = plan.planRows[1].segments.find((s) => s.color === 'red')!
    expect(redRow1.action).toBe('continue')
    expect(redRow1.gap).toBe(3)
    expect(redRow1.floatLen).toBe(3)
  })

  it('超过上限：剪断旧线团并在新针位接同色新线团（cut-join）', () => {
    const c = buildIntarsiaFloatLimit()
    const plan = planIntarsia(c)
    // Red walk: row1 col 5, row2 col 1 (distance 4 > maxFloat 3) → cut-join.
    const redRow2 = plan.planRows[2].segments.find((s) => s.color === 'red')!
    expect(redRow2.action).toBe('cut-join')
    expect(redRow2.gap).toBe(4)
    expect(redRow2.floatLen).toBe(0) // a cut contributes no carried float
    expect(redRow2.bobbinId).not.toBe(redRow2.sourceBobbinId)
  })

  it('浮线总长度只累计实际携带的距离，不含剪线', () => {
    const c = chart(
      [
        ['R', 'B', 'B', 'B', 'R'], // red blocks 3 apart → but blue splits it
        ['R', 'B', 'B', 'B', 'R'],
      ],
      3,
    )
    const plan = planIntarsia(c)
    // Every red continue gap is 0 (same columns), every blue is 0 → floats 0.
    expect(plan.stats.floatTotal).toBe(0)
  })
})

describe('twist vs cut', () => {
  it('相邻异色段交界产生交叉换线提示（每处一次）', () => {
    const c = chart([['R', 'R', 'B', 'B', 'R', 'R']], 6)
    const plan = planIntarsia(c)
    const segs = plan.planRows[0].segments
    // Working order RS: R R (cols5,4) | B B (cols3,2) | R R (cols1,0) → 2 boundaries
    expect(segs.map((s) => s.color)).toEqual(['R', 'B', 'R'])
    expect(segs[0].twistBefore).toBe(false) // first segment, nothing before it
    expect(segs[1].twistBefore).toBe(true)
    expect(segs[2].twistBefore).toBe(true)
    expect(plan.stats.twists).toBe(2)
  })

  it('换线不等于剪线：交叉只计 twist，不增加剪线次数', () => {
    const c = chart([['R', 'R', 'B', 'B', 'R', 'R']], 6)
    const plan = planIntarsia(c)
    expect(plan.stats.twists).toBeGreaterThan(0)
    expect(plan.stats.cuts).toBe(0) // no same-colour carry exceeds the limit here
  })
})

describe('same-colour bobbins are never merged', () => {
  it('同色分开的两块各用独立线团', () => {
    const c = buildIntarsiaSplitMerge()
    const plan = planIntarsia(c)
    // Row 0 RS: B B | R R R R | B B  → the two blue blocks must be different bobbins.
    const row0 = plan.planRows[0].segments.filter((s) => s.color === 'blue')
    expect(row0).toHaveLength(2)
    expect(row0[0].bobbinId).not.toBe(row0[1].bobbinId)
    expect(row0.every((s) => s.action === 'start')).toBe(true)
  })

  it('未参与本行的活线团仍留在原针位', () => {
    const c = buildIntarsiaSplitMerge()
    const plan = planIntarsia(c)
    // Row 3 (index 2) is all blue → the red bobbin takes no part in that row.
    const redBobbins = plan.bobbins.filter((b) => b.color === 'red')
    expect(redBobbins).toHaveLength(1)
    for (const rb of redBobbins) {
      // The red bobbin is created in row 0, rests through row 2, returns in row 3.
      expect(rb.uses.every((u) => Math.floor(u / c.cols) !== 2)).toBe(true)
      expect(rb.uses.some((u) => Math.floor(u / c.cols) === 3)).toBe(true)
      expect(rb.endedRow).toBeUndefined() // never severed: it simply rested
    }
  })
})

describe('worked example path & stats', () => {
  it('分离→合并→拆开：统计从实际路径算出且自洽', () => {
    const c = buildIntarsiaSplitMerge()
    const plan = planIntarsia(c)
    expect(plan.status).toBe('complete')
    // Recompute stats from the planned segments to prove they match.
    const newBobbins = new Set<string>()
    let cuts = 0
    let floatTotal = 0
    let twists = 0
    for (const seg of plan.segments) {
      if (seg.action === 'start' || seg.action === 'cut-join') newBobbins.add(seg.bobbinId)
      if (seg.action === 'cut-join') cuts += 1
      floatTotal += seg.floatLen
      if (seg.twistBefore) twists += 1
    }
    expect(plan.stats.newBobbins).toBe(newBobbins.size)
    expect(plan.stats.cuts).toBe(cuts)
    expect(plan.stats.floatTotal).toBe(floatTotal)
    expect(plan.stats.twists).toBe(twists)
    expect(plan.stats.totalStitches).toBe(c.rows * c.cols)
    // Every bobbin's declared creation matches a start/cut-join segment.
    for (const b of plan.bobbins) {
      expect(plan.segments.some((s) => s.bobbinId === b.id && (s.action === 'start' || s.action === 'cut-join'))).toBe(true)
    }
  })

  it('每个线团颜色固定，且用它织的段都是同色', () => {
    const plan = planIntarsia(buildIntarsiaSplitMerge())
    const colorOf = new Map(plan.bobbins.map((b) => [b.id, b.color]))
    for (const seg of plan.segments) {
      expect(colorOf.get(seg.bobbinId)).toBe(seg.color)
    }
  })
})

describe('budget / incomplete', () => {
  it('无效色图返回 incomplete，不产出半截计划', () => {
    const bad: ColorChart = { ...chart([['R', 'B']], 3), grid: [['R', 'Z']] }
    const v = validateChart(bad)
    expect(v.ok).toBe(false)
    const plan = planIntarsia(bad)
    expect(plan.status).toBe('incomplete')
    expect(plan.segments).toHaveLength(0)
    expect(plan.stats.newBobbins).toBe(0)
  })

  it('列数不一致返回 incomplete', () => {
    const c = { ...chart([['R', 'B']], 3), grid: [['R'] as string[]] }
    const plan = planIntarsia(c)
    expect(plan.status).toBe('incomplete')
  })

  it('超出总针数预算返回 incomplete（不输出半截）', () => {
    // 200×200 = 40000 > MAX_INTARSIA_STITCHES would be rejected by dimensions first;
    // build a grid at the dimension cap that exceeds the stitch budget.
    const big = chart(
      Array.from({ length: 200 }, () => Array.from({ length: 200 }, () => 'R')),
      5,
    )
    const plan = planIntarsia(big)
    expect(plan.status).toBe('incomplete')
    expect(plan.segments).toHaveLength(0)
  })
})

describe('stitch-level accessors', () => {
  it('stitchInfoAt 给出反面行的反向物理列与上针', () => {
    const c = chart(
      [
        ['R', 'B', 'B'],
        ['R', 'B', 'B'],
      ],
      5,
    )
    const plan = planIntarsia(c)
    expect(totalStitches(c)).toBe(6)
    // Global index 3 = row 1, work pos 0. WS face → physical col 0, kind P.
    const s = stitchInfoAt(c, plan, 3)!
    expect(s.rowIndex).toBe(1)
    expect(s.face).toBe('WS')
    expect(s.col).toBe(0)
    expect(s.colLabel).toBe(1)
    expect(s.kind).toBe('P')
    expect(s.color).toBe('R')
  })
})

describe('bobbin state replay for undo', () => {
  it('回退恢复各线团位置及存活状态', () => {
    const c = buildIntarsiaFloatLimit()
    const plan = planIntarsia(c)
    const total = totalStitches(c)
    const cutSeg = plan.segments.find((s) => s.action === 'cut-join')!
    // Confirm through just before the cut, snapshot, then confirm the cut stitch.
    const beforeCut = deriveBobbinStates(c, plan, cutSeg.globalStart)
    const afterCut = deriveBobbinStates(c, plan, cutSeg.globalStart + 1)
    const srcAfter = afterCut.get(cutSeg.sourceBobbinId!)!
    expect(srcAfter.alive).toBe(false) // severed after the cut stitch
    const srcBefore = beforeCut.get(cutSeg.sourceBobbinId!)!
    expect(srcBefore.alive).toBe(true) // still alive before
    // Replaying to the same point twice is deterministic.
    const again = deriveBobbinStates(c, plan, cutSeg.globalStart + 1)
    expect(again.get(cutSeg.sourceBobbinId!)!.alive).toBe(false)
    expect(total).toBe(c.rows * c.cols)
  })
})

describe('intarsia session', () => {
  it('开始锁定版本并记录计划摘要', () => {
    const c = buildIntarsiaStripes()
    const s = startIntarsiaSession(c)
    expect(s.frozenRevision).toBe(1)
    expect(s.status).toBe('active')
    expect(s.confirmed).toBe(0)
    expect(s.events[0].type).toBe('start')
    expect(s.events[0].message).toMatch(/新线团/)
  })

  it('逐针推进到最后可完成', () => {
    const c = buildIntarsiaStripes()
    const total = totalStitches(c)
    let s = startIntarsiaSession(c)
    for (let i = 0; i < total; i += 1) s = confirmIntarsiaStitch(s)
    expect(s.confirmed).toBe(total)
    expect(intarsiaView(s).canFinish).toBe(true)
    s = finishIntarsiaSession(s)
    expect(s.status).toBe('finished')
    s = reopenIntarsiaSession(s)
    expect(s.status).toBe('active')
  })

  it('换色前提示具体线团编号', () => {
    const c = buildIntarsiaSplitMerge()
    const plan = planIntarsia(c)
    // Walk to the first stitch that starts a new segment (a colour change).
    const seg = plan.segments.find((s) => s.segIndex > 0 && s.rowIndex === 0)!
    const stitch = stitchInfoAt(c, plan, seg.globalStart)!
    expect(stitch.segmentStart).toBe(true)
    const change = upcomingChange(c, plan, stitch)
    expect(change).not.toBeNull()
    expect(change?.bobbinId).toBe(seg.bobbinId)
    expect(change?.action).toBe('start')
    expect(change?.twist).toBe(true) // follows a differently-coloured segment
    expect(change?.message).toContain(seg.bobbinId)
  })

  it('撤回恢复线团状态：cut-join 的源线团重新存活', () => {
    const c = buildIntarsiaFloatLimit()
    const plan = planIntarsia(c)
    const cutSeg = plan.segments.find((s) => s.action === 'cut-join')!
    let s = startIntarsiaSession(c)
    const need = cutSeg.globalStart + 1
    for (let i = 0; i < need; i += 1) s = confirmIntarsiaStitch(s)
    const afterView = intarsiaView(s)
    expect(afterView.bobbins.get(cutSeg.sourceBobbinId!)!.alive).toBe(false)
    // Undo the cut stitch: source bobbin must be alive again.
    s = undoIntarsiaStitch(s)
    const back = intarsiaView(s)
    expect(back.bobbins.get(cutSeg.sourceBobbinId!)!.alive).toBe(true)
    expect(back.confirmed).toBe(need - 1)
  })

  it('完成前不能标记完成', () => {
    const c = buildIntarsiaStripes()
    const s = startIntarsiaSession(c)
    expect(() => finishIntarsiaSession(s)).toThrow(IntarsiaError)
  })

  it('改色图或改浮线限制 → 旧计划视为过期，冻结会话不变', () => {
    const c = buildIntarsiaStripes()
    const s = startIntarsiaSession(c)
    expect(isIntarsiaSessionStale(s, c)).toBe(false)
    const changedFloat: ColorChart = { ...c, maxFloat: c.maxFloat + 5 }
    expect(isIntarsiaSessionStale(s, changedFloat)).toBe(true)
    const changedGrid: ColorChart = { ...c, grid: c.grid.map((r) => r.map(() => 'red')) }
    expect(isIntarsiaSessionStale(s, changedGrid)).toBe(true)
    // Frozen chart in the session is untouched.
    expect(s.frozenChart.grid).toEqual(c.grid)
    expect(s.frozenChart.maxFloat).toBe(c.maxFloat)
  })
})

describe('colour naming', () => {
  it('colorName 解析调色板名称', () => {
    const c = chart([['R']], 1)
    expect(colorName(c, 'R')).toBe('红')
    expect(colorName(c, 'unknown')).toBe('unknown')
  })
})
