/** 事實表的資料形狀與上限常數（純型別＋常數，不含邏輯）。 */

import type { PieceColor, PieceType } from '../../../types/BoardState'
import type { TablebaseResult } from '../../../types/EngineAnalysis'
import type { MistakeLevel } from '../../../types/MoveComparisonResult'
import type { BoardShape } from '../../board/shapes'
import type { BestMoveReason, ComparedMoveCost } from '../verifiedReasons'

/** 重播一條線的上限。 */
export const MAX_FACT_LINE_PLIES = 10
/** 事實表列出之後走法的手數；如果停在交換中途，會繼續列到交換結束（最多 MAX_FACT_LINE_PLIES）。 */
export const FACT_LINE_PLIES = 6
export const MAX_FACTS_PROMPT_CHARS = 2_400
/** 盤面子數不超過這個數時（殘局），事實表列出全部棋子，避免模型自己想像盤面上還有哪些子。 */
export const MAX_INVENTORY_PIECES = 12

export type PlyDescriptor =
  | 'enters_center'
  | 'rook_develops'
  | 'horse_develops'
  | 'pawn_crosses_river'
  | 'king_moves'

export interface PlyFact {
  ply: number
  side: PieceColor
  uci: string
  move: string
  piece: PieceType
  captured: PieceType | null
  /** 被吃的子所在的路（被吃方自己右手邊起算 1–9）。 */
  capturedFile: number | null
  givesCheck: boolean
  /** 走這一手時，行棋方沒有其他合法著法（例如被將軍時只有一種應將方式）。 */
  onlyLegalMove: boolean
  descriptors: PlyDescriptor[]
  /** 這一手走完才出現的棋型（空頭炮）。 */
  shape?: BoardShape
}

export interface LineFacts {
  plies: PlyFact[]
  /** 線末輪走方沒有合法著法時：被將軍為將死，否則為困斃（象棋中困斃同樣判負，與西洋棋逼和不同）。 */
  endsWith: 'checkmate' | 'stalemate' | null
  /** 主線無法重播時的說明（之後的著法已省略）。 */
  warning?: string
}

export interface MoveFact {
  uci: string
  move: string
}

/**
 * 形勢（以 favours 那一方來說）。分數只轉成文字等級給模型：老師指出子數與分數對棋手是廢話，
 * 給數字模型就會照抄。
 */
export interface OutlookFact {
  level: 'even' | 'slight' | 'clear' | 'winning' | 'mate' | 'tablebase_win' | 'tablebase_draw'
  /** even 與和棋沒有占優的一方。 */
  favours?: PieceColor
  /** 殘局庫：照最好的走法還要幾回合分出勝負。 */
  rounds?: number
}

/** 一步要和首選比較的著法。 */
export interface ComparedMoveFact extends MoveFact {
  /** 是棋手實戰走的（或畫面上選的）那一步；問題裡另外提到的著法為 false。 */
  isUserMove: boolean
  /** 和首選幾乎一樣好（差距在 §2.13 可接受的範圍，或殘局庫結果相同）。 */
  equal: boolean
  /** §2.13 錯誤等級；差距不明時沒有。 */
  level?: MistakeLevel
  /** 差距（兵）；只供畫面與摘要，不寫進事實表。 */
  gapPawns?: number
  /** 殘局庫結果（輪走方視角）。 */
  tablebase?: TablebaseResult
  costs: ComparedMoveCost[]
  line: LineFacts
}

export interface ExplanationFacts {
  positionFen: string
  sideToMove: PieceColor
  /** 輪走方正被將軍。 */
  inCheck: boolean
  outlook?: OutlookFact
  bestMove: MoveFact
  /** 棋手的著法（實戰或畫面上選的）。 */
  userMove?: MoveFact
  /** 棋手的著法就是引擎首選。 */
  userIsBest: boolean
  /** 首選的理由；每一條都通過 verifiedReasons 的檢查。 */
  reasons: BestMoveReason[]
  /** 有沒有用引擎驗證過理由；沒有引擎可問時為 false，此時 reasons 必為空。 */
  reasonsChecked: boolean
  bestLine: LineFacts
  compared: ComparedMoveFact[]
  /** 和首選差不多好的其他著法。 */
  alternatives: MoveFact[]
  /** 殘局時目前盤面上的全部棋子（依子種排序）；子多時不列。 */
  inventory?: Record<PieceColor, PieceType[]>
}
