/**
 * 理由驗證：用真引擎（Pikafish）錄下的探測結果，釘住老師 2026-11-07 評測指出的每一種問題。
 * reason-probes.json 是 researchReasons 對這些局面的實際輸出，不是手寫的分數。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EQUAL_MOVE_PAWNS, verifyReasons, type VerifiedReasons } from '../../../src/shared/logic/analysis/verifiedReasons'
import type { ProbedLine, ReasonProbes } from '../../../src/shared/types/EngineAnalysis'

interface RecordedCase {
  id: string
  positionFen: string
  bestMove: string
  probes: ReasonProbes
}
const cases = JSON.parse(
  readFileSync(new URL('../../fixtures/explain-v2/reason-probes.json', import.meta.url), 'utf8')
) as RecordedCase[]
const byId = (id: string): RecordedCase => cases.find((item) => item.id === id)!
const verify = (id: string): VerifiedReasons => verifyReasons(byId(id), byId(id).probes)
const kinds = (result: VerifiedReasons): string[] => result.reasons.map((item) => item.kind)

// 題 1：只留「不讓卒5平6 吃相」。車四進三送車、馬五進七吃士這類盲子不會出現。
const mid1 = verify('mid-1-elephant-threat')
assert.deepEqual(kinds(mid1), ['stops_threat'])
assert.ok(mid1.reasons[0].kind === 'stops_threat')
if (mid1.reasons[0].kind === 'stops_threat') {
  assert.equal(mid1.reasons[0].threat.move, '卒5平6')
  assert.deepEqual(mid1.reasons[0].threat.effect, { kind: 'attacks', target: { side: 'red', piece: 'elephant', file: 3 } })
  assert.equal(mid1.reasons[0].answer?.move, '車四退二')
}
assert.equal(/車四進三|馬五進七/.test(JSON.stringify(mid1)), false)

// 題 2：首選是為了兵七進一；實戰的代價是炮還在七路，會被炮3進4 打到。
const mid2 = verify('mid-2-cannon-leaves-file')
assert.deepEqual(kinds(mid2), ['prepares'])
assert.match(JSON.stringify(mid2.reasons[0]), /兵七進一.*炮3進5/)
assert.equal(mid2.compared[0].equal, false)
assert.deepEqual(mid2.compared[0].costs.map((cost) => cost.kind), ['loses_material'])
assert.ok(mid2.compared[0].costs[0].kind === 'loses_material')
if (mid2.compared[0].costs[0].kind === 'loses_material') {
  assert.deepEqual(mid2.compared[0].costs[0].line, ['炮七進一', '卒3進1', '馬六進七', '炮3進4'])
  assert.equal(mid2.compared[0].costs[0].last.effect.kind, 'trades', '會被吃回，是兌子不是丟子')
}
// 老師：「關鍵是車9平8」「失去車二進九」都不成立。
assert.equal(/車9平8|車二進九/.test(JSON.stringify(mid2)), false)

// 題 3：講得出空頭炮，而且同一手吃子不重複列成兩條代價。
const open1 = verify('open-1-empty-center-cannon')
assert.deepEqual(kinds(open1), ['stops_threat'])
assert.match(JSON.stringify(open1.reasons[0]), /炮五進四.*empty_center_cannon/)
assert.deepEqual(open1.compared[0].costs.map((cost) => cost.kind), ['loses_material'])

// 題 4：躲車、準備馬3進4；不說「看紅四路仕」；車8進5 一樣好，沒有代價可說。
const open2 = verify('open-2-rook-under-attack')
assert.deepEqual(kinds(open2), ['stops_threat', 'prepares'])
assert.match(JSON.stringify(open2.reasons), /車二進五.*馬3進4/)
assert.equal(JSON.stringify(open2.reasons).includes('advisor'), false)
assert.ok(open2.compared[0].gap! < EQUAL_MOVE_PAWNS)
assert.deepEqual([open2.compared[0].equal, open2.compared[0].costs], [true, []])

// 題 5：沒有具體的戰術理由就回空的，不湊。
assert.deepEqual(verify('end-1-two-horses'), { reasons: [], compared: [] })

// 題 6：仕走這個方向是為了不讓黑車將軍；和車五退一無關。
assert.deepEqual(verify('end-2-advisor-direction').reasons, [
  { kind: 'avoids_check', other: '仕五進六', check: '車6進7' }
])

// 更早一次老師講評的局面：車一平四沒有丟子，但馬8進7 吃兵還捉炮（丟先手）；
// 先炮一退一就捉不到，還可以車一平二反過來捉黑炮。
const tempo = verify('tempo-cannon-retreat').compared[0].costs
assert.deepEqual(tempo.map((cost) => cost.kind), ['loses_tempo'])
if (tempo[0].kind === 'loses_tempo') {
  assert.equal(tempo[0].reply.move, '馬8進7')
  assert.equal(tempo[0].captured?.piece, 'pawn')
  assert.deepEqual(tempo[0].reply.effect, { kind: 'attacks', target: { side: 'red', piece: 'cannon', file: 1 } })
  assert.equal(tempo[0].instead?.move, '車一平二')
}

// 封車（真實對局抽樣）：對手最想走的車2進6 不吃也不捉，但首選擋住了它。
const blockade = verify('blockade-rook')
assert.deepEqual(blockade.reasons, [
  { kind: 'prevents_move', side: 'black', move: '車2進6', blocked: { side: 'black', piece: 'rook', file: 2 } }
])
assert.deepEqual(blockade.compared[0].costs, [{ kind: 'allows_move', move: '車2進6' }])

// 少了任何一項證據，理由就不成立（不會退回「引擎續著裡出現過」）。
const without = (id: string, drop: Partial<ReasonProbes>): VerifiedReasons =>
  verifyReasons(byId(id), { ...byId(id).probes, ...drop })
assert.deepEqual(kinds(without('mid-1-elephant-threat', { threat: undefined })), [])
assert.deepEqual(kinds(without('mid-1-elephant-threat', { threatAfterBest: undefined })), [], '沒確認首選擋得住')
assert.deepEqual(kinds(without('mid-1-elephant-threat', { best: undefined })), [])
assert.deepEqual(kinds(without('mid-2-cannon-leaves-file', { followUpNow: undefined })), [], '沒確認現在走不行')
assert.deepEqual(kinds(without('end-2-advisor-direction', { siblings: [] })), [])
assert.deepEqual(without('tempo-cannon-retreat', {
  compared: byId('tempo-cannon-retreat').probes.compared.map((item) => ({ ...item, replyAfterBest: undefined }))
}).compared[0].costs, [])

// 首選之後威脅照樣成立，或現在就能走的後續：和首選無關，不算理由（老師題 6 的「車五退一」）。
const rescore = (line: ProbedLine | undefined, evaluation: number): ProbedLine => ({ ...line!, evaluation })
const mid1Probes = byId('mid-1-elephant-threat').probes
assert.deepEqual(kinds(without('mid-1-elephant-threat', { threatAfterBest: rescore(mid1Probes.threatAfterBest, -9) })), [])
const mid2Probes = byId('mid-2-cannon-leaves-file').probes
assert.deepEqual(kinds(without('mid-2-cannon-leaves-file', { followUpNow: rescore(mid2Probes.followUpNow, 9) })), [])

// 分析時的差距優先於探測分數：畫面說緩手，解說就不能說一樣好。
const gap = verifyReasons(
  byId('open-2-rook-under-attack'),
  byId('open-2-rook-under-attack').probes,
  new Map([['h5h0', 0.6]])
)
assert.deepEqual([gap.compared[0].gap, gap.compared[0].equal], [0.6, false])

// 得子：炮打馬被車吃回是虧的；白吃一馬才算。中間不是強制的遠期吃子不算。
const probe = (startFen: string, moves: string[], evaluation: number): ProbedLine => ({ startFen, moves, prefixLength: 1, evaluation })
const START = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1'
const only = (best: ProbedLine): ReasonProbes => ({ best, compared: [], siblings: [] })
assert.deepEqual(verifyReasons({ positionFen: START, bestMove: 'h2h9' }, only(probe(START, ['h2h9', 'i9h9'], 0))).reasons, [])
const FREE = '4k4/9/9/9/n8/9/9/9/9/R3K4 w - - 0 1'
const free = verifyReasons({ positionFen: FREE, bestMove: 'a0a5' }, only(probe(FREE, ['a0a5'], 8)))
assert.deepEqual(free.reasons, [
  { kind: 'wins_material', line: ['車九進五'], target: { side: 'black', piece: 'horse', file: 1 } }
])
const LATER = '4k4/9/9/9/n8/9/9/9/9/R3KA3 w - - 0 1'
assert.deepEqual(
  verifyReasons({ positionFen: LATER, bestMove: 'f0e1' }, only(probe(LATER, ['f0e1', 'e9e8', 'a0a5'], 8))).reasons,
  []
)

// 殺棋：續著走到將死才列出整串。
const MATE = '3k5/R8/9/9/9/9/9/9/8R/4K4 w - - 0 1'
assert.deepEqual(verifyReasons({ positionFen: MATE, bestMove: 'i1i9' }, only(probe(MATE, ['i1i9'], 29_999))).reasons, [
  { kind: 'mates', line: ['車一進八'] }
])

// 真實對局（未參與規則調整）：首選之後紅方照樣能走車八進六捉同一隻卒，只是評分回到正常。
// 棋盤上打得到就不能說「這一手就不成立了」。
const persists = verify('threat-still-works')
assert.equal(byId('threat-still-works').probes.threatAfterBest?.moves[1], 'b0b6')
assert.equal(JSON.stringify(persists.reasons).includes('車八進六'), false)

console.log('verified reason tests passed')
