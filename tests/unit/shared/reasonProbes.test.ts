/** 理由驗證要問引擎哪些局面（規劃本身是純函式，不需要引擎）。 */
import assert from 'node:assert/strict'
import {
  legalPrefix,
  MAX_COMPARED_MOVES,
  nullMoveFen,
  planFirstRound,
  planSecondRound,
  PROBED_LINE_MAX_PLIES,
  toProbedLine
} from '../../../src/shared/logic/analysis/reasonProbes'
import { parseFen } from '../../../src/shared/logic/board/fen'
import type { ProbedLine } from '../../../src/shared/types/EngineAnalysis'

const FEN = 'r1bak3r/4a4/2n1bc1c1/2p1p3p/p5pn1/2P6/P3P1P1P/C1N1B1N1C/4A4/1RBAK3R w - - 0 1'
const target = { positionFen: FEN, bestMove: 'i2i1', comparedMoves: ['i0f0'] }

// 第一輪：首選之後、實戰之後、輪走方先不走（黑先）、首選之後對手不理會（仍由紅走）。
const first = planFirstRound(target)!
assert.deepEqual(first.best.prefix, ['i2i1'])
assert.deepEqual(first.compared.map((item) => [item.move, item.after.prefix]), [['i0f0', ['i0f0']]])
assert.match(first.threat!.startFen, / b /)
assert.match(first.followUp!.startFen, / w /)
assert.notEqual(first.followUp!.startFen, first.threat!.startFen)
assert.deepEqual(first.siblings, [], '攻子的其他走法不查')

// 比較的著法：去掉首選、重複與不合法的，最多 3 步。
const many = planFirstRound({
  ...target,
  comparedMoves: ['i2i1', 'i0f0', 'i0f0', 'a0a9', 'c2d4', 'b0b3', 'b0b4']
})!
assert.deepEqual(many.compared.map((item) => item.move), ['i0f0', 'c2d4', 'b0b3'])
assert.equal(many.compared.length, MAX_COMPARED_MOVES)
assert.equal(planFirstRound({ ...target, bestMove: 'a0a9' }), null)
assert.equal(planFirstRound({ ...target, positionFen: 'not a fen' }), null)

// 被將軍時不能「這手先不走」。
const inCheck = parseFen('4k4/9/9/9/9/9/9/9/4r4/4K4 w - - 0 1')
assert.ok(inCheck.valid)
if (inCheck.valid) assert.equal(nullMoveFen(inCheck.board), null)

// 守子（老師題 6）：仕五進四的另一個方向仕五進六會讓黑車多一個吃不掉的將軍。
const guard = planFirstRound({
  positionFen: '5k3/9/4br3/3NR4/2b6/9/9/8B/4A4/2BAK4 w - - 0 1',
  bestMove: 'e1f2',
  comparedMoves: []
})!
assert.deepEqual(
  guard.siblings.filter((item) => item.move === 'e1d2').map((item) => item.check),
  ['f7f0']
)

// 第二輪：照走威脅、現在就走後續、實戰之後照走威脅、對手的應著接在首選後面。
const line = (moves: string[], prefixLength = 0): ProbedLine => ({ startFen: FEN, moves, prefixLength, evaluation: 0 })
const second = planSecondRound(target, {
  threat: line(['h5g3']),
  followUp: line(['i0h0']),
  compared: [{ move: 'i0f0', after: line(['i0f0', 'h5g3'], 1) }]
})
assert.deepEqual(second.threatAfterBest?.prefix, ['i2i1', 'h5g3'])
assert.deepEqual(second.followUpNow?.prefix, ['i0h0'])
assert.deepEqual(second.compared.map((item) => [item.withThreat?.prefix, item.replyAfterBest?.prefix]), [
  [['i0f0', 'h5g3'], ['i2i1', 'h5g3']]
])
// 第一輪沒問到的就不規劃第二輪。
assert.deepEqual(planSecondRound(target, { compared: [{ move: 'i0f0' }] }), { compared: [{ move: 'i0f0' }] })
// 首選之後威脅已經走不出來（被吃掉或擋住）：不用再問。
assert.equal(planSecondRound(target, { threat: line(['a9a5']), compared: [] }).threatAfterBest, undefined)

// 引擎續著只留合法前段並截到上限；前段本身不合法時不算。
assert.deepEqual(legalPrefix(FEN, ['i2i1', 'h5g3', 'i2i1']), ['i2i1', 'h5g3'])
const request = { startFen: FEN, prefix: ['i2i1'] }
assert.deepEqual(toProbedLine(request, ['h5g3', 'a0a9'], 0.3), {
  startFen: FEN, moves: ['i2i1', 'h5g3'], prefixLength: 1, evaluation: 0.3
})
assert.equal(toProbedLine({ startFen: FEN, prefix: ['a0a9'] }, [], 0), null)
const shuffle = Array.from({ length: 10 }, () => ['a9a8', 'i1i2', 'a8a9', 'i2i1']).flat()
assert.equal(toProbedLine(request, shuffle, 0)?.moves.length, PROBED_LINE_MAX_PLIES)

console.log('reason probe planning tests passed')
