/**
 * 解說事實表 (ExplanationFacts) — v2 解說管線的事實來源（純函式）。
 *
 * 由程式算出「首選有哪些已確認的理由、要比較的著法各差在哪、之後怎麼走」，AI 只負責把這些講成人話，
 * 不自己從 FEN 推棋盤，也不自己找理由。理由一律來自 verifiedReasons（引擎逐條驗證）；
 * 分數只轉成文字等級，絕不使用 EngineScore.raw。
 *
 * 模組結構（外部一律從本檔匯入：`analysis/ExplanationFacts`）：
 * - types.ts      事實表型別與上限常數
 * - lineFacts.ts  逐手重播一條主線（吃子、將軍、唯一合法著法、棋型、將死／困斃）
 * - buildFacts.ts 組出整張事實表（形勢、理由、比較、之後的走法、殘局棋子清單）
 * - queries.ts    給 AnswerCheck／AnswerTidy 的查詢（著法集合、唯一著法、吃子／將軍事件）
 * - labels.ts     zh-TW／zh-CN／en 字串表
 * - format.ts     事實表文字（formatFactsForPrompt）與引擎摘要共用的句子
 * - common.ts     模組內共用的小工具
 */

export {
  FACT_LINE_PLIES,
  MAX_FACT_LINE_PLIES,
  MAX_FACTS_PROMPT_CHARS,
  MAX_INVENTORY_PIECES,
  type PlyDescriptor,
  type PlyFact,
  type LineFacts,
  type MoveFact,
  type OutlookFact,
  type ComparedMoveFact,
  type ExplanationFacts
} from './types'
export { buildLineFacts } from './lineFacts'
export { buildExplanationFacts, type FactResearch } from './buildFacts'
export { factMoveSet, factOnlyLegalMoves, factMoveEvents } from './queries'
export { comparedVerdict, costText, formatFactsForPrompt, outlookText, reasonText } from './format'
