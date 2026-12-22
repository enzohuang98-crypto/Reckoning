import assert from 'node:assert/strict'
import { findQuestionMoves } from '../../../src/shared/logic/ai/questionMove'
import { parseFen } from '../../../src/shared/logic/board/fen'
import type { BoardState } from '../../../src/shared/types/BoardState'

function board(fen: string): BoardState {
  const parsed = parseFen(fen)
  assert.ok(parsed.valid, fen)
  return (parsed as { valid: true; board: BoardState }).board
}

const opening = board('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1')

// 紅方：中文數字、繁簡與異體字都認得。
assert.deepEqual(findQuestionMoves(opening, '為什麼要走炮二平五？'), ['h2e2'])
assert.deepEqual(findQuestionMoves(opening, '为什么走马八进七'), ['b0c2'])
assert.deepEqual(findQuestionMoves(opening, '砲二平五好嗎'), ['h2e2'])
assert.deepEqual(findQuestionMoves(opening, '象三進五可以嗎'), ['g0e2'], '紅方寫成「象」也算相三進五')
// 好幾步時全部列出（依出現順序、不重複），不合法的略過。
assert.deepEqual(findQuestionMoves(opening, '車一進九還是炮八平五？'), ['b2e2'])
assert.deepEqual(findQuestionMoves(opening, '炮二平五跟馬八進七差在哪？炮二平五比較好嗎'), ['h2e2', 'b0c2'])
// 沒寫著法、不合法，或講的是對方的著法（黑方有同名的馬2進3）時不猜。
assert.deepEqual(findQuestionMoves(opening, '這步為什麼不好？'), [])
assert.deepEqual(findQuestionMoves(opening, '為什麼不走車一進九？'), [])
assert.deepEqual(findQuestionMoves(opening, '黑方馬2進3之後呢？'), [])

// 黑方：阿拉伯數字（含全形）。
const blackToMove = board('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1')
assert.deepEqual(findQuestionMoves(blackToMove, '馬8進7的原因？'), ['h9g7'])
assert.deepEqual(findQuestionMoves(blackToMove, '马２进３呢'), ['b9c7'])
assert.deepEqual(findQuestionMoves(blackToMove, '馬八進七'), [], '紅方也有馬八進七，不能當成黑方的馬8進7')

// 老師 2026-11-07：黑方走，問題卻用中文數字寫「車八平六跟車八進五」。紅方沒有同名著法，不會認錯。
const teacher = board('r1bakab2/9/1cn3n1c/p3p1p1p/2PC3r1/6P2/P3P3P/1C4N2/9/RNBAKABR1 b - - 4 7')
assert.deepEqual(findQuestionMoves(teacher, '車八平六跟車八進五的差別'), ['h5f5', 'h5h0'])
assert.deepEqual(findQuestionMoves(teacher, '车8平6跟车8进5的差别'), ['h5f5', 'h5h0'])

console.log('question move tests passed')
