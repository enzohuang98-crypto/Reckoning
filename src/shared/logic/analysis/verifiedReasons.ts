/**
 * 理由驗證（純函式）：只留下「站得住、而且真的和這一步有關」的理由。
 *
 * 老師 2026-11-07 評測的核心意見是：AI 講的理由有的吃了會虧（送車、馬換士），有的現在就能走、
 * 跟首選無關，而且沒說實戰差在哪。這些都不是措辭問題，是舊版把「引擎續著裡出現過」當成理由。
 * 現在每個理由都要同時通過：
 * 1. 划不划算——同格交換算到底，不虧才算威脅（exchange.ts）；引擎分數已證明得利的吃子直接採信。
 * 2. 有沒有關係——把首選拿掉再問引擎（reasonProbes.ts）：沒走首選時威脅成立、走了就不成立；
 *    後續要先走首選才划算，現在就能走的不算首選的功勞。
 * 3. 實戰差在哪——實戰之後對手吃得到或捉得到、同樣的走法接在首選後面就不行，才算是實戰的代價。
 * 缺任何一項證據就不列；全部都沒有時老實說沒有明確的戰術理由。
 */

import type { BoardState, PieceColor, PieceType } from '../../types/BoardState'
import { MATE_SCORE, type ProbedLine, type ReasonProbes } from '../../types/EngineAnalysis'
import { fileNumber, formatChineseMove } from '../board/ChineseNotation'
import { parseFen } from '../board/fen'
import { applyUciMove, hasAnyLegalMove, isKingInCheck, parseUciMove } from '../board/moves'
import { newShape, type BoardShape } from '../board/shapes'
import { exchangeNet, movesInto, newAttack, PIECE_VALUE } from './exchange'
import { continuationOf, legalPrefix } from './reasonProbes'

/** 引擎評分要差到這麼多兵，才算「拿掉就有差」。每條只搜尋不到一秒，更小的差距多半是雜訊。 */
export const MIN_REASON_PAWNS = 0.5
/** 小於這個差距視為一樣好（與 §2.13 的「可接受」同一條線）。 */
export const EQUAL_MOVE_PAWNS = 0.31
/** 只在前幾手內找實戰的代價或首選的收穫；再後面的吃子和這一步的關係已經很弱。 */
const CAUSE_WINDOW_PLIES = 6
/** 子力淨賺至少這麼多（一個兵）才叫得子；馬換炮這種半子的差別是互換。 */
const MIN_MATERIAL_GAIN = 1

export interface PieceRef {
  side: PieceColor
  piece: PieceType
  /** 所在的路（該方自己右手邊起算 1–9）。 */
  file: number
}

/** 一步棋具體做到什麼。 */
export type MoveEffect =
  | { kind: 'captures' | 'trades' | 'attacks'; target: PieceRef }
  | { kind: 'checks' }

export interface ReasonMove {
  side: PieceColor
  /** 顯示記譜。 */
  move: string
  effect: MoveEffect
  shape?: BoardShape
}

export type BestMoveReason =
  /** 首選開始就能殺棋；引擎續著有走到將死時附上整串著法。 */
  | { kind: 'mates'; line: string[] }
  /** 首選（或首選開始的一串強制走法）直接得子。line 是走到吃子為止的著法。 */
  | { kind: 'wins_material'; line: string[]; target: PieceRef }
  /** 對手本來有這個威脅，走了首選就不成立。 */
  | { kind: 'stops_threat'; threat: ReasonMove; answer?: ReasonMove }
  /** 對手最想走的一手不吃子也不捉子，但走了首選它就走不出來；blocked 是被首選擋住的那個子（例如封車）。 */
  | { kind: 'prevents_move'; side: PieceColor; move: string; blocked?: PieceRef }
  /** 首選之後己方才能這樣走；tooEarly 是現在就直接走時對手的反擊。 */
  | { kind: 'prepares'; next: ReasonMove; tooEarly?: ReasonMove }
  /** 同一個守子換個方向走，對手就有吃不掉的將軍。 */
  | { kind: 'avoids_check'; other: string; check: string }

export type ComparedMoveCost =
  /** 實戰之後對手有這一串，最後一手吃子；同樣的走法接在首選後面做不到。 */
  | { kind: 'loses_material'; line: string[]; last: ReasonMove }
  /**
   * 實戰之後對手這一手同時捉子（對手得到先手）；同一手接在首選後面就捉不到。
   * answer 是己方只好用一手去躲或補的著法；引擎選擇反擊而不是補棋時沒有。
   * instead 是首選之後對手仍這樣走時，己方可以接的有威脅的一手。
   */
  | {
      kind: 'loses_tempo'
      move: string
      reply: ReasonMove
      /** 對手這一手順便吃掉的子。 */
      captured?: PieceRef
      answer?: string
      instead?: ReasonMove
    }
  | { kind: 'gets_mated'; line: string[] }
  /** 實戰沒有處理首選化解掉的那個威脅。 */
  | { kind: 'ignores_threat'; threat: ReasonMove }
  /** 實戰讓對手走成首選擋住的那一手。 */
  | { kind: 'allows_move'; move: string }

export interface VerifiedComparison {
  uci: string
  /** 比首選少幾兵（引擎以同樣時間各搜尋一次）；沒有分數時為 null。 */
  gap: number | null
  equal: boolean
  costs: ComparedMoveCost[]
}

export interface VerifiedReasons {
  reasons: BestMoveReason[]
  compared: VerifiedComparison[]
}

function boardAfter(fen: string, moves: readonly string[]): BoardState | null {
  const parsed = parseFen(fen)
  if (!parsed.valid) return null
  let board = parsed.board
  for (const move of moves) {
    const applied = applyUciMove(board, move)
    if (!applied.valid) return null
    board = applied.board
  }
  return board
}

function displayLine(fen: string, moves: readonly string[]): string[] {
  return moves.flatMap((move, index) => {
    const board = boardAfter(fen, moves.slice(0, index))
    const display = board ? formatChineseMove(board, move) : null
    return display ? [display] : []
  })
}

function opponentOf(side: PieceColor): PieceColor {
  return side === 'red' ? 'black' : 'red'
}

function capturedBy(board: BoardState, move: string): PieceRef | null {
  const { toRow, toCol } = parseUciMove(move)!
  const target = board.grid[toRow][toCol]
  return target ? { side: target.color, piece: target.type, file: fileNumber(target.color, toCol) } : null
}

/**
 * 這一手具體做到什麼；做不到任何站得住的事就回 null。
 * proven：引擎分數已證實走這一手確實得利（例如棄子換攻勢），這時吃子不再要求同格交換划算。
 */
function reasonMove(board: BoardState, move: string, proven: boolean): ReasonMove | null {
  const display = formatChineseMove(board, move)
  const applied = applyUciMove(board, move)
  if (!display || !applied.valid) return null
  const side = board.sideToMove
  const shape = newShape(board.grid, applied.board.grid, side)
  const done = (effect: MoveEffect): ReasonMove => ({ side, move: display, effect, ...(shape ? { shape } : {}) })
  const net = exchangeNet(board.grid, move)
  const target = capturedBy(board, move)
  if (target) {
    if (net >= MIN_MATERIAL_GAIN || (proven && net < 0)) return done({ kind: 'captures', target })
    return net >= 0 ? done({ kind: 'trades', target }) : null
  }
  if (net < 0) return null
  const { toRow, toCol } = parseUciMove(move)!
  const after = applied.board.grid
  const canBeTaken = movesInto(after, opponentOf(side), toRow, toCol).some(
    (answer) => exchangeNet(after, answer) >= 0
  )
  if (canBeTaken) return null
  if (isKingInCheck(after, opponentOf(side))) return done({ kind: 'checks' })
  const attack = newAttack(board.grid, move)
  if (!attack) return null
  return done({
    kind: 'attacks',
    target: { side: opponentOf(side), piece: attack.piece, file: fileNumber(opponentOf(side), attack.col) }
  })
}

function evaluationOf(line: ProbedLine | undefined): number | null {
  return typeof line?.evaluation === 'number' && Number.isFinite(line.evaluation) ? line.evaluation : null
}

/** 首選之後對手照走同一手，效果是不是還在（吃到／捉到同一種子，或照樣將軍）。 */
function sameEffectAfter(
  fen: string,
  bestMove: string,
  threatMove: string,
  described: ReasonMove | null
): boolean {
  const board = boardAfter(fen, [bestMove])
  const again = board ? reasonMove(board, threatMove, true) : null
  if (!described || !again || again.effect.kind !== described.effect.kind) return false
  if (again.effect.kind === 'checks' || described.effect.kind === 'checks') return true
  return (
    again.effect.target.piece === described.effect.target.piece &&
    again.effect.target.file === described.effect.target.file
  )
}

/** 引擎接的下一手是吃子或將軍（有具體反擊，不是等著）。 */
function forcingReply(line: ProbedLine | undefined): ReasonMove | null {
  const move = continuationOf(line)
  const board = line ? boardAfter(line.startFen, line.moves.slice(0, line.prefixLength)) : null
  if (!move || !board) return null
  const applied = applyUciMove(board, move)
  if (!applied.valid) return null
  const target = capturedBy(board, move)
  const display = formatChineseMove(board, move)
  if (!display) return null
  if (target) return { side: board.sideToMove, move: display, effect: { kind: 'captures', target } }
  return isKingInCheck(applied.board.grid, opponentOf(board.sideToMove))
    ? { side: board.sideToMove, move: display, effect: { kind: 'checks' } }
    : null
}

/**
 * side 在這條線上的子力淨變化（只在內部判斷用，不寫進事實表）。
 * 兵一律算 1：剛過河的兵被吃回時若算 2，會把「兵換兵」誤判成得子。
 */
function materialSwing(fen: string, moves: readonly string[], side: PieceColor): number {
  let swing = 0
  for (let index = 0; index < moves.length; index++) {
    const board = boardAfter(fen, moves.slice(0, index))
    const { toRow, toCol } = parseUciMove(moves[index])!
    const target = board?.grid[toRow][toCol]
    if (board && target) swing += (board.sideToMove === side ? 1 : -1) * PIECE_VALUE[target.type]
  }
  return swing
}

/** 這一手只是把對方剛在同一格吃掉的子換回來（吃回的子不比剛被吃的大）：是互換，不是誰得子。 */
function takesBackEqual(fen: string, moves: readonly string[], index: number): boolean {
  if (index === 0) return false
  const previous = parseUciMove(moves[index - 1])!
  const here = parseUciMove(moves[index])!
  if (previous.toRow !== here.toRow || previous.toCol !== here.toCol) return false
  const lost = boardAfter(fen, moves.slice(0, index - 1))?.grid[previous.toRow][previous.toCol]
  const taken = boardAfter(fen, moves.slice(0, index))?.grid[here.toRow][here.toCol]
  return Boolean(lost && taken && PIECE_VALUE[lost.type] >= PIECE_VALUE[taken.type])
}

/** 這一手是吃子或將軍，對手必須回應。 */
function isForcing(board: BoardState, move: string): boolean {
  if (capturedBy(board, move)) return true
  const applied = applyUciMove(board, move)
  return applied.valid && isKingInCheck(applied.board.grid, opponentOf(board.sideToMove))
}

/**
 * 首選直接得子，或之後一定得子，而且到引擎續著結束都沒有還回去。
 * 「一定」是指前面每一手都是吃子或將軍，或者首選就是威脅要吃它（對手不理會時引擎也這樣吃）而對手擋不住；
 * 只是續著裡幾手之後剛好吃到、中間對手另有選擇的，不算首選的功勞。
 */
function winningCapture(
  fen: string,
  line: ProbedLine | undefined,
  side: PieceColor,
  threatened: string | undefined
): BestMoveReason | null {
  if (!line || materialSwing(line.startFen, line.moves, side) < MIN_MATERIAL_GAIN) return null
  let forced = true
  for (let index = 0; index < Math.min(line.moves.length, CAUSE_WINDOW_PLIES - 1); index += 2) {
    const earlier = index >= 2 ? boardAfter(line.startFen, line.moves.slice(0, index - 2)) : null
    if (earlier) forced &&= isForcing(earlier, line.moves[index - 2])
    if (!forced && !(index === 2 && line.moves[2] === threatened)) continue
    const board = boardAfter(line.startFen, line.moves.slice(0, index))
    const target = board ? capturedBy(board, line.moves[index]) : null
    if (!board || !target || exchangeNet(board.grid, line.moves[index]) < MIN_MATERIAL_GAIN) continue
    if (takesBackEqual(line.startFen, line.moves, index)) continue
    // 後面才吃到、但其實現在就能直接吃同一個子的，不是首選的功勞。
    const now = boardAfter(fen, [])
    if (index > 0 && now) {
      const here = parseUciMove(line.moves[index])!
      const same = now.grid[here.toRow][here.toCol]
      const already =
        same?.color === target.side &&
        same.type === target.piece &&
        movesInto(now.grid, side, here.toRow, here.toCol).some((move) => exchangeNet(now.grid, move) > 0)
      if (already) return null
    }
    return { kind: 'wins_material', line: displayLine(line.startFen, line.moves.slice(0, index + 1)), target }
  }
  return null
}

/** 實戰之後對手的得子，接在首選後面就做不到。 */
function costOf(
  fen: string,
  bestMove: string,
  after: ProbedLine | undefined
): Extract<ComparedMoveCost, { kind: 'loses_material' }> | null {
  if (!after) return null
  const moves = after.moves.slice(0, CAUSE_WINDOW_PLIES)
  for (let index = 1; index < moves.length; index += 2) {
    const board = boardAfter(fen, moves.slice(0, index))
    if (!board) return null
    const target = capturedBy(board, moves[index])
    const net = target ? exchangeNet(board.grid, moves[index]) : -1
    if (!target || net < 0 || takesBackEqual(fen, moves, index)) continue
    const transplanted = [bestMove, ...moves.slice(1, index)]
    if (legalPrefix(fen, [...transplanted, moves[index]]).length === index + 1) {
      const other = boardAfter(fen, transplanted)!
      if (capturedBy(other, moves[index]) && exchangeNet(other.grid, moves[index]) >= net) continue
    }
    const last = reasonMove(board, moves[index], true)
    if (!last) continue
    return { kind: 'loses_material', line: displayLine(fen, moves.slice(0, index + 1)), last }
  }
  return null
}

/** 首選走到的格子正好擋在 move 的路上（直線中間，或馬腳、象眼）時，回傳被擋住的子。 */
function blockedBy(board: BoardState, bestMove: string, move: string): PieceRef | null {
  const { toRow, toCol } = parseUciMove(bestMove)!
  const path = parseUciMove(move)!
  const piece = board.grid[path.fromRow][path.fromCol]
  if (!piece) return null
  const rows = path.toRow - path.fromRow
  const cols = path.toCol - path.fromCol
  const straight = rows === 0 || cols === 0
  const between = (value: number, from: number, to: number): boolean =>
    value > Math.min(from, to) && value < Math.max(from, to)
  const blocks = straight
    ? (rows === 0 ? toRow === path.fromRow : between(toRow, path.fromRow, path.toRow)) &&
      (cols === 0 ? toCol === path.fromCol : between(toCol, path.fromCol, path.toCol))
    : toRow === path.fromRow + Math.trunc(rows / 2) && toCol === path.fromCol + Math.trunc(cols / 2)
  return blocks ? { side: piece.color, piece: piece.type, file: fileNumber(piece.color, path.fromCol) } : null
}

/** 這一手只是去躲或補被捉的子：不是反過來吃子或將軍，而且走完那個子就不再被划算地吃掉。 */
function savesPiece(board: BoardState, move: string, attack: { row: number; col: number }): boolean {
  const applied = applyUciMove(board, move)
  if (!applied.valid || capturedBy(board, move)) return false
  const { grid } = applied.board
  const mine = board.sideToMove
  if (isKingInCheck(grid, opponentOf(mine))) return false
  return (
    grid[attack.row][attack.col]?.color !== mine ||
    movesInto(grid, opponentOf(mine), attack.row, attack.col).every(
      (capture) => exchangeNet(grid, capture) < 0
    )
  )
}

/**
 * 沒有丟子、但丟了先手：對手的應著捉到一個子；同一應著接在首選後面捉不到，
 * 而且引擎也認為那樣對己方好得多。
 */
function tempoCostOf(
  fen: string,
  bestMove: string,
  item: ReasonProbes['compared'][number]
): Extract<ComparedMoveCost, { kind: 'loses_tempo' }> | null {
  const [move, reply, answer] = item.after?.moves ?? []
  const value = evaluationOf(item.after)
  const instead = evaluationOf(item.replyAfterBest)
  if (!move || !reply || value === null || instead === null) return null
  if (instead - value < MIN_REASON_PAWNS) return null

  const before = boardAfter(fen, [move])
  const attacked = boardAfter(fen, [move, reply])
  const other = boardAfter(fen, [bestMove])
  const otherAfter = boardAfter(fen, [bestMove, reply])
  if (!before || !attacked || !other || !otherAfter) return null
  const attack = newAttack(before.grid, reply)
  if (!attack || newAttack(other.grid, reply)?.piece === attack.piece) return null
  const mine = attacked.sideToMove
  const [moveText, replyText] = displayLine(fen, [move, reply])
  if (!moveText || !replyText) return null
  const captured = capturedBy(before, reply)
  const next = continuationOf(item.replyAfterBest)
  const chance = next ? reasonMove(otherAfter, next, false) : null
  return {
    kind: 'loses_tempo',
    move: moveText,
    reply: {
      side: before.sideToMove,
      move: replyText,
      effect: {
        kind: 'attacks',
        target: { side: mine, piece: attack.piece, file: fileNumber(mine, attack.col) }
      }
    },
    ...(captured ? { captured } : {}),
    ...(answer && savesPiece(attacked, answer, attack) ? { answer: formatChineseMove(attacked, answer)! } : {}),
    ...(chance ? { instead: chance } : {})
  }
}

/** 引擎續著真的走到將死／困斃時列出整串，否則不列（殺棋還在後面，只列一半看不出結果）。 */
function matingLine(fen: string, line: ProbedLine): string[] {
  const end = boardAfter(fen, line.moves)
  return end && !hasAnyLegalMove(end.grid, end.sideToMove) ? displayLine(fen, line.moves) : []
}

/** 殺棋分數（殺棋距離最多佔 100，見 convertMateScore）。 */
export function isWinningMate(evaluation: number | null): boolean {
  return evaluation !== null && evaluation >= MATE_SCORE - 200
}

export function isLosingMate(evaluation: number | null): boolean {
  return evaluation !== null && evaluation <= -(MATE_SCORE - 200)
}

/**
 * knownGaps：分析時已經算好的「首選 − 該著法」差距（§2.13 的錯誤等級就用它），有就以它為準，
 * 避免畫面說是緩手、解說卻說一樣好。
 */
export function verifyReasons(
  target: { positionFen: string; bestMove: string },
  probes: ReasonProbes,
  knownGaps: ReadonlyMap<string, number> = new Map()
): VerifiedReasons {
  const root = boardAfter(target.positionFen, [])
  const best = evaluationOf(probes.best)
  if (!root) return { reasons: [], compared: [] }
  const side = root.sideToMove
  const ranked: Array<{ weight: number; reason: BestMoveReason }> = []

  // 首選直接殺棋或得子時，這就是理由。此時「不走首選」的評分本來就少了這個子，
  // 分不出是漏吃子還是對手的威脅造成的，所以不再列威脅與後續。
  const decisive: BestMoveReason | null =
    isWinningMate(best) && probes.best
      ? { kind: 'mates', line: matingLine(target.positionFen, probes.best) }
      : winningCapture(target.positionFen, probes.best, side, continuationOf(probes.followUp))

  // 化解威脅：不走首選時對手得利、走了首選再照走就沒用。
  const threatMove = continuationOf(probes.threat)
  const ignored = evaluationOf(probes.threat)
  let stopped: ReasonMove | null = null
  let prevented: string | null = null
  if (!decisive && probes.threat && threatMove && best !== null && ignored !== null) {
    const board = boardAfter(probes.threat.startFen, [])
    const cost = best - ignored
    const described = board && cost >= MIN_REASON_PAWNS ? reasonMove(board, threatMove, true) : null
    // 首選之後這個威脅已經走不出來（被吃掉、被擋住），或走了也不再得利。
    const stillLegal = legalPrefix(target.positionFen, [target.bestMove, threatMove]).length === 2
    const afterwards = evaluationOf(probes.threatAfterBest)
    const answer = stillLegal ? forcingReply(probes.threatAfterBest) : null
    // 評分回到正常只是必要條件：還走得出來的威脅，要有具體的反擊，或走出來已經打不到原來的目標。
    const answered =
      !stillLegal ||
      (afterwards !== null &&
        afterwards >= best - MIN_REASON_PAWNS &&
        (answer !== null || !sameEffectAfter(target.positionFen, target.bestMove, threatMove, described)))
    if (described && answered) {
      stopped = described
      ranked.push({
        weight: cost,
        reason: { kind: 'stops_threat', threat: described, ...(answer ? { answer } : {}) }
      })
    } else if (board && cost >= MIN_REASON_PAWNS && !stillLegal) {
      prevented = formatChineseMove(board, threatMove)
      const blocked = blockedBy(board, target.bestMove, threatMove)
      if (prevented) {
        ranked.push({
          weight: cost,
          reason: {
            kind: 'prevents_move',
            side: board.sideToMove,
            move: prevented,
            ...(blocked ? { blocked } : {})
          }
        })
      }
    }
  }

  // 準備後續：首選之後才划算；現在直接走會被吃子或將軍反擊。
  const nextMove = continuationOf(probes.followUp)
  const extra = evaluationOf(probes.followUp)
  if (
    !decisive &&
    probes.followUp &&
    nextMove &&
    best !== null &&
    extra !== null &&
    extra - best >= MIN_REASON_PAWNS
  ) {
    const board = boardAfter(probes.followUp.startFen, [])
    const described = board ? reasonMove(board, nextMove, true) : null
    const legalNow = legalPrefix(target.positionFen, [nextMove]).length === 1
    const now = evaluationOf(probes.followUpNow)
    const refutation = now !== null && now <= best - MIN_REASON_PAWNS ? forcingReply(probes.followUpNow) : null
    if (described && (!legalNow || refutation)) {
      ranked.push({
        weight: extra - best,
        reason: { kind: 'prepares', next: described, ...(refutation ? { tooEarly: refutation } : {}) }
      })
    }
  }

  // 守子換個方向走：引擎的應對真的用到那個將軍，而且評分變差，才算是選這個方向的原因。
  const siblings = probes.siblings
    .map((item) => ({ item, drop: (best ?? NaN) - (evaluationOf(item.after) ?? NaN) }))
    .filter(
      ({ item, drop }) =>
        drop >= MIN_REASON_PAWNS && item.after?.moves.slice(1, CAUSE_WINDOW_PLIES).includes(item.check)
    )
    .sort((left, right) => right.drop - left.drop)
  if (!decisive && siblings[0]) {
    const { item, drop } = siblings[0]
    const [other, check] = displayLine(target.positionFen, [item.move, item.check])
    if (other && check) ranked.push({ weight: drop, reason: { kind: 'avoids_check', other, check } })
  }

  const compared = probes.compared.map((item): VerifiedComparison => {
    const value = evaluationOf(item.after)
    const gap = knownGaps.get(item.move) ?? (best !== null && value !== null ? best - value : null)
    // 兩步都能殺棋（或都會被殺）時，殺棋距離相減沒有意義，結果一樣。
    const sameMate =
      (isWinningMate(best) && isWinningMate(value)) || (isLosingMate(best) && isLosingMate(value))
    const equal = sameMate || (gap !== null && gap < EQUAL_MOVE_PAWNS)
    const costs: ComparedMoveCost[] = []
    if (!equal && gap !== null) {
      if (isLosingMate(value) && item.after) {
        costs.push({ kind: 'gets_mated', line: matingLine(target.positionFen, item.after) })
      } else {
        const loses =
          costOf(target.positionFen, target.bestMove, item.after) ??
          tempoCostOf(target.positionFen, target.bestMove, item)
        if (loses) costs.push(loses)
      }
      const withThreat = evaluationOf(item.withThreat)
      if (
        stopped &&
        // 上面的代價已經講了同一手吃子，不重複。
        !costs.some((cost) => cost.kind === 'loses_material' && cost.last.move === stopped?.move) &&
        best !== null &&
        continuationOf(item.after) === threatMove &&
        gap >= MIN_REASON_PAWNS &&
        withThreat !== null &&
        withThreat <= best - MIN_REASON_PAWNS
      ) {
        costs.push({ kind: 'ignores_threat', threat: stopped })
      }
      if (prevented && gap >= MIN_REASON_PAWNS && continuationOf(item.after) === threatMove) {
        costs.push({ kind: 'allows_move', move: prevented })
      }
    }
    return { uci: item.move, gap: gap === null ? null : Math.round(gap * 100) / 100, equal, costs }
  })

  return {
    reasons: decisive
      ? [decisive]
      : ranked.sort((left, right) => right.weight - left.weight).map((item) => item.reason),
    compared
  }
}
