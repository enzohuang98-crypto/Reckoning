/**
 * 理由驗證的規劃（純函式）：為了確認「首選好在哪、實戰差在哪」，要另外問引擎哪些局面。
 * 實際送引擎的是 PikafishAdapter.evaluateLine，由 main 的 explain/reasonResearch.ts 分兩輪執行。
 *
 * 每個候選理由都用同一種方法確認——把它拿掉再問引擎一次：
 * - 第一輪：首選之後、實戰之後各多少分；輪走方先不走，對手想做什麼；首選之後對手不理會，我方想接什麼。
 * - 第二輪：首選之後對手照走那個威脅，還有沒有用；那個後續不先走首選、現在就走，行不行；
 *   對手應付實戰步的那一手，接在首選後面還有沒有用。
 */

import type { BoardState, PieceColor } from '../../types/BoardState'
import type { ProbedLine, ReasonProbes } from '../../types/EngineAnalysis'
import { parseFen, serializeFen } from '../board/fen'
import { applyUciMove, formatUciMove, isKingInCheck, legalMoveCheck, parseUciMove } from '../board/moves'
import { playOnGrid, safeChecks } from './exchange'

/** 探測線最多保留幾手：夠看出對手怎麼應對與兩三步內的吃子。 */
export const PROBED_LINE_MAX_PLIES = 10
/** 一次最多比較幾步（實戰一步，或問題裡寫的兩三步）。 */
export const MAX_COMPARED_MOVES = 3

export interface ProbeRequest {
  startFen: string
  prefix: string[]
}

export interface ReasonTarget {
  positionFen: string
  bestMove: string
  /** 要和首選比較的著法（不含首選本身）。 */
  comparedMoves: readonly string[]
}

function opponentOf(side: PieceColor): PieceColor {
  return side === 'red' ? 'black' : 'red'
}

/**
 * 「這手先不走」：同一個盤面改由對手走。輪走方正被將軍時不能跳過（對手會直接吃將），回傳 null。
 */
export function nullMoveFen(board: BoardState): string | null {
  if (isKingInCheck(board.grid, board.sideToMove)) return null
  return serializeFen(board.grid, opponentOf(board.sideToMove))
}

/** 從起始局面依序套用著法，遇到第一個不合法（或無法解析）的著法就停，只留合法的前段。 */
export function legalPrefix(startFen: string, moves: readonly string[]): string[] {
  const parsed = parseFen(startFen)
  if (!parsed.valid) return []
  let board = parsed.board
  const kept: string[] = []
  for (const move of moves) {
    const applied = applyUciMove(board, move)
    if (!applied.valid) break
    kept.push(move)
    board = applied.board
  }
  return kept
}

/** 把引擎續著接在前段後面，只留合法、不超過上限的部分。前段本身不合法時回 null。 */
export function toProbedLine(
  request: ProbeRequest,
  engineLine: readonly string[],
  evaluation: number | null
): ProbedLine | null {
  const moves = legalPrefix(request.startFen, [...request.prefix, ...engineLine])
  if (moves.length < request.prefix.length) return null
  return {
    startFen: request.startFen,
    moves: moves.slice(0, PROBED_LINE_MAX_PLIES),
    prefixLength: request.prefix.length,
    evaluation
  }
}

/** 探測線上引擎接的第一手（前段之後）。 */
export function continuationOf(line: ProbedLine | undefined): string | undefined {
  return line?.moves[line.prefixLength]
}

export interface FirstRound {
  best: ProbeRequest
  threat?: ProbeRequest
  followUp?: ProbeRequest
  compared: Array<{ move: string; after: ProbeRequest }>
  siblings: Array<{ move: string; check: string; after: ProbeRequest }>
}

/**
 * 首選動的是守子（將帥、仕相）時，同一個子的其他走法會不會讓對手多出吃不掉的將軍。
 * 守子「走哪一邊」是殘局最常被問的問題；攻子的其他走法太多，將軍與否多半和首選無關，不查。
 */
function siblingChecks(board: BoardState, bestMove: string): Array<{ move: string; check: string }> {
  const { fromRow, fromCol } = parseUciMove(bestMove)!
  const piece = board.grid[fromRow][fromCol]
  if (!piece || !['king', 'advisor', 'elephant'].includes(piece.type)) return []
  const opponent = opponentOf(board.sideToMove)
  const afterBest = new Set(safeChecks(playOnGrid(board.grid, bestMove), opponent))
  const found: Array<{ move: string; check: string }> = []
  for (let toRow = 0; toRow < board.grid.length; toRow++) {
    for (let toCol = 0; toCol < board.grid[toRow].length; toCol++) {
      const move = formatUciMove({ fromRow, fromCol, toRow, toCol })
      if (!move || move === bestMove || !legalMoveCheck(board.grid, board.sideToMove, move).ok) continue
      const check = safeChecks(playOnGrid(board.grid, move), opponent).find((item) => !afterBest.has(item))
      if (check) found.push({ move, check })
    }
  }
  return found
}

export function planFirstRound(target: ReasonTarget): FirstRound | null {
  const parsed = parseFen(target.positionFen)
  if (!parsed.valid) return null
  const board = parsed.board
  const afterBest = applyUciMove(board, target.bestMove)
  if (!afterBest.valid) return null
  const after = (move: string): ProbeRequest => ({ startFen: board.fen, prefix: [move] })
  const compared = [...new Set(target.comparedMoves)]
    .filter((move) => move !== target.bestMove && legalPrefix(board.fen, [move]).length === 1)
    .slice(0, MAX_COMPARED_MOVES)
    .map((move) => ({ move, after: after(move) }))
  const threatFen = nullMoveFen(board)
  const followUpFen = nullMoveFen(afterBest.board)
  return {
    best: after(target.bestMove),
    ...(threatFen ? { threat: { startFen: threatFen, prefix: [] } } : {}),
    ...(followUpFen ? { followUp: { startFen: followUpFen, prefix: [] } } : {}),
    compared,
    siblings: siblingChecks(board, target.bestMove).map((item) => ({ ...item, after: after(item.move) }))
  }
}

export interface SecondRound {
  threatAfterBest?: ProbeRequest
  followUpNow?: ProbeRequest
  compared: Array<{ move: string; withThreat?: ProbeRequest; replyAfterBest?: ProbeRequest }>
}

/** 第二輪只問第一輪真的出現的威脅與後續；不合法（例如威脅的子已經被首選吃掉）就不用問。 */
export function planSecondRound(
  target: ReasonTarget,
  first: Pick<ReasonProbes, 'threat' | 'followUp' | 'compared'>
): SecondRound {
  const threat = continuationOf(first.threat)
  const followUp = continuationOf(first.followUp)
  const legal = (prefix: string[]): ProbeRequest | undefined =>
    legalPrefix(target.positionFen, prefix).length === prefix.length
      ? { startFen: target.positionFen, prefix }
      : undefined
  const threatAfterBest = threat ? legal([target.bestMove, threat]) : undefined
  const followUpNow = followUp && followUp !== target.bestMove ? legal([followUp]) : undefined
  return {
    ...(threatAfterBest ? { threatAfterBest } : {}),
    ...(followUpNow ? { followUpNow } : {}),
    compared: first.compared.map(({ move, after }) => {
      const reply = continuationOf(after)
      const withThreat = threat ? legal([move, threat]) : undefined
      const replyAfterBest = reply ? legal([target.bestMove, reply]) : undefined
      return {
        move,
        ...(withThreat ? { withThreat } : {}),
        ...(replyAfterBest ? { replyAfterBest } : {})
      }
    })
  }
}
