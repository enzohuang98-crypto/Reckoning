/**
 * 解說前的理由驗證：照 reasonProbes 的規劃分兩輪問引擎，把結果交給 verifiedReasons 判斷。
 *
 * 盡力而為：沒有引擎、單一探測失敗或整體逾時，就只回傳已經問到的部分——少一項證據只會讓
 * 對應的理由不成立，不會讓未經驗證的理由混進來。只有使用者取消才往外丟。
 */

import type { PieceColor } from '@shared/types/BoardState'
import type { ProbedLine, ReasonProbes } from '@shared/types/EngineAnalysis'
import {
  planFirstRound,
  planSecondRound,
  type ProbeRequest,
  type ReasonTarget
} from '@shared/logic/analysis/reasonProbes'
import type { PikafishAdapter } from '../../engine/PikafishAdapter'
import { REASON_PROBE_CONCURRENCY, REASON_PROBE_DEADLINE_MS, REASON_PROBE_ENGINE_MS } from './budget'

export type LineEvaluator = Pick<PikafishAdapter, 'evaluateLine'>

/**
 * 同一個引擎、同一條線的探測只算一次：追問同一局面時直接沿用，前後兩次的理由也就一致
 * （老師指出「每次答案不同」；引擎短搜尋本來就會有小差異，重算只會放大它）。
 */
const probeCache = new Map<string, ProbedLine>()
const PROBE_CACHE_LIMIT = 200

function cacheKey(engineKey: string, request: ProbeRequest, perspective: PieceColor): string {
  return [engineKey, perspective, request.startFen, ...request.prefix].join('|')
}

function remember(key: string, line: ProbedLine): void {
  if (probeCache.size >= PROBE_CACHE_LIMIT) {
    const oldest = probeCache.keys().next().value
    if (oldest !== undefined) probeCache.delete(oldest)
  }
  probeCache.set(key, line)
}

/** 測試用：清掉探測快取。 */
export function clearReasonProbeCache(): void {
  probeCache.clear()
}

export interface ReasonResearch {
  probes: ReasonProbes
  /** 實際送引擎的輪數（全部命中快取時為 0）。 */
  engineRounds: number
}

export async function researchReasons(
  evaluator: LineEvaluator,
  engineKey: string,
  target: ReasonTarget & { perspective: PieceColor },
  signal: AbortSignal
): Promise<ReasonResearch> {
  const first = planFirstRound(target)
  if (!first) return { probes: { compared: [], siblings: [] }, engineRounds: 0 }

  const controller = new AbortController()
  const forwardAbort = (): void => controller.abort()
  if (signal.aborted) controller.abort()
  else signal.addEventListener('abort', forwardAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), REASON_PROBE_DEADLINE_MS)
  let active = 0
  let searched = false
  const waiting: Array<() => void> = []

  const ask = async (request: ProbeRequest | undefined): Promise<ProbedLine | undefined> => {
    if (!request) return undefined
    const key = cacheKey(engineKey, request, target.perspective)
    const cached = probeCache.get(key)
    if (cached) return cached
    if (active >= REASON_PROBE_CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve))
    active += 1
    try {
      if (controller.signal.aborted) return undefined
      searched = true
      const line = await evaluator.evaluateLine(request, target.perspective, {
        movetimeMs: REASON_PROBE_ENGINE_MS,
        signal: controller.signal
      })
      if (!line) return undefined
      remember(key, line)
      return line
    } catch {
      return undefined
    } finally {
      active -= 1
      waiting.shift()?.()
    }
  }

  try {
    const [best, threat, followUp, compared, siblings] = await Promise.all([
      ask(first.best),
      ask(first.threat),
      ask(first.followUp),
      Promise.all(first.compared.map(async ({ move, after }) => ({ move, after: await ask(after) }))),
      Promise.all(
        first.siblings.map(async ({ move, check, after }) => ({ move, check, after: await ask(after) }))
      )
    ])
    if (signal.aborted) throw new DOMException('Request cancelled', 'AbortError')
    let engineRounds = searched ? 1 : 0
    searched = false
    const second = planSecondRound(target, { threat, followUp, compared })
    const [threatAfterBest, followUpNow, replies] = await Promise.all([
      ask(second.threatAfterBest),
      ask(second.followUpNow),
      Promise.all(
        second.compared.map(async (item) => {
          const [withThreat, replyAfterBest] = await Promise.all([
            ask(item.withThreat),
            ask(item.replyAfterBest)
          ])
          return { withThreat, replyAfterBest }
        })
      )
    ])
    if (signal.aborted) throw new DOMException('Request cancelled', 'AbortError')
    engineRounds += searched ? 1 : 0
    return {
      probes: {
        best,
        threat,
        threatAfterBest,
        followUp,
        followUpNow,
        compared: compared.map((item, index) => ({ ...item, ...replies[index] })),
        siblings
      },
      engineRounds
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', forwardAbort)
  }
}
