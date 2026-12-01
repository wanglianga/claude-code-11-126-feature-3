import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import {
  deleteChart,
  deleteIntarsiaSession,
  deletePattern,
  deleteSession,
  listCharts,
  listIntarsiaSessions,
  listPatterns,
  listSessions,
  writeMeta,
} from '../domain/persistence'

async function clearDb() {
  for (const p of await listPatterns()) await deletePattern(p.id)
  for (const s of await listSessions()) await deleteSession(s.id)
  for (const c of await listCharts()) await deleteChart(c.id)
  for (const s of await listIntarsiaSessions()) await deleteIntarsiaSession(s.id)
  await writeMeta('last-pattern-id', null)
  await writeMeta('active-session-id', null)
  await writeMeta('active-intarsia-session-id', null)
}

async function bootApp() {
  render(<App />)
  await waitFor(() => expect(screen.queryByText(/正在载入本地工程/)).not.toBeInTheDocument(), {
    timeout: 4000,
  })
}

beforeEach(async () => {
  await clearDb()
})

afterEach(() => {
  cleanup()
})

describe('intarsia tab', () => {
  it('打开嵌花配色页展示色图与完整方案统计', async () => {
    const user = userEvent.setup()
    await bootApp()
    await user.click(screen.getByTestId('tab-intarsia'))
    // Default example (splitMerge) seeds on boot.
    expect(await screen.findByText('嵌花配色规划')).toBeInTheDocument()
    expect(screen.getByTestId('intarsia-grid')).toBeInTheDocument()
    // Plan summary numbers derived from the actual path.
    expect(screen.getByTestId('stat-bobbins')).toBeInTheDocument()
    expect(screen.getByTestId('stat-cuts')).toBeInTheDocument()
    expect(screen.getByTestId('stat-float')).toBeInTheDocument()
    expect(screen.getByText('完整计划')).toBeInTheDocument()
  })

  it('载入浮线上限示例并逐行展示剪接与浮线', async () => {
    const user = userEvent.setup()
    await bootApp()
    await user.click(screen.getByTestId('tab-intarsia'))
    await user.click(screen.getByRole('button', { name: '位置差＝上限 / 超上限' }))
    // There must be a cut row somewhere (the over-limit jump).
    await waitFor(() => expect(screen.getAllByText(/剪线＋另接/).length).toBeGreaterThan(0))
    expect(screen.getAllByText(/背面浮线 3 针/).length).toBeGreaterThan(0)
  })

  it('编辑列数会改变方案并保留网格', async () => {
    const user = userEvent.setup()
    await bootApp()
    await user.click(screen.getByTestId('tab-intarsia'))
    const cols = await screen.findByTestId('intarsia-cols-input')
    await user.clear(cols)
    await user.type(cols, '5')
    const grid = screen.getByTestId('intarsia-grid')
    await waitFor(() => {
      const cols = grid.querySelectorAll('.grid-colhead')
      expect(cols.length).toBe(5)
    })
  })

  it('开始嵌花跟织后换色前提示线团编号，撤回恢复', async () => {
    const user = userEvent.setup()
    await bootApp()
    await user.click(screen.getByTestId('tab-intarsia'))
    await user.click(screen.getByRole('button', { name: '开始嵌花跟织' }))
    expect(await screen.findByText('嵌花逐针跟织')).toBeInTheDocument()
    // Confirm until we cross into a new colour segment (a banner names the bobbin).
    const confirmBtn = screen.getByTestId('intarsia-confirm')
    await user.click(confirmBtn)
    await user.click(confirmBtn)
    await waitFor(() => {
      const banner = screen.getByTestId('intarsia-change')
      expect(banner.textContent).toMatch(/B\d/)
    })
    // Undo restores progress.
    const undo = screen.getByTestId('intarsia-undo')
    await user.click(undo)
    expect(screen.getByTestId('intarsia-event-log')).toHaveTextContent('撤回')
  })
})
