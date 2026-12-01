/**
 * Intarsia (嵌花) colour planning for flat, rectangular knitting.
 *
 * Scope (deliberately narrow, no dependency on other extensions):
 *  - The work is a flat rectangle. Every stitch is a plain K or P (consume 1 /
 *    produce 1), so the stitch count per row is constant (= chart width).
 *  - A colour chart is a rows×cols grid of colour ids. Grid row r, column c maps
 *    to one physical stitch position. Row faces alternate: even rows are RS,
 *    odd rows are WS (see `faceForRow`).
 *  - RS rows are worked right→left, WS rows left→right, so the *working order*
 *    of columns flips on every wrong-side row ("反面行按反向工作次序取色").
 *
 * Bobbins ("线团"):
 *  - Each bobbin has an independent identity (B1, B2, …) and one fixed colour.
 *  - A bobbin used in a row stops at the last stitch it worked (its column).
 *  - The next time it is used, the back float length is the absolute difference
 *    of the two physical column coordinates; turning a row adds nothing.
 *  - If that distance exceeds the author's `maxFloat`, the bobbin cannot be
 *    carried on. The only option is to cut it off (end it) and join a fresh
 *    bobbin of the same colour at the new position.
 *  - A bobbin serves at most one segment per row: two same-colour blocks that
 *    are physically separated are NOT merged into one bobbin just because the
 *    colour matches.
 *  - Bobbins that take no part in a row keep their position ("未参与本行的活
 *    线团仍留在原针位").
 *
 * Twist vs cut:
 *  - Every boundary between adjacent, differently-coloured segments produces
 *    exactly one crossing ("交叉换线") prompt. A twist is NOT a cut.
 *  - A cut only happens when a same-colour bobbin must jump further than
 *    `maxFloat` and is therefore severed and re-joined.
 *
 * Planning strategy (implementer's choice, not forced to be globally optimal):
 *  - Greedy, working order, segment by segment, looking back at all live
 *    same-colour bobbins and picking the nearest one that is within reach. A
 *    global search could spot later merge opportunities and open fewer bobbins,
 *    but costs far more search; this greedy pass reports a complete plan whose
 *    new-bobbin / cut / float numbers are all computed from the actual path.
 */
import type { RowFace } from './types'
import { faceForRow } from './stitches'
import { hashString } from './util'

export interface ColorDef {
  id: string
  name: string
  hex: string
}

export interface ColorChart {
  id: string
  name: string
  revision: number
  rows: number
  cols: number
  /** grid[row][col] = colour id */
  grid: string[][]
  colors: ColorDef[]
  /** Author-given maximum back-float length, in stitch columns. */
  maxFloat: number
  createdAt: string
  updatedAt: string
}

export const MAX_INTARSIA_DIM = 200
export const MAX_INTARSIA_STITCHES = 4000
/** Total number of colour segments allowed before the plan is declared over budget. */
export const MAX_INTARSIA_SEGMENTS = 4000

export const DEFAULT_COLORS: ColorDef[] = [
  { id: 'red', name: '红', hex: '#c0392b' },
  { id: 'blue', name: '蓝', hex: '#2f6fb0' },
]

export function colorDef(chart: ColorChart, id: string): ColorDef | undefined {
  return chart.colors.find((c) => c.id === id)
}

export function colorName(chart: ColorChart, id: string): string {
  return colorDef(chart, id)?.name ?? id
}

export function colorHex(chart: ColorChart, id: string): string {
  return colorDef(chart, id)?.hex ?? '#999'
}

// ----------------------------------------------------------------------------
// Working order mapping
// ----------------------------------------------------------------------------

/** Physical column a given working-order position lands on for this row face. */
export function colForWork(face: RowFace, cols: number, workPos: number): number {
  return face === 'RS' ? cols - 1 - workPos : workPos
}

/** Working-order position at which a physical column is worked for this face. */
export function workForCol(face: RowFace, cols: number, col: number): number {
  return face === 'RS' ? cols - 1 - col : col
}

/** Plain knit/purl of a cell: RS shows K, WS works P (stockinette). */
export function cellKind(face: RowFace): 'K' | 'P' {
  return face === 'RS' ? 'K' : 'P'
}

export function chartColor(chart: ColorChart, row: number, col: number): string {
  return chart.grid[row]?.[col] ?? chart.colors[0]?.id ?? ''
}

// ----------------------------------------------------------------------------
// Segments (maximal same-colour runs, in working order)
// ----------------------------------------------------------------------------

export interface RawSegment {
  rowIndex: number
  face: RowFace
  /** Index of this segment within its row, in working order. */
  segIndex: number
  color: string
  colLo: number
  colHi: number
  /** First worked column (= entry of the yarn). */
  entryCol: number
  /** Last worked column (= where the bobbin stops). */
  exitCol: number
  /** Working-order position of the first / last stitch in the row. */
  workStart: number
  workEnd: number
  /** Global stitch index of the first stitch (row*cols + workStart). */
  globalStart: number
  length: number
}

/** Split every row into maximal same-colour runs, ordered by working order. */
export function buildSegments(chart: ColorChart): RawSegment[][] {
  const { rows, cols } = chart
  const out: RawSegment[][] = []
  for (let r = 0; r < rows; r += 1) {
    const face = faceForRow(r)
    const list: RawSegment[] = []
    let segStart = 0
    for (let w = 1; w <= cols; w += 1) {
      const prevColor = chartColor(chart, r, colForWork(face, cols, w - 1))
      const done = w === cols
      const curColor = done ? null : chartColor(chart, r, colForWork(face, cols, w))
      if (done || curColor !== prevColor) {
        const workStart = segStart
        const workEnd = w - 1
        const colsInSeg: number[] = []
        for (let k = workStart; k <= workEnd; k += 1) colsInSeg.push(colForWork(face, cols, k))
        list.push({
          rowIndex: r,
          face,
          segIndex: list.length,
          color: prevColor,
          colLo: Math.min(...colsInSeg),
          colHi: Math.max(...colsInSeg),
          entryCol: colForWork(face, cols, workStart),
          exitCol: colForWork(face, cols, workEnd),
          workStart,
          workEnd,
          globalStart: r * cols + workStart,
          length: workEnd - workStart + 1,
        })
        segStart = w
      }
    }
    out.push(list)
  }
  return out
}

// ----------------------------------------------------------------------------
// Plan
// ----------------------------------------------------------------------------

export type SegmentAction = 'start' | 'continue' | 'cut-join'

export interface PlannedSegment extends RawSegment {
  /** Bobbin that works this segment. */
  bobbinId: string
  action: SegmentAction
  /** Bobbin continued from ('continue') or severed ('cut-join'). */
  sourceBobbinId?: string
  /** Physical column the source bobbin stopped on before this segment. */
  sourceCol?: number
  /** Row the source bobbin last worked. */
  sourceRow?: number
  /** |sourceCol - entryCol| — reach needed to continue the source bobbin. */
  gap?: number
  /** Float actually added to the total: gap for 'continue', 0 otherwise. */
  floatLen: number
  /** True when this segment starts at a differently-coloured boundary (a twist). */
  twistBefore: boolean
}

export interface BobbinPlan {
  id: string
  color: string
  createdRow: number
  createdCol: number
  /** Segment uses in plan order (globalStart). */
  uses: number[]
  /** Row where this bobbin was severed (cut-join) or never (undefined). */
  endedRow?: number
}

export interface PlannedRow {
  rowIndex: number
  face: RowFace
  segments: PlannedSegment[]
}

export interface IntarsiaStats {
  newBobbins: number
  cuts: number
  floatTotal: number
  twists: number
  segmentCount: number
  totalStitches: number
  /** Number of live (not cut) bobbins at the end of the piece. */
  liveAtEnd: number
}

export interface IntarsiaPlan {
  status: 'complete' | 'incomplete'
  message?: string
  chartId: string
  chartName: string
  revision: number
  rows: number
  cols: number
  maxFloat: number
  faceFor: RowFace[]
  segments: PlannedSegment[]
  planRows: PlannedRow[]
  bobbins: BobbinPlan[]
  stats: IntarsiaStats
  strategy: 'greedy-nearest'
}

interface BobbinRuntime {
  id: string
  color: string
  createdRow: number
  createdCol: number
  uses: number[]
  pos: number
  lastRow: number
  alive: boolean
  endedRow?: number
}

function emptyPlan(chart: ColorChart, message: string): IntarsiaPlan {
  return {
    status: 'incomplete',
    message,
    chartId: chart.id,
    chartName: chart.name,
    revision: chart.revision,
    rows: chart.rows,
    cols: chart.cols,
    maxFloat: chart.maxFloat,
    faceFor: Array.from({ length: Math.max(0, chart.rows) }, (_, r) => faceForRow(r)),
    segments: [],
    planRows: [],
    bobbins: [],
    stats: {
      newBobbins: 0,
      cuts: 0,
      floatTotal: 0,
      twists: 0,
      segmentCount: 0,
      totalStitches: 0,
      liveAtEnd: 0,
    },
    strategy: 'greedy-nearest',
  }
}

export interface ChartValidation {
  ok: boolean
  message?: string
  segments?: RawSegment[][]
}

/** Structural checks shared by the planner and the editor. */
export function validateChart(chart: ColorChart): ChartValidation {
  const { rows, cols, grid } = chart
  if (!Number.isInteger(rows) || rows < 1) return { ok: false, message: '行数必须是不小于 1 的整数' }
  if (!Number.isInteger(cols) || cols < 1) return { ok: false, message: '列数（针数）必须是不小于 1 的整数' }
  if (rows > MAX_INTARSIA_DIM || cols > MAX_INTARSIA_DIM) {
    return { ok: false, message: `行/列不能超过 ${MAX_INTARSIA_DIM}` }
  }
  if (rows * cols > MAX_INTARSIA_STITCHES) {
    return { ok: false, message: `总针数 ${rows * cols} 超过上限 ${MAX_INTARSIA_STITCHES}` }
  }
  if (!Number.isInteger(chart.maxFloat) || chart.maxFloat < 0) {
    return { ok: false, message: '最大浮线长度必须是不小于 0 的整数' }
  }
  if (!Array.isArray(grid) || grid.length !== rows) {
    return { ok: false, message: '色图行数与设置不一致' }
  }
  const known = new Set(chart.colors.map((c) => c.id))
  for (let r = 0; r < rows; r += 1) {
    if (!Array.isArray(grid[r]) || grid[r].length !== cols) {
      return { ok: false, message: `第 ${r + 1} 行的列数与设置不一致` }
    }
    for (let c = 0; c < cols; c += 1) {
      if (!known.has(grid[r][c])) {
        return { ok: false, message: `第 ${r + 1} 行第 ${c + 1} 列的颜色 ${grid[r][c]} 不在调色板中` }
      }
    }
  }
  const segments = buildSegments(chart)
  let count = 0
  for (const row of segments) count += row.length
  if (count > MAX_INTARSIA_SEGMENTS) {
    return { ok: false, message: `色块总数 ${count} 超过规划预算 ${MAX_INTARSIA_SEGMENTS}` }
  }
  return { ok: true, segments }
}

/**
 * Build a complete plan by walking segments in working order and assigning the
 * nearest live same-colour bobbin that is within `maxFloat`. The plan is
 * all-or-nothing: if the chart is invalid or over budget we return an
 * `incomplete` plan and never a half-finished one.
 */
export function planIntarsia(chart: ColorChart): IntarsiaPlan {
  const validation = validateChart(chart)
  if (!validation.ok || !validation.segments) {
    return emptyPlan(chart, validation.message ?? '色图无效')
  }

  const segmentRows = validation.segments
  const bobbins = new Map<string, BobbinRuntime>()
  const order: string[] = [] // creation order
  const planned: PlannedSegment[] = []
  const planRows: PlannedRow[] = []
  let bobbinSeq = 0
  let floatTotal = 0
  let cuts = 0
  let twists = 0

  const createBobbin = (color: string, row: number, col: number): BobbinRuntime => {
    bobbinSeq += 1
    const id = `B${bobbinSeq}`
    const b: BobbinRuntime = {
      id,
      color,
      createdRow: row,
      createdCol: col,
      uses: [],
      pos: col,
      lastRow: row,
      alive: true,
    }
    bobbins.set(id, b)
    order.push(id)
    return b
  }

  for (let r = 0; r < segmentRows.length; r += 1) {
    const rowSegs = segmentRows[r]
    const rowPlanned: PlannedSegment[] = []
    let prevColor: string | null = null
    for (const seg of rowSegs) {
      const twistBefore = prevColor !== null && prevColor !== seg.color
      if (twistBefore) twists += 1
      prevColor = seg.color

      // Candidate bobbins: alive, same colour, not already used in this row.
      const candidates = order
        .map((id) => bobbins.get(id)!)
        .filter((b) => b.alive && b.color === seg.color && b.lastRow < r)

      let chosen: PlannedSegment
      const reachable = candidates
        .map((b) => ({ b, dist: Math.abs(b.pos - seg.entryCol) }))
        .filter((x) => x.dist <= chart.maxFloat)
        .sort((a, b) => a.dist - b.dist || a.b.id.localeCompare(b.b.id))

      if (reachable.length > 0) {
        const { b, dist } = reachable[0]
        const sourceCol = b.pos
        const sourceRow = b.lastRow
        b.pos = seg.exitCol
        b.lastRow = r
        b.uses.push(seg.globalStart)
        floatTotal += dist
        chosen = {
          ...seg,
          bobbinId: b.id,
          action: 'continue',
          sourceBobbinId: b.id,
          sourceCol,
          sourceRow,
          gap: dist,
          floatLen: dist,
          twistBefore,
        }
      } else if (candidates.length > 0) {
        // All live same-colour bobbins are too far: cut the nearest and join a
        // fresh bobbin here. The severed gap is NOT counted as a float.
        const nearest = candidates
          .map((b) => ({ b, dist: Math.abs(b.pos - seg.entryCol) }))
          .sort((a, b) => a.dist - b.dist || a.b.id.localeCompare(b.b.id))[0]
        const sourceCol = nearest.b.pos
        const sourceRow = nearest.b.lastRow
        nearest.b.alive = false
        nearest.b.endedRow = r
        cuts += 1
        const fresh = createBobbin(seg.color, r, seg.entryCol)
        fresh.uses.push(seg.globalStart)
        fresh.pos = seg.exitCol
        fresh.lastRow = r
        chosen = {
          ...seg,
          bobbinId: fresh.id,
          action: 'cut-join',
          sourceBobbinId: nearest.b.id,
          sourceCol,
          sourceRow,
          gap: nearest.dist,
          floatLen: 0,
          twistBefore,
        }
      } else {
        // No live bobbin of this colour yet: start one here.
        const fresh = createBobbin(seg.color, r, seg.entryCol)
        fresh.uses.push(seg.globalStart)
        fresh.pos = seg.exitCol
        fresh.lastRow = r
        chosen = {
          ...seg,
          bobbinId: fresh.id,
          action: 'start',
          floatLen: 0,
          twistBefore,
        }
      }

      rowPlanned.push(chosen)
      planned.push(chosen)
    }
    planRows.push({ rowIndex: r, face: faceForRow(r), segments: rowPlanned })
  }

  const bobbinPlans: BobbinPlan[] = order.map((id) => {
    const b = bobbins.get(id)!
    return {
      id: b.id,
      color: b.color,
      createdRow: b.createdRow,
      createdCol: b.createdCol,
      uses: b.uses.slice(),
      endedRow: b.endedRow,
    }
  })

  const liveAtEnd = bobbinPlans.filter((b) => b.endedRow === undefined).length
  const stats: IntarsiaStats = {
    newBobbins: bobbinPlans.length,
    cuts,
    floatTotal,
    twists,
    segmentCount: planned.length,
    totalStitches: chart.rows * chart.cols,
    liveAtEnd,
  }

  return {
    status: 'complete',
    chartId: chart.id,
    chartName: chart.name,
    revision: chart.revision,
    rows: chart.rows,
    cols: chart.cols,
    maxFloat: chart.maxFloat,
    faceFor: Array.from({ length: chart.rows }, (_, r) => faceForRow(r)),
    segments: planned,
    planRows,
    bobbins: bobbinPlans,
    stats,
    strategy: 'greedy-nearest',
  }
}

// ----------------------------------------------------------------------------
// Stitch-level accessors (used by the knit view)
// ----------------------------------------------------------------------------

export interface StitchInfo {
  globalIndex: number
  rowIndex: number
  face: RowFace
  workPos: number
  /** Position within the row's working order (0-based). */
  col: number
  /** 1-based physical column for display. */
  colLabel: number
  color: string
  kind: 'K' | 'P'
  segment: PlannedSegment
  /** True for the first stitch of a segment. */
  segmentStart: boolean
}

export function totalStitches(chart: ColorChart): number {
  return chart.rows * chart.cols
}

export function stitchInfoAt(chart: ColorChart, plan: IntarsiaPlan, globalIndex: number): StitchInfo | null {
  if (globalIndex < 0 || globalIndex >= totalStitches(chart)) return null
  const rowIndex = Math.floor(globalIndex / chart.cols)
  const workPos = globalIndex % chart.cols
  const face = faceForRow(rowIndex)
  const col = colForWork(face, chart.cols, workPos)
  const segment = plan.segments.find((s) => s.globalStart <= globalIndex && globalIndex < s.globalStart + s.length)
  if (!segment) return null
  return {
    globalIndex,
    rowIndex,
    face,
    workPos,
    col,
    colLabel: col + 1,
    color: chartColor(chart, rowIndex, col),
    kind: cellKind(face),
    segment,
    segmentStart: globalIndex === segment.globalStart,
  }
}

// ----------------------------------------------------------------------------
// Bobbin state replay (so undo restores positions and alive flags exactly)
// ----------------------------------------------------------------------------

export interface BobbinState {
  id: string
  color: string
  /** Has this bobbin been joined yet at the current progress point? */
  created: boolean
  /** Created and not severed? */
  alive: boolean
  /** Last confirmed physical column (null until first stitch). */
  pos: number | null
  /** Row of the last confirmed stitch. */
  posRow: number | null
  ended: boolean
}

export function deriveBobbinStates(chart: ColorChart, plan: IntarsiaPlan, confirmed: number): Map<string, BobbinState> {
  const states = new Map<string, BobbinState>()
  for (const b of plan.bobbins) {
    states.set(b.id, { id: b.id, color: b.color, created: false, alive: false, pos: null, posRow: null, ended: false })
  }
  for (const seg of plan.segments) {
    if (seg.globalStart >= confirmed) break
    if (seg.action === 'cut-join' && seg.sourceBobbinId) {
      const src = states.get(seg.sourceBobbinId)
      if (src) {
        src.alive = false
        src.ended = true
      }
    }
    if (seg.action === 'start' || seg.action === 'cut-join') {
      const st = states.get(seg.bobbinId)
      if (st) {
        st.created = true
        st.alive = true
      }
    }
    const done = Math.min(seg.length, confirmed - seg.globalStart)
    if (done > 0) {
      const lastWorkPos = seg.workStart + done - 1
      const col = colForWork(seg.face, chart.cols, lastWorkPos)
      const st = states.get(seg.bobbinId)
      if (st) {
        st.created = true
        st.alive = true
        st.pos = col
        st.posRow = seg.rowIndex
      }
    }
  }
  return states
}

export function fingerprintIntarsia(chart: ColorChart): string {
  return hashString(
    JSON.stringify({
      rows: chart.rows,
      cols: chart.cols,
      grid: chart.grid,
      maxFloat: chart.maxFloat,
    }),
  )
}

export function describeSegment(chart: ColorChart, seg: PlannedSegment): string {
  const cells =
    seg.colLo === seg.colHi
      ? `列 ${seg.colLo + 1}`
      : `列 ${seg.colLo + 1}–${seg.colHi + 1}`
  return `${colorName(chart, seg.color)} · ${cells}（工作序 ${seg.workStart + 1}–${seg.workEnd + 1}）`
}
