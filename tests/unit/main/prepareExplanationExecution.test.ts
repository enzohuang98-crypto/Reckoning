import { strict as assert } from 'node:assert'
import type { AnalysisSession } from '../../../src/main/storage/AnalysisSessionStore'
import { prepareExplanationExecution } from '../../../src/main/ai/prepareExplanationExecution'
import type { GenerateExplanationStartPayload } from '../../../src/shared/types/ipc'

/** 原本借用老師凍結題目當資料；老師測試移除後改用固定的開局局面。 */
interface FixtureCase {
  caseKey: string
  positionFen: string
  sideToMove: 'w' | 'b'
  attachedMove: string
  question: string
}

const ordinaryCase: FixtureCase = {
  caseKey: 'opening',
  positionFen: 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1',
  sideToMove: 'w',
  attachedMove: 'h2e2',
  question: '為什麼這步比較好？'
}

function sessionFor(testCase: FixtureCase): AnalysisSession {
  const sideToMove = testCase.sideToMove === 'w' ? 'red' : 'black'
  return {
    analysisId: `analysis-${testCase.caseKey}`,
    requestId: `request-${testCase.caseKey}`,
    createdAt: '2026-08-07T00:00:00.000Z',
    expiresAt: '2026-08-08T00:00:00.000Z',
    positionFen: testCase.positionFen,
    userMove: testCase.attachedMove,
    primaryEngineId: 'engine-primary',
    engineAnalysis: {
      positionFen: testCase.positionFen,
      sideToMove,
      userMove: testCase.attachedMove,
      displayUserMove: testCase.attachedMove,
      bestMove: 'a0a1',
      displayBestMove: '測試首選',
      scoreAfterUserMove: null,
      scoreAfterBestMove: null,
      evaluationAfterUserMove: null,
      evaluationAfterBestMove: null,
      userMoveEvaluationSource: 'unavailable',
      userMovePrincipalVariation: [testCase.attachedMove],
      displayUserMovePrincipalVariation: [testCase.attachedMove],
      depth: 1,
      candidateMoves: [],
      principalVariation: ['a0a1'],
      displayPrincipalVariation: ['測試首選'],
      incomplete: false,
      warnings: [],
      engineId: 'engine-primary',
      engineName: 'Test Engine'
    },
    moveComparison: {
      positionFen: testCase.positionFen,
      sideToMove,
      userMove: testCase.attachedMove,
      engineBestMove: 'a0a1',
      evaluationAfterUserMove: null,
      evaluationAfterBestMove: null,
      scoreDifference: null,
      mistakeLevel: 'unknown',
      depth: 1,
      confidence: 'low',
      uncertaintyReasons: ['test fixture']
    }
  }
}

function payloadFor(testCase: FixtureCase): GenerateExplanationStartPayload {
  return {
    requestId: `ai-${testCase.caseKey}`,
    analysisId: `analysis-${testCase.caseKey}`,
    provider: 'openai',
    model: 'gpt-5.6-sol',
    userLevel: 'intermediate',
    explanationStyle: 'long_analytical',
    language: 'zh-TW',
    conversationHistory: [
      {
        id: 'prelude',
        role: 'assistant',
        text: 'GENERIC-PRELUDE-MARKER-DO-NOT-SEND',
        createdAt: '2026-08-07T00:00:00.000Z'
      }
    ],
    followUpQuestion: testCase.question,
    attachedMove: testCase.attachedMove
  }
}

async function main(): Promise<void> {
  const mutablePayload = payloadFor(ordinaryCase)
  mutablePayload.followUpQuestion = undefined
  mutablePayload.conversationHistory = []
  const mutableSession = sessionFor(ordinaryCase)
  const ordinaryMove = prepareExplanationExecution(
    mutablePayload,
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.equal(ordinaryMove.interactionKind, 'ordinary')
  assert.equal(ordinaryMove.answerStrategy, 'move-comparison')
  assert.equal(ordinaryMove.executionSemanticsVersion, 2)

  const ordinaryPosition = prepareExplanationExecution(
    { ...mutablePayload, attachedMove: undefined },
    { ...mutableSession, userMove: undefined, engineAnalysis: { ...mutableSession.engineAnalysis, userMove: undefined } },
    'gpt-5.6-sol'
  )
  assert.equal(ordinaryPosition.answerStrategy, 'position-explanation')

  // P1-2：附著法但沒有歷史的具體問題直接回答，不再被當成完整一鍵解說。
  const firstQuestion = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '照我的想法走會怎樣' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.equal(firstQuestion.answerStrategy, 'conversation-follow-up')
  const explicitOverview = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '請給我完整解說' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.equal(explicitOverview.answerStrategy, 'move-comparison')
  const blankQuestion = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '   ' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.equal(blankQuestion.answerStrategy, 'move-comparison')
  const positionQuestion = prepareExplanationExecution(
    { ...mutablePayload, attachedMove: undefined, followUpQuestion: '紅方現在該怎麼走' },
    { ...mutableSession, userMove: undefined, engineAnalysis: { ...mutableSession.engineAnalysis, userMove: undefined } },
    'gpt-5.6-sol'
  )
  assert.equal(positionQuestion.answerStrategy, 'conversation-follow-up')

  // 問題裡寫了首選以外的著法：比較那幾步（優先於表單或局面先前選的著法）；那是假設的著法，不算棋手走的。
  const noMoveSession = { ...mutableSession, userMove: undefined, engineAnalysis: { ...mutableSession.engineAnalysis, userMove: undefined } }
  const typedMove = prepareExplanationExecution(
    { ...mutablePayload, attachedMove: undefined, followUpQuestion: '為什麼要走馬八進七？' },
    noMoveSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([typedMove.effective.attachedMove, typedMove.effective.comparedMoves], [undefined, ['b0c2']])
  assert.equal(typedMove.answerStrategy, 'conversation-follow-up')
  const overridesSelection = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '那马八进七呢？' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([overridesSelection.effective.attachedMove, overridesSelection.effective.comparedMoves], [undefined, ['b0c2']])
  // 老師 2026-11-07：「車八平六跟車八進五的差別」要能比；兩步都在問題裡時一起比，實戰步仍標為棋手走的。
  const comparesTwo = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '炮二平五跟馬八進七差在哪？' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([comparesTwo.effective.attachedMove, comparesTwo.effective.comparedMoves], ['h2e2', ['h2e2', 'b0c2']])
  // 只問首選好在哪：仍要比較實戰步，不能把它蓋掉（老師：為什麼我走的比較差，要預設就講）。
  const asksBest = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '為什麼要走車九進一？' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([asksBest.effective.attachedMove, asksBest.effective.comparedMoves], ['h2e2', ['h2e2']])
  // 棋手走的就是首選：沒有東西要比。
  const playedBest = prepareExplanationExecution(
    { ...mutablePayload, attachedMove: 'a0a1' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([playedBest.effective.attachedMove, playedBest.effective.comparedMoves], ['a0a1', []])
  const keepsSelection = prepareExplanationExecution(
    { ...mutablePayload, followUpQuestion: '這步為什麼不好？' },
    mutableSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([keepsSelection.effective.attachedMove, keepsSelection.effective.comparedMoves], [ordinaryCase.attachedMove, [ordinaryCase.attachedMove]])
  const illegalTyped = prepareExplanationExecution(
    { ...mutablePayload, attachedMove: undefined, followUpQuestion: '為什麼不走車一進九？' },
    noMoveSession,
    'gpt-5.6-sol'
  )
  assert.deepEqual([illegalTyped.effective.attachedMove, illegalTyped.effective.comparedMoves], [undefined, []])

  const ordinaryFollowUpPayload = payloadFor(ordinaryCase)
  const ordinaryFollowUp = prepareExplanationExecution(
    ordinaryFollowUpPayload,
    sessionFor(ordinaryCase),
    'gpt-5.6-sol'
  )
  assert.equal(ordinaryFollowUp.answerStrategy, 'conversation-follow-up')
  assert.equal(ordinaryFollowUp.effective.conversationHistory.length, 1)

  ordinaryFollowUpPayload.conversationHistory![0].text = 'mutated history'
  assert.equal(
    ordinaryFollowUp.effective.conversationHistory[0].text,
    'GENERIC-PRELUDE-MARKER-DO-NOT-SEND'
  )
  // 診斷紀錄的答題模式由 main 固定，renderer 無法指定。
  assert.equal(ordinaryFollowUp.effective.answerMode, 'research')
  assert.ok(Object.isFrozen(ordinaryFollowUp))
  assert.ok(Object.isFrozen(ordinaryFollowUp.effective))
  assert.ok(Object.isFrozen(ordinaryFollowUp.effective.conversationHistory))
  assert.equal(Object.getOwnPropertySymbols(ordinaryFollowUp).length, 1)

  console.log('Prepared explanation execution checks passed.')
}

void main()
