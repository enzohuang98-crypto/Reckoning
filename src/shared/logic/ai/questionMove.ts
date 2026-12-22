/**
 * 從棋手打字的問題裡找出目前局面的合法著法（純函式），依出現順序、不重複。
 * 棋手常直接在問題裡寫「為什麼要走炮二平五？」或「車八平六跟車八進五差在哪？」，
 * 找到的著法就是要分析、比較的對象。
 *
 * 記譜慣例是紅方用中文數字（炮二平五）、黑方用阿拉伯數字（馬8進7），但棋手打字常常不分
 * （老師 2026-11-07 問黑方「車八平六跟車八進五」）。所以先照慣例比對；對不上時，只有在
 * 對方沒有同名著法、不會認錯人的情況下，才接受另一種數字。繁簡、異體字與紅黑兵種寫法視為相同。
 */

import type { BoardState, PieceColor } from '../../types/BoardState'
import { formatChineseMove } from '../board/ChineseNotation'
import { serializeFen, parseFen } from '../board/fen'
import { formatUciMove, legalMoveCheck } from '../board/moves'
import { extractMentionedMoves, normalizeMoveText } from './AnswerCheck'

const PIECE_FOLD: Record<string, string> = { 相: '象', 仕: '士', 帥: '將', 卒: '兵' }
const CHINESE_DIGITS = '一二三四五六七八九'

function foldPieces(move: string): string {
  return [...normalizeMoveText(move)].map((char) => PIECE_FOLD[char] ?? char).join('')
}

/** 數字一律換成阿拉伯數字，用來比對「數字寫法和慣例不同」的著法。 */
function foldDigits(move: string): string {
  return [...foldPieces(move)]
    .map((char) => (CHINESE_DIGITS.includes(char) ? String(CHINESE_DIGITS.indexOf(char) + 1) : char))
    .join('')
}

/** side 的所有合法著法：摺疊後的中文記譜 → UCI。 */
function legalNotations(board: BoardState, side: PieceColor): Map<string, string> {
  const found = new Map<string, string>()
  const parsed = board.sideToMove === side ? null : parseFen(serializeFen(board.grid, side))
  const view = parsed?.valid ? parsed.board : board
  for (let fromRow = 0; fromRow < view.grid.length; fromRow++) {
    for (let fromCol = 0; fromCol < view.grid[fromRow].length; fromCol++) {
      if (view.grid[fromRow][fromCol]?.color !== side) continue
      for (let toRow = 0; toRow < view.grid.length; toRow++) {
        for (let toCol = 0; toCol < view.grid[toRow].length; toCol++) {
          const move = formatUciMove({ fromRow, fromCol, toRow, toCol })
          if (!move || !legalMoveCheck(view.grid, side, move).ok) continue
          const notation = formatChineseMove(view, move)
          if (notation) found.set(foldPieces(notation), move)
        }
      }
    }
  }
  return found
}

/** 問題裡所有符合目前局面、輪走方合法著法的 UCI。 */
export function findQuestionMoves(board: BoardState, question: string): string[] {
  const mentioned = extractMentionedMoves(question)
  if (mentioned.length === 0) return []
  const own = legalNotations(board, board.sideToMove)
  const other = legalNotations(board, board.sideToMove === 'red' ? 'black' : 'red')
  const ownByDigits = new Map([...own].map(([notation, move]) => [foldDigits(notation), move]))
  const found: string[] = []
  for (const { move } of mentioned) {
    const notation = foldPieces(move)
    const match = own.get(notation) ?? (other.has(notation) ? undefined : ownByDigits.get(foldDigits(notation)))
    if (match && !found.includes(match)) found.push(match)
  }
  return found
}
