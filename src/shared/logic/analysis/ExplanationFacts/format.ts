/**
 * 把事實表排成給模型看的文字（formatFactsForPrompt），並提供「引擎重點摘要」共用的句子。
 * 只負責排版；所有字串來自 labels.ts。
 */

import type { ExplanationLanguage } from '../../../types/AIExplanationTypes'
import type { PieceColor, PieceType } from '../../../types/BoardState'
import { fileNumeral } from '../../board/ChineseNotation'
import type { BestMoveReason, ComparedMoveCost, PieceRef, ReasonMove } from '../verifiedReasons'
import { INVENTORY_ORDER, opponent } from './common'
import { LABELS, type FactLabels } from './labels'
import {
  MAX_FACTS_PROMPT_CHARS,
  type ComparedMoveFact,
  type ExplanationFacts,
  type LineFacts,
  type PlyFact
} from './types'

/** 帶「路」的子名：紅方用中文數字、黑方用阿拉伯數字（英文一律用數字）。 */
function pieceName(ref: PieceRef, labels: FactLabels, language: ExplanationLanguage): string {
  const numeral =
    language === 'en'
      ? String(ref.file)
      : fileNumeral(ref.side, ref.side === 'red' ? 9 - ref.file : ref.file - 1)
  // 九宮裡的將帥只有一個，不需要標路；兵卒在第 5 路時叫中兵／中卒。
  return labels.located(
    labels.side[ref.side],
    numeral,
    labels.piece[ref.side][ref.piece],
    ref.piece === 'pawn' && ref.file === 5
  )
}

/** 「卒5平6，接著要吃紅三路相」：一步棋加上它做到的事。 */
export function reasonMoveText(item: ReasonMove, language: ExplanationLanguage): string {
  const labels = LABELS[language]
  const text =
    item.effect.kind === 'checks'
      ? labels.effect.checks(item.move)
      : labels.effect[item.effect.kind](item.move, pieceName(item.effect.target, labels, language))
  return item.shape ? `${text}${labels.effect.shape(labels.shape[item.shape])}` : text
}

function sentences(parts: string[], language: ExplanationLanguage): string {
  return parts.join(language === 'en' ? ' ' : '')
}

export function reasonText(
  reason: BestMoveReason,
  facts: ExplanationFacts,
  language: ExplanationLanguage
): string {
  const labels = LABELS[language]
  const best = facts.bestMove.move
  const side = labels.side[facts.sideToMove]
  const other = labels.side[opponent(facts.sideToMove)]
  switch (reason.kind) {
    case 'mates':
      return labels.mates(reason.line.join(' '))
    case 'wins_material':
      return labels.winsMaterial(reason.line.join(' '), pieceName(reason.target, labels, language))
    case 'stops_threat':
      return sentences(
        [
          labels.stopsThreat(side, other, reasonMoveText(reason.threat, language)),
          reason.answer
            ? labels.threatAnswer(best, reason.threat.move, reasonMoveText(reason.answer, language))
            : labels.threatGone(best)
        ],
        language
      )
    case 'prevents_move':
      return labels.preventsMove(
        best,
        labels.side[reason.side],
        reason.move,
        reason.blocked && pieceName(reason.blocked, labels, language)
      )
    case 'prepares':
      return sentences(
        [
          labels.prepares(best, reasonMoveText(reason.next, language)),
          reason.tooEarly
            ? labels.tooEarly(reason.next.move, reasonMoveText(reason.tooEarly, language))
            : labels.notYetLegal(reason.next.move)
        ],
        language
      )
    case 'avoids_check':
      return labels.avoidsCheck(best, reason.other, reason.check)
  }
}

export function costText(
  cost: ComparedMoveCost,
  facts: ExplanationFacts,
  language: ExplanationLanguage
): string {
  const labels = LABELS[language]
  switch (cost.kind) {
    case 'loses_material':
      return labels.losesMaterial(
        cost.line.slice(0, -1).join(' '),
        reasonMoveText(cost.last, language),
        facts.bestMove.move
      )
    case 'loses_tempo':
      return labels.losesTempo({
        move: cost.move,
        reply: cost.reply.move,
        ...(cost.captured ? { captured: pieceName(cost.captured, labels, language) } : {}),
        target:
          cost.reply.effect.kind === 'checks' ? '' : pieceName(cost.reply.effect.target, labels, language),
        ...(cost.answer ? { answer: cost.answer } : {}),
        best: facts.bestMove.move,
        ...(cost.instead ? { instead: reasonMoveText(cost.instead, language) } : {})
      })
    case 'gets_mated':
      return labels.getsMated(cost.line.join(' '))
    case 'ignores_threat':
      return labels.ignoresThreat(reasonMoveText(cost.threat, language))
    case 'allows_move':
      return labels.allowsMove(cost.move)
  }
}

/** 一步比較著法的結論：一樣好、差多少，或殘局庫結果變了。 */
export function comparedVerdict(item: ComparedMoveFact, language: ExplanationLanguage): string {
  const labels = LABELS[language]
  if (item.tablebase) return item.equal ? labels.equalMove : labels.tablebaseChanges[item.tablebase]
  if (item.equal) return labels.equalMove
  return item.level && item.level !== 'unknown' ? labels.worse(labels.level[item.level]) : labels.gapUnknown
}

export function outlookText(facts: ExplanationFacts, language: ExplanationLanguage): string | null {
  const { outlook } = facts
  if (!outlook) return null
  const labels = LABELS[language].outlook
  const side = outlook.favours ? LABELS[language].side[outlook.favours] : ''
  switch (outlook.level) {
    case 'even':
      return labels.even
    case 'tablebase_draw':
      return labels.tablebaseDraw
    case 'tablebase_win':
      return labels.tablebaseWin(side, outlook.rounds ?? 0)
    default:
      return labels[outlook.level](side)
  }
}

function plyText(ply: PlyFact, labels: FactLabels, language: ExplanationLanguage): string {
  const notes = [
    ...(ply.onlyLegalMove ? [labels.onlyLegalMove] : []),
    ...ply.descriptors.map((descriptor) => labels.descriptor[descriptor](labels.piece[ply.side][ply.piece])),
    ...(ply.captured && ply.capturedFile !== null
      ? [
          labels.capture(
            pieceName(
              { side: opponent(ply.side), piece: ply.captured, file: ply.capturedFile },
              labels,
              language
            )
          )
        ]
      : []),
    ...(ply.givesCheck ? [labels.check] : []),
    ...(ply.shape ? [labels.shape[ply.shape]] : [])
  ]
  const note = notes.join(labels.listSeparator)
  return `${ply.ply}. ${labels.side[ply.side]} ${ply.move}${note ? (language === 'en' ? ` (${note})` : `（${note}）`) : ''}`
}

/** 一條線排成一行：「1. 紅 炮二平五（炮進入中路） 2. 黑 馬8進7（跳馬出動）」。 */
export function lineText(line: LineFacts, language: ExplanationLanguage): string {
  const labels = LABELS[language]
  const last = line.plies.at(-1)
  const loser = last ? labels.side[opponent(last.side)] : ''
  const ending =
    line.endsWith === 'checkmate' ? labels.checkmate(loser) : line.endsWith === 'stalemate' ? labels.stalemate(loser) : ''
  return [...line.plies.map((ply) => plyText(ply, labels, language)), ...(ending ? [ending] : [])].join('　')
}

function inventoryText(
  inventory: Record<PieceColor, PieceType[]>,
  labels: FactLabels,
  language: ExplanationLanguage
): string {
  const sides = (['red', 'black'] as const).map((side) => {
    // 同種子合併成「兵×3」。
    const names = INVENTORY_ORDER.flatMap((piece) => {
      const count = inventory[side].filter((item) => item === piece).length
      return count === 0 ? [] : [`${labels.piece[side][piece]}${count > 1 ? `×${count}` : ''}`]
    })
    return labels.inventorySide(labels.side[side], names.length > 0 ? names.join(labels.listSeparator) : labels.inventoryEmpty)
  })
  return labels.inventory(sides.join(language === 'en' ? '; ' : '；'))
}

/** 給模型看的事實表文字。 */
export function formatFactsForPrompt(
  facts: ExplanationFacts,
  language: ExplanationLanguage = 'zh-TW'
): string {
  const labels = LABELS[language]
  const colon = language === 'en' ? ': ' : '：'
  const side = labels.side[facts.sideToMove]
  const outlook = outlookText(facts, language)
  const out: string[] = [
    labels.toMove(side),
    ...(facts.inCheck ? [labels.inCheck(side)] : []),
    ...(facts.inventory ? [inventoryText(facts.inventory, labels, language)] : []),
    ...(outlook ? [outlook] : []),
    labels.bestMove(facts.bestMove.move),
    ...(facts.userIsBest ? [labels.userIsBest] : [])
  ]
  if (facts.reasons.length > 0) {
    out.push(labels.reasonsHeading)
    facts.reasons.forEach((reason, index) => out.push(`${index + 1}. ${reasonText(reason, facts, language)}`))
  } else {
    out.push(facts.reasonsChecked ? labels.noReasons : labels.reasonsUnchecked)
  }
  if (facts.compared.length > 0) {
    out.push(labels.comparedHeading)
    for (const item of facts.compared) {
      out.push(`- ${labels.compared(item.move, item.isUserMove, comparedVerdict(item, language))}`)
      for (const cost of item.costs) out.push(`  - ${costText(cost, facts, language)}`)
      if (!item.equal && item.costs.length === 0 && facts.reasonsChecked && !item.tablebase) {
        out.push(`  - ${facts.reasons.length > 0 ? labels.noCost : labels.noDifference}`)
      }
    }
  }
  if (facts.alternatives.length > 0) {
    out.push(labels.alternatives(facts.alternatives.map((item) => item.move).join(labels.listSeparator)))
  }
  const lines = [
    { move: facts.bestMove.move, line: facts.bestLine },
    ...facts.compared.map((item) => ({ move: item.move, line: item.line }))
  ].filter((item) => item.line.plies.length > 0)
  if (lines.length > 0) {
    out.push(labels.linesHeading)
    for (const { move, line } of lines) out.push(`- ${labels.lineAfter(move)}${colon}${lineText(line, language)}`)
  }
  // 超過上限時先捨去最後面的「之後的走法」，理由與比較一定留著。
  while (out.join('\n').length > MAX_FACTS_PROMPT_CHARS && lines.length > 0) {
    out.pop()
    lines.pop()
    if (lines.length === 0) out.pop()
  }
  return out.join('\n')
}
