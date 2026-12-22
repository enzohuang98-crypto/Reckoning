/**
 * 引擎重點摘要（非 AI 生成）。
 *
 * AI 回答兩次都沒通過客觀檢查、或模型無法回應時的退路：完全由事實表產生，
 * 明確標示「非 AI 生成」與原因，讓棋手仍拿到可用的引擎結論，而不是空白畫面。
 * 內容和給 AI 的一樣：已確認的理由、和首選比較，以及之後的走法。
 */

import type { ExplanationLanguage } from '../../types/AIExplanationTypes'
import {
  comparedVerdict,
  costText,
  outlookText,
  reasonText,
  type ExplanationFacts,
  type LineFacts
} from '../analysis/ExplanationFacts'

export const ENGINE_SUMMARY_MARKER: Record<ExplanationLanguage, string> = {
  'zh-TW': '引擎重點摘要（非 AI 生成）',
  'zh-CN': '引擎重点摘要（非 AI 生成）',
  en: 'Engine summary (not AI-generated)'
}

interface SummaryLabels {
  heading: (reason: string) => string
  best: (move: string) => string
  userIsBest: string
  noReason: string
  after: (move: string) => string
  closing: string
}

const SUMMARY_LABELS: Record<ExplanationLanguage, SummaryLabels> = {
  'zh-TW': {
    heading: (reason) => `⚠ AI 解說這次沒有通過檢查（原因：${reason}）。以下是${ENGINE_SUMMARY_MARKER['zh-TW']}：`,
    best: (move) => `引擎首選：${move}。`,
    userIsBest: '你走的就是引擎首選。',
    noReason: '沒有查到明確的戰術理由（吃子、將軍或化解威脅）。',
    after: (move) => `${move} 之後：`,
    closing: '可以按「重試 AI」再試一次，或到設定更換模型。'
  },
  'zh-CN': {
    heading: (reason) => `⚠ AI 解说这次没有通过检查（原因：${reason}）。以下是${ENGINE_SUMMARY_MARKER['zh-CN']}：`,
    best: (move) => `引擎首选：${move}。`,
    userIsBest: '你走的就是引擎首选。',
    noReason: '没有查到明确的战术理由（吃子、将军或化解威胁）。',
    after: (move) => `${move} 之后：`,
    closing: '可以按“重试 AI”再试一次，或到设定更换模型。'
  },
  en: {
    heading: (reason) =>
      `⚠ The AI explanation did not pass the checks this time (reason: ${reason}). Below is the engine summary (not AI-generated):`,
    best: (move) => `Engine best move: ${move}.`,
    userIsBest: "Your move is the engine's best move.",
    noReason: 'No concrete tactical reason was found (capture, check or stopping a threat).',
    after: (move) => `After ${move}: `,
    closing: 'You can press "Retry AI" or choose another model in Settings.'
  }
}

function movesOf(line: LineFacts): string {
  return line.plies.map((ply) => ply.move).join(' ')
}

export function buildEngineSummary(
  facts: ExplanationFacts,
  reason: string,
  language: ExplanationLanguage = 'zh-TW'
): string {
  const labels = SUMMARY_LABELS[language]
  const colon = language === 'en' ? ': ' : '：'
  const outlook = outlookText(facts, language)
  const items = [
    ...(outlook ? [outlook] : []),
    labels.best(facts.bestMove.move),
    ...(facts.userIsBest ? [labels.userIsBest] : []),
    ...facts.reasons.map((item) => reasonText(item, facts, language)),
    ...(facts.reasonsChecked && facts.reasons.length === 0 ? [labels.noReason] : []),
    ...facts.compared.flatMap((item) => [
      `${item.move}${colon}${comparedVerdict(item, language)}`,
      ...item.costs.map((cost) => `${item.move}${colon}${costText(cost, facts, language)}`)
    ]),
    `${labels.after(facts.bestMove.move)}${movesOf(facts.bestLine)}`,
    ...facts.compared.map((item) => `${labels.after(item.move)}${movesOf(item.line)}`)
  ]
  return [labels.heading(reason), ...items.map((item) => `${language === 'en' ? '•' : '‧'} ${item}`), labels.closing].join('\n')
}
