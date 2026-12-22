/** 給 AnswerCheck／AnswerTidy 用的事實表查詢：哪些著法存在、哪些是唯一合法著法、哪些吃子／將軍。 */

import type { BestMoveReason, ComparedMoveCost, ReasonMove } from '../verifiedReasons'
import type { ExplanationFacts, LineFacts } from './types'

interface MoveEvents {
  captures: boolean
  checks: boolean
}

function allLines(facts: ExplanationFacts): LineFacts[] {
  return [facts.bestLine, ...facts.compared.map((item) => item.line)]
}

function reasonMoves(reason: BestMoveReason): ReasonMove[] {
  switch (reason.kind) {
    case 'stops_threat':
      return [reason.threat, ...(reason.answer ? [reason.answer] : [])]
    case 'prepares':
      return [reason.next, ...(reason.tooEarly ? [reason.tooEarly] : [])]
    default:
      return []
  }
}

function costMoves(cost: ComparedMoveCost): ReasonMove[] {
  switch (cost.kind) {
    case 'loses_material':
      return [cost.last]
    case 'ignores_threat':
      return [cost.threat]
    case 'loses_tempo':
      return [cost.reply, ...(cost.instead ? [cost.instead] : [])]
    default:
      return []
  }
}

/** 理由與代價裡提到的著法，以及它們是否吃子／將軍。 */
function verifiedMoves(facts: ExplanationFacts): Array<{ move: string } & MoveEvents> {
  const described = [
    ...facts.reasons.flatMap(reasonMoves),
    ...facts.compared.flatMap((item) => item.costs.flatMap(costMoves))
  ].map((item) => ({
    move: item.move,
    // 「接著要吃」的威脅也算：「防止卒5平6 吃相」是棋手的正常說法，而且目標已經驗證過。
    captures: item.effect.kind !== 'checks',
    checks: item.effect.kind === 'checks'
  }))
  const plain = [
    ...facts.reasons.flatMap((reason) =>
      reason.kind === 'mates' || reason.kind === 'wins_material' ? reason.line : []
    ),
    ...facts.reasons.flatMap((reason) => (reason.kind === 'prevents_move' ? [reason.move] : [])),
    ...facts.compared.flatMap((item) =>
      item.costs.flatMap((cost) =>
        cost.kind === 'allows_move' ? [cost.move] : cost.kind === 'loses_tempo' ? [cost.move, ...(cost.answer ? [cost.answer] : [])] : 'line' in cost ? cost.line : []
      )
    )
  ].map((move) => ({ move, captures: false, checks: false }))
  const wins = facts.reasons.flatMap((reason) =>
    reason.kind === 'wins_material' ? [{ move: reason.line.at(-1)!, captures: true, checks: false }] : []
  )
  const checks = facts.reasons.flatMap((reason) =>
    reason.kind === 'avoids_check'
      ? [
          { move: reason.other, captures: false, checks: false },
          { move: reason.check, captures: false, checks: true }
        ]
      : []
  )
  return [...described, ...plain, ...wins, ...checks]
}

/** 事實表中所有可被回答引用的著法（顯示記譜）。 */
export function factMoveSet(facts: ExplanationFacts): Set<string> {
  const moves = new Set<string>([facts.bestMove.move])
  if (facts.userMove) moves.add(facts.userMove.move)
  for (const line of allLines(facts)) for (const ply of line.plies) moves.add(ply.move)
  for (const item of facts.compared) moves.add(item.move)
  for (const item of facts.alternatives) moves.add(item.move)
  for (const item of verifiedMoves(facts)) moves.add(item.move)
  return moves
}

/** 事實表中標為「唯一合法著法」的著法（顯示記譜）。 */
export function factOnlyLegalMoves(facts: ExplanationFacts): Set<string> {
  const moves = new Set<string>()
  for (const line of allLines(facts)) {
    for (const ply of line.plies) if (ply.onlyLegalMove) moves.add(ply.move)
  }
  return moves
}

/** 著法是否在事實表的某處吃子／將軍（任何一處都算）。 */
export function factMoveEvents(facts: ExplanationFacts): Map<string, MoveEvents> {
  const events = new Map<string, MoveEvents>()
  const add = (move: string, captures: boolean, checks: boolean): void => {
    const current = events.get(move) ?? { captures: false, checks: false }
    events.set(move, { captures: current.captures || captures, checks: current.checks || checks })
  }
  for (const line of allLines(facts)) {
    for (const ply of line.plies) add(ply.move, ply.captured !== null, ply.givesCheck)
  }
  for (const item of verifiedMoves(facts)) add(item.move, item.captures, item.checks)
  return events
}
