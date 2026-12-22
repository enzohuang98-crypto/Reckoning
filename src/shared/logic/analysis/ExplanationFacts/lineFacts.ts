/**
 * 逐手重播一條引擎主線，算出每一手的事實：吃子、將軍、唯一合法著法、走法描述、棋型，
 * 以及線末是否將死／困斃。
 *
 * 這裡刻意不列「走完可以吃什麼」：規則上吃得到不等於威脅，舊版列出來就被模型當成理由
 * （老師 2026-11-07 評測）。威脅一律由 verifiedReasons 用引擎驗證過才進事實表。
 */

import type { BoardState, PieceColor, PieceType } from '../../../types/BoardState'
import { fileNumber, formatChineseMove } from '../../board/ChineseNotation'
import { parseFen } from '../../board/fen'
import {
  applyUciMove,
  formatUciMove,
  hasAnyLegalMove,
  isKingInCheck,
  legalMoveCheck,
  parseUciMove
} from '../../board/moves'
import { newShape } from '../../board/shapes'
import { opponent } from './common'
import {
  FACT_LINE_PLIES,
  MAX_FACT_LINE_PLIES,
  type LineFacts,
  type PlyDescriptor,
  type PlyFact
} from './types'

function homeRow(color: PieceColor): number {
  return color === 'red' ? 9 : 0
}

function crossedRiver(color: PieceColor, row: number): boolean {
  return color === 'red' ? row <= 4 : row >= 5
}

function describePly(
  uci: string,
  piece: PieceType,
  side: PieceColor
): PlyDescriptor[] {
  const coords = parseUciMove(uci)!
  const descriptors: PlyDescriptor[] = []
  if (
    coords.toCol === 4 &&
    coords.fromCol !== 4 &&
    (piece === 'cannon' || piece === 'rook' || piece === 'horse' || piece === 'pawn')
  ) {
    descriptors.push('enters_center')
  }
  if (piece === 'rook' && coords.fromRow === homeRow(side) && coords.toRow !== coords.fromRow) {
    descriptors.push('rook_develops')
  }
  if (piece === 'horse' && coords.fromRow === homeRow(side)) descriptors.push('horse_develops')
  if (
    piece === 'pawn' &&
    !crossedRiver(side, coords.fromRow) &&
    crossedRiver(side, coords.toRow)
  ) {
    descriptors.push('pawn_crosses_river')
  }
  if (piece === 'king') descriptors.push('king_moves')
  return descriptors
}

/** 行棋方的合法著法數，數到 limit 就停（只需要知道是不是唯一）。 */
function countLegalMoves(grid: BoardState['grid'], color: PieceColor, limit = 2): number {
  let count = 0
  for (let fromRow = 0; fromRow < grid.length; fromRow++) {
    for (let fromCol = 0; fromCol < grid[fromRow].length; fromCol++) {
      if (grid[fromRow][fromCol]?.color !== color) continue
      for (let toRow = 0; toRow < grid.length; toRow++) {
        for (let toCol = 0; toCol < grid[toRow].length; toCol++) {
          const move = formatUciMove({ fromRow, fromCol, toRow, toCol })
          if (move && legalMoveCheck(grid, color, move).ok && ++count >= limit) return count
        }
      }
    }
  }
  return count
}

/**
 * 逐手重播一條主線：列 FACT_LINE_PLIES 手，停在交換中途時繼續列到交換結束
 * （否則「吃了幾個子」會被讀成最後結果），最多 MAX_FACT_LINE_PLIES 手；
 * 遇到無法重播的著法就停並附說明。
 */
export function buildLineFacts(startFen: string, moves: readonly string[]): LineFacts {
  const parsed = parseFen(startFen)
  if (!parsed.valid) {
    return { plies: [], endsWith: null, warning: '局面無法解析，無法重播主線。' }
  }
  let board = parsed.board
  const plies: PlyFact[] = []
  let warning: string | undefined
  for (const uci of moves.slice(0, MAX_FACT_LINE_PLIES)) {
    const coords = parseUciMove(uci)
    const quiet = coords ? board.grid[coords.toRow][coords.toCol] === null : false
    if (plies.length >= FACT_LINE_PLIES && quiet) break
    const moving = coords ? board.grid[coords.fromRow][coords.fromCol] : null
    const display = formatChineseMove(board, uci)
    const applied = applyUciMove(board, uci)
    if (!coords || !moving || !display || !applied.valid) {
      warning = `主線第 ${plies.length + 1} 手無法在棋盤上重播，之後的著法已省略。`
      break
    }
    const side = board.sideToMove
    const next = applied.board
    const shape = newShape(board.grid, next.grid, side)
    plies.push({
      ply: plies.length + 1,
      side,
      uci,
      move: display,
      piece: moving.type,
      captured: applied.captured?.type ?? null,
      capturedFile: applied.captured ? fileNumber(applied.captured.color, coords.toCol) : null,
      givesCheck: isKingInCheck(next.grid, opponent(side)),
      onlyLegalMove: countLegalMoves(board.grid, side) === 1,
      descriptors: describePly(uci, moving.type, side),
      ...(shape ? { shape } : {})
    })
    board = next
  }
  let endsWith: LineFacts['endsWith'] = null
  if (plies.length > 0 && !warning && !hasAnyLegalMove(board.grid, board.sideToMove)) {
    endsWith = isKingInCheck(board.grid, board.sideToMove) ? 'checkmate' : 'stalemate'
  }
  return { plies, endsWith, ...(warning ? { warning } : {}) }
}
