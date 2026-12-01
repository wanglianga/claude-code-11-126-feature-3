import { useCallback, useMemo, useState } from 'react'
import type { ColorChart } from '../domain/intarsia'
import { planIntarsia } from '../domain/intarsia'
import type { IntarsiaSession } from '../domain/intarsiaSession'
import {
  IntarsiaError,
  startIntarsiaSession,
} from '../domain/intarsiaSession'
import { saveIntarsiaSession } from '../domain/persistence'
import type { IntarsiaExampleKey } from '../domain/examples'
import { ChartEditor } from './ChartEditor'
import { PlanView } from './PlanView'
import { IntarsiaKnitter } from './IntarsiaKnitter'

interface IntarsiaTabProps {
  chart: ColorChart | null
  onChangeChart: (chart: ColorChart) => void
  dirty: boolean
  onSaveChart: () => void | Promise<void>
  sessions: IntarsiaSession[]
  session: IntarsiaSession | null
  onSessionChange: (session: IntarsiaSession) => void
  onSessionsChange: (updater: (prev: IntarsiaSession[]) => IntarsiaSession[]) => void
  onLoadExample: (key: IntarsiaExampleKey) => void
  onError: (message: string) => void
  onNotice: (message: string) => void
}

type Mode = 'plan' | 'knit'

export function IntarsiaTab({
  chart,
  onChangeChart,
  dirty,
  onSaveChart,
  sessions,
  session,
  onSessionChange,
  onSessionsChange,
  onLoadExample,
  onError,
  onNotice,
}: IntarsiaTabProps) {
  const [mode, setMode] = useState<Mode>(session ? 'knit' : 'plan')
  const plan = useMemo(() => (chart ? planIntarsia(chart) : null), [chart])

  // If the editor chart differs from the session's pattern, we show the editor.
  const sessionMatchesChart = !!(session && chart && session.chartId === chart.id)

  const beginKnitting = useCallback(async () => {
    if (!chart) return
    if (!plan || plan.status !== 'complete') {
      onError('配色计划未完成，无法开始跟织：' + (plan?.message ?? '请先修正色图'))
      return
    }
    try {
      const next = startIntarsiaSession(chart)
      if (dirty) await onSaveChart()
      await saveIntarsiaSession(next)
      onSessionsChange((prev) => [next, ...prev.filter((s) => s.id !== next.id)])
      onSessionChange(next)
      setMode('knit')
      onNotice(`已锁定版本 v${chart.revision} 并开始嵌花跟织`)
    } catch (e) {
      onError(e instanceof IntarsiaError ? e.message : String(e))
    }
  }, [chart, plan, dirty, onSaveChart, onSessionsChange, onSessionChange, onNotice, onError])

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-head">
          <h2>嵌花配色规划</h2>
          <span className="badge badge-muted">矩形平织 · 每针恒定</span>
          <div className="spacer" />
          <div className="toolbar-group" role="tablist" aria-label="嵌花视图">
            <button
              className={`seg-btn ${mode === 'plan' ? 'is-on' : ''}`}
              onClick={() => setMode('plan')}
              data-testid="intarsia-mode-plan"
            >
              编辑与方案
            </button>
            <button
              className={`seg-btn ${mode === 'knit' ? 'is-on' : ''}`}
              onClick={() => {
                if (!session) {
                  if (chart) void beginKnitting()
                  else onError('先载入或新建一个色图')
                  return
                }
                setMode('knit')
              }}
              data-testid="intarsia-mode-knit"
            >
              逐针跟织 {session && session.status === 'active' ? '●' : ''}
            </button>
          </div>
        </div>
        {sessions.length > 0 ? (
          <div className="panel-body" style={{ paddingTop: 0 }}>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="muted">恢复跟织：</span>
              {sessions.slice(0, 4).map((s) => (
                <button
                  key={s.id}
                  className="btn btn-sm"
                  onClick={() => {
                    onSessionChange(s)
                    setMode('knit')
                  }}
                  title="恢复这条嵌花跟织"
                >
                  第 {Math.floor(s.confirmed / s.frozenChart.cols) + 1} 行 ·{' '}
                  {s.status === 'finished' ? '完成' : s.status === 'archived' ? '归档' : '进行中'}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {mode === 'plan' || !session ? (
        chart && plan ? (
          <>
            <ChartEditor
              chart={chart}
              onChange={onChangeChart}
              onStartKnitting={() => void beginKnitting()}
              onSave={() => void onSaveChart()}
              dirty={dirty}
              onNewExample={onLoadExample}
            />
            <PlanView chart={chart} plan={plan} />
          </>
        ) : (
          <div className="empty-state">未打开色图。请在下方载入示例或到本地库新建嵌花色图。</div>
        )
      ) : (
        <IntarsiaKnitter
          session={session}
          draftChart={sessionMatchesChart ? chart : null}
          onSessionChange={(s) => {
            onSessionChange(s)
            onSessionsChange((prev) => [s, ...prev.filter((x) => x.id !== s.id)])
          }}
          onError={onError}
          onNotice={onNotice}
          onGoEdit={() => {
            if (sessionMatchesChart) setMode('plan')
            else onNotice('请切换到对应色图后再调整')
          }}
        />
      )}
    </div>
  )
}
