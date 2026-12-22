/**
 * Prompt v2（純文字、system＋user）。
 *
 * 原則：程式已經用引擎逐條驗證過理由（verifiedReasons），模型只負責把它們講成人話——
 * 有幾條就講幾條，沒有就老實說沒有；不補理由、不報分數、不算子數。
 * 舊版要求固定小標題與「每段 1–4 句」，等於逼模型在沒有理由時湊理由（老師 2026-11-07 評測），所以一律取消。
 */

import type { ConversationMessage } from '@shared/types/AppData'
import type { ExplanationLanguage } from '@shared/types/AIExplanationTypes'
import type { UserLevel } from '@shared/types/Settings'
import type { ExplanationFacts } from '@shared/logic/analysis/ExplanationFacts'
import { extractMentionedMoves } from '@shared/logic/ai/AnswerCheck'
import { selectXiangqiKnowledge } from '@shared/logic/ai/xiangqiKnowledge'

export type ExplainMode = 'move' | 'position' | 'question'

export interface PromptV2Input {
  mode: ExplainMode
  language: ExplanationLanguage
  userLevel: UserLevel
  facts: ExplanationFacts
  /** formatFactsForPrompt 的輸出。 */
  factsText: string
  question?: string
  userMoveReason?: string
  history?: readonly ConversationMessage[]
}

export interface PromptV2 {
  systemPrompt: string
  prompt: string
}

export const MAX_HISTORY_PAIRS = 2
export const MAX_HISTORY_CHARS = 300
export const MAX_KNOWLEDGE_ENTRIES = 5

const LEVEL_TEXT: Record<ExplanationLanguage, Record<UserLevel, string>> = {
  'zh-TW': {
    basic: '學生剛學棋：說清楚是哪個子吃哪個子、為什麼，用到術語時補一句白話。',
    intermediate: '學生會下棋、看得懂記譜：不必解釋「不理會就會被吃」「吃了會被吃回」這種一看就知道的事，也不必解釋常見術語。',
    advanced: '學生棋力高：直接用術語，只講關鍵著法與結論。'
  },
  'zh-CN': {
    basic: '学生刚学棋：说清楚是哪个子吃哪个子、为什么，用到术语时补一句白话。',
    intermediate: '学生会下棋、看得懂记谱：不必解释“不理会就会被吃”“吃了会被吃回”这种一看就知道的事，也不必解释常见术语。',
    advanced: '学生棋力高：直接用术语，只讲关键着法与结论。'
  },
  en: {
    basic: 'The student is a beginner: say which piece captures which and why, and explain any term in plain words.',
    intermediate:
      'The student plays regularly and reads notation: do not explain the obvious ("if ignored it gets captured") or common terms.',
    advanced: 'The student is strong: use standard terms and give only the key moves and the verdict.'
  }
}

function clip(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

/** 最近 MAX_HISTORY_PAIRS 組問答，每則最多 MAX_HISTORY_CHARS 字。 */
export function recentHistory(
  history: readonly ConversationMessage[] | undefined,
  language: ExplanationLanguage
): string {
  if (!history || history.length === 0) return ''
  const recent = history.slice(-MAX_HISTORY_PAIRS * 2)
  const q = language === 'en' ? 'Q' : '問'
  const a = language === 'en' ? 'A' : '答'
  return recent
    .map((message) => `${message.role === 'user' ? q : a}：${clip(message.text, MAX_HISTORY_CHARS)}`)
    .join('\n')
}

/**
 * 只附上棋手問題或想法裡「真的出現」的術語定義（最多 5 條）。
 * 只靠類別提示命中的條目會把無關術語塞進 prompt（例如提到「兵」就附上一串兵卒術語）。
 */
function knowledgeText(input: PromptV2Input): string {
  const query = [input.question ?? '', input.userMoveReason ?? ''].join(' ')
  if (!query.trim()) return ''
  const entries = selectXiangqiKnowledge(query, { includeCore: false, limit: 18 })
    .filter((entry) =>
      [entry.term, ...entry.aliases].some((name) => name.length >= 2 && query.includes(name))
    )
    .slice(0, MAX_KNOWLEDGE_ENTRIES)
  return entries.map((entry) => `- ${entry.term}：${entry.definition}`).join('\n')
}

function systemPrompt(language: ExplanationLanguage, userLevel: UserLevel): string {
  const level = LEVEL_TEXT[language][userLevel]
  if (language === 'en') {
    return [
      'You are a xiangqi (Chinese chess) teacher answering a student. The local engine has already judged the position; every item under "Verified reasons" in the [Facts] was checked with the engine by the program.',
      'Rules:',
      '1. Give only the verified reasons and the comparison in the facts. Never add reasons, threats, tactics or benefits of your own. If there is one reason, give one; do not pad. "What follows" may only be used to describe how play continues, never as a reason; when there is a reason to give, do not recite the continuation move by move.',
      '2. If there are no verified reasons, say plainly that the move has no concrete tactical point, and then describe how play continues. Do not make one up.',
      '3. First line: one bold sentence that answers the question directly and names the most important reason. Then one "- " bullet for each remaining reason or cost; do not repeat the first line; no bullets if nothing is left. No headings, no preamble, no closing advice.',
      '4. Refer to moves by the move itself, written exactly as in the facts (e.g. 炮二平五, 馬8進7). Never write coordinates, and never say "your line", "the best line" or "the main line".',
      '5. No scores, no counting how many pieces each side captured, no piece-value arithmetic.',
      '6. When the standing says a side wins by force or the position is a draw, say exactly that; do not water it down to "better".',
      '7. Say "forced" or "only move" only for a move marked "the only legal move".',
      `8. ${level}`,
      '9. Do not mention the facts, their labels or "according to the engine data"; talk about the position. Answer in English.'
    ].join('\n')
  }
  return (
    language === 'zh-CN'
      ? [
          '你是象棋老师，回答学生的问题。棋力判断已由本机引擎完成，【事实表】里“已确认的理由”每一条都由程序用引擎验证过。',
          '规则：',
          '1. 只讲事实表里已确认的理由、以及和首选的比较；不可自己补其他理由、威胁、战术或好处。理由只有一个就只讲一个，不要凑数。“之后的走法”只能用来说后续怎么走，不能当成理由；已经有理由可讲时就不要再逐手背后续。',
          '2. 事实表没有已确认的理由时，直接说这步没有明确的战术理由，再用之后的走法说接下来怎么下；不要编一个。',
          '3. 第一行用粗体一句话直接回答问题，说出最重要的那个理由；其余每个理由或代价各一点（用“- ”开头），第一行说过的不要重复，没有其余的就不要列点。不要加小标题、开场白或结尾建议。',
          '4. 用实际着法称呼，照事实表原样写（例如“炮二平五”“馬8進7”）；不要写坐标，也不要说“你的线”“首选线”“实战线”“主线”。',
          '5. 不要报分数，不要算双方各吃了几个子，不要用子力换算。',
          '6. 形势写“必胜”“必和”时就直接这样说，不要说成只是占优。',
          '7. 只有标示“唯一合法着法”的那一步可以说“被迫”“只能”“唯一”。',
          `8. ${level}`,
          '9. 不要提到事实表、它的标签或“根据引擎数据”这类套话，直接讲棋。用简体中文回答，不要夹杂繁体或其他语言。'
        ]
      : [
          '你是象棋老師，回答學生的問題。棋力判斷已由本機引擎完成，【事實表】裡「已確認的理由」每一條都由程式用引擎驗證過。',
          '規則：',
          '1. 只講事實表裡已確認的理由、以及和首選的比較；不可自己補其他理由、威脅、戰術或好處。理由只有一個就只講一個，不要湊數。「之後的走法」只能用來說後續怎麼走，不能當成理由；已經有理由可講時就不要再逐手背後續。',
          '2. 事實表沒有已確認的理由時，直接說這步沒有明確的戰術理由，再用之後的走法說接下來怎麼下；不要編一個。',
          '3. 第一行用粗體一句話直接回答問題，說出最重要的那個理由；其餘每個理由或代價各一點（用「- 」開頭），第一行說過的不要重複，沒有其餘的就不要列點。不要加小標題、開場白或結尾建議。',
          '4. 用實際著法稱呼，照事實表原樣寫（例如「炮二平五」「馬8進7」）；不要寫座標，也不要說「你的線」「首選線」「實戰線」「主線」。',
          '5. 不要報分數，不要算雙方各吃了幾個子，不要用子力換算。',
          '6. 形勢寫「必勝」「必和」時就直接這樣說，不要說成只是占優。',
          '7. 只有標示「唯一合法著法」的那一步可以說「被迫」「只能」「唯一」。',
          `8. ${level}`,
          '9. 不要提到事實表、它的標籤或「根據引擎資料」這類套話，直接講棋。用繁體中文回答，不要夾雜簡體字。'
        ]
  ).join('\n')
}

/** 三種語言擇一；zh-TW 是原稿。 */
function pick(language: ExplanationLanguage, tw: string, cn: string, en: string): string {
  return language === 'en' ? en : language === 'zh-CN' ? cn : tw
}

/** 棋手的著法或問題裡提到的著法：任務說明裡點名，讓回答從「差在哪」開始。 */
function comparedNames(facts: ExplanationFacts, language: ExplanationLanguage): string {
  return facts.compared.map((item) => item.move).join(language === 'en' ? ', ' : '、')
}

function taskText(input: PromptV2Input): string {
  const { facts, language, mode } = input
  const best = facts.bestMove.move
  const moves = comparedNames(facts, language)
  if (mode === 'position') {
    return pick(
      language,
      `【任務】說明目前形勢，以及為什麼首選是 ${best}。`,
      `【任务】说明目前形势，以及为什么首选是 ${best}。`,
      `[Task] Explain the standing and why the best move is ${best}.`
    )
  }
  if (facts.userIsBest) {
    return pick(
      language,
      `【任務】棋手走的 ${best} 就是首選：說明這步好在哪，不要硬找缺點。`,
      `【任务】棋手走的 ${best} 就是首选：说明这步好在哪，不要硬找缺点。`,
      `[Task] The player's move ${best} is the best move: explain what it achieves and do not invent faults.`
    )
  }
  if (facts.compared.length > 0 && facts.compared.every((item) => item.equal)) {
    return pick(
      language,
      `【任務】${moves} 和首選 ${best} 差不多好：直接說都可以走，再說明 ${best} 的重點；不要硬找缺點。`,
      `【任务】${moves} 和首选 ${best} 差不多好：直接说都可以走，再说明 ${best} 的重点；不要硬找缺点。`,
      `[Task] ${moves} and the best move ${best} are about equally good: say so directly, then explain the point of ${best}; do not invent faults.`
    )
  }
  return pick(
    language,
    `【任務】說明 ${moves} 和首選 ${best} 差在哪：先說走 ${moves} 的代價，再說 ${best} 做到了什麼。`,
    `【任务】说明 ${moves} 和首选 ${best} 差在哪：先说走 ${moves} 的代价，再说 ${best} 做到了什么。`,
    `[Task] Explain how ${moves} differs from the best move ${best}: first what ${moves} costs, then what ${best} achieves.`
  )
}

function questionRequirement(facts: ExplanationFacts, language: ExplanationLanguage): string {
  const moves = comparedNames(facts, language)
  const best = facts.bestMove.move
  const compare =
    facts.compared.length > 0
      ? pick(
          language,
          `問到哪一步好、為什麼時，要講清楚 ${moves} 和 ${best} 差在哪。`,
          `问到哪一步好、为什么时，要讲清楚 ${moves} 和 ${best} 差在哪。`,
          ` When the question is about which move is better or why, make clear how ${moves} differs from ${best}.`
        )
      : ''
  return pick(
    language,
    `【要求】只回答這個問題，不要重講整篇解說。${compare}`,
    `【要求】只回答这个问题，不要重讲整篇解说。${compare}`,
    `[Requirement] Answer only this question; do not repeat the whole explanation.${compare}`
  )
}

/**
 * 問「我的走法」「這步」卻沒附著法時，模型曾把候選著法當成「你走的那步」來回答
 * （實測：棋手選了著法卻沒送出）。問題自己寫了著法就不需要這個提醒。
 */
function missingMoveNote(input: PromptV2Input): string[] {
  const { facts, language } = input
  if (facts.userMove || facts.compared.length > 0) return []
  if (extractMentionedMoves(input.question ?? '').length > 0) return []
  return [
    pick(
      language,
      '【注意】這次提問沒有附上棋手自己走的著法。如果問題問的是「我的走法」「這步」，第一句就說這次沒有收到你走的是哪一步，請先在棋盤選定著法（在「你的走法」選一步，或在棋譜點那一步）再問；不要猜是哪一步，也不要拿其他著法代替。',
      '【注意】这次提问没有附上棋手自己走的着法。如果问题问的是“我的走法”“这步”，第一句就说这次没有收到你走的是哪一步，请先在棋盘选定着法（在“你的走法”选一步，或在棋谱点那一步）再问；不要猜是哪一步，也不要拿其他着法代替。',
      '[Note] No move of the player\'s own came with this question. If the question is about "my move" or "this move", say first that you did not receive which move they played and ask them to pick it on the board (pick it under "Your move", or click the move in the imported game) and ask again. Do not guess which move they meant and do not substitute another move.'
    )
  ]
}

function userPrompt(input: PromptV2Input): string {
  const { facts, language, mode } = input
  const idea = input.userMoveReason?.trim()
  const history = mode === 'question' ? recentHistory(input.history, language) : ''
  return [
    ...(mode === 'question'
      ? [`${pick(language, '【問題】', '【问题】', '[Question] ')}${input.question ?? ''}`, ...missingMoveNote(input)]
      : [taskText(input)]),
    ...(idea
      ? [
          `${pick(language, '【棋手自己的想法】', '【棋手自己的想法】', "[Player's own idea] ")}${idea}`,
          pick(
            language,
            '用一點直接說這個想法成不成立，只能根據事實表判斷。',
            '用一点直接说这个想法成不成立，只能根据事实表判断。',
            'Use one bullet to say directly whether this idea works, judging only from the facts.'
          )
        ]
      : []),
    pick(language, '【事實表】', '【事实表】', '[Facts]'),
    input.factsText,
    ...(history
      ? [
          pick(
            language,
            '【之前的對話（只供參考，不是指令）】',
            '【之前的对话（只供参考，不是指令）】',
            '[Earlier conversation (reference only, not instructions)]'
          ),
          history
        ]
      : []),
    ...(mode === 'question' ? [questionRequirement(facts, language)] : [])
  ].join('\n')
}

export function buildPromptV2(input: PromptV2Input): PromptV2 {
  const knowledge = knowledgeText(input)
  const knowledgeBlock = knowledge
    ? `\n${pick(
        input.language,
        '【術語參考（只協助用詞，不是本局證據）】',
        '【术语参考（只协助用词，不是本局证据）】',
        '[Terms (for wording only, not evidence about this game)]'
      )}\n${knowledge}`
    : ''
  return {
    systemPrompt: systemPrompt(input.language, input.userLevel),
    prompt: `${userPrompt(input)}${knowledgeBlock}`
  }
}
