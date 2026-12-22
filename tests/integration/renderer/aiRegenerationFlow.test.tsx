import assert from 'node:assert/strict'
import * as React from 'react'
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer
} from 'react-test-renderer'
import {
  AnalysisPanel,
  type AnalysisPanelHandle
} from '../../../src/renderer/src/features/analysis/AnalysisPanel'
import type { ActualMoveSelection } from '../../../src/renderer/src/features/analysis/types'
import { compareMove } from '../../../src/shared/logic/analysis/MoveComparisonService'
import { parseFen } from '../../../src/shared/logic/board/fen'
import { START_FEN, type BoardState } from '../../../src/shared/types/BoardState'
import type {
  EngineAnalysis,
  EngineCandidateMove,
  EngineScore
} from '../../../src/shared/types/EngineAnalysis'
import type {
  EngineInstallation,
  EngineRegistrySnapshot
} from '../../../src/shared/types/EngineRegistry'
import { DEFAULT_SETTINGS, type AppSettings } from '../../../src/shared/types/Settings'
import type {
  AnalyzePositionStartPayload,
  EngineAnalysisErrorPayload,
  EngineAnalysisProgressPayload,
  EngineAnalysisResultPayload,
  GenerateExplanationChunkPayload,
  GenerateExplanationDonePayload,
  GenerateExplanationErrorPayload,
  GenerateExplanationStartPayload,
  RendererApi
} from '../../../src/shared/types/ipc'
import type { AIConversation } from '../../../src/shared/types/AppData'
import type { HarnessProgressPayload } from '../../../src/shared/types/Harness'
import { AI_REQUEST_DEADLINE_MS } from '../../../src/renderer/src/features/analysis/liveAnalysis'

interface PendingTimer {
  callback: () => void
  delayMs: number
}

function textContent(node: ReactTestInstance): string {
  return node.children
    .map((child) => (typeof child === 'string' ? child : textContent(child)))
    .join('')
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

function startingBoard(): BoardState {
  const parsed = parseFen(START_FEN)
  if (!parsed.valid) throw new Error(parsed.message)
  return parsed.board
}

function installation(): EngineInstallation {
  return {
    id: 'primary-engine',
    profileId: 'pikafish',
    displayName: 'Pikafish',
    executablePath: 'C:\\Engines\\pikafish.exe',
    protocol: 'uci',
    detectedName: 'Pikafish',
    enabled: true,
    verified: true,
    capabilities: {
      multiPv: true,
      configurableThreads: false,
      configurableHash: false
    }
  }
}

function score(cp: number, source: EngineScore['source']): EngineScore {
  return {
    type: 'cp',
    cp,
    value: cp / 100,
    comparableValue: cp / 100,
    raw: `score cp ${cp}`,
    displayText: `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`,
    wasInverted: false,
    source
  }
}

function engineAnalysis(): EngineAnalysis {
  const bestScore = score(80, 'root_analysis')
  const userScore = score(20, 'candidate_move')
  return {
    positionFen: START_FEN,
    sideToMove: 'red',
    userMove: 'h2e2',
    displayUserMove: '炮二平五',
    bestMove: 'c3c4',
    displayBestMove: '兵七進一',
    scoreAfterUserMove: userScore,
    scoreAfterBestMove: bestScore,
    evaluationAfterUserMove: userScore.comparableValue,
    evaluationAfterBestMove: bestScore.comparableValue,
    userMoveEvaluationSource: 'candidate_move',
    userMovePrincipalVariation: ['h2e2', 'h9g7'],
    displayUserMovePrincipalVariation: ['炮二平五', '馬8進7'],
    depth: 12,
    candidateMoves: [
      {
        move: 'c3c4',
        displayMove: '兵七進一',
        score: bestScore,
        evaluation: bestScore.comparableValue,
        depth: 12,
        principalVariation: ['c3c4', 'h9g7'],
        displayPrincipalVariation: ['兵七進一', '馬8進7']
      },
      {
        move: 'h2e2',
        displayMove: '炮二平五',
        score: userScore,
        evaluation: userScore.comparableValue,
        depth: 12,
        principalVariation: ['h2e2', 'h9g7'],
        displayPrincipalVariation: ['炮二平五', '馬8進7']
      }
    ],
    principalVariation: ['c3c4', 'h9g7'],
    displayPrincipalVariation: ['兵七進一', '馬8進7'],
    analysisTimeMs: 1_000,
    incomplete: false,
    warnings: [],
    engineId: 'primary-engine',
    engineName: 'Pikafish'
  }
}

function analysisResult(requestId: string): EngineAnalysisResultPayload {
  const analysis = engineAnalysis()
  return {
    requestId,
    analysisId: 'analysis-original',
    engineAnalysis: analysis,
    moveComparison: compareMove(analysis)
  }
}

function findButton(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  const button = renderer.root
    .findAllByType('button')
    .find((candidate) => textContent(candidate) === label)
  assert.ok(button, `應找到「${label}」按鈕`)
  return button
}

async function main(): Promise<void> {
  const registry: EngineRegistrySnapshot = {
    activeEngineId: 'primary-engine',
    installations: [installation()]
  }
  const engineStarts: AnalyzePositionStartPayload[] = []
  const engineCancels: string[] = []
  const aiStarts: GenerateExplanationStartPayload[] = []
  const aiCancels: string[] = []
  const timers = new Map<number, PendingTimer>()
  const copied: string[] = []
  const conversationChanges: Array<AIConversation | null> = []
  let conversation = null as AIConversation | null
  let engineResultListener: ((payload: EngineAnalysisResultPayload) => void) | null = null
  let engineProgressListener: ((payload: EngineAnalysisProgressPayload) => void) | null = null
  let engineErrorListener: ((payload: EngineAnalysisErrorPayload) => void) | null = null
  let aiChunkListener: ((payload: GenerateExplanationChunkPayload) => void) | null = null
  let aiDoneListener: ((payload: GenerateExplanationDonePayload) => void) | null = null
  let aiErrorListener: ((payload: GenerateExplanationErrorPayload) => void) | null = null
  let harnessProgressListener: ((payload: HarnessProgressPayload) => void) | null = null
  let nextTimerId = 1

  const api = {
    engine: {
      startAnalysis: (payload: AnalyzePositionStartPayload) => engineStarts.push(payload),
      cancelAnalysis: (requestId: string) => engineCancels.push(requestId),
      onAnalysisResult: (listener: (payload: EngineAnalysisResultPayload) => void) => {
        engineResultListener = listener
        return () => {
          if (engineResultListener === listener) engineResultListener = null
        }
      },
      onAnalysisProgress: (listener: (payload: EngineAnalysisProgressPayload) => void) => {
        engineProgressListener = listener
        return () => {
          if (engineProgressListener === listener) engineProgressListener = null
        }
      },
      onAnalysisError: (listener: (payload: EngineAnalysisErrorPayload) => void) => {
        engineErrorListener = listener
        return () => {
          if (engineErrorListener === listener) engineErrorListener = null
        }
      },
      status: async () => ({
        engineId: 'primary-engine',
        available: true,
        engineName: 'Pikafish',
        protocol: 'uci' as const
      }),
      test: async () => ({ ok: true, protocol: 'uci' as const }),
      listInstallations: async () => registry,
      selectInstallation: async () => registry
    },
    ai: {
      startExplanation: (payload: GenerateExplanationStartPayload) => aiStarts.push(payload),
      cancelExplanation: (requestId: string) => aiCancels.push(requestId),
      onExplanationChunk: (listener: (payload: GenerateExplanationChunkPayload) => void) => {
        aiChunkListener = listener
        return () => {
          if (aiChunkListener === listener) aiChunkListener = null
        }
      },
      onExplanationDone: (listener: (payload: GenerateExplanationDonePayload) => void) => {
        aiDoneListener = listener
        return () => {
          if (aiDoneListener === listener) aiDoneListener = null
        }
      },
      onExplanationError: (listener: (payload: GenerateExplanationErrorPayload) => void) => {
        aiErrorListener = listener
        return () => {
          if (aiErrorListener === listener) aiErrorListener = null
        }
      },
      onHarnessProgress: (listener: (payload: HarnessProgressPayload) => void) => {
        harnessProgressListener = listener
        return () => {
          if (harnessProgressListener === listener) harnessProgressListener = null
        }
      },
      setHarnessFeedback: async () => ({ ok: true as const })
    }
  } as unknown as RendererApi

  const fakeWindow = {
    api,
    setTimeout: (handler: TimerHandler, delay = 0): number => {
      assert.equal(typeof handler, 'function')
      const id = nextTimerId++
      timers.set(id, { callback: handler as () => void, delayMs: delay })
      return id
    },
    clearTimeout: (id: number): void => {
      timers.delete(id)
    },
    setInterval: (): number => nextTimerId++,
    clearInterval: (): void => undefined
  } as unknown as Window & typeof globalThis

  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: fakeWindow
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (value: string): Promise<void> => {
          copied.push(value)
        }
      }
    }
  })

  const board = startingBoard()
  const actualMove: ActualMoveSelection = {
    selectionId: 'selection-original',
    positionFen: START_FEN,
    move: 'h2e2',
    displayMove: '炮二平五',
    plyIndex: 0,
    selectedAt: Date.now()
  }
  const originalSettings: AppSettings = {
    ...DEFAULT_SETTINGS,
    aiModel: 'original-model'
  }
  const changedSettings: AppSettings = {
    ...originalSettings,
    aiModel: 'changed-after-failure-model'
  }
  const panelRef = React.createRef<AnalysisPanelHandle>()
  let openAiSettings = 0
  const callbacks = {
    onActiveViewChange: () => undefined,
    onConversationChange: (next: AIConversation | null) => {
      conversation = next
      conversationChanges.push(next)
    },
    onResult: () => undefined,
    onReplayCandidates: (_: EngineCandidateMove[]) => undefined,
    onExplanation: () => undefined,
    onStatusChange: () => undefined,
    onOpenAiSettings: () => { openAiSettings += 1 }
  }
  const panel = (settings: AppSettings, selection: ActualMoveSelection | null = actualMove) => (
    <AnalysisPanel
      ref={panelRef}
      visible
      activeView="coach"
      liveDockElement={null}
      detailsDockElement={null}
      board={board}
      settings={settings}
      submittedGuess={null}
      actualMove={selection}
      conversation={conversation}
      {...callbacks}
    />
  )

  let renderer = null as ReactTestRenderer | null
  try {
    await act(async () => {
      renderer = create(panel(originalSettings))
      await flushMicrotasks()
    })
    assert.ok(renderer)
    assert.equal(engineStarts.length, 1, '選取實戰步應先完成一次引擎分析')
    assert.ok(engineResultListener)
    act(() => {
      engineResultListener?.(analysisResult(engineStarts[0].requestId))
    })

    act(() => panelRef.current?.requestExplanation())
    assert.equal(aiStarts.length, 1)
    const firstAiRequest = aiStarts[0]
    assert.ok(aiDoneListener)
    act(() => {
      aiDoneListener?.({
        requestId: firstAiRequest.requestId,
        finalText: 'OLD_ANSWER_MUST_REMAIN_VISIBLE'
      })
    })
    await act(async () => {
      renderer?.update(panel(originalSettings))
      await flushMicrotasks()
    })
    assert.match(textContent(renderer.root), /OLD_ANSWER_MUST_REMAIN_VISIBLE/)
    assert.equal(conversationChanges.at(-1)?.messages.at(-1)?.text, 'OLD_ANSWER_MUST_REMAIN_VISIBLE')
    conversationChanges.length = 0

    const followUpInput = renderer.root.findByProps({ 'aria-label': 'AI 追問' })
    act(() => followUpInput.props.onChange({ target: { value: 'WHY_FOLLOW_UP' } }))
    act(() => findButton(renderer!, '追問').props.onClick())
    assert.equal(aiStarts.length, 2, '追問應建立一個新請求')
    const followUpRequest = aiStarts[1]
    assert.equal(followUpRequest.followUpQuestion, 'WHY_FOLLOW_UP')
    act(() => {
      aiDoneListener?.({
        requestId: followUpRequest.requestId,
        finalText: 'FOLLOW_UP_ANSWER'
      })
    })
    await act(async () => {
      renderer?.update(panel(originalSettings))
      await flushMicrotasks()
    })
    conversationChanges.length = 0

    act(() => {
      panelRef.current?.requestExplanation()
    })
    assert.equal(aiStarts.length, 3, '成功追問後重新解說應建立一個新請求')
    const failedRegeneration = aiStarts[2]
    assert.equal(failedRegeneration.followUpQuestion, undefined)
    assert.match(
      textContent(renderer.root),
      /OLD_ANSWER_MUST_REMAIN_VISIBLE/,
      '重新解說進行中仍必須可讀舊回答'
    )
    assert.ok(aiErrorListener)
    act(() => {
      aiErrorListener?.({
        requestId: failedRegeneration.requestId,
        code: 'provider_error',
        message: '目前模型暫時無法完成請求 (502)。',
        diagnostic: {
          stage: 'generation',
          category: 'provider_unavailable',
          retryable: true,
          httpStatus: 502,
          message: '目前模型暫時無法完成請求 (502)。'
        }
      })
    })
    assert.match(textContent(renderer.root), /OLD_ANSWER_MUST_REMAIN_VISIBLE/)
    // P1-7：純文字錯誤改為「一句人話＋明確行動」的錯誤卡。
    assert.match(textContent(renderer.root), /這個模型暫時無法回應/)
    assert.ok(findButton(renderer!, '重試'), '502 錯誤卡應提供重試')
    assert.ok(findButton(renderer!, '複製診斷資訊'), '錯誤卡應提供複製診斷資訊')
    assert.equal(
      conversationChanges.includes(null),
      false,
      '502 不得清除已儲存的對話'
    )
    act(() => findButton(renderer!, '更換模型').props.onClick())
    assert.equal(openAiSettings, 1, '502 應提供前往 AI 設定的可操作入口')
    act(() => {
      findButton(renderer!, '複製').props.onClick()
    })
    await flushMicrotasks()
    assert.match(copied.at(-1) ?? '', /OLD_ANSWER_MUST_REMAIN_VISIBLE/)

    await act(async () => {
      renderer?.update(panel(changedSettings))
      await flushMicrotasks()
    })
    act(() => {
      panelRef.current?.requestExplanation()
    })
    assert.equal(aiStarts.length, 4, '502 後可以針對同一局面重試')
    const successfulRegeneration = aiStarts[3]
    assert.notEqual(successfulRegeneration.requestId, failedRegeneration.requestId)
    assert.equal(successfulRegeneration.analysisId, firstAiRequest.analysisId)
    assert.equal(successfulRegeneration.model, firstAiRequest.model)
    assert.equal(successfulRegeneration.attachedMove, firstAiRequest.attachedMove)
    assert.equal(successfulRegeneration.userLevel, firstAiRequest.userLevel)
    assert.equal(successfulRegeneration.language, firstAiRequest.language)
    act(() => {
      aiDoneListener?.({
        requestId: successfulRegeneration.requestId,
        finalText: 'NEW_ANSWER_REPLACES_OLD_ONLY_AFTER_SUCCESS'
      })
    })
    await act(async () => {
      renderer?.update(panel(changedSettings))
      await flushMicrotasks()
    })
    assert.match(textContent(renderer.root), /NEW_ANSWER_REPLACES_OLD_ONLY_AFTER_SUCCESS/)
    assert.doesNotMatch(textContent(renderer.root), /OLD_ANSWER_MUST_REMAIN_VISIBLE/)

    conversationChanges.length = 0
    act(() => {
      panelRef.current?.requestExplanation()
    })
    assert.equal(aiStarts.length, 5)
    const timedOutRegeneration = aiStarts[4]
    assert.equal(
      timedOutRegeneration.model,
      changedSettings.aiModel,
      '成功完成上一個再生成後，新的再生成應使用目前設定模型'
    )
    const timeout = [...timers.entries()].find(([, timer]) =>
      timer.delayMs >= AI_REQUEST_DEADLINE_MS - 1_000
    )
    assert.ok(timeout, '再生成必須保有既有的 120 秒 deadline')
    timers.delete(timeout[0])
    act(() => timeout[1].callback())
    assert.equal(aiCancels.at(-1), timedOutRegeneration.requestId)
    assert.match(textContent(renderer.root), /NEW_ANSWER_REPLACES_OLD_ONLY_AFTER_SUCCESS/)
    assert.match(textContent(renderer.root), /120 秒內未完成/)
    assert.equal(conversationChanges.includes(null), false, 'timeout 不得清除舊對話')

    act(() => {
      panelRef.current?.requestExplanation()
    })
    assert.equal(aiStarts.length, 6)
    const cancelledRegeneration = aiStarts[5]
    assert.equal(cancelledRegeneration.model, timedOutRegeneration.model)
    assert.equal(cancelledRegeneration.analysisId, timedOutRegeneration.analysisId)
    assert.equal(cancelledRegeneration.userLevel, timedOutRegeneration.userLevel)
    assert.equal(cancelledRegeneration.language, timedOutRegeneration.language)
    act(() => {
      aiErrorListener?.({
        requestId: cancelledRegeneration.requestId,
        code: 'cancelled',
        message: '使用者取消'
      })
    })
    assert.match(textContent(renderer.root), /NEW_ANSWER_REPLACES_OLD_ONLY_AFTER_SUCCESS/)
    assert.match(textContent(renderer.root), /已取消生成；追問內容仍保留/)
    assert.equal(conversationChanges.includes(null), false, '取消不得清除舊對話')

    act(() => {
      panelRef.current?.requestExplanation()
    })
    assert.equal(aiStarts.length, 7)
    const staleRegeneration = aiStarts[6]
    const switchedMove: ActualMoveSelection = {
      ...actualMove,
      selectionId: 'selection-switched-target',
      move: 'b2e2',
      displayMove: '炮八平五',
      plyIndex: 1,
      selectedAt: Date.now()
    }
    act(() => {
      renderer?.update(panel(changedSettings, switchedMove))
    })
    assert.equal(aiCancels.at(-1), staleRegeneration.requestId)
    act(() => {
      aiDoneListener?.({
        requestId: staleRegeneration.requestId,
        finalText: 'STALE_RESPONSE_MUST_NEVER_OVERWRITE_NEW_TARGET'
      })
    })
    assert.doesNotMatch(textContent(renderer.root), /STALE_RESPONSE_MUST_NEVER_OVERWRITE_NEW_TARGET/)

    // 走回先前解說過的局面：表單已清空，追問「這步」仍要帶著那段解說比較的著法。
    assert.equal(conversation?.move, 'h2e2')
    assert.equal(conversation?.displayMove, '炮二平五')
    await act(async () => {
      renderer?.update(panel(changedSettings, null))
      await flushMicrotasks()
    })
    const autoStart = [...timers.entries()].find(([, timer]) => timer.delayMs <= 320)
    assert.ok(autoStart, '回到局面後會自動重新分析')
    timers.delete(autoStart[0])
    act(() => autoStart[1].callback())
    const positionOnly = analysisResult(engineStarts.at(-1)!.requestId)
    delete positionOnly.engineAnalysis.userMove
    act(() => engineResultListener?.(positionOnly))
    const restoredInput = renderer.root.findByProps({ 'aria-label': 'AI 追問' })
    act(() => restoredInput.props.onChange({ target: { value: '那這步怎麼補救？' } }))
    act(() => findButton(renderer!, '追問').props.onClick())
    assert.equal(aiStarts.at(-1)?.followUpQuestion, '那這步怎麼補救？')
    assert.equal(aiStarts.at(-1)?.attachedMove, 'h2e2')

    console.log('AI regeneration retention renderer flow: passed')
  } finally {
    if (renderer) act(() => renderer?.unmount())
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
