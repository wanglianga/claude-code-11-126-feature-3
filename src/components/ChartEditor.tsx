import { useEffect, useState } from 'react'
import type { ColorChart, ColorDef } from '../domain/intarsia'
import { colorHex, colorName } from '../domain/intarsia'
import { faceForRow, faceLabel } from '../domain/stitches'
import { nowIso } from '../domain/util'

interface ChartEditorProps {
  chart: ColorChart
  onChange: (chart: ColorChart) => void
  onStartKnitting: () => void
  onSave: () => void
  dirty: boolean
  onNewExample: (key: 'splitMerge' | 'floatLimit' | 'stripes') => void
}

function bump(chart: ColorChart, patch: Partial<ColorChart>): ColorChart {
  const next = { ...chart, ...patch, revision: chart.revision + 1, updatedAt: nowIso() }
  return next
}

/** Resize the grid to rows×cols preserving existing cells. */
function resizeGrid(grid: string[][], rows: number, cols: number, fill: string): string[][] {
  const out: string[][] = []
  for (let r = 0; r < rows; r += 1) {
    const row: string[] = []
    for (let c = 0; c < cols; c += 1) {
      row.push(grid[r]?.[c] ?? fill)
    }
    out.push(row)
  }
  return out
}

export function ChartEditor({
  chart,
  onChange,
  onStartKnitting,
  onSave,
  dirty,
  onNewExample,
}: ChartEditorProps) {
  const [brush, setBrush] = useState<string>(chart.colors[0]?.id ?? '')
  const activeBrush = chart.colors.some((c) => c.id === brush) ? brush : chart.colors[0]?.id ?? ''
  const [rowsText, setRowsText] = useState(String(chart.rows))
  const [colsText, setColsText] = useState(String(chart.cols))
  const [floatText, setFloatText] = useState(String(chart.maxFloat))

  // Keep the text fields in sync when a different chart/example is loaded.
  useEffect(() => {
    setRowsText(String(chart.rows))
    setColsText(String(chart.cols))
    setFloatText(String(chart.maxFloat))
  }, [chart.id, chart.rows, chart.cols, chart.maxFloat])

  const paint = (r: number, c: number) => {
    if (!activeBrush) return
    if (chart.grid[r]?.[c] === activeBrush) return
    const grid = chart.grid.map((row, ri) =>
      ri === r ? row.map((cell, ci) => (ci === c ? activeBrush : cell)) : row,
    )
    onChange({ ...chart, grid, revision: chart.revision + 1, updatedAt: nowIso() })
  }

  const setRows = (raw: number) => {
    const rows = Math.max(1, Math.min(60, Math.floor(raw) || 1))
    const grid = resizeGrid(chart.grid, rows, chart.cols, activeBrush || chart.colors[0]?.id || 'R')
    onChange({ ...chart, rows, grid, revision: chart.revision + 1, updatedAt: nowIso() })
  }

  const setCols = (raw: number) => {
    const cols = Math.max(1, Math.min(60, Math.floor(raw) || 1))
    const grid = resizeGrid(chart.grid, chart.rows, cols, activeBrush || chart.colors[0]?.id || 'R')
    onChange({ ...chart, cols, grid, revision: chart.revision + 1, updatedAt: nowIso() })
  }

  const addColor = () => {
    const palette = ['#c0392b', '#2f6fb0', '#3f8f5a', '#b58a3c', '#7a4fa0', '#222', '#e08a3c']
    const id = `c${chart.colors.length + 1}`
    const def: ColorDef = {
      id,
      name: `色 ${chart.colors.length + 1}`,
      hex: palette[chart.colors.length % palette.length],
    }
    onChange({ ...chart, colors: [...chart.colors, def], revision: chart.revision + 1, updatedAt: nowIso() })
    setBrush(id)
  }

  const updateColor = (id: string, patch: Partial<ColorDef>) => {
    onChange({
      ...chart,
      colors: chart.colors.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      revision: chart.revision + 1,
      updatedAt: nowIso(),
    })
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>色图编辑</h2>
        <span className="badge badge-muted">{chart.name}</span>
        <div className="spacer" />
        {dirty ? <span className="badge badge-muted">未保存</span> : null}
        <button className="btn btn-sm" onClick={onSave}>
          保存到本地
        </button>
        <button className="btn btn-sm btn-primary" onClick={onStartKnitting}>
          开始嵌花跟织
        </button>
      </div>
      <div className="panel-body stack">
        <div className="row">
          <div className="field" style={{ flex: 1, minWidth: 160 }}>
            <label htmlFor="intarsia-name">色图名称</label>
            <input
              id="intarsia-name"
              className="input"
              value={chart.name}
              onChange={(e) => onChange({ ...chart, name: e.target.value, revision: chart.revision + 1, updatedAt: nowIso() })}
            />
          </div>
          <div className="field">
            <label htmlFor="intarsia-rows">行数</label>
            <input
              id="intarsia-rows"
              className="input input-sm"
              type="number"
              min={1}
              max={60}
              value={rowsText}
              onChange={(e) => {
                setRowsText(e.target.value)
                const v = Number(e.target.value)
                if (Number.isInteger(v) && v >= 1) setRows(v)
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="intarsia-cols">列数（针数）</label>
            <input
              id="intarsia-cols"
              className="input input-sm"
              type="number"
              min={1}
              max={60}
              value={colsText}
              onChange={(e) => {
                setColsText(e.target.value)
                const v = Number(e.target.value)
                if (Number.isInteger(v) && v >= 1) setCols(v)
              }}
              data-testid="intarsia-cols-input"
            />
          </div>
          <div className="field">
            <label htmlFor="intarsia-maxfloat">最大浮线长度（针）</label>
            <input
              id="intarsia-maxfloat"
              className="input input-sm"
              type="number"
              min={0}
              max={99}
              value={floatText}
              data-testid="intarsia-maxfloat-input"
              onChange={(e) => {
                setFloatText(e.target.value)
                const v = Number(e.target.value)
                if (Number.isInteger(v) && v >= 0) onChange(bump(chart, { maxFloat: v }))
              }}
            />
          </div>
        </div>

        <div className="helper-text">
          矩形平织：每针都是 K/P，针数恒定＝列数。行与列直接对应实际针位；
          正面行从右往左、反面行从左往右工作（反面行按反向次序取色）。
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="muted">调色板（点击选笔刷）：</span>
          {chart.colors.map((c) => (
            <button
              key={c.id}
              className={`color-swatch ${activeBrush === c.id ? 'is-active' : ''}`}
              style={{ background: c.hex }}
              onClick={() => setBrush(c.id)}
              title={`${c.name}（${c.id}）`}
              aria-label={`选择颜色 ${c.name}`}
              data-testid={`swatch-${c.id}`}
            >
              <span className="color-swatch-name">{c.name}</span>
            </button>
          ))}
          <button className="btn btn-sm" onClick={addColor}>
            ＋ 颜色
          </button>
          {chart.colors.length > 2 ? (
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                const drop = chart.colors[chart.colors.length - 1]
                const fallback = chart.colors[0]
                const colors = chart.colors.slice(0, -1)
                const grid = chart.grid.map((row) => row.map((cell) => (cell === drop.id ? fallback.id : cell)))
                onChange({ ...chart, colors, grid, revision: chart.revision + 1, updatedAt: nowIso() })
              }}
            >
              删末色
            </button>
          ) : null}
        </div>

        <div className="color-name-row">
          {chart.colors.map((c, i) => (
            <div key={c.id} className="color-edit-card">
              <span className="color-chip" style={{ background: c.hex }} />
              <input
                className="input input-sm"
                value={c.name}
                aria-label={`颜色 ${i + 1} 名称`}
                onChange={(e) => updateColor(c.id, { name: e.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="intarsia-grid-wrap">
          <table className="intarsia-grid" data-testid="intarsia-grid">
            <thead>
              <tr>
                <th className="grid-corner">行\\列</th>
                {Array.from({ length: chart.cols }).map((_, c) => (
                  <th key={c} className="grid-colhead">
                    {c + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chart.grid.map((row, r) => {
                const face = faceForRow(r)
                return (
                  <tr key={r}>
                    <th className="grid-rowhead">
                      <span>{r + 1}</span>
                      <span className={`badge ${face === 'RS' ? 'badge-rs' : 'badge-ws'}`}>
                        {face === 'RS' ? '正' : '反'}
                      </span>
                    </th>
                    {row.map((cell, c) => (
                      <td key={c}>
                        <button
                          className="grid-cell"
                          style={{ background: colorHex(chart, cell) }}
                          onClick={() => paint(r, c)}
                          title={`第 ${r + 1} 行 ${faceLabel(face)} 第 ${c + 1} 列：${colorName(chart, cell)}（点击涂成 ${colorName(chart, activeBrush)}）`}
                          data-testid={`cell-${r}-${c}`}
                        />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="muted">载入示例：</span>
          <button className="btn btn-sm" onClick={() => onNewExample('splitMerge')}>
            红蓝分离→合并→拆开
          </button>
          <button className="btn btn-sm" onClick={() => onNewExample('floatLimit')}>
            位置差＝上限 / 超上限
          </button>
          <button className="btn btn-sm" onClick={() => onNewExample('stripes')}>
            红蓝条纹
          </button>
        </div>
      </div>
    </div>
  )
}
