import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { buildEngineSummary } from '../../../src/shared/logic/ai/EngineSummary'
import { checkAnswer } from '../../../src/shared/logic/ai/AnswerCheck'
import { buildExplanationFacts } from '../../../src/shared/logic/analysis/ExplanationFacts'
import { buildRepairPrompt } from '../../../src/main/ai/explain/repairPrompt'
import type { ReasonProbes } from '../../../src/shared/types/EngineAnalysis'
import type { ExplanationLanguage } from '../../../src/shared/types/AIExplanationTypes'
import { openingAnalysis, openingComparison } from '../../support/explainFixtures'

const SNAPSHOT = new URL('../../fixtures/explain-v2/engine-summary-snapshots.json', import.meta.url)
const analysis = openingAnalysis()
const facts = buildExplanationFacts(analysis, openingComparison(analysis))
const tradeFacts = buildExplanationFacts(openingAnalysis({
  bestMove: 'h2h9', displayBestMove: '炮二進七', principalVariation: ['h2h9', 'i9h9'],
  userMove: 'h2e2', userMovePrincipalVariation: ['h2e2', 'h9g7'], candidateMoves: []
}))
const recorded = (
  JSON.parse(readFileSync(new URL('../../fixtures/explain-v2/reason-probes.json', import.meta.url), 'utf8')) as Array<{
    id: string
    positionFen: string
    bestMove: string
    probes: ReasonProbes
  }>
).find((item) => item.id === 'open-1-empty-center-cannon')!
const verifiedFacts = buildExplanationFacts(
  openingAnalysis({
    positionFen: recorded.positionFen,
    sideToMove: 'black',
    bestMove: recorded.bestMove,
    displayBestMove: '馬8進7',
    principalVariation: recorded.probes.best!.moves,
    userMove: 'h9i7',
    displayUserMove: '馬8進9',
    userMovePrincipalVariation: recorded.probes.compared[0].after!.moves,
    candidateMoves: []
  }),
  null,
  { probes: recorded.probes, comparedMoves: ['h9i7'], userMove: 'h9i7' }
)
const positionFacts = buildExplanationFacts(openingAnalysis({ userMove: undefined, displayUserMove: undefined }))

const outputs: Record<string, string> = {}
for (const language of ['zh-TW', 'zh-CN', 'en'] as ExplanationLanguage[]) {
  outputs[`move-${language}`] = buildEngineSummary(facts, '回答與引擎事實不符', language)
}
outputs.trade = buildEngineSummary(tradeFacts, '模型沒有回應')
outputs.position = buildEngineSummary(positionFacts, '模型沒有回應')
outputs.verified = buildEngineSummary(verifiedFacts, '模型沒有回應')
if (process.env.UPDATE_SNAPSHOTS === '1' || !existsSync(SNAPSHOT)) {
  writeFileSync(SNAPSHOT, `${JSON.stringify(outputs, null, 2)}\n`)
  console.log('engine summary snapshot written')
}
assert.deepEqual(outputs, JSON.parse(readFileSync(SNAPSHOT, 'utf8')))

const zh = outputs['move-zh-TW']
assert.match(zh, /^⚠ AI 解說這次沒有通過檢查（原因：回答與引擎事實不符）。以下是引擎重點摘要（非 AI 生成）/)
assert.match(zh, /引擎首選：炮二平五。/)
assert.match(zh, /馬八進七：比首選差，程度是「緩手」/)
assert.match(zh, /炮二平五 之後：炮二平五 馬8進7/)
assert.equal(/\d+\.\d+ ?兵|你的線|主線|沒有查到明確/.test(zh), false, '沒有引擎可驗證時不宣稱查過')
assert.match(zh, /重試 AI/)
assert.match(outputs.trade, /炮二進七 之後：炮二進七 車9平8/)
assert.equal(outputs.position.includes('馬八進七'), false)
// 有真引擎的驗證結果時，摘要列出同樣那幾條理由與代價。
assert.match(outputs.verified, /炮五進四 吃黑中卒，形成空頭炮/)
assert.match(outputs.verified, /馬8進9：比首選差/)
assert.match(outputs.verified, /馬8進9：代價：馬8進9 之後，對方有 炮五進四/)

// 摘要本身必須通過客觀檢查（不含座標、不提不存在的著法、吃子與事實一致）。
for (const [name, text] of Object.entries(outputs)) {
  const usedFacts = name === 'verified' ? verifiedFacts : name === 'trade' ? tradeFacts : name === 'position' ? positionFacts : facts
  const language = (name.startsWith('move-') ? name.slice(5) : 'zh-TW') as ExplanationLanguage
  const result = checkAnswer({ text, mode: 'position', language, facts: usedFacts })
  assert.deepEqual(result.hardErrors, [], `${name}: ${JSON.stringify(result.hardErrors)}`)
}

const repair = buildRepairPrompt({
  language: 'zh-TW',
  errors: [{ code: 'H4', message: '提到的著法「車一平二」不在事實表中。' }],
  factsText: 'FACTS',
  previousAnswer: '舊'.repeat(2_500)
})
assert.match(repair, /^你上一次的回答有以下問題/)
assert.match(repair, /- 提到的著法「車一平二」不在事實表中。/)
assert.match(repair, /【事實表】\nFACTS/)
assert.ok(repair.includes(`${'舊'.repeat(2_000)}…`))
assert.ok(!repair.includes('舊'.repeat(2_001)))
assert.match(buildRepairPrompt({ language: 'en', errors: [], factsText: 'F', previousAnswer: 'x' }), /^Your previous answer/)
console.log('engine summary and repair prompt tests passed')
