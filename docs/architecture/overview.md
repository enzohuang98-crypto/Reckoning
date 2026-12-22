# 象棋 AI 分析講解：產品架構

本文件是目前程式架構的主要依據。目標是讓功能可獨立維護、測試與替換，並避免畫面、IPC、引擎與 AI 流程互相滲透。

## 1. 行程與信任邊界

```text
renderer (React, 無 Node 權限)
        │ typed window.api
        ▼
preload (唯一 IPC bridge)
        │ validated IPC
        ▼
main (Electron / Node)
  ├─ engine      本機 UCI / UCCI 引擎
  ├─ ai          Provider 與 Harness loop
  ├─ storage     一般資料、分析 session、加密金鑰
  ├─ security    IPC、瀏覽器與輸入驗證
  └─ update      自動更新

shared
  ├─ types       main、preload、renderer 共用契約
  ├─ logic/board 棋盤規則、FEN、記譜與 timeline
  ├─ logic/analysis 走法比較與解說事實表
  ├─ logic/ai    象棋知識與解說品質驗證
  ├─ logic/validation 輸入與 Provider 驗證
  └─ config      模型與產品設定目錄
```

規則：

- 引擎資料是棋力判斷的唯一事實來源；LLM 只能解釋。
- API Key 只存在 main process，透過 `safeStorage` 加密；renderer 永遠讀不到明文。
- renderer 不可直接 import `electron`、`node:*` 或 main process 實作。
- IPC payload 必須在 main 端驗證，不能信任 renderer 傳入的物件。
- `shared/logic` 必須維持純函式，不能讀寫檔案、DOM 或 Electron 狀態。

## 2. Renderer 模組

```text
src/renderer/src/
  app/
    AppShell.tsx             固定品牌列、主導覽、全域儲存錯誤
    StartupScreen.tsx        啟動進度與長時間等待提示
    ErrorBoundary.tsx        renderer 最外層錯誤邊界
  features/
    app-data/                AppData 載入、遷移、排隊儲存
    board/                   棋盤、擺棋、FEN、匯入、timeline 與棋子顯示
    workspace/               分析工作區與命令工具列
    analysis/                持續引擎、AI 教練與局面資料檢視
    explanations/            跨頁面共用的 AI 解說顯示
    settings/                分類式設定 UI 與各領域 section
  components/
    ui/                      無業務狀態的共用元件與 SVG icon
  pages/                     頂層頁面控制器
  storage/                   renderer 一般設定（不得放 API Key）
  styles/                    依責任拆分的全域樣式
  utils/                     renderer 純工具
```

### 元件責任

- `App.tsx`：只組裝頂層頁面、設定、資料 store 與棋盤工作階段。
- `AnalysisWorkspace.tsx`：管理首頁版面與右側「問 AI 教練」表單（`AskCoachForm`：著法、想法、問題皆選填，`coachRequest.buildCoachRequest` 決定送出內容），不執行 IPC 驗證。
- `AnalysisPanel.tsx`：唯一的分析與 AI IPC controller；同一份狀態透過 portal 餵給右側教練、頂部資料抽屜與底部 Live dock，禁止為不同區塊重複掛載 controller。
  元件本身只組裝三個 hook：`useEngineAnalysis`（引擎分析生命週期）、`useAiExplanation`（AI 解說生命週期）、
  `useAnalysisOrchestration`（自動分析、live 精煉、等引擎再回答、提交觸發解說）；呼叫順序即 effect 順序，不可調換。
- `SettingsPage.tsx`：設定頁組合層；各分類畫面放到 `features/settings`，各分類的狀態與 IPC 放在同目錄的 `useAiCredentialSettings`／`useEngineSettings`／`useSystemSettings` hook。
- `styles/*.css`：一個 selector 應只有一個主要定義；響應式覆蓋只放 `responsive.css`。

## 3. UI 資訊架構

主畫面採 Task-first App Shell：

```text
App Header
  分析（固定首頁分頁） | 工具 ▾（錯題本 / 待理解 / 設定）

Analysis Command Bar
  局面工具 ▾ | 悔棋 | 下一步 | 重新分析 | 停止 | AI 解說 | 棋盤尺寸 | 分析資料

Workspace
  ├─ 頂部：可收合的當前局面資料
  ├─ 左上：可縮放棋盤、擺棋抽屜、匯入抽屜
  ├─ 右上：問 AI 教練（單一表單）
  └─ 底部：跨欄持續即時分析與最新引擎結果
```

- 分析永遠是獨立、固定可見的首頁分頁（`AppShell` 的 `.nav-btn`）；其餘目的地（錯題本、待理解、設定）收進同一個「工具」下拉選單（`ToolbarMenu`，與分析工具列的「局面工具」選單共用同一套元件與樣式），避免四個等重分頁攤平在同一列造成的散亂感，窄視窗下也不會整排導覽直接消失。
- 引擎監聽與 AI 生成不因切換右側檢視或頂層頁面而卸載；只有使用者按「停止」、局面不合法或引擎不可用才停止排程。
- Live 採有界 movetime 搜尋區段連續串接：先快速產生可用結果，再以較長區段持續加深；錯誤使用 1、2、4、5 秒上限退避重試。不能直接改成 `go infinite`，因為每段完成後的穩定 analysis ID 是 AI session 與持久化的邊界。
- 常用動作直接顯示；低頻局面功能放在「局面工具」選單。
- 輪到哪一方走在棋盤上方直接切換，不必打開擺棋工具。
- 解說屬於某一個局面，但不隨棋盤離開而消失：`useConversationHistory` 管理目前的解說與「先前的解說」；走回同一局面會自動接回，也可以從清單回到當時的局面。資料來源是 `AppData.conversations`，不另存一份。
- 原始輸出、主引擎選擇與收藏工具由頂部「分析資料」展開，不占用右側教練空間。
- 設定依用途分成 AI、本機引擎、資料與系統三類，分類導覽固定在設定內容上方。解說預算不是使用者設定（`explain/budget.ts` 常數；設定 schema v6）；本機診斷紀錄的匯出／清除在「資料與系統」。
- 錯題本／待理解頁面上方都有搜尋（錯題本另加錯誤等級與理解狀態篩選），沿用 `.list-toolbar` 樣式，篩選結果數與總數並列顯示在頁首右上角。

## 4. 資料流

```text
BoardState change
  → automatic engine request
  → progress events (live view)
  → EngineAnalysis session stored in main
  → renderer receives analysisId
  → AI request captures that analysisId / FEN / result snapshot
  → Live refinement continues independently
  → AI Harness reads the captured session by analysisId
  → quality loop validates and rewrites failed sections
  → conversation / feedback saved to AppData
```

持久化：

- `AppDataSnapshot`：main process JSON，原子寫入、大小限制、匯入清洗。
- 一般 UI 設定：renderer localStorage，經 `normalizeSettings` 正規化。
- API Key：`SecretStore` + OS `safeStorage`，與一般資料完全分離。
- 引擎登錄：main process JSON，只允許本機絕對路徑。
- Harness trace：本機限量保存，可匯出成 regression case。

## 5. AI 解說 Loop 與本機知識

解說只走 v2 管線（`src/main/ai/explain/`；v1 Harness 已於 P4-1 刪除），每一步都有固定上限：

```text
驗證理由（researchReasons 分兩輪問引擎「不走這步會怎樣」→ verifyReasons 判斷成不成立）
  → 事實表（已確認的理由＋重播走法；不含分數與子數）
  → 純文字 prompt（promptV2）
  → AnswerCheck 客觀檢查
  → 有硬錯就修正一次
  → AI 回答，或「引擎重點摘要（非 AI 生成）」＋原因
```

- `resolveExplanationCredential()` 是 production 唯一注入 API Key 的入口；prompt 由 `promptV2` 組裝。多輪 `conversationHistory`、追問與目標語言都必須經 v2 管線送進模型，不可只停留在 renderer 顯示或 IPC 型別。計畫見 `docs/plans/ai-chat-reliability-v2.md`。
- AI 請求與 Live refinement 可平行執行。Conversation 必須綁定發問當下捕捉的 analysis ID 與 FEN，AI 完成事件不得改用當時最新的 Live result。
- 主線上出現的吃子或威脅不是理由。新增理由類型時，必須有引擎探測證明「沒走首選就不成立」，並在 `tests/fixtures/explain-v2/reason-probes.json` 加上真引擎錄下的局面。
- 殘局雲庫的結果在分析階段就寫進 `EngineAnalysis`（`tablebase` 欄位），之後的比較、顯示與解說沿用同一份，不另走一條路。
- AnswerCheck 只擋客觀錯誤（不存在的著法、吃子／將軍與事實矛盾、內部格式外洩、輪走方錯誤、截斷等）；以分數當理由、空泛詞、內部稱呼與報子數只記軟警告。
- 連線中斷、暫時性 429 只自動重試一次；模型呼叫有固定預算（`explain/budget.ts`），不能形成無限 loop。
- `xiangqiKnowledge.ts` 是可檢索的結構化本機知識庫；只把與局面相關的小段放進 prompt。它協助低階模型理解術語，但永遠不能冒充本局引擎證據。
- 穩定術語參考來源包括中國象棋協會 2020 規則術語、世界象棋聯合會入門與記譜資料，以及公開術語分類。知識定義均重新整理，不逐字複製來源。

## 6. 單一引擎

- 分析只使用一個主引擎；雙引擎複核已於 P4-5 移除（設定開關、複核引擎選擇、平行分析與 UI 都已刪除）。
- 分數單位是「兵」，分差門檻不得誤用 centipawn。
- `DualEngineComparison` 與 `AnalysisSession` 的複核欄位已隨 P4-1 刪除 v1 時一併移除。

## 7. 外接 AI 相容層

- 官方 adapter：Anthropic、OpenAI、Gemini。
- `openai-compatible` adapter：DeepSeek、Kimi / Moonshot、xAI、Ollama、LM Studio 與使用者自訂 Chat Completions 相容服務。
- 遠端 Base URL 只允許標準 HTTPS；HTTP 只允許 `localhost`、`127.0.0.1`、`::1`。禁止帳密、query 與 fragment，避免憑證外洩與明顯 SSRF。
- 本機 loopback 服務可免 API Key；遠端服務必須使用單一加密 Key 欄位。renderer 不得取得解密後金鑰。
- OpenAI 相容服務的加密 Key 會綁定使用者儲存時確認的 Base URL；網址變更後必須重新確認並儲存，避免 renderer 遭入侵時把既有 Key 轉送到其他端點。
- Provider JSON 回應採串流讀取並設 5 MB 上限；錯誤文字會遮蔽官方格式與本次請求的精確 Key，避免惡意或故障端點造成記憶體耗盡或日誌洩漏。
- 相容服務的 model ID 允許使用受限制字元的自訂值；設定頁預設值只提供方便，不形成永久白名單。

官方相容契約參考：

- DeepSeek: <https://api-docs.deepseek.com/>
- Kimi: <https://platform.kimi.ai/docs/api/overview>
- xAI: <https://docs.x.ai/developers/rest-api-reference/inference>
- Ollama: <https://docs.ollama.com/api/openai-compatibility>
- LM Studio: <https://lmstudio.ai/docs/developer/openai-compat>

## 8. 新增功能的放置規則

1. 先判斷它屬於 app shell、feature、page、shared logic 或 main service。
   Renderer 業務元件必須放在所屬 feature；`components/ui` 只接受無業務狀態的共用元件。
2. UI 不得直接重做既有 IPC 或資料正規化邏輯。
3. 單一畫面超過約 300 行時，優先抽出純顯示 section；不要先建立全域 context。
4. 跨行程資料先定義 shared type，再新增 preload API 與 main validation。
5. 新的非同步失敗必須有可見狀態，不能只寫 console。
6. 新的啟動依賴必須有逾時或保守降級，不能留下永久 loading。

## 9. 發行門檻

GitHub Actions、Windows 簽章、Release 與公開更新來源的責任及操作順序，統一記錄於 [`release.md`](../operations/release.md)。

每個可交付版本至少必須完成：

```text
npm run typecheck
npm test
npm run security:audit
npm run build
npm run dist
```

封裝後還要從安裝版以滑鼠驗證：啟動、棋盤走子、局面工具、悔棋/下一步、引擎即時分析、在「你的走法」選棋、請 AI 解說、設定分類與版本頁。

發行完成後必須核對：安裝版版本、`app.asar` 與本次封裝一致，桌面捷徑指向新的安裝位置。
