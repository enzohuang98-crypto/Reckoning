import type { ConversationMessage } from '@shared/types/AppData'
import type {
  ExplanationAnswerStrategy,
  ExplanationInteractionKind,
  HarnessAnswerMode
} from '@shared/types/Harness'
import { EXPLANATION_EXECUTION_SEMANTICS_VERSION } from '@shared/types/Harness'
import type { GenerateExplanationStartPayload } from '@shared/types/ipc'
import { parseFen } from '@shared/logic/board/fen'
import { findQuestionMoves } from '@shared/logic/ai/questionMove'
import type { AnalysisSession } from '../storage/AnalysisSessionStore'

const PREPARED_EXECUTION = Symbol('PreparedExplanationExecution')

/**
 * 診斷紀錄（HarnessTrace.mode）沿用的答題模式。v1 Harness 刪除後（P4-1）只剩這一種，
 * 保留欄位讓新舊診斷紀錄格式一致。
 */
const ANSWER_MODE: HarnessAnswerMode = 'research'

export interface EffectiveExplanationInput {
  readonly requestId: string
  readonly analysisId: string
  readonly provider: GenerateExplanationStartPayload['provider']
  readonly model: string
  readonly baseUrl?: string
  readonly userLevel: GenerateExplanationStartPayload['userLevel']
  readonly explanationStyle: GenerateExplanationStartPayload['explanationStyle']
  readonly language: GenerateExplanationStartPayload['language']
  readonly conversationHistory: readonly ConversationMessage[]
  readonly followUpQuestion?: string
  /** 棋手的著法（實戰或畫面上選的）。 */
  readonly attachedMove?: string
  /** 要和首選比較的著法（不含首選）。 */
  readonly comparedMoves: readonly string[]
  readonly userMoveReason?: string
  readonly answerMode: HarnessAnswerMode
  readonly engineId?: string
  readonly session: Readonly<AnalysisSession>
}

export type PreparedExplanationExecution = Readonly<{
  readonly [PREPARED_EXECUTION]: true
  interactionKind: ExplanationInteractionKind
  answerStrategy: ExplanationAnswerStrategy
  effective: Readonly<EffectiveExplanationInput>
  executionSemanticsVersion: typeof EXPLANATION_EXECUTION_SEMANTICS_VERSION
}>

function cloneAndFreeze<T>(value: T): T {
  const cloned = structuredClone(value)
  freezeDeep(cloned)
  return cloned
}

function freezeDeep<T>(value: T): T {
  const freeze = (item: unknown): void => {
    if (typeof item !== 'object' || item === null || Object.isFrozen(item)) return
    for (const nested of Object.values(item)) freeze(nested)
    Object.freeze(item)
  }
  freeze(value)
  return value
}

function ordinaryStrategy(
  question: string | undefined,
  history: readonly ConversationMessage[],
  hasMove: boolean
): ExplanationAnswerStrategy {
  const focusedQuestion = question?.trim() ?? ''
  const asksOverview =
    /完整|全面|整體|整体|full|complete|overview|^(?:請|请)?(?:解釋|解释|分析|講解|讲解)(?:一下)?(?:目前|當前|当前|這個|这个)?局面[。.!！]?$|^(?:please )?(?:explain|analy[sz]e) (?:the )?(?:current )?position[.!]?$/i.test(
      focusedQuestion
    )
  // 棋手直接打字的問題就該直接回答那一題；只有明確要求「完整解說」時才走完整比較。
  if (focusedQuestion && (history.length > 0 || !asksOverview)) {
    return 'conversation-follow-up'
  }
  return hasMove ? 'move-comparison' : 'position-explanation'
}

/**
 * 決定這次要解釋哪些著法。
 * - 問題裡寫了首選以外的著法：比較的就是那幾步（可以一次兩三步，例如「車八平六跟車八進五」）。
 * - 問題只提到首選，或沒寫著法：比較棋手的實戰步。以前問「為什麼要走（首選）？」會把實戰步蓋掉，
 *   解說就完全沒講到實戰差在哪。
 */
function resolveMoves(
  payload: GenerateExplanationStartPayload,
  session: AnalysisSession,
  question: string | undefined
): { attachedMove?: string; comparedMoves: string[] } {
  const bestMove = session.engineAnalysis.bestMove
  const played = payload.attachedMove ?? session.userMove ?? session.engineAnalysis.userMove
  const parsed = question ? parseFen(session.positionFen) : null
  const mentioned = question && parsed?.valid ? findQuestionMoves(parsed.board, question) : []
  const others = mentioned.filter((move) => move !== bestMove)
  if (others.length > 0) {
    // 實戰步也在問題裡時它仍是「棋手走的」；否則這次談的是假設的著法。
    return {
      ...(played && others.includes(played) ? { attachedMove: played } : {}),
      comparedMoves: others
    }
  }
  return {
    ...(played ? { attachedMove: played } : {}),
    comparedMoves: played && played !== bestMove ? [played] : []
  }
}

export function prepareExplanationExecution(
  validatedPayload: GenerateExplanationStartPayload,
  authoritativeSession: AnalysisSession,
  resolvedModel: string
): PreparedExplanationExecution {
  const session = cloneAndFreeze(authoritativeSession)
  const sourceHistory = cloneAndFreeze(validatedPayload.conversationHistory ?? [])
  const question = validatedPayload.followUpQuestion
  const { attachedMove, comparedMoves } = resolveMoves(validatedPayload, authoritativeSession, question)
  const answerStrategy = ordinaryStrategy(
    question,
    sourceHistory,
    attachedMove !== undefined || comparedMoves.length > 0
  )

  const effective = cloneAndFreeze({
    requestId: validatedPayload.requestId,
    analysisId: validatedPayload.analysisId,
    provider: validatedPayload.provider,
    model: resolvedModel,
    ...(validatedPayload.baseUrl ? { baseUrl: validatedPayload.baseUrl } : {}),
    userLevel: validatedPayload.userLevel,
    explanationStyle: validatedPayload.explanationStyle,
    language: validatedPayload.language,
    conversationHistory: sourceHistory,
    ...(question ? { followUpQuestion: question } : {}),
    ...(attachedMove ? { attachedMove } : {}),
    comparedMoves,
    ...(validatedPayload.userMoveReason
      ? { userMoveReason: validatedPayload.userMoveReason }
      : {}),
    answerMode: ANSWER_MODE,
    ...(validatedPayload.engineId ? { engineId: validatedPayload.engineId } : {}),
    session
  }) satisfies Readonly<EffectiveExplanationInput>

  return freezeDeep({
    [PREPARED_EXECUTION]: true as const,
    interactionKind: 'ordinary' as const,
    answerStrategy,
    effective,
    executionSemanticsVersion: EXPLANATION_EXECUTION_SEMANTICS_VERSION
  })
}
