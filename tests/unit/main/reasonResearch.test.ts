/** 理由驗證的執行：分兩輪、限制同時搜尋數、部分失敗只少證據、取消會停。引擎用假的，只看流程。 */
import assert from 'node:assert/strict'
import { REASON_PROBE_CONCURRENCY, REASON_PROBE_ENGINE_MS } from '../../../src/main/ai/explain/budget'
import {
  clearReasonProbeCache,
  researchReasons,
  type LineEvaluator
} from '../../../src/main/ai/explain/reasonResearch'
import { toProbedLine, type ProbeRequest } from '../../../src/shared/logic/analysis/reasonProbes'

const FEN = 'r1bak3r/4a4/2n1bc1c1/2p1p3p/p5pn1/2P6/P3P1P1P/C1N1B1N1C/4A4/1RBAK3R w - - 0 1'
const target = { positionFen: FEN, bestMove: 'i2i1', comparedMoves: ['i0f0', 'c2d4', 'b0b3'], perspective: 'red' as const }

/** 對手一律接馬8進7（不合法就接卒1進1），己方接車一平二。 */
function engineLine(request: ProbeRequest): string[] {
  const black = request.startFen.includes(' b ') !== (request.prefix.length % 2 === 1)
  return black ? (request.prefix.includes('h5g3') ? ['a5a4'] : ['h5g3']) : ['i0h0']
}

async function main(): Promise<void> {
  clearReasonProbeCache()
  let running = 0
  let peak = 0
  const asked: ProbeRequest[] = []
  const evaluator: LineEvaluator = {
    evaluateLine: async (request, perspective, options) => {
      assert.equal(perspective, 'red')
      assert.equal(options.movetimeMs, REASON_PROBE_ENGINE_MS)
      asked.push(request)
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return toProbedLine(request, engineLine(request), 0.2)
    }
  }
  const signal = new AbortController().signal
  const first = await researchReasons(evaluator, 'engine-a', target, signal)
  assert.equal(first.engineRounds, 2)
  assert.equal(peak, REASON_PROBE_CONCURRENCY)
  assert.deepEqual(first.probes.compared.map((item) => item.move), ['i0f0', 'c2d4', 'b0b3'])
  // 每一步的結果要對到自己那一步，不能錯位。
  for (const item of first.probes.compared) {
    assert.equal(item.after?.moves[0], item.move)
    assert.deepEqual(item.withThreat?.moves.slice(0, 2), [item.move, 'h5g3'])
    assert.deepEqual(item.replyAfterBest?.moves.slice(0, 2), ['i2i1', 'h5g3'])
  }

  // 再問一次全部沿用；換一個引擎就要重問。
  const before = asked.length
  const cached = await researchReasons(evaluator, 'engine-a', target, signal)
  assert.equal(asked.length, before)
  assert.equal(cached.engineRounds, 0)
  assert.deepEqual(cached.probes, first.probes)
  await researchReasons(evaluator, 'engine-b', target, signal)
  assert.ok(asked.length > before)

  // 單一探測失敗：其他證據照用，而且失敗的不會被記住，下次會再問。
  clearReasonProbeCache()
  let broken = true
  const flaky: LineEvaluator = {
    evaluateLine: async (request) => {
      if (broken && request.prefix[0] === 'i2i1' && request.prefix.length === 1) throw new Error('crash')
      return toProbedLine(request, engineLine(request), 0.2)
    }
  }
  const partial = await researchReasons(flaky, 'engine-a', target, signal)
  assert.equal(partial.probes.best, undefined)
  assert.ok(partial.probes.threat)
  broken = false
  assert.ok((await researchReasons(flaky, 'engine-a', target, signal)).probes.best)

  // 首選不合法：不問引擎。
  const none = await researchReasons(evaluator, 'engine-a', { ...target, bestMove: 'a0a9' }, signal)
  assert.deepEqual(none, { probes: { compared: [], siblings: [] }, engineRounds: 0 })

  // 使用者取消：往外丟 AbortError，並把取消傳給引擎。
  clearReasonProbeCache()
  const controller = new AbortController()
  let stopped = 0
  const hanging: LineEvaluator = {
    evaluateLine: (_request, _perspective, options) =>
      new Promise((_resolve, reject) =>
        options.signal!.addEventListener('abort', () => {
          stopped += 1
          reject(new DOMException('aborted', 'AbortError'))
        })
      )
  }
  const pending = researchReasons(hanging, 'engine-a', target, controller.signal)
  setTimeout(() => controller.abort(), 10)
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(stopped, REASON_PROBE_CONCURRENCY)

  // 送出前就取消了：一次都不問引擎。
  const beforeCancelled = asked.length
  clearReasonProbeCache()
  await assert.rejects(researchReasons(evaluator, 'engine-a', target, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(asked.length, beforeCancelled)

  console.log('reason research tests passed')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
