import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extractMentionedMoves } from '../../../src/shared/logic/ai/AnswerCheck'
import {
  buildExplanationFacts,
  buildLineFacts,
  factMoveEvents,
  factMoveSet,
  formatFactsForPrompt,
  MAX_FACTS_PROMPT_CHARS,
  type ExplanationFacts
} from '../../../src/shared/logic/analysis/ExplanationFacts'
import { convertCpScore } from '../../../src/main/engine/EngineOutputParser'
import { compareMove } from '../../../src/shared/logic/analysis/MoveComparisonService'
import { parseFen } from '../../../src/shared/logic/board/fen'
import { START_FEN, type BoardState } from '../../../src/shared/types/BoardState'
import type { EngineAnalysis, ReasonProbes } from '../../../src/shared/types/EngineAnalysis'

// 初始局面：炮二平五製造對中卒的新威脅（無保護），黑方用阿拉伯數字記譜。
const central = buildLineFacts(START_FEN, ['h2e2', 'h9g7', 'b0c2', 'b9c7'])
assert.deepEqual(central.plies.map((ply) => ply.move), ['炮二平五', '馬8進7', '馬八進七', '馬2進3'])
assert.deepEqual(central.plies[0].descriptors, ['enters_center'])
assert.deepEqual(central.plies[1].descriptors, ['horse_develops'])
assert.equal(central.plies[1].side, 'black')
assert.equal(central.plies.every((ply) => ply.captured === null && !ply.givesCheck), true)
assert.equal(central.endsWith, null)

// 吃子與吃回。
const trade = buildLineFacts(START_FEN, ['h2h9', 'i9h9'])
assert.equal(trade.plies[0].move, '炮二進七')
assert.equal(trade.plies[0].captured, 'horse')
assert.equal(trade.plies[1].captured, 'cannon')
assert.deepEqual([trade.plies[0].capturedFile, trade.plies[1].capturedFile], [8, 2])

// 將死：車一進八將軍，黑將無處可走。
const mate = buildLineFacts('3k5/R8/9/9/9/9/9/9/8R/4K4 w - - 0 1', ['i1i9'])
assert.equal(mate.plies[0].givesCheck, true)
assert.equal(mate.endsWith, 'checkmate')
// 困斃：沒有被將軍但無子可動（象棋判負）。
const stalemate = buildLineFacts('3k5/9/R8/9/9/9/9/9/9/4K4 w - - 0 1', ['a7a8'])
assert.equal(stalemate.plies[0].move, '車九進一')
assert.equal(stalemate.plies[0].givesCheck, false)
assert.equal(stalemate.endsWith, 'stalemate')

// 非法主線：在無法重播處截斷並附說明。
const broken = buildLineFacts(START_FEN, ['h2e2', 'h2e2', 'h9g7'])
assert.equal(broken.plies.length, 1)
assert.match(broken.warning ?? '', /第 2 手無法在棋盤上重播/)
assert.equal(broken.endsWith, null)
assert.equal(buildLineFacts(START_FEN, Array(20).fill('h2e2')).plies.length, 1)

// 兵過河、出車、將帥移動描述。
const pawnCross = buildLineFacts('4k4/9/9/9/9/4P4/9/9/9/R2K5 w - - 0 1', ['e4e5', 'e9e8', 'a0a5', 'e8e9', 'd0d1'])
assert.deepEqual(pawnCross.plies[0].descriptors, ['pawn_crosses_river'])
assert.deepEqual(pawnCross.plies[1].descriptors, ['king_moves'])
assert.deepEqual(pawnCross.plies[2].descriptors, ['rook_develops'])
assert.deepEqual(pawnCross.plies[4].descriptors, ['king_moves'])

function analysis(): EngineAnalysis {
  const best = convertCpScore(42, 'score cp 42')
  const user = convertCpScore(7, 'score cp 7', 'candidate_move')
  return {
    positionFen: START_FEN,
    sideToMove: 'red',
    userMove: 'b0c2',
    displayUserMove: '馬八進七',
    bestMove: 'h2e2',
    displayBestMove: '炮二平五',
    scoreAfterUserMove: user,
    scoreAfterBestMove: best,
    evaluationAfterUserMove: user.comparableValue,
    evaluationAfterBestMove: best.comparableValue,
    userMoveEvaluationSource: 'candidate_move',
    userMovePrincipalVariation: ['b0c2', 'h9g7', 'h2e2', 'b9c7'],
    depth: 16,
    candidateMoves: [
      { move: 'h2e2', displayMove: '炮二平五', score: best, evaluation: best.comparableValue, depth: 16, principalVariation: ['h2e2', 'h9g7'] },
      { move: 'b0c2', displayMove: '馬八進七', score: user, evaluation: user.comparableValue, depth: 16, principalVariation: ['b0c2'] },
      { move: 'c3c4', displayMove: '兵七進一', score: user, evaluation: user.comparableValue, depth: 16, principalVariation: ['c3c4'] }
    ],
    principalVariation: ['h2e2', 'h9g7'],
    incomplete: false,
    warnings: [],
    engineName: 'Test'
  }
}

const engine = analysis()
const facts = buildExplanationFacts(engine, compareMove(engine))
assert.deepEqual(facts.bestMove, { uci: 'h2e2', move: '炮二平五' })
assert.equal(facts.userMove?.move, '馬八進七')
assert.equal(facts.userIsBest, false)
assert.equal(facts.bestLine.plies.length, 2)
assert.deepEqual(
  facts.compared.map((item) => [item.move, item.isUserMove, item.equal, item.level, item.gapPawns, item.line.plies.length]),
  [['馬八進七', true, false, 'inaccuracy', 0.35, 4]]
)
// 沒有引擎探測就沒有理由，而且標明沒驗證過——不拿主線裡的吃子或威脅充數。
assert.deepEqual([facts.reasons, facts.reasonsChecked], [[], false])
assert.deepEqual([...factMoveSet(facts)].sort(), ['炮二平五', '馬2進3', '馬8進7', '馬八進七'].sort())
assert.deepEqual(factMoveEvents(facts).get('炮二平五'), { captures: false, checks: false })

const zh = formatFactsForPrompt(facts, 'zh-TW')
assert.match(zh, /輪到：紅方/)
assert.match(zh, /首選：炮二平五\n/)
assert.match(zh, /已確認的理由：沒有（這次沒有引擎可以驗證）/)
assert.match(zh, /- 馬八進七（棋手走的）：比首選差，程度是「緩手」/)
assert.match(zh, /- 炮二平五 之後：1\. 紅 炮二平五（炮進入中路）　2\. 黑 馬8進7（跳馬出動）/)
// 老師：分數、子數與「你的線」都是棋手看不懂的廢話，事實表就不給，模型才不會照抄。
assert.equal(/score cp|h2e2|b0c2|0\.35|0\.42|\d 子|子數|你的線|實戰線|首選線|主線/.test(zh), false, zh)
assert.ok(zh.length <= MAX_FACTS_PROMPT_CHARS)
assert.match(formatFactsForPrompt(facts, 'zh-CN'), /轮到：红方/)
assert.match(formatFactsForPrompt(facts, 'en'), /central file/)

// 走對的著法：標示與首選相同，不和自己比較。
const correct = buildExplanationFacts({ ...engine, userMove: 'h2e2', displayUserMove: '炮二平五' })
assert.equal(correct.userIsBest, true)
assert.deepEqual(correct.compared, [])
assert.match(formatFactsForPrompt(correct), /棋手的著法就是首選/)

// 問題裡另外寫的著法：可以一次比兩步，沒走過的不標「棋手走的」。
const two = buildExplanationFacts(engine, compareMove(engine), { comparedMoves: ['b0c2', 'c3c4'], userMove: 'b0c2' })
assert.deepEqual(two.compared.map((item) => [item.move, item.isUserMove]), [['馬八進七', true], ['兵七進一', false]])
assert.equal(formatFactsForPrompt(two).includes('兵七進一（棋手走的）'), false)

// 帶真引擎探測結果：理由與代價寫成完整的一句，老師要的「空頭炮」也在裡面。
const recorded = (JSON.parse(
  readFileSync(new URL('../../fixtures/explain-v2/reason-probes.json', import.meta.url), 'utf8')
) as Array<{ id: string; positionFen: string; bestMove: string; probes: ReasonProbes }>)
function factsFor(id: string): ExplanationFacts {
  const item = recorded.find((entry) => entry.id === id)!
  const parsed = parseFen(item.positionFen)
  assert.ok(parsed.valid)
  return buildExplanationFacts(
    {
      ...engine,
      positionFen: item.positionFen,
      sideToMove: (parsed as { valid: true; board: BoardState }).board.sideToMove,
      bestMove: item.bestMove,
      principalVariation: item.probes.best!.moves,
      userMove: undefined,
      userMovePrincipalVariation: undefined,
      candidateMoves: []
    },
    null,
    { probes: item.probes, comparedMoves: item.probes.compared.map((entry) => entry.move) }
  )
}
const textFor = (id: string, language: 'zh-TW' | 'zh-CN' | 'en' = 'zh-TW'): string => formatFactsForPrompt(factsFor(id), language)
const has = (id: string, ...parts: string[]): void => {
  const text = textFor(id)
  for (const part of parts) assert.ok(text.includes(part), `${id} 缺「${part}」：\n${text}`)
}
has('mid-1-elephant-threat', '黑方就有 卒5平6，接著要吃紅三路相', '會被 車四退二 吃黑6路卒')
has('mid-2-cannon-leaves-file', '下一手就可以 兵七進一 吃黑3路卒', '對方有 炮3進5 吃紅七路炮', '炮3進4 吃紅七路炮（會被吃回，等於兌子）')
has('open-1-empty-center-cannon', '炮五進四 吃黑中卒，形成空頭炮')
has('open-2-rook-under-attack', '- 車8進5：和首選幾乎一樣好，兩步都可以走。')
has('end-1-two-horses', '已確認的理由：沒有。逐條檢查過', '盤面上全部的棋子：紅方 帥、馬×2；黑方 將、士×2、象×2')
has('end-2-advisor-direction', '如果改走 仕五進六，對方就有 車6進7 將軍')
has('tempo-cannon-retreat', '代價：丟先手。車一平四 之後，對方有 馬8進7 吃紅三路兵，同時要吃紅一路炮', '對方再走 馬8進7 就捉不到子，而且可以接著走 車一平二，接著要吃黑8路炮')
has('blockade-rook', '黑方下一手最想走 車2進6；先走 炮八進五，就擋住了黑2路車', '代價：讓對方走成了 車2進6')
for (const item of recorded) {
  for (const language of ['zh-TW', 'zh-CN', 'en'] as const) {
    const text = textFor(item.id, language)
    assert.ok(text.length <= MAX_FACTS_PROMPT_CHARS, `${item.id} ${language} ${text.length}`)
    assert.equal(/undefined|NaN|\[object/.test(text), false, text)
  }
  // 理由與代價提到的每一步，回答都可以引用。
  const allowed = factMoveSet(factsFor(item.id))
  for (const { move } of extractMentionedMoves(textFor(item.id))) assert.ok(allowed.has(move), `${item.id}: ${move}`)
}
console.log('explanationFacts tests passed')
