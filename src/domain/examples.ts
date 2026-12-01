import type { ColorChart, ColorDef } from './intarsia'
import { DEFAULT_COLORS } from './intarsia'
import type { Pattern, PatternNode, PatternRow, StitchKind } from './types'
import { genId, nowIso } from './util'

export function stitch(kind: StitchKind): PatternNode {
  return { type: 'stitch', id: genId('st'), kind }
}

export function repeat(count: number, children: PatternNode[], label?: string): PatternNode {
  return { type: 'repeat', id: genId('rp'), count, label, children }
}

export function makeRow(nodes: PatternNode[], note?: string): PatternRow {
  return { id: genId('row'), nodes, note }
}

/**
 * Example 1 — the 6-stitch check row:
 *   K, [YO, D] ×2, K  → consumes 1 + 2×2 + 1 = 6, produces 1 + 2×1 + 1 = 6.
 */
export function buildSixStitchCheck(): Pattern {
  return {
    id: genId('pat'),
    name: '6 针校验花边',
    revision: 1,
    castOn: 6,
    rows: [
      makeRow(
        [stitch('K'), repeat(2, [stitch('YO'), stitch('D')], '花眼'), stitch('K')],
        '第 1 行：K，[YO,D]×2，K —— 消耗 6、产出 6',
      ),
      makeRow(
        [stitch('P'), stitch('K'), stitch('YO'), stitch('K'), stitch('D'), stitch('K')],
        '第 2 行：P,K,YO,K,D,K —— 消耗 6、产出 6',
      ),
    ],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

/**
 * Example 2 — nested lace border used for the locator demo.
 *
 * Row 0: K, [ A ×2 ] , K   where A = K, [YO,D]×3, P
 *   A consumes 1 + 3×2 + 1 = 8, and since each YO is balanced by a D,
 *   A produces 1 + 3×2 + 1 = 8. Row 0 = 1 + 2×8 + 1 = 18 (consume = produce).
 *
 * Row 1: P, [ B ×2 ] , P   where B = P, [D,YO]×3, K
 *   B consumes 1 + 3×2 + 1 = 8 and produces 8. Row 1 = 18 (consume = produce).
 *
 * The inner repeat appears 6 times per row (outer ×2 · inner ×3), so the
 * locator can jump to the last inner repetition (外层 #2 › 内层 #3) and step back.
 */
export function buildNestedLace(): Pattern {
  const outerA = repeat(
    2,
    [stitch('K'), repeat(3, [stitch('YO'), stitch('D')], '内层花眼'), stitch('P')],
    '外层花边 A',
  )
  const outerB = repeat(
    2,
    [stitch('P'), repeat(3, [stitch('D'), stitch('YO')], '内层回花'), stitch('K')],
    '外层花边 B',
  )
  return {
    id: genId('pat'),
    name: '嵌套花边（定位演示）',
    revision: 1,
    castOn: 18,
    rows: [
      makeRow(
        [stitch('K'), outerA, stitch('K')],
        '第 1 行：K，外层 A×2（每段含内层花眼×3），K —— 消耗 18、产出 18',
      ),
      makeRow(
        [stitch('P'), outerB, stitch('P')],
        '第 2 行：P，外层 B×2（每段含内层回花×3），P —— 消耗 18、产出 18',
      ),
    ],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

export function buildBlankPattern(): Pattern {
  return {
    id: genId('pat'),
    name: '未命名花边',
    revision: 1,
    castOn: 8,
    rows: [makeRow([stitch('K'), stitch('K')], '第 1 行')],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

export const EXAMPLE_BUILDERS = {
  six: buildSixStitchCheck,
  nested: buildNestedLace,
  blank: buildBlankPattern,
} as const

export type ExampleKey = keyof typeof EXAMPLE_BUILDERS

// ----------------------------------------------------------------------------
// Intarsia colour-chart examples
// ----------------------------------------------------------------------------

const RED = DEFAULT_COLORS[0]
const BLUE = DEFAULT_COLORS[1]

function chartOf(
  name: string,
  grid: string[][],
  maxFloat: number,
  colors: ColorDef[] = DEFAULT_COLORS,
): ColorChart {
  const rows = grid.length
  const cols = grid[0]?.length ?? 0
  return {
    id: genId('chart'),
    name,
    revision: 1,
    rows,
    cols,
    grid,
    colors,
    maxFloat,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

/**
 * Example A — blue/red blocks that first separate, then merge, then split again.
 *
 *   Row 1 (RS):  B B R R R R B B     blue split into two blocks (cols 1–2, 7–8)
 *   Row 2 (WS):  B B R R R R B B
 *   Row 3 (RS):  B B B B B B B B     blue merges into one block; red bobbins rest
 *   Row 4 (WS):  B B R R R R B B     blue splits again
 *
 * With maxFloat = 3 this exercises: two same-colour (blue) bobbins that are NOT
 * merged just because the colour matches; red bobbins resting untouched while
 * they take no part in row 3; a red carry of exactly 3 columns (continue, at the
 * limit); and a blue carry of 5 columns (> limit) that must cut and re-join.
 */
export function buildIntarsiaSplitMerge(): ColorChart {
  const R = RED.id
  const B = BLUE.id
  const grid = [
    [B, B, R, R, R, R, B, B],
    [B, B, R, R, R, R, B, B],
    [B, B, B, B, B, B, B, B],
    [B, B, R, R, R, R, B, B],
  ]
  return chartOf('红蓝分离→合并→拆开', grid, 3)
}

/**
 * Example B — float length exactly equals the limit vs one column over it.
 *
 * A single red stitch walks left one row at a time across a blue field, with
 * maxFloat = 3:
 *
 *   Row 1 (RS):  red at column 9
 *   Row 2 (WS):  red at column 6   → |9 − 6| = 3 == limit → CONTINUE (float 3)
 *   Row 3 (RS):  red at column 2   → |6 − 2| = 4 >  limit → CUT + new bobbin
 *
 * The red bobbin is the isolated subject; the blue field shows the same idea is
 * not special-cased to one colour.
 */
export function buildIntarsiaFloatLimit(): ColorChart {
  const R = RED.id
  const B = BLUE.id
  const grid = [
    [B, B, B, B, B, B, B, B, R, B, B, B],
    [B, B, B, B, B, R, B, B, B, B, B, B],
    [B, R, B, B, B, B, B, B, B, B, B, B],
  ]
  return chartOf('同色位置差＝上限 / 超上限', grid, 3)
}

/**
 * Example C — a simple two-colour vertical stripe, for a quick smoke run.
 */
export function buildIntarsiaStripes(): ColorChart {
  const R = RED.id
  const B = BLUE.id
  const grid = [
    [R, R, B, B],
    [R, R, B, B],
    [R, R, B, B],
    [R, R, B, B],
  ]
  return chartOf('红蓝条纹', grid, 6)
}

export const INTARSIA_EXAMPLE_BUILDERS = {
  splitMerge: buildIntarsiaSplitMerge,
  floatLimit: buildIntarsiaFloatLimit,
  stripes: buildIntarsiaStripes,
} as const

export type IntarsiaExampleKey = keyof typeof INTARSIA_EXAMPLE_BUILDERS
