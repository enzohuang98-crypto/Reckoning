/**
 * 同一格交換計算（純函式）：一個吃子划不划算、一步安靜的棋走完有沒有真的威脅。
 *
 * 「規則上吃得到」不等於「威脅」：拿馬換士、把車送到對方可以吃的地方，人不會這樣走。
 * 老師 2026-11-07 評測指出的「盲子」都出自舊版只看吃不吃得到，所以每個威脅都要先過這裡。
 */

import type { BoardGrid, Piece, PieceColor, PieceType } from '../../types/BoardState'
import { formatUciMove, isKingInCheck, legalMoveCheck, parseUciMove } from '../board/moves'

/**
 * 只用來判斷交換划不划算與排序目標，不寫進給模型或棋手看的文字。常見參考值：
 * 車 9、炮 4.5、馬 4、仕／相 2、兵 1（過河後約 2）——見 xiangqi.com〈The Value of the Pieces〉。
 */
export const PIECE_VALUE: Record<PieceType, number> = {
  king: 100,
  rook: 9,
  cannon: 4.5,
  horse: 4,
  advisor: 2,
  elephant: 2,
  pawn: 1
}

function pieceValueAt(piece: Piece, row: number): number {
  if (piece.type !== 'pawn') return PIECE_VALUE[piece.type]
  const crossed = piece.color === 'red' ? row <= 4 : row >= 5
  return crossed ? 2 : 1
}

function opponentOf(side: PieceColor): PieceColor {
  return side === 'red' ? 'black' : 'red'
}

/** 直接在盤面上走一步（呼叫端已確認合法）。 */
export function playOnGrid(grid: BoardGrid, move: string): BoardGrid {
  const { fromRow, fromCol, toRow, toCol } = parseUciMove(move)!
  const next = grid.map((row) => row.slice())
  next[toRow][toCol] = next[fromRow][fromCol]
  next[fromRow][fromCol] = null
  return next
}

/** side 能合法走到 (row, col) 的所有著法，子力小的在前（最自然的吃法）。 */
export function movesInto(grid: BoardGrid, side: PieceColor, row: number, col: number): string[] {
  const found: Array<{ move: string; value: number }> = []
  for (let fromRow = 0; fromRow < grid.length; fromRow++) {
    for (let fromCol = 0; fromCol < grid[fromRow].length; fromCol++) {
      const piece = grid[fromRow][fromCol]
      if (piece?.color !== side) continue
      const move = formatUciMove({ fromRow, fromCol, toRow: row, toCol: col })
      if (move && legalMoveCheck(grid, side, move).ok) {
        found.push({ move, value: pieceValueAt(piece, fromRow) })
      }
    }
  }
  return found.sort((left, right) => left.value - right.value).map((item) => item.move)
}

/** 走 move 之後在同一格一路換到底，走的一方淨得多少；雙方都可以選擇不再吃回。 */
export function exchangeNet(grid: BoardGrid, move: string): number {
  const { fromRow, fromCol, toRow, toCol } = parseUciMove(move)!
  const mover = grid[fromRow][fromCol]!
  const target = grid[toRow][toCol]
  const after = playOnGrid(grid, move)
  const recapture = movesInto(after, opponentOf(mover.color), toRow, toCol)[0]
  const gain = target ? pieceValueAt(target, toRow) : 0
  return gain - (recapture ? Math.max(0, exchangeNet(after, recapture)) : 0)
}

export interface CaptureOption {
  row: number
  col: number
  piece: PieceType
  move: string
  net: number
}

/** side 現在吃得到的每個子（不含將／帥），各取最划算的吃法。 */
export function captureOptions(grid: BoardGrid, side: PieceColor): CaptureOption[] {
  const options: CaptureOption[] = []
  for (let row = 0; row < grid.length; row++) {
    for (let col = 0; col < grid[row].length; col++) {
      const target = grid[row][col]
      if (!target || target.color === side || target.type === 'king') continue
      let best: CaptureOption | null = null
      for (const move of movesInto(grid, side, row, col)) {
        const net = exchangeNet(grid, move)
        if (!best || net > best.net) best = { row, col, piece: target.type, move, net }
      }
      if (best) options.push(best)
    }
  }
  return options
}

/**
 * 走完 move 之後「下一手要吃」的子：吃了不虧、走之前做不到，而且走過去的子不會先被划算地吃掉。
 * 沒有就回 null——那步棋不構成威脅。
 */
export function newAttack(grid: BoardGrid, move: string): CaptureOption | null {
  const { fromRow, fromCol, toRow, toCol } = parseUciMove(move)!
  const side = grid[fromRow][fromCol]!.color
  const after = playOnGrid(grid, move)
  // 對方可以不虧地吃掉走過去的子：這是送子或邀兌，不是威脅。
  const answers = movesInto(after, opponentOf(side), toRow, toCol)
  if (answers.some((answer) => exchangeNet(after, answer) >= 0)) return null
  const before = new Set(
    captureOptions(grid, side)
      .filter((option) => option.net >= 0)
      .map((option) => `${option.row},${option.col}`)
  )
  return (
    captureOptions(after, side)
      .filter((option) => option.net >= 0 && !before.has(`${option.row},${option.col}`))
      .sort((left, right) => right.net - left.net || PIECE_VALUE[right.piece] - PIECE_VALUE[left.piece])[0] ?? null
  )
}

/** side 能將軍、而且將軍的子對方吃不掉的著法。 */
export function safeChecks(grid: BoardGrid, side: PieceColor): string[] {
  const other = opponentOf(side)
  const checks: string[] = []
  for (let row = 0; row < grid.length; row++) {
    for (let col = 0; col < grid[row].length; col++) {
      if (grid[row][col]?.color === side) continue
      for (const move of movesInto(grid, side, row, col)) {
        const after = playOnGrid(grid, move)
        if (isKingInCheck(after, other) && movesInto(after, other, row, col).length === 0) checks.push(move)
      }
    }
  }
  return checks
}
