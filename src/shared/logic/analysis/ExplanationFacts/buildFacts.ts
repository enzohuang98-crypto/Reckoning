/**
 * 由引擎分析與理由驗證的探測組出整張事實表：形勢、首選的已確認理由、要比較的著法各差在哪、
 * 之後的走法，以及殘局時的棋子清單。
 */

import type { BoardState, PieceColor, PieceType } from '../../../types/BoardState'
import type { EngineAnalysis, ReasonProbes } from '../../../types/EngineAnalysis'
import type { MoveComparisonResult } from '../../../types/MoveComparisonResult'
import { formatChineseMove } from '../../board/ChineseNotation'
import { parseFen } from '../../board/fen'
import { isKingInCheck } from '../../board/moves'
import { classifyMistakeLevel } from '../MoveComparisonService'
import {
  EQUAL_MOVE_PAWNS,
  isLosingMate,
  isWinningMate,
  verifyReasons,
  type VerifiedReasons
} from '../verifiedReasons'
import { INVENTORY_ORDER, opponent } from './common'
import { buildLineFacts } from './lineFacts'
import {
  MAX_INVENTORY_PIECES,
  type ComparedMoveFact,
  type ExplanationFacts,
  type MoveFact,
  type OutlookFact
} from './types'

const MAX_ALTERNATIVES = 2

export interface FactResearch {
  /** 引擎探測結果；沒有引擎可問時不提供，事實表就不列任何理由。 */
  probes?: ReasonProbes
  /** 要和首選比較的著法（UCI）；未提供時就是分析裡的棋手著法。 */
  comparedMoves?: readonly string[]
  /** 棋手的著法（UCI）；未提供時用分析裡的棋手著法。 */
  userMove?: string
}

function boardInventory(board: BoardState): Record<PieceColor, PieceType[]> | undefined {
  const pieces: Record<PieceColor, PieceType[]> = { red: [], black: [] }
  for (const row of board.grid) for (const cell of row) if (cell) pieces[cell.color].push(cell.type)
  if (pieces.red.length + pieces.black.length > MAX_INVENTORY_PIECES) return undefined
  for (const side of ['red', 'black'] as const) {
    pieces[side].sort((left, right) => INVENTORY_ORDER.indexOf(left) - INVENTORY_ORDER.indexOf(right))
  }
  return pieces
}

function startsWith(line: readonly string[] | undefined, move: string): string[] {
  const moves = [...(line ?? [])]
  return moves[0] === move ? moves : [move, ...moves]
}

/**
 * 把評估換成文字等級。門檻只影響「稍好／明顯占優」這類形容詞，不參與錯誤分級（§2.13）；
 * 「必勝」只留給殘局庫與殺棋，引擎分數再高也只說勝勢。
 */
function buildOutlook(analysis: EngineAnalysis): OutlookFact | undefined {
  const side = analysis.sideToMove
  if (analysis.tablebase) {
    const { result, plies } = analysis.tablebase
    if (result === 'draw') return { level: 'tablebase_draw' }
    return {
      level: 'tablebase_win',
      favours: result === 'win' ? side : opponent(side),
      rounds: Math.ceil(plies / 2)
    }
  }
  const value = analysis.scoreAfterBestMove?.comparableValue
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const favours = value >= 0 ? side : opponent(side)
  if (isWinningMate(value) || isLosingMate(value)) return { level: 'mate', favours }
  const size = Math.abs(value)
  if (size < 0.5) return { level: 'even' }
  return { level: size < 1.5 ? 'slight' : size < 3 ? 'clear' : 'winning', favours }
}

function resultRank(result: 'win' | 'draw' | 'loss'): number {
  return result === 'win' ? 2 : result === 'draw' ? 1 : 0
}

function buildAlternatives(
  analysis: EngineAnalysis,
  exclude: ReadonlySet<string>,
  display: (uci: string) => string
): MoveFact[] {
  const moves = analysis.tablebase
    ? analysis.tablebase.moves
        .filter((item) => item.result === analysis.tablebase!.result)
        .map((item) => item.move)
    : analysis.candidateMoves
        .filter(
          (candidate) =>
            candidate.evaluation !== null &&
            analysis.evaluationAfterBestMove !== null &&
            analysis.evaluationAfterBestMove - candidate.evaluation < EQUAL_MOVE_PAWNS
        )
        .map((candidate) => candidate.move)
  return moves
    .filter((move) => !exclude.has(move))
    .slice(0, MAX_ALTERNATIVES)
    .map((uci) => ({ uci, move: display(uci) }))
}

export function buildExplanationFacts(
  analysis: EngineAnalysis,
  comparison?: MoveComparisonResult | null,
  research: FactResearch = {}
): ExplanationFacts {
  const startFen = analysis.positionFen
  const parsed = parseFen(startFen)
  const display = (uci: string): string =>
    (parsed.valid ? formatChineseMove(parsed.board, uci) : null) ??
    (uci === analysis.bestMove ? analysis.displayBestMove : undefined) ??
    (uci === analysis.userMove ? analysis.displayUserMove : undefined) ??
    uci
  const userMove = research.userMove ?? analysis.userMove
  const comparedMoves = [
    ...new Set(research.comparedMoves ?? (userMove ? [userMove] : []))
  ].filter((move) => move !== analysis.bestMove)

  // 分析時已比較過的那一步，差距與等級以畫面上的結果為準（§2.13），不用短搜尋重判。
  const knownGaps = new Map<string, number>()
  if (
    comparison?.userMove &&
    comparison.positionFen === startFen &&
    typeof comparison.scoreDifference === 'number' &&
    Number.isFinite(comparison.scoreDifference)
  ) {
    knownGaps.set(comparison.userMove, comparison.scoreDifference)
  }
  const verified: VerifiedReasons | null = research.probes
    ? verifyReasons({ positionFen: startFen, bestMove: analysis.bestMove }, research.probes, knownGaps)
    : null

  const tablebaseOf = (move: string) => analysis.tablebase?.moves.find((item) => item.move === move)?.result
  const compared = comparedMoves.map((move): ComparedMoveFact => {
    const checked = verified?.compared.find((item) => item.uci === move)
    const tablebase = tablebaseOf(move)
    const gap = checked?.gap ?? knownGaps.get(move) ?? null
    const equal = tablebase
      ? resultRank(tablebase) === resultRank(analysis.tablebase!.result)
      : checked?.equal ?? (gap !== null && gap < EQUAL_MOVE_PAWNS)
    const level = classifyMistakeLevel(gap)
    const line =
      research.probes?.compared.find((item) => item.move === move)?.after?.moves ??
      (move === analysis.userMove
        ? analysis.userMovePrincipalVariation
        : analysis.candidateMoves.find((item) => item.move === move)?.principalVariation)
    return {
      uci: move,
      move: display(move),
      isUserMove: move === userMove,
      equal,
      ...(!equal && !tablebase && level !== 'unknown' ? { level } : {}),
      ...(gap !== null ? { gapPawns: Math.round(gap * 100) / 100 } : {}),
      ...(tablebase ? { tablebase } : {}),
      costs: equal ? [] : checked?.costs ?? [],
      line: buildLineFacts(startFen, startsWith(line, move))
    }
  })

  const mainLine = startsWith(analysis.principalVariation, analysis.bestMove)
  const probedLine = research.probes?.best?.moves ?? []
  const bestLine = buildLineFacts(startFen, probedLine.length > mainLine.length && mainLine.length < 2 ? probedLine : mainLine)
  const outlook = buildOutlook(analysis)
  const inventory = parsed.valid ? boardInventory(parsed.board) : undefined
  return {
    positionFen: startFen,
    sideToMove: analysis.sideToMove,
    inCheck: parsed.valid && isKingInCheck(parsed.board.grid, parsed.board.sideToMove),
    ...(outlook ? { outlook } : {}),
    bestMove: { uci: analysis.bestMove, move: display(analysis.bestMove) },
    ...(userMove ? { userMove: { uci: userMove, move: display(userMove) } } : {}),
    userIsBest: userMove === analysis.bestMove,
    reasons: verified?.reasons ?? [],
    reasonsChecked: verified !== null && research.probes?.best !== undefined,
    bestLine,
    compared,
    alternatives: buildAlternatives(analysis, new Set([analysis.bestMove, ...comparedMoves]), display),
    ...(inventory ? { inventory } : {})
  }
}
