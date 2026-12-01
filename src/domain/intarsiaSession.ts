/** Guided knitting state machine for an intarsia colour plan. */
import type { ColorChart, IntarsiaPlan, StitchInfo } from './intarsia'
import {
  colorName,
  colorHex,
  deriveBobbinStates,
  fingerprintIntarsia,
  planIntarsia,
  stitchInfoAt,
  totalStitches,
} from './intarsia'
import { faceLabel } from './stitches'
import { genId, nowIso } from './util'

export class IntarsiaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntarsiaError'
  }
}

export type IntarsiaSessionStatus = 'active' | 'finished' | 'archived'

export type IntarsiaEventType =
  | 'start'
  | 'stitch'
  | 'undo'
  | 'row'
  | 'finish'
  | 'reopen'
  | 'archive'

export interface IntarsiaEvent {
  id: string
  at: string
  type: IntarsiaEventType
  /** Global stitch index this event concerns (the one just worked, or the next). */
  stitchIndex: number
  rowIndex: number
  face: 'RS' | 'WS'
  message: string
}

export interface IntarsiaSession {
  id: string
  chartId: string
  chartName: string
  frozenChart: ColorChart
  frozenPlan: IntarsiaPlan
  frozenRevision: number
  frozenHash: string
  /** Number of stitches confirmed, in working order (row-major, direction-aware). */
  confirmed: number
  status: IntarsiaSessionStatus
  events: IntarsiaEvent[]
  startedAt: string
  updatedAt: string
}

function clone<T>(value: T): T {
  const g = globalThis as { structuredClone?: <U>(u: U) => U }
  if (typeof g.structuredClone === 'function') return g.structuredClone(value)
  return JSON.parse(JSON.stringify(value)) as T
}

function makeEvent(
  session: IntarsiaSession,
  type: IntarsiaEventType,
  message: string,
  stitchIndex: number,
): IntarsiaEvent {
  const total = totalStitches(session.frozenChart)
  const clamped = Math.max(0, Math.min(stitchIndex, Math.max(0, total - 1)))
  const rowIndex = Math.floor(clamped / session.frozenChart.cols)
  return {
    id: genId('iev'),
    at: nowIso(),
    type,
    stitchIndex: clamped,
    rowIndex,
    face: rowIndex % 2 === 0 ? 'RS' : 'WS',
    message,
  }
}

export interface UpcomingChange {
  bobbinId: string
  color: string
  hex: string
  action: 'start' | 'continue' | 'cut-join'
  sourceBobbinId?: string
  sourceCol?: number
  gap?: number
  twist: boolean
  message: string
}

/** Describe the colour-change action for a stitch that begins a segment. */
export function upcomingChange(chart: ColorChart, _plan: IntarsiaPlan, stitch: StitchInfo): UpcomingChange | null {
  if (!stitch.segmentStart) return null
  const seg = stitch.segment
  const name = colorName(chart, seg.color)
  const hex = colorHex(chart, seg.color)
  if (seg.action === 'start') {
    return {
      bobbinId: seg.bobbinId,
      color: seg.color,
      hex,
      action: 'start',
      twist: seg.twistBefore,
      message:
        `第 ${stitch.rowIndex + 1} 行第 ${stitch.colLabel} 列起用新线团 ${seg.bobbinId}（${name}）` +
        (seg.twistBefore ? '，与前一段交叉换线（不剪线）' : ''),
    }
  }
  if (seg.action === 'continue') {
    return {
      bobbinId: seg.bobbinId,
      color: seg.color,
      hex,
      action: 'continue',
      sourceBobbinId: seg.sourceBobbinId,
      sourceCol: seg.sourceCol,
      gap: seg.gap,
      twist: seg.twistBefore,
      message:
        `接续线团 ${seg.bobbinId}（${name}）从第 ${(seg.sourceCol ?? 0) + 1} 列接到第 ${seg.entryCol + 1} 列，` +
        `背面浮线 ${seg.gap} 针` +
        (seg.twistBefore ? '，交界处交叉换线（不剪线）' : ''),
    }
  }
  return {
    bobbinId: seg.bobbinId,
    color: seg.color,
    hex,
    action: 'cut-join',
    sourceBobbinId: seg.sourceBobbinId,
    sourceCol: seg.sourceCol,
    gap: seg.gap,
    twist: seg.twistBefore,
    message:
      `剪断线团 ${seg.sourceBobbinId}（停在列 ${(seg.sourceCol ?? 0) + 1}，需跨 ${seg.gap} 针 > 上限 ${chart.maxFloat}），` +
      `在第 ${seg.entryCol + 1} 列另接同色新线团 ${seg.bobbinId}（${name}）` +
      (seg.twistBefore ? '，交界处交叉换线（不换线≠剪线）' : ''),
  }
}

export function startIntarsiaSession(chart: ColorChart, now = nowIso()): IntarsiaSession {
  const plan = planIntarsia(chart)
  if (plan.status !== 'complete') {
    throw new IntarsiaError('配色计划未完成，不能开始跟织：' + (plan.message ?? '未知原因'))
  }
  const frozenChart = clone(chart)
  const frozenPlan = clone(plan)
  const session: IntarsiaSession = {
    id: genId('ises'),
    chartId: chart.id,
    chartName: chart.name,
    frozenChart,
    frozenPlan,
    frozenRevision: chart.revision,
    frozenHash: fingerprintIntarsia(frozenChart),
    confirmed: 0,
    status: 'active',
    events: [],
    startedAt: now,
    updatedAt: now,
  }
  const first = stitchInfoAt(frozenChart, frozenPlan, 0)
  const change = first ? upcomingChange(frozenChart, frozenPlan, first) : null
  session.events.push(
    makeEvent(
      session,
      'start',
      `开始嵌花跟织「${frozenChart.name}」，锁定版本 v${chart.revision}（${chart.rows} 行 × ${chart.cols} 针，` +
        `新线团 ${plan.stats.newBobbins}、剪线 ${plan.stats.cuts}、浮线 ${plan.stats.floatTotal}、交叉 ${plan.stats.twists}）` +
        (change ? `。起针用线团 ${change.bobbinId}（${colorName(frozenChart, change.color)}）` : ''),
      0,
    ),
  )
  return session
}

export interface IntarsiaSessionView {
  total: number
  cols: number
  rows: number
  confirmed: number
  currentIndex: number | null
  nextIndex: number | null
  rowIndex: number
  face: 'RS' | 'WS'
  nextStitch: StitchInfo | null
  /** Bobbin of the segment being worked at the confirmed position. */
  activeBobbinId: string | null
  bobbins: ReturnType<typeof deriveBobbinStates>
  change: UpcomingChange | null
  rowStart: boolean
  progressPct: number
  finished: boolean
  canConfirm: boolean
  canFinish: boolean
}

export function intarsiaView(session: IntarsiaSession): IntarsiaSessionView {
  const chart = session.frozenChart
  const plan = session.frozenPlan
  const total = totalStitches(chart)
  const confirmed = Math.max(0, Math.min(session.confirmed, total))
  const nextIndex = confirmed < total ? confirmed : null
  const lastIndex = confirmed > 0 ? confirmed - 1 : null
  const rowIndex = Math.floor((nextIndex ?? lastIndex ?? 0) / chart.cols)
  const face: 'RS' | 'WS' = rowIndex % 2 === 0 ? 'RS' : 'WS'
  const nextStitch = nextIndex !== null ? stitchInfoAt(chart, plan, nextIndex) : null
  const lastStitch = lastIndex !== null ? stitchInfoAt(chart, plan, lastIndex) : null
  const bobbins = deriveBobbinStates(chart, plan, confirmed)
  const activeSegment = lastStitch?.segment ?? nextStitch?.segment ?? null
  const change = nextStitch ? upcomingChange(chart, plan, nextStitch) : null
  const rowStart = confirmed % chart.cols === 0 && confirmed < total
  const active = session.status === 'active'
  return {
    total,
    cols: chart.cols,
    rows: chart.rows,
    confirmed,
    currentIndex: lastIndex,
    nextIndex,
    rowIndex,
    face,
    nextStitch,
    activeBobbinId: activeSegment ? activeSegment.bobbinId : null,
    bobbins,
    change,
    rowStart,
    progressPct: total === 0 ? 0 : Math.round((confirmed / total) * 100),
    finished: session.status === 'finished',
    canConfirm: active && nextIndex !== null,
    canFinish: active && confirmed >= total,
  }
}

function pushEvent(session: IntarsiaSession, event: IntarsiaEvent): IntarsiaSession {
  return { ...session, events: [...session.events, event], updatedAt: event.at }
}

export function confirmIntarsiaStitch(session: IntarsiaSession): IntarsiaSession {
  if (session.status !== 'active') {
    throw new IntarsiaError(
      session.status === 'finished' ? '本次跟织已完成，如需修改请先「重新打开」' : '归档的跟织只能查看',
    )
  }
  const chart = session.frozenChart
  const plan = session.frozenPlan
  const total = totalStitches(chart)
  if (session.confirmed >= total) throw new IntarsiaError('所有针都已完成')

  const stitch = stitchInfoAt(chart, plan, session.confirmed)
  if (!stitch) throw new IntarsiaError('无法定位当前针')
  const change = upcomingChange(chart, plan, stitch)
  const next: IntarsiaSession = { ...clone(session), confirmed: session.confirmed + 1 }

  const parts: string[] = [
    `第 ${stitch.rowIndex + 1} 行（${faceLabel(stitch.face)}）第 ${stitch.colLabel} 列 ${stitch.kind}，` +
      `${colorName(chart, stitch.color)}色`,
  ]
  if (change) parts.push(change.message)
  const atRowEnd = next.confirmed % chart.cols === 0 && next.confirmed < total
  if (atRowEnd) parts.push(`本行 ${chart.cols} 针完成，换向进入第 ${stitch.rowIndex + 2} 行`)

  const event = makeEvent(next, 'stitch', parts.join('；'), session.confirmed)
  let result = pushEvent(next, event)
  if (atRowEnd) {
    result = pushEvent(result, makeEvent(result, 'row', `第 ${stitch.rowIndex + 1} 行完成，换向`, session.confirmed))
  }
  return result
}

export function undoIntarsiaStitch(session: IntarsiaSession): IntarsiaSession {
  if (session.status !== 'active') throw new IntarsiaError('当前跟织不可撤回')
  if (session.confirmed <= 0) throw new IntarsiaError('已经是第一针，无法再退回')
  const chart = session.frozenChart
  const plan = session.frozenPlan
  const undoneIndex = session.confirmed - 1
  const undone = stitchInfoAt(chart, plan, undoneIndex)
  const next: IntarsiaSession = { ...clone(session), confirmed: session.confirmed - 1 }
  const msg = undone
    ? `退回第 ${undone.rowIndex + 1} 行第 ${undone.colLabel} 列（${colorName(chart, undone.color)}）；各线团位置与存活状态一并恢复`
    : '退回上一针；各线团位置与存活状态一并恢复'
  return pushEvent(next, makeEvent(next, 'undo', msg, session.confirmed))
}

export function finishIntarsiaSession(session: IntarsiaSession): IntarsiaSession {
  if (session.status !== 'active') throw new IntarsiaError('当前跟织不能标记完成')
  const total = totalStitches(session.frozenChart)
  if (session.confirmed < total) {
    throw new IntarsiaError(`还差 ${total - session.confirmed} 针未完成`)
  }
  const next: IntarsiaSession = { ...clone(session), status: 'finished' }
  return pushEvent(next, makeEvent(next, 'finish', `完成嵌花作品「${session.chartName}」`, total - 1))
}

export function reopenIntarsiaSession(session: IntarsiaSession): IntarsiaSession {
  if (session.status !== 'finished') throw new IntarsiaError('只有已完成的跟织可以重新打开')
  const next: IntarsiaSession = { ...clone(session), status: 'active' }
  return pushEvent(next, makeEvent(next, 'reopen', '重新打开已完成的跟织', Math.max(0, session.confirmed - 1)))
}

export function archiveIntarsiaSession(session: IntarsiaSession): IntarsiaSession {
  if (session.status === 'archived') return session
  const next: IntarsiaSession = { ...clone(session), status: 'archived' }
  return pushEvent(next, makeEvent(next, 'archive', '归档本次跟织（只读）', Math.max(0, session.confirmed - 1)))
}

export function isIntarsiaSessionStale(session: IntarsiaSession, draft: ColorChart): boolean {
  if (draft.id !== session.chartId) return false
  return fingerprintIntarsia(draft) !== session.frozenHash || draft.maxFloat !== session.frozenChart.maxFloat
}
