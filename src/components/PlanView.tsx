import type { ColorChart, IntarsiaPlan, PlannedSegment } from '../domain/intarsia'
import { colorHex, colorName } from '../domain/intarsia'
import { faceLabel } from '../domain/stitches'

interface PlanViewProps {
  chart: ColorChart
  plan: IntarsiaPlan
}

const ACTION_LABEL: Record<PlannedSegment['action'], string> = {
  start: '开新线团',
  continue: '接续',
  'cut-join': '剪线＋另接',
}

function ActionBadge({ seg }: { seg: PlannedSegment }) {
  const tone = seg.action === 'cut-join' ? 'badge-error' : seg.action === 'continue' ? 'badge-rs' : 'badge-muted'
  return <span className={`badge ${tone}`}>{ACTION_LABEL[seg.action]}</span>
}

export function PlanView({ chart, plan }: PlanViewProps) {
  if (plan.status === 'incomplete') {
    return (
      <div className="panel">
        <div className="panel-head">
          <h2>配色计划</h2>
          <span className="badge badge-error">未完成</span>
        </div>
        <div className="panel-body">
          <div className="issue issue-error">
            <span className="issue-icon">✕</span>
            <span>
              预算/校验不足，未生成完整计划：{plan.message ?? '未知原因'}。
              为织作者负责，不输出缺少后半片的半截结果；请修正色图或缩小规模后重试。
            </span>
          </div>
        </div>
      </div>
    )
  }

  const { stats } = plan
  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-head">
          <h2>配色计划</h2>
          <span className="badge badge-ok">完整计划</span>
          <span className="badge badge-muted">策略：逐段最近接续（greedy-nearest）</span>
        </div>
        <div className="panel-body stack">
          <div className="intarsia-stat-grid">
            <Stat label="新线团数" value={stats.newBobbins} testid="stat-bobbins" />
            <Stat label="剪线次数" value={stats.cuts} testid="stat-cuts" />
            <Stat label="浮线总长度（针）" value={stats.floatTotal} testid="stat-float" />
            <Stat label="交叉换线次数" value={stats.twists} testid="stat-twists" />
            <Stat label="色块总数" value={stats.segmentCount} />
            <Stat label="总针数" value={stats.totalStitches} />
          </div>
          <div className="helper-text">
            以上数字全部由实际路径逐段算出：新线团＝开新或另接的线团数；剪线＝同色线团需跨越 &gt; {chart.maxFloat} 针
            而被迫断开另接的次数；浮线总长度＝每次「接续」实际携带的列差之和（剪线不计浮线，交叉换线不等于剪线）。
            每条线团颜色固定，使用后停在最后织过的针位；未参与本行的活线团留在原针位，同色分开的线团不会合并。
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2>逐行方案</h2>
          <span className="muted">工作顺序：正面行右→左，反面行左→右</span>
        </div>
        <div className="panel-body">
          <div className="intarsia-plan-rows">
            {plan.planRows.map((row) => (
              <div className="plan-row-block" key={row.rowIndex} data-testid={`plan-row-${row.rowIndex}`}>
                <div className="row-block-head plan-row-head">
                  <span className="row-title">第 {row.rowIndex + 1} 行</span>
                  <span className={`badge ${row.face === 'RS' ? 'badge-rs' : 'badge-ws'}`}>
                    {faceLabel(row.face)}
                  </span>
                  <span className="muted">
                    {row.face === 'RS' ? '从右往左工作 → 左侧终点' : '从左往右工作 → 右侧终点'}
                  </span>
                </div>
                <table className="op-table plan-table">
                  <thead>
                    <tr>
                      <th style={{ width: 52 }}>#</th>
                      <th style={{ width: 80 }}>颜色</th>
                      <th style={{ width: 90 }}>物理列</th>
                      <th style={{ width: 84 }}>线团</th>
                      <th style={{ width: 92 }}>动作</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.segments.map((seg) => (
                      <tr key={`${seg.rowIndex}-${seg.segIndex}`} className={seg.action === 'cut-join' ? 'is-overrun' : ''}>
                        <td className="mono">{seg.segIndex + 1}</td>
                        <td>
                          <span className="color-chip" style={{ background: colorHex(chart, seg.color) }} />
                          {colorName(chart, seg.color)}
                        </td>
                        <td className="mono">
                          {seg.colLo === seg.colHi ? seg.colLo + 1 : `${seg.colLo + 1}–${seg.colHi + 1}`}
                        </td>
                        <td className="mono">
                          {seg.twistBefore ? <span className="twist-mark" title="交界交叉换线">✕ </span> : null}
                          {seg.bobbinId}
                        </td>
                        <td>
                          <ActionBadge seg={seg} />
                        </td>
                        <td className="plan-desc">{describe(chart, seg)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function describe(chart: ColorChart, seg: PlannedSegment): string {
  if (seg.action === 'start') {
    return `在第 ${seg.entryCol + 1} 列开新线团 ${seg.bobbinId}（${colorName(chart, seg.color)}）` +
      (seg.twistBefore ? '；与前一段交界交叉换线（不剪线）' : '')
  }
  if (seg.action === 'continue') {
    return (
      `线团 ${seg.bobbinId} 从第 ${(seg.sourceCol ?? 0) + 1} 列接到第 ${seg.entryCol + 1} 列，` +
      `背面浮线 ${seg.gap} 针（≤ ${chart.maxFloat}）` +
      (seg.twistBefore ? '；交界交叉换线（不剪线）' : '')
    )
  }
  return (
    `线团 ${seg.sourceBobbinId} 停在列 ${(seg.sourceCol ?? 0) + 1}，需跨 ${seg.gap} 针 > 上限 ${chart.maxFloat}，` +
    `剪断后在列 ${seg.entryCol + 1} 另接同色新线团 ${seg.bobbinId}` +
    (seg.twistBefore ? '；交界交叉换线（换线≠剪线）' : '')
  )
}

function Stat({ label, value, testid }: { label: string; value: number; testid?: string }) {
  return (
    <div className="stat" data-testid={testid}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  )
}
