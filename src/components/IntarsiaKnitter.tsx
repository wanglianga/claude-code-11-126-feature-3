import { useMemo } from 'react'
import type { ColorChart, IntarsiaPlan, StitchInfo } from '../domain/intarsia'
import { colorHex, colorName, stitchInfoAt } from '../domain/intarsia'
import type { IntarsiaSession } from '../domain/intarsiaSession'
import {
  archiveIntarsiaSession,
  confirmIntarsiaStitch,
  finishIntarsiaSession,
  intarsiaView,
  isIntarsiaSessionStale,
  reopenIntarsiaSession,
  undoIntarsiaStitch,
} from '../domain/intarsiaSession'
import { faceLabel } from '../domain/stitches'
import { formatTime } from '../domain/util'

interface KnitProps {
  session: IntarsiaSession
  draftChart: ColorChart | null
  onSessionChange: (session: IntarsiaSession) => void
  onError: (message: string) => void
  onNotice: (message: string) => void
  onGoEdit: () => void
}

const EVENT_LABEL: Record<string, string> = {
  start: '开始',
  stitch: '完成一针',
  undo: '撤回',
  row: '换向',
  finish: '完成',
  reopen: '重新打开',
  archive: '归档',
}

export function IntarsiaKnitter({
  session,
  draftChart,
  onSessionChange,
  onError,
  onNotice,
  onGoEdit,
}: KnitProps) {
  const view = useMemo(() => intarsiaView(session), [session])
  const chart = session.frozenChart
  const plan: IntarsiaPlan = session.frozenPlan
  const stale = draftChart ? isIntarsiaSessionStale(session, draftChart) : false

  const act = (fn: (s: IntarsiaSession) => IntarsiaSession, ok?: string) => {
    try {
      onSessionChange(fn(session))
      if (ok) onNotice(ok)
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const next = view.nextStitch
  const change = view.change
  const activeBobbins = [...view.bobbins.values()].filter((b) => b.created)
  const liveBobbins = activeBobbins.filter((b) => b.alive)
  const rowStitches = next
    ? Array.from({ length: chart.cols }, (_, c) => stitchInfoAt(chart, plan, view.rowIndex * chart.cols + c))
    : []

  return (
    <div className="stack">
      {stale ? (
        <div className="issue issue-info" data-testid="intarsia-stale-banner">
          <span className="issue-icon">↺</span>
          <span>
            作者已改色图或浮线限制（当前设计 v{draftChart?.revision}），但你在织的是<b>锁定版本 v{session.frozenRevision}</b>。
            旧计划已失效，跟织说明不会悄悄改变；如需改用新计划，请回到编辑页重新「开始嵌花跟织」。
            <button className="btn btn-sm" style={{ marginLeft: 10 }} onClick={onGoEdit}>
              回到编辑
            </button>
          </span>
        </div>
      ) : null}

      {session.status !== 'active' ? (
        <div className={`issue ${session.status === 'finished' ? 'issue-ok' : 'issue-info'}`}>
          <span className="issue-icon">{session.status === 'finished' ? '✓' : 'ℹ'}</span>
          <span>
            {session.status === 'finished' ? '本次嵌花跟织已完成。' : '本次嵌花跟织已归档，只读。'}
          </span>
          {session.status === 'finished' ? (
            <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => act(reopenIntarsiaSession, '已重新打开')}>
              重新打开
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="wb-grid">
        <div className="stack">
          <div className="panel">
            <div className="panel-head">
              <h2>嵌花逐针跟织</h2>
              <span className="badge badge-muted">锁定 v{session.frozenRevision}</span>
              <span className={`badge ${view.face === 'RS' ? 'badge-rs' : 'badge-ws'}`}>
                第 {view.rowIndex + 1} 行 · {faceLabel(view.face)}
              </span>
              <div className="spacer" />
              <span className="muted">总进度 {view.progressPct}%</span>
            </div>
            <div className="panel-body stack">
              <div className="progress-track" aria-hidden>
                <div className="progress-fill" style={{ width: `${view.progressPct}%` }} />
              </div>

              <div className="knit-hero">
                <div className="knit-current" data-testid="intarsia-current">
                  {next ? (
                    <>
                      <div className="eyebrow">
                        当前针 · 第 {next.rowIndex + 1} 行第 {next.colLabel} 列 · 本行第{' '}
                        {next.workPos + 1}/{chart.cols} 针
                      </div>
                      <div className="op-name">
                        <span
                          className="color-dot-lg"
                          style={{ background: colorHex(chart, next.color) }}
                          aria-hidden
                        />
                        {colorName(chart, next.color)}色 · {next.kind}
                        <span className="op-kind">线团 {next.segment.bobbinId}</span>
                      </div>
                      <div className="helper-text" style={{ marginTop: 6 }}>
                        {faceLabel(next.face)}，{next.face === 'RS' ? '从右往左工作' : '从左往右工作'}；
                        物理列 {next.colLabel}，变体针法 {next.kind}（{next.face === 'RS' ? '正面下针' : '反面上针'}）。
                      </div>
                    </>
                  ) : (
                    <div className="empty-state">全部针都已完成。</div>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 220 }} className="knit-stat-grid">
                  <Stat label="总针数" value={view.total} />
                  <Stat label="已完成" value={view.confirmed} />
                  <Stat label="当前行" value={view.rowIndex + 1} sub={`/ ${chart.rows}`} />
                  <Stat label="列数" value={chart.cols} />
                </div>
              </div>

              {change ? (
                <div
                  className={`issue ${change.action === 'cut-join' ? 'issue-warning' : change.action === 'start' ? 'issue-info' : 'issue-ok'}`}
                  data-testid="intarsia-change"
                >
                  <span className="issue-icon">{change.action === 'cut-join' ? '✂' : change.action === 'start' ? '●' : '→'}</span>
                  <span>
                    <b>换色提示：</b>
                    {change.message}
                    {change.twist ? '。相邻异色段交界需交叉换线一次（换线不等于剪线）。' : ''}
                  </span>
                </div>
              ) : null}

              <div className="action-bar">
                <button
                  className="btn btn-primary big-confirm"
                  data-testid="intarsia-confirm"
                  disabled={!view.canConfirm || session.status !== 'active'}
                  onClick={() => act(confirmIntarsiaStitch, '完成一针')}
                >
                  完成这一针 · {next ? `${colorName(chart, next.color)} ${next.kind}` : '—'}
                </button>
                <button
                  className="btn"
                  data-testid="intarsia-undo"
                  disabled={view.confirmed === 0 || session.status !== 'active'}
                  onClick={() => act(undoIntarsiaStitch, '已退回上一针')}
                >
                  ← 退回上一针
                </button>
                {view.confirmed >= view.total ? (
                  <button
                    className="btn btn-primary"
                    data-testid="intarsia-finish"
                    disabled={!view.canFinish}
                    onClick={() => act(finishIntarsiaSession, '作品完成！')}
                  >
                    完成作品
                  </button>
                ) : null}
                {session.status === 'active' ? (
                  <button className="btn" onClick={() => act(archiveIntarsiaSession, '已归档')}>
                    归档
                  </button>
                ) : null}
              </div>
              <div className="helper-text">
                换向在行末自动完成：每行 {chart.cols} 针完成即翻面回到行首。撤回会同时恢复各线团的位置与存活状态。
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>本行色图</h2>
              <span className={`badge ${view.face === 'RS' ? 'badge-rs' : 'badge-ws'}`}>
                {view.face === 'RS' ? '从右往左读 ←' : '从左往右读 →'}
              </span>
            </div>
            <div className="panel-body">
              {next ? (
                <RowStrip
                  chart={chart}
                  rowIndex={view.rowIndex}
                  stitches={rowStitches}
                  currentIndex={next.globalIndex}
                  confirmed={view.confirmed}
                />
              ) : (
                <div className="empty-state">本行无剩余针。</div>
              )}
              <div className="helper-text" style={{ marginTop: 10 }}>
                每格＝一针；高亮格是当前针。单元格上方小字是线团编号，便于换色前确认该从哪个线团接线。
              </div>
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="panel">
            <div className="panel-head">
              <h2>线团状态</h2>
              <span className="muted">
                {liveBobbins.length} 在用 / {activeBobbins.length} 已加入
              </span>
            </div>
            <div className="panel-body">
              <div className="bobbin-list" data-testid="bobbin-list">
                {activeBobbins.length === 0 ? (
                  <div className="muted">尚未加入任何线团。</div>
                ) : (
                  activeBobbins.map((b) => {
                    const bob = plan.bobbins.find((x) => x.id === b.id)
                    return (
                      <div key={b.id} className={`bobbin-card ${b.alive ? '' : 'is-dead'}`}>
                        <span className="bobbin-id">{b.id}</span>
                        <span className="color-chip" style={{ background: colorHex(chart, b.color) }} />
                        <span className="bobbin-color">{colorName(chart, b.color)}</span>
                        <span className="bobbin-pos">
                          {b.pos === null
                            ? '未启用'
                            : b.ended
                              ? `已剪断（停在列 ${b.pos + 1}）`
                              : `停在列 ${b.pos + 1} · 第 ${(b.posRow ?? 0) + 1} 行`}
                        </span>
                        {bob && bob.endedRow !== undefined && !b.ended ? (
                          <span className="badge badge-muted">计划中将于第 {bob.endedRow + 1} 行剪断</span>
                        ) : null}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>跟织记录</h2>
              <span className="muted">{session.events.length} 条</span>
            </div>
            <div className="panel-body">
              <div className="event-log" data-testid="intarsia-event-log">
                {session.events
                  .slice()
                  .reverse()
                  .map((ev) => (
                    <div className="event-row" key={ev.id}>
                      <div>
                        <div className="ev-time">{formatTime(ev.at)}</div>
                        <div className="ev-type ev-tone-start">{EVENT_LABEL[ev.type] ?? ev.type}</div>
                      </div>
                      <div>{ev.message}</div>
                    </div>
                  ))}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>锁定版本</h2>
            </div>
            <div className="panel-body" style={{ fontSize: 13 }}>
              <div className="helper-text">
                色图：<b>{session.frozenChart.name}</b>（v{session.frozenRevision}）
              </div>
              <div className="helper-text">
                {chart.rows} 行 × {chart.cols} 针 · 最大浮线 {chart.maxFloat} · 新线团{' '}
                {plan.stats.newBobbins} · 剪线 {plan.stats.cuts} · 浮线 {plan.stats.floatTotal}
              </div>
              <div className="mono muted" style={{ fontSize: 11, marginTop: 6 }}>
                指纹 {session.frozenHash}
              </div>
              <div className="helper-text" style={{ marginTop: 8 }}>
                跟织期间固定这份色图与计划；作者修订或改浮线限制只会在上方提示，不会改变这里。
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {value}
        {sub ? <small> {sub}</small> : null}
      </div>
    </div>
  )
}

function RowStrip({
  chart,
  rowIndex,
  stitches,
  currentIndex,
  confirmed,
}: {
  chart: ColorChart
  rowIndex: number
  stitches: (StitchInfo | null)[]
  currentIndex: number
  confirmed: number
}) {
  void rowIndex
  return (
    <div className="row-strip" data-testid="intarsia-row-strip">
      {stitches.map((s, i) => {
        if (!s) return <span key={i} className="row-cell empty" />
        const done = s.globalIndex < confirmed
        const active = s.globalIndex === currentIndex
        return (
          <span
            key={i}
            className={`row-cell ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`}
            style={{ background: colorHex(chart, s.color) }}
            title={`第 ${s.rowIndex + 1} 行 第 ${s.colLabel} 列 ${s.kind} · ${colorName(chart, s.color)} · 线团 ${s.segment.bobbinId}`}
          >
            <span className="row-cell-bobbin">{s.segment.bobbinId}</span>
            {done ? <span className="row-cell-check">✓</span> : null}
          </span>
        )
      })}
    </div>
  )
}
