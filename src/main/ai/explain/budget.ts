/** v2 解說管線的時間與呼叫預算（每題一般 1 次呼叫，上限 3 次）。 */
export const MAX_CALLS = 3
/** 單次模型呼叫上限。 */
export const CALL_TIMEOUT_MS = 60_000
/** 整題總截止；必須早於 renderer 的 120 秒硬截止。 */
export const TOTAL_DEADLINE_MS = 110_000
/** 自動修正或備援至少要有這麼多剩餘時間，否則直接交付引擎摘要。 */
export const MIN_RETRY_WINDOW_MS = 15_000
/** 分鐘級限流且沒有備援時，同一模型重試前最多等這麼久（服務給的 Retry-After 更長就不重試）。 */
// 實測（付費 Sonnet、沒有備援）：連按幾次「重試 AI」後服務回 429，等 5 秒內重試常常還沒解除，
// 整題就變成引擎摘要。寧可多等一點換到一份真正的回答：最多等 20 秒，沒給 Retry-After 時先等 8 秒。
export const RATE_LIMIT_RETRY_MAX_WAIT_MS = 20_000
/** 服務沒給 Retry-After 時，重試前預設等多久。 */
export const RATE_LIMIT_DEFAULT_WAIT_MS = 8_000

/** 理由驗證每一條探測的搜尋時間。 */
export const REASON_PROBE_ENGINE_MS = 800
/** 理由驗證同時進行的搜尋數：每條都是獨立的單執行緒引擎，太多會互相搶 CPU 讓分數不準。 */
export const REASON_PROBE_CONCURRENCY = 4
/**
 * 理由驗證整體的上限（含啟動引擎）；超過就只用已問到的證據，解說照常進行。
 * 一般 7–11 條、分兩輪約 3–5 秒；慢的電腦給到 12 秒，仍遠早於整題 110 秒的截止。
 */
export const REASON_PROBE_DEADLINE_MS = 12_000

/**
 * 每次呼叫給正文的輸出上限。只是防止失控的護欄：服務只依實際產生的 tokens 計費，上限高不會多花錢；
 * 上限太低才浪費——回答寫到一半被切斷，整份作廢再重寫一次，兩份都要付錢。
 * 實測（付費 Sonnet、中文）：提問常寫到 1,000–1,200 tokens，舊上限 800 幾乎每次都截斷。
 * 長度由 prompt 的字數上限控制（追問 500、局面 700、著法 900 字；再短會講不完關鍵著法的因果），
 * 這裡留足兩倍以上的餘裕；
 * 截斷後重試是 1.5 倍，著法 4,500 tokens 以約 90 tok/s 仍在單次 60 秒內寫得完。
 */
export const VISIBLE_TOKENS = {
  move: 3_000,
  position: 2_500,
  question: 2_500
} as const
