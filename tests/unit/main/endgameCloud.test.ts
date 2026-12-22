/** 雲庫殘局查詢：回應解析、查詢條件、逾時退回，以及套用到引擎分析的結果。不連外網，用本機假回應。 */
import assert from 'node:assert/strict'
import {
  applyEndgameCloud,
  EndgameCloudService,
  parseTablebaseResponse
} from '../../../src/main/engine/EndgameCloudService'
import { compareMove } from '../../../src/shared/logic/analysis/MoveComparisonService'
import { buildExplanationFacts, formatFactsForPrompt } from '../../../src/shared/logic/analysis/ExplanationFacts'
import type { EngineAnalysis } from '../../../src/shared/types/EngineAnalysis'
import { convertCpScore } from '../../../src/main/engine/EngineOutputParser'

const FEN = '4k4/4a2N1/1N1ab4/9/2b6/9/9/9/9/4K4 w - - 0 1'
const ROOT =
  'move:e0f0,score:29957,rank:2,note:! (W-M-0043)|move:b7a9,score:29955,rank:2,note:! (W-M-0045)|move:e0d0,score:0,rank:0,note:? (D-M-0000)\0'

// 解析：依結果與手數排序；只要有一步不是殘局庫結果就整份不採用。
assert.deepEqual(parseTablebaseResponse(ROOT), [
  { move: 'e0f0', result: 'win', plies: 43 },
  { move: 'b7a9', result: 'win', plies: 45 },
  { move: 'e0d0', result: 'draw', plies: 0 }
])
assert.equal(parseTablebaseResponse('move:h2e2,score:1,rank:2,note:! (06-01),winrate:50.08'), null)
assert.equal(parseTablebaseResponse(`${ROOT.replace('\0', '')}|move:e0e1,score:??,rank:0,note:?`), null)
for (const text of ['unknown', 'invalid board', 'checkmate', 'stalemate', '', '<html>']) {
  assert.equal(parseTablebaseResponse(text), null, text)
}
// 輸的一方拖得越久越好。
assert.deepEqual(
  parseTablebaseResponse('move:e9d9,score:-29970,note:x (L-M-0010)|move:e9f9,score:-29958,note:x (L-M-0042)')?.map((item) => item.move),
  ['e9f9', 'e9d9']
)

type Reply = string | (() => Promise<Response>)
function service(replies: Record<string, Reply>, totalTimeoutMs = 500) {
  const urls: URL[] = []
  const options: RequestInit[] = []
  const cloud = new EndgameCloudService({
    totalTimeoutMs,
    fetch: (async (input: URL, init: RequestInit) => {
      urls.push(input)
      options.push(init)
      const reply = replies[input.searchParams.get('board') ?? ''] ?? 'unknown'
      return typeof reply === 'string' ? new Response(reply) : reply()
    }) as typeof fetch
  })
  return { cloud, urls, options }
}

const BOARD = '4k4/4a2N1/1N1ab4/9/2b6/9/9/9/9/4K4 w'
const NEXT = '4k4/4a2N1/1N1ab4/9/2b6/9/9/9/9/5K3 b'

function engineAnalysis(): EngineAnalysis {
  const best = convertCpScore(900, 'score cp 900')
  const user = convertCpScore(700, 'score cp 700')
  return {
    positionFen: FEN,
    sideToMove: 'red',
    userMove: 'e0f0',
    bestMove: 'b7a9',
    displayBestMove: '馬八進九',
    scoreAfterUserMove: user,
    scoreAfterBestMove: best,
    evaluationAfterUserMove: user.comparableValue,
    evaluationAfterBestMove: best.comparableValue,
    userMoveEvaluationSource: 'separate_engine_call',
    userMovePrincipalVariation: ['e0f0', 'e9d9'],
    depth: 20,
    candidateMoves: [
      { move: 'b7a9', displayMove: '馬八進九', score: best, evaluation: best.comparableValue, depth: 20, principalVariation: ['b7a9', 'e9d9'] },
      { move: 'e0f0', displayMove: '帥五平四', score: user, evaluation: user.comparableValue, depth: 20, principalVariation: ['e0f0'] }
    ],
    principalVariation: ['b7a9', 'e9d9'],
    incomplete: false,
    warnings: [],
    engineName: 'Test'
  }
}

async function main(): Promise<void> {
  // 只送棋盤與輪走方，learn=0，不跟隨轉址；主線逐手往後查，查不到就停；同一局面不重複查。
  const { cloud, urls, options } = service({
    [BOARD]: ROOT,
    [NEXT]: 'move:e9d9,score:-29958,rank:2,note:! (L-M-0042)'
  })
  const found = await cloud.lookup(FEN)
  assert.equal(found?.verdict.result, 'win')
  assert.equal(found?.verdict.plies, 43)
  assert.deepEqual(found?.line, ['e0f0', 'e9d9'])
  assert.deepEqual([...urls[0].searchParams.entries()], [['action', 'queryall'], ['board', BOARD], ['learn', '0']])
  assert.equal(urls[0].origin, 'https://www.chessdb.cn')
  assert.equal(options[0].redirect, 'error')
  assert.equal(options[0].headers, undefined)
  const asked = urls.length
  await cloud.lookup(FEN)
  assert.equal(urls.length, asked)

  // 子多的局面、壞 FEN、已取消：完全不送出。
  const quiet = service({})
  assert.equal(await quiet.cloud.lookup('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1'), null)
  assert.equal(await quiet.cloud.lookup('bad'), null)
  assert.equal(await quiet.cloud.lookup(FEN, AbortSignal.abort()), null)
  assert.equal(quiet.urls.length, 0)

  // 沒有結果、斷線、5xx、逾時、回應過大、雲庫首選在本機規則不合法：都安靜退回引擎。
  assert.equal(await service({}).cloud.lookup(FEN), null)
  for (const reply of [
    async () => { throw new TypeError('fetch failed') },
    async () => new Response('x', { status: 503 }),
    async () => new Response('x'.repeat(70_000)),
    'move:a0a1,score:1,rank:2,note:! (W-M-0001)'
  ] as Reply[]) {
    assert.equal(await service({ [BOARD]: reply }).cloud.lookup(FEN), null)
  }
  const hanging = new EndgameCloudService({
    totalTimeoutMs: 40,
    fetch: ((_url: URL, init: RequestInit) =>
      new Promise((_resolve, reject) =>
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      )) as unknown as typeof fetch
  })
  const started = Date.now()
  assert.equal(await hanging.lookup(FEN), null)
  assert.ok(Date.now() - started < 1_000)

  // 套用：老師題 5——首選改成雲庫的帥五平四，分數寫「必勝」，候選依殘局庫重排。
  const merged = applyEndgameCloud(engineAnalysis(), found!)
  assert.equal(merged.bestMove, 'e0f0')
  assert.equal(merged.displayBestMove, '帥五平四')
  assert.equal(merged.scoreAfterBestMove?.displayText, '必勝（約 22 回合）')
  assert.deepEqual(merged.candidateMoves.map((item) => item.move), ['e0f0', 'b7a9'])
  assert.deepEqual(merged.principalVariation, ['e0f0', 'e9d9'])
  assert.equal(compareMove(merged).mistakeLevel, 'acceptable_or_tiny_inaccuracy')

  // 兩步都必勝：晚幾回合不算錯。必勝走成和棋：是大錯。
  const slower = applyEndgameCloud({ ...engineAnalysis(), userMove: 'b7a9' }, found!)
  assert.equal(compareMove(slower).scoreDifference, 0)
  assert.equal(compareMove(slower).mistakeLevel, 'acceptable_or_tiny_inaccuracy')
  const thrown = applyEndgameCloud({ ...engineAnalysis(), userMove: 'e0d0' }, found!)
  assert.equal(compareMove(thrown).mistakeLevel, 'major_blunder')

  // 給模型的事實表直接說必勝與回合數，不說「大優」。
  const text = formatFactsForPrompt(buildExplanationFacts(merged, compareMove(merged)))
  assert.match(text, /形勢：紅方必勝（殘局庫已經算到底，雙方都走最好約 22 回合分出勝負）/)
  const lost = formatFactsForPrompt(buildExplanationFacts(thrown, compareMove(thrown)))
  assert.match(lost, /帥五平六（棋手走的）：[^\n]*和/)

  console.log('endgame cloud tests passed')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
