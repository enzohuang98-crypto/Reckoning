/** 由盤面直接認得出來的棋型（純函式）。只收定義明確、程式能確定的棋型，不靠模型判斷。 */

import type { BoardGrid, PieceColor } from '../../types/BoardState'

export type BoardShape = 'empty_center_cannon'

const CENTER_COL = 4

/** 空頭炮：炮在中路對著對方原位縱線上的將／帥，中間沒有任何棋子。 */
function hasEmptyCenterCannon(grid: BoardGrid, side: PieceColor): boolean {
  const column = grid.map((row) => row[CENTER_COL])
  const king = column.findIndex((piece) => piece?.type === 'king' && piece.color !== side)
  if (king < 0) return false
  return column.some((piece, row) => {
    if (piece?.type !== 'cannon' || piece.color !== side) return false
    const between = column.slice(Math.min(row, king) + 1, Math.max(row, king))
    return between.length > 0 && between.every((cell) => cell === null)
  })
}

export function shapesOf(grid: BoardGrid, side: PieceColor): BoardShape[] {
  return hasEmptyCenterCannon(grid, side) ? ['empty_center_cannon'] : []
}

/** 這一步走完才出現的棋型。 */
export function newShape(before: BoardGrid, after: BoardGrid, side: PieceColor): BoardShape | undefined {
  const existing = shapesOf(before, side)
  return shapesOf(after, side).find((shape) => !existing.includes(shape))
}
