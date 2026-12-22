/**
 * 用 P3-9 live 驗收的 10 個局面檢查事實表：live 回答的錯誤多半來自事實表沒寫清楚的地方，
 * 這裡逐項釘住程式算出的事實（著法與結果都用規則引擎重播，不靠手寫）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildExplanationFacts,
  buildLineFacts,
  formatFactsForPrompt,
  MAX_FACT_LINE_PLIES
} from '../../../src/shared/logic/analysis/ExplanationFacts'
import { compareMove } from '../../../src/shared/logic/analysis/MoveComparisonService'
import { checkAnswer } from '../../../src/shared/logic/ai/AnswerCheck'
import { loadLiveCases } from '../../../tools/acceptance/explain-v2-live'
import type { EngineAnalysis } from '../../../src/shared/types/EngineAnalysis'

const cases = JSON.parse(
  readFileSync(new URL('../../fixtures/explain-v2/cases.json', import.meta.url), 'utf8')
) as Array<{ id: string; analysis: EngineAnalysis }>

function factsText(id: string, language: 'zh-TW' | 'zh-CN' | 'en' = 'zh-TW'): string {
  const analysis = cases.find((item) => item.id === id)!.analysis
  const facts = buildExplanationFacts(analysis, analysis.userMove ? compareMove(analysis) : undefined)
  return formatFactsForPrompt(facts, language)
}

// 1. 形勢與差距只給文字等級，不給分數：老師 2026-11-07 說分數與子數對棋手是廢話，給了數字模型就會照抄。
const black = factsText('black-to-move')
assert.ok(black.includes('形勢：雙方差不多。'), black)
assert.ok(black.includes('- 炮2平5（棋手走的）：比首選差，程度是「嚴重錯誤」'), black)
const mate = factsText('check-mate-line')
assert.ok(mate.includes('形勢：紅方已經有殺棋。'), mate)
assert.ok(mate.includes('1. 紅 車一進八（將軍）　黑方被將死'), mate)
assert.ok(mate.includes('黑方無子可動（困斃，算輸）'), mate)
for (const item of cases) {
  assert.equal(/評估 |[+-]?\d+\.\d+|\d 兵|吃 \d 子|子數/.test(factsText(item.id)), false, item.id)
}
// 沒有引擎探測時不能把主線裡的吃子說成理由。
assert.ok(black.includes('已確認的理由：沒有（這次沒有引擎可以驗證）'), black)

// 2. 之後的走法標明只供說明後續，不是理由；吃子標出是哪一路，第 5 路的兵卒標「中兵／中卒」。
const capture = factsText('capture-line')
const blunder = factsText('major-blunder')
assert.ok(black.includes('只供說明後續，不是理由'), black)
assert.ok(capture.includes('1. 紅 炮二進七（吃黑8路馬）　2. 黑 車9平8（吃紅二路炮）'), capture)
assert.ok(black.includes('2. 紅 炮五進四（吃黑中卒、將軍）'), black)
assert.ok(blunder.includes('2. 黑 炮8進7（吃紅二路馬）　3. 紅 車一平二（吃黑8路炮）'), blunder)
assert.ok(factsText('capture-line', 'en').includes('captures Black'), factsText('capture-line', 'en'))
// 「下一手可吃」這種沒有驗證過的威脅不再列（盲子的來源）。
assert.equal(/下一手可吃|吃得回|吃回）/.test(capture + black + blunder), false)

// 3. 殘局列出盤面全部棋子：endgame-rook 黑方只剩一個將（live 回答曾說「黑方其他棋子混亂」）。
const endgame = factsText('endgame-rook')
assert.ok(endgame.includes('盤面上全部的棋子：紅方 帥、車；黑方 將。'), endgame)
const pawnEnding = buildExplanationFacts({
  ...cases.find((item) => item.id === 'endgame-rook')!.analysis,
  positionFen: '3k5/9/9/9/2p1p4/9/2P1P1P2/9/9/4K4 w - - 0 1'
})
assert.ok(formatFactsForPrompt(pawnEnding).includes('紅方 帥、兵×3；黑方 將、卒×2'), formatFactsForPrompt(pawnEnding))
// 子多（開局）時不列，免得事實表變長。
assert.equal(factsText('opening-inaccuracy').includes('盤面上全部的棋子'), false)
assert.ok(factsText('endgame-rook', 'en').includes('All pieces on the board: Red king, rook; Black king.'))

// 4. 唯一合法著法由規則引擎數出來：車九進九將軍後，黑方只有將5進1；
//    車九退一再將軍時，黑將可以進（將5進1）也可以退（將5退1），所以將5退1 不是唯一。
assert.ok(endgame.includes('2. 黑 將5進1（唯一合法著法'), endgame)
assert.equal(endgame.includes('4. 黑 將5退1（唯一合法著法'), false, endgame)
assert.equal(black.includes('唯一合法著法'), false, '開局沒有唯一合法著法')
const endgameAnalysis = cases.find((item) => item.id === 'endgame-rook')!.analysis
const endgameFacts = buildExplanationFacts(endgameAnalysis)
const s3 = (text: string): boolean =>
  checkAnswer({ text, mode: 'position', language: 'zh-TW', facts: endgameFacts }).softWarnings.some((item) => item.code === 'S3')
// 說「只能／唯一」的子句提到唯一合法著法：不警告；說到其他著法被迫：照舊警告。
assert.equal(s3('車九進九將軍，黑方唯一的應法是將5進1。'), false)
assert.equal(s3('車九退一再將軍，黑方被迫將5退1。'), true)
assert.equal(s3('這條主線是必然的。'), true)

// 5. 指名某一步「被迫／只能／唯一」，但事實表沒標唯一合法著法 → 硬錯 H8（會觸發一次修正）。
const hard = (text: string): string[] =>
  checkAnswer({ text, mode: 'position', language: 'zh-TW', facts: endgameFacts }).hardErrors.map((item) => item.code)
assert.ok(hard('車九退一再將軍，迫使黑方必須將5退1。').includes('H8'))
assert.ok(hard('之後黑方只能將5退1。').includes('H8'))
assert.equal(hard('車九進九將軍，黑方只能將5進1。').includes('H8'), false, '事實表標了唯一合法著法')
assert.equal(hard('車九退一將軍後，黑將可以將5進1或將5退1。').includes('H8'), false, '兩種選擇不是被迫')
assert.equal(hard('將5退1 並非唯一的應法。').includes('H8'), false, '否定句')
assert.equal(hard('黑方只能應將。').includes('H8'), false, '沒指名著法交給軟警告')
// 「只能用某步吃回」講的是吃回方式（major-blunder 的標準答案就這樣寫），不是全盤唯一合法著法。
const blunderFacts = buildExplanationFacts(
  cases.find((item) => item.id === 'major-blunder')!.analysis,
  compareMove(cases.find((item) => item.id === 'major-blunder')!.analysis)
)
assert.equal(
  checkAnswer({ text: '黑方炮8進7吃紅馬，紅方只能車一平二吃回炮。', mode: 'question', language: 'zh-TW', facts: blunderFacts })
    .hardErrors.some((item) => item.code === 'H8'),
  false
)
// S3 遇到否定句不再誤報（P3-9 live：「並非唯一或必然」被標警告）。
assert.equal(s3('這條主線並非唯一或必然。'), false)

// 6. 走法不停在交換中途（P3-9 holdout：只看前幾手像是紅方大賺，其實黑方之後會吃回）：
//    平常列 6 手；最後一手是吃子時繼續列到交換結束。
for (const item of loadLiveCases('holdout')) {
  const facts = buildExplanationFacts(item.analysis, compareMove(item.analysis))
  for (const line of [facts.bestLine, ...facts.compared.map((entry) => entry.line)]) {
    assert.ok(line.plies.length <= MAX_FACT_LINE_PLIES, item.id)
  }
}
const midExchange = loadLiveCases('holdout').find((item) => item.id.endsWith('718-10'))!
const exchange = buildExplanationFacts(midExchange.analysis, compareMove(midExchange.analysis)).compared[0].line
assert.equal(exchange.plies.length, 6, '第 7 手不是吃子，列到第 6 手就好')
// 老師題 4 的主線：第 7–9 手連續吃子，要一路列到交換結束，不能停在一半。
const trading = buildLineFacts('r1bakab2/9/1cn3n1c/p3p1p1p/2PC3r1/6P2/P3P3P/1C4N2/9/RNBAKABR1 b - - 4 7', [
  'h5f5', 'b0c2', 'c7d5', 'c2d4', 'f5i5', 'i3i4', 'i5i4', 'c5d5', 'i4g4', 'b2b4'
])
assert.deepEqual(trading.plies.slice(6).map((ply) => ply.captured !== null), [true, true, true])
assert.equal(trading.plies.length, 9)

console.log('explanationFacts live-case tests passed')
