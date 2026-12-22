import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { buildPromptV2, recentHistory } from '../../../src/main/ai/explain/promptV2'
import {
  buildExplanationFacts,
  formatFactsForPrompt
} from '../../../src/shared/logic/analysis/ExplanationFacts'
import type { ExplanationLanguage } from '../../../src/shared/types/AIExplanationTypes'
import { openingAnalysis, openingComparison } from '../../support/explainFixtures'

const SNAPSHOT = new URL('../../fixtures/explain-v2/prompt-snapshots.json', import.meta.url)

const analysis = openingAnalysis()
const facts = buildExplanationFacts(analysis, openingComparison(analysis))
const outputs: Record<string, { systemPrompt: string; prompt: string }> = {}
for (const language of ['zh-TW', 'zh-CN', 'en'] as ExplanationLanguage[]) {
  const factsText = formatFactsForPrompt(facts, language)
  outputs[`move-${language}`] = buildPromptV2({ mode: 'move', language, userLevel: 'basic', facts, factsText, userMoveReason: '我想先出馬保護中兵' })
  outputs[`position-${language}`] = buildPromptV2({ mode: 'position', language, userLevel: 'intermediate', facts, factsText })
  outputs[`question-${language}`] = buildPromptV2({
    mode: 'question', language, userLevel: 'advanced', facts, factsText,
    question: '為什麼不能先走馬八進七？',
    history: [
      { id: '1', role: 'user', text: '舊問題一', createdAt: 't' },
      { id: '2', role: 'assistant', text: '舊答案一', createdAt: 't' },
      { id: '3', role: 'user', text: '舊問題二', createdAt: 't' },
      { id: '4', role: 'assistant', text: '長'.repeat(500), createdAt: 't' },
      { id: '5', role: 'user', text: '最新問題', createdAt: 't' },
      { id: '6', role: 'assistant', text: '最新答案', createdAt: 't' }
    ]
  })
}

if (process.env.UPDATE_SNAPSHOTS === '1' || !existsSync(SNAPSHOT)) {
  writeFileSync(SNAPSHOT, `${JSON.stringify(outputs, null, 2)}\n`)
  console.log('promptV2 snapshot written')
}
assert.deepEqual(outputs, JSON.parse(readFileSync(SNAPSHOT, 'utf8')), 'prompt v2 snapshot changed; review and run with UPDATE_SNAPSHOTS=1')

const move = outputs['move-zh-TW']
// 老師 2026-11-07 的核心意見：有理由才講，沒有就老實說，不湊數；不用固定段落。
assert.match(move.systemPrompt, /只講事實表裡已確認的理由/)
assert.match(move.systemPrompt, /理由只有一個就只講一個，不要湊數/)
assert.match(move.systemPrompt, /不能當成理由/)
assert.match(move.systemPrompt, /直接說這步沒有明確的戰術理由/)
assert.match(move.systemPrompt, /第一行用粗體一句話直接回答/)
assert.match(move.systemPrompt, /不要加小標題/)
assert.equal(/\*\*結論\*\*|\*\*這步的問題\*\*|對手怎麼利用|下次怎麼想/.test(move.prompt + move.systemPrompt), false)
// 棋手看不懂的內部稱呼、分數與子數都不要。
assert.match(move.systemPrompt, /也不要說「你的線」「首選線」「實戰線」「主線」/)
assert.match(move.systemPrompt, /不要報分數，不要算雙方各吃了幾個子，不要用子力換算/)
assert.match(move.systemPrompt, /「必勝」「必和」時就直接這樣說/)
assert.match(move.systemPrompt, /只有標示「唯一合法著法」的那一步可以說/)
assert.match(move.systemPrompt, /不要夾雜簡體字/)
assert.match(move.prompt, /【棋手自己的想法】我想先出馬保護中兵/)
assert.equal(/JSON|json/.test(move.prompt + move.systemPrompt), false, 'v2 asks for plain text')
assert.equal(/score cp/.test(move.prompt), false, 'raw scores never reach the prompt')
assert.ok(move.prompt.length < 1_500, `prompt stays short: ${move.prompt.length}`)
// 預設就要講實戰差在哪，不用棋手另外問。
assert.match(move.prompt, /【任務】說明 馬八進七 和首選 炮二平五 差在哪：先說走 馬八進七 的代價，再說 炮二平五 做到了什麼/)
// 沒寫想法時不出現「未提供」（模型會照抄成「棋手未提供想法」）。
const noReason = buildPromptV2({ mode: 'move', language: 'zh-TW', userLevel: 'basic', facts, factsText: formatFactsForPrompt(facts) })
assert.equal(/棋手自己的想法|未提供/.test(noReason.prompt), false)
assert.equal(buildPromptV2({ mode: 'move', language: 'en', userLevel: 'basic', facts, factsText: formatFactsForPrompt(facts, 'en') }).prompt.includes("[Player's own idea]"), false)
// 程度真的會改變要求（老師：會下棋的人不必聽「不理會就會被吃」）。
const levels = (['basic', 'intermediate', 'advanced'] as const).map(
  (userLevel) => buildPromptV2({ mode: 'move', language: 'zh-TW', userLevel, facts, factsText: '' }).systemPrompt
)
assert.equal(new Set(levels).size, 3)
assert.match(levels[0], /學生剛學棋/)
assert.match(levels[1], /不必解釋「不理會就會被吃」/)
assert.match(outputs['move-zh-CN'].systemPrompt, /用简体中文回答/)
assert.match(outputs['move-en'].systemPrompt, /Answer in English/)

const question = outputs['question-zh-TW']
assert.match(question.prompt, /只回答這個問題/)
assert.match(question.prompt, /要講清楚 馬八進七 和 炮二平五 差在哪/)
assert.equal(question.prompt.includes('舊問題一'), false, 'only the last two Q&A pairs are kept')
assert.match(question.prompt, /舊問題二/)
assert.ok(question.prompt.includes(`${'長'.repeat(300)}…`), 'history messages are clipped to 300 chars')

// 走對時不硬找缺點。
const correct = buildExplanationFacts(openingAnalysis({ userMove: 'h2e2', displayUserMove: '炮二平五' }))
const correctPrompt = buildPromptV2({ mode: 'move', language: 'zh-TW', userLevel: 'basic', facts: correct, factsText: formatFactsForPrompt(correct) })
assert.match(correctPrompt.prompt, /不要硬找缺點/)
assert.equal(outputs['move-zh-TW'].prompt.includes('不要硬找缺點'), false)
assert.equal(recentHistory(undefined, 'zh-TW'), '')

// 差不多好的著法：直接說都可以走，不硬找缺點。
const equalFacts = buildExplanationFacts(analysis, { ...openingComparison(analysis), scoreDifference: 0.1, mistakeLevel: 'acceptable_or_tiny_inaccuracy' })
assert.equal(equalFacts.compared[0].equal, true)
assert.match(
  buildPromptV2({ mode: 'move', language: 'zh-TW', userLevel: 'basic', facts: equalFacts, factsText: '' }).prompt,
  /差不多好：直接說都可以走[^\n]*不要硬找缺點/
)

// 沒附棋手著法時，不能拿候選著法當成「你走的那步」（實測：猜著選了著法卻沒提交）。
assert.equal(question.prompt.includes('【注意】'), false, 'a question with the player move attached has no no-move note')
const noMoveFacts = buildExplanationFacts(openingAnalysis({ userMove: undefined, displayUserMove: undefined }))
assert.equal(noMoveFacts.userMove, undefined)
const noMoveQuestion = buildPromptV2({
  mode: 'question', language: 'zh-TW', userLevel: 'basic', facts: noMoveFacts,
  factsText: formatFactsForPrompt(noMoveFacts), question: '我的走法為什麼比正著差？'
})
assert.match(noMoveQuestion.prompt, /【注意】這次提問沒有附上棋手自己走的著法/)
assert.match(noMoveQuestion.prompt, /不要猜是哪一步，也不要拿其他著法代替/)
assert.match(
  buildPromptV2({ mode: 'question', language: 'en', userLevel: 'basic', facts: noMoveFacts, factsText: formatFactsForPrompt(noMoveFacts, 'en'), question: 'Why is my move worse?' }).prompt,
  /Do not guess which move they meant/
)

// 問題自己寫了著法（例如「為什麼要走炮二平五」）就不是「這步」，不需要這個提醒。
assert.equal(
  buildPromptV2({ mode: 'question', language: 'zh-TW', userLevel: 'basic', facts: noMoveFacts, factsText: '', question: '為什麼要走炮二平五？' }).prompt.includes('【注意】'),
  false
)

// 術語只附問題裡真的出現的；無關的兵卒術語不會因為提到「兵」就塞進來。
const termQuestion = buildPromptV2({
  mode: 'question', language: 'zh-TW', userLevel: 'basic', facts, factsText: formatFactsForPrompt(facts),
  question: '炮二平五之後中卒是不是無根？會不會被困斃？'
})
assert.match(termQuestion.prompt, /- 無根子：/)
assert.match(termQuestion.prompt, /- 困斃：.*判負/)
assert.equal(outputs['move-zh-TW'].prompt.includes('術語參考'), false)
console.log('promptV2 tests passed')
