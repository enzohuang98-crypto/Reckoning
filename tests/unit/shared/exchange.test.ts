/** 交換划不划算、是不是真的威脅。局面多半來自老師 2026-11-07 指出的「盲子」。 */
import assert from 'node:assert/strict'
import {
  captureOptions,
  exchangeNet,
  newAttack,
  playOnGrid,
  safeChecks
} from '../../../src/shared/logic/analysis/exchange'
import { newShape, shapesOf } from '../../../src/shared/logic/board/shapes'
import { parseFen } from '../../../src/shared/logic/board/fen'
import type { BoardGrid } from '../../../src/shared/types/BoardState'

function grid(fen: string): BoardGrid {
  const parsed = parseFen(fen)
  assert.ok(parsed.valid, fen)
  return (parsed as { valid: true; board: { grid: BoardGrid } }).board.grid
}

const start = grid('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1')
// 開局炮打馬：吃馬 4、被車吃回炮 4.5，虧半子；不是威脅。
assert.equal(exchangeNet(start, 'h2h9'), -0.5)
assert.equal(captureOptions(start, 'red').every((option) => option.net < 0), true)
// 炮二平五之後要吃中卒（此時沒有子保護）。
assert.equal(newAttack(start, 'h2e2')?.piece, 'pawn')
assert.equal(newAttack(start, 'b0c2'), null, '馬八進七沒有新的威脅')

// 老師題 1：馬五進七吃士是大子換小子（會被吃回），車四進三是送車。
const mid1 = grid('3ak1b2/4a4/4b4/4N3R/2p1r4/P3p1B2/2P1c4/4B4/4A4/3AK4 w - - 0 1')
assert.equal(newAttack(mid1, 'e6g7'), null, '馬跳過去吃不到划算的子')
const afterRook = playOnGrid(mid1, 'i6f6')
assert.ok(exchangeNet(afterRook, 'f6f9') < 0, '車四進三被將吃掉，是送車')
// 對手的卒5平6 接著要吃相：吃了不會虧，是真的威脅。
assert.equal(newAttack(mid1, 'e4f4')?.piece, 'elephant')

// 老師題 4：黑車平 6 之後看紅四路仕，吃仕會被帥吃回，是盲子。
const mid4 = grid('r1bakab2/9/1cn3n1c/p3p1p1p/2PC3r1/6P2/P3P3P/1C4N2/9/RNBAKABR1 b - - 4 7')
const afterMove = playOnGrid(mid4, 'h5f5')
assert.ok(exchangeNet(afterMove, 'f5f0') < 0)
assert.notEqual(newAttack(mid4, 'h5f5')?.piece, 'advisor')

// 老師題 6：仕五進六之後黑車有吃不掉的將軍，仕五進四之後沒有。
const end2 = grid('5k3/9/4br3/3NR4/2b6/9/9/8B/4A4/2BAK4 w - - 0 1')
assert.ok(safeChecks(playOnGrid(end2, 'e1d2'), 'black').includes('f7f0'))
assert.equal(safeChecks(playOnGrid(end2, 'e1f2'), 'black').includes('f7f0'), false)

// 老師題 3：炮五進四吃中卒後形成空頭炮；開局的中炮前面有兵卒，不是。
const open1 = grid('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR w - - 1 1')
const empty = playOnGrid(open1, 'e2e6')
assert.equal(newShape(open1, empty, 'red'), 'empty_center_cannon')
assert.deepEqual([...shapesOf(open1, 'red')], [])
// 中間墊一個子就不是空頭炮。
assert.deepEqual([...shapesOf(playOnGrid(empty, 'g9e7'), 'red')], [])

console.log('exchange and shape tests passed')
