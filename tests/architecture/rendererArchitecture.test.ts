import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import ts from 'typescript'
import { startupFailurePageUrl } from '../../src/main/startup/StartupFailurePage'
import { hasVerifiedActiveEngine, retryOnce } from '../../src/renderer/src/features/analysis/engineHealth'
import {
  ACTUAL_MOVE_ENGINE_DEADLINE_MS,
  AUTO_INITIAL_ANALYSIS_MAX_MS,
  AUTO_USER_MOVE_ANALYSIS_MAX_MS,
  LIVE_REFINEMENT_ANALYSIS_MIN_MS,
  AI_REQUEST_DEADLINE_MS,
  automaticRootMovetimeMs,
  canScheduleLiveAnalysis,
  liveAnalysisRetryDelayMs,
  isSameAnalysisTarget,
  remainingActualMoveEngineDeadlineMs,
  remainingOneClickDeadlineMs
} from '../../src/renderer/src/features/analysis/liveAnalysis'
import { withTimeout } from '../../src/renderer/src/utils/withTimeout'
import type { EngineRegistrySnapshot } from '../../src/shared/types/EngineRegistry'

let passed = 0
let failed = 0

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return ['.ts', '.tsx'].includes(extname(entry.name)) ? [path] : []
  })
}

const ANALYSIS_FEATURE = 'src/renderer/src/features/analysis'

/** AnalysisPanel 拆成組裝元件＋三個 hook；這裡依檔案讀出各自的原始碼。 */
function analysisControllerSources(): {
  panel: string
  engine: string
  ai: string
  orchestration: string
  all: string
} {
  const read = (name: string): string =>
    readFileSync(resolve(`${ANALYSIS_FEATURE}/${name}`), 'utf8')
  const panel = read('AnalysisPanel.tsx')
  const engine = read('useEngineAnalysis.ts')
  const ai = read('useAiExplanation.ts')
  const orchestration = read('useAnalysisOrchestration.ts')
  return { panel, engine, ai, orchestration, all: [panel, engine, ai, orchestration].join('\n') }
}

function cssRuleBody(source: string, selector: string, occurrence = 0): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matches = Array.from(
    source.matchAll(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 'gs'))
  )
  const index = occurrence < 0 ? matches.length + occurrence : occurrence
  const match = matches[index]
  assert.ok(match, `Missing CSS rule: ${selector} at occurrence ${occurrence}`)
  return match[1]
}

function nativeButtonViolations(root: string): string[] {
  const violations: string[] = []
  for (const path of sourceFiles(root).filter((file) => file.endsWith('.tsx'))) {
    const sourceText = readFileSync(path, 'utf8')
    const source = ts.createSourceFile(
      path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
    const inspect = (node: ts.Node): void => {
      const opening = ts.isJsxElement(node)
        ? node.openingElement
        : ts.isJsxSelfClosingElement(node)
          ? node
          : null
      if (opening && opening.tagName.getText(source) === 'button') {
        const attributes = opening.attributes.properties
        const hasOnClick = attributes.some(
          (attribute) =>
            ts.isJsxAttribute(attribute) &&
            attribute.name.getText(source) === 'onClick'
        )
        const nodeText = node.getText(source)
        const hasName =
          /aria-label\s*=/.test(nodeText) ||
          /title\s*=/.test(nodeText) ||
          /<button[^>]*>[\s\S]*?(?:[\p{L}\p{N}]|\{[^}]+\})[\s\S]*?<\/button>/u.test(
            nodeText
          )
        if (!hasOnClick || !hasName) {
          const { line } = source.getLineAndCharacterOfPosition(opening.getStart(source))
          violations.push(
            `${path}:${line + 1} ${!hasOnClick ? 'missing onClick' : 'missing accessible name'}`
          )
        }
      }
      ts.forEachChild(node, inspect)
    }
    inspect(source)
  }
  return violations
}

async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  try {
    await run()
    console.log(`  ✓ ${name}`)
    passed += 1
  } catch (error) {
    console.error(`  ✗ ${name}`)
    console.error(error)
    failed += 1
  }
}

function registry(verified: boolean): EngineRegistrySnapshot {
  return {
    activeEngineId: 'engine-1',
    installations: [
      {
        id: 'engine-1',
        profileId: 'pikafish',
        displayName: 'Pikafish',
        detectedName: null,
        executablePath: 'C:\\Engines\\pikafish.exe',
        protocol: 'uci',
        enabled: true,
        verified,
        capabilities: {
          multiPv: verified,
          configurableThreads: false,
          configurableHash: false
        }
      }
    ]
  }
}

async function main(): Promise<void> {
  console.log('\n## Renderer 架構與啟動復原')

  await check('OpenRouter 切換逾時後的兩段對帳都有期限', () => {
    // 設定頁的 AI 狀態與 IPC 已從 SettingsPage.tsx 拆到 useAiCredentialSettings.ts。
    const aiCredentialSettings = readFileSync(
      resolve('src/renderer/src/features/settings/useAiCredentialSettings.ts'),
      'utf8'
    )
    assert.match(
      aiCredentialSettings,
      /withTimeout\(\s*window\.api\.ai\.switchSavedOpenRouterModel\(input\),\s*AI_RECONCILE_TIMEOUT_MS/
    )
    assert.match(
      aiCredentialSettings,
      /withTimeout\(\s*window\.api\.secret\.status\(\),\s*AI_RECONCILE_TIMEOUT_MS/
    )
    assert.match(
      aiCredentialSettings,
      /catch \(error\) \{[\s\S]*?const status = await withTimeout\([\s\S]*?window\.api\.secret\.status\(\)[\s\S]*?try \{[\s\S]*?const reconciled = await withTimeout\(/,
      '初次切換逾時後必須先查權威 status，再決定是否接回原 operation'
    )
  })

  await check('已驗證的作用中引擎不需要每次啟動重跑短測', () => {
    assert.equal(hasVerifiedActiveEngine(registry(true)), true)
  })

  await check('未驗證引擎需要連線短測', () => {
    assert.equal(hasVerifiedActiveEngine(registry(false)), false)
  })

  await check('短測第一次失敗會重試一次並接受第二次成功', async () => {
    let calls = 0
    const result = await retryOnce(
      async () => ({ ok: ++calls === 2 }),
      (value) => value.ok,
      0,
      async () => undefined
    )
    assert.equal(result.ok, true)
    assert.equal(calls, 2)
  })

  await check('短測第一次成功不會多啟動第二個引擎程序', async () => {
    let calls = 0
    await retryOnce(
      async () => ({ ok: ++calls === 1 }),
      (value) => value.ok,
      0,
      async () => undefined
    )
    assert.equal(calls, 1)
  })

  await check('啟動 IPC 在期限內完成時正常回傳', async () => {
    assert.equal(await withTimeout(Promise.resolve('ready'), 50, 'timeout'), 'ready')
  })

  await check('啟動 IPC 卡住時會逾時，不留下永久空白畫面', async () => {
    await assert.rejects(
      withTimeout(new Promise<never>(() => undefined), 5, 'startup timeout'),
      /startup timeout/
    )
  })

  await check('renderer 載入失敗時有獨立、無腳本的啟動錯誤頁', () => {
    const pageUrl = startupFailurePageUrl()
    assert.match(pageUrl, /^data:text\/html;charset=utf-8,/)
    const html = decodeURIComponent(pageUrl.split(',', 2)[1])
    assert.match(html, /應用程式無法完成啟動/)
    assert.match(html, /default-src 'none'/)
    assert.doesNotMatch(html, /<script/i)
  })

  await check('永久資料讀取失敗時 renderer 會封鎖寫入並提供真正重新讀取', () => {
    const dataStore = readFileSync(
      resolve('src/renderer/src/features/app-data/useAppDataStore.ts'),
      'utf8'
    )
    const appShell = readFileSync(
      resolve('src/renderer/src/app/AppShell.tsx'),
      'utf8'
    )

    assert.match(dataStore, /dataReadBlockedRef\.current = true/)
    assert.match(
      dataStore,
      /if \(dataReadBlockedRef\.current\) \{[\s\S]*?return[\s\S]*?\}/
    )
    const updateStart = dataStore.indexOf('const updateAppData')
    const importStart = dataStore.indexOf('const importData')
    const updateSource = dataStore.slice(updateStart, importStart)
    assert.match(
      updateSource,
      /if \(dataReadBlockedRef\.current\) \{[\s\S]*?return[\s\S]*?\}[\s\S]*?const next = updater/
    )
    assert.match(dataStore, /成功前新增、修改、刪除與儲存會保持暫停/)
    assert.match(dataStore, /const retryLoadData = useCallback/)
    assert.match(dataStore, /window\.api\.data\.load\(\)/)
    assert.match(appShell, /dataRecoveryRequired \? onRetryLoad : onRetrySave/)
    assert.match(appShell, /重新讀取資料/)
  })

  await check('Live 分析先快速回傳，再切換為較長的持續加深搜尋', () => {
    assert.equal(automaticRootMovetimeMs(3_000, false), AUTO_INITIAL_ANALYSIS_MAX_MS)
    assert.equal(
      automaticRootMovetimeMs(3_000, true),
      LIVE_REFINEMENT_ANALYSIS_MIN_MS
    )
    assert.equal(automaticRootMovetimeMs(30_000, true), 30_000)
    assert.equal(AUTO_INITIAL_ANALYSIS_MAX_MS, 1_100)
    assert.equal(AUTO_USER_MOVE_ANALYSIS_MAX_MS, 400)
  })

  await check('只有相同局面與相同使用者著法才能沿用結果繼續加深', () => {
    const analysis = { positionFen: 'same-fen', userMove: 'a0a1' }
    assert.equal(isSameAnalysisTarget(analysis, 'same-fen', 'a0a1'), true)
    assert.equal(isSameAnalysisTarget(analysis, 'other-fen', 'a0a1'), false)
    assert.equal(isSameAnalysisTarget(analysis, 'same-fen', 'b0b1'), false)
  })

  await check('持續分析只會被使用者暫停、頁面狀態、引擎、棋盤或既有分析工作阻擋', () => {
    const ready = {
      livePaused: false,
      visible: true,
      engineAvailable: true,
      boardValid: true,
      analysisBusy: false
    }
    assert.equal(canScheduleLiveAnalysis(ready), true)
    assert.equal(canScheduleLiveAnalysis({ ...ready, livePaused: true }), false)
    assert.equal(canScheduleLiveAnalysis({ ...ready, visible: false }), false)
    assert.equal(canScheduleLiveAnalysis({ ...ready, analysisBusy: true }), false)
  })

  await check('即時分析錯誤會以有上限的退避時間自動重試', () => {
    assert.equal(liveAnalysisRetryDelayMs(0), 0)
    assert.equal(liveAnalysisRetryDelayMs(1), 1_000)
    assert.equal(liveAnalysisRetryDelayMs(3), 4_000)
    assert.equal(liveAnalysisRetryDelayMs(8), 5_000)
  })

  await check('實戰步引擎比較以點擊起算 3 秒硬截止', () => {
    assert.equal(ACTUAL_MOVE_ENGINE_DEADLINE_MS, 8_000)
    assert.equal(remainingActualMoveEngineDeadlineMs(10_000, 10_000), 8_000)
    assert.equal(remainingActualMoveEngineDeadlineMs(10_000, 17_500), 500)
    assert.equal(remainingActualMoveEngineDeadlineMs(10_000, 20_000), 1)
  })

  await check('一鍵 AI 解說截止時間從明確 AI 點擊起算且不會變成零或負數', () => {
    assert.equal(AI_REQUEST_DEADLINE_MS, 120_000)
    assert.equal(remainingOneClickDeadlineMs(10_000, 10_000), 120_000)
    assert.equal(remainingOneClickDeadlineMs(10_000, 124_500), 5_500)
    assert.equal(remainingOneClickDeadlineMs(10_000, 140_000), 1)
  })

  // 「問 AI 教練」與「猜著練習」兩個模式只差在著法來源與能否寫想法，使用者分不清該用哪個（實測回報），
  // 合併成一個表單：著法、想法、問題都選填，只有一個「請 AI 解說」；其餘版面規則不變。
  await check('右側只有一個「問 AI 教練」表單，AI 教練內容與局面分析位置不變', () => {
    const form = readFileSync(
      resolve('src/renderer/src/features/analysis/AskCoachForm.tsx'),
      'utf8'
    )
    const workspace = readFileSync(
      resolve('src/renderer/src/features/workspace/AnalysisWorkspace.tsx'),
      'utf8'
    )
    assert.match(workspace, /<AskCoachForm/)
    assert.match(workspace, /問 AI 教練/)
    assert.doesNotMatch(workspace, /AnalysisInspectorTabs|GuessModePanel|activeView ===/)
    assert.match(form, /你的走法（選填）[\s\S]*你的想法（選填）[\s\S]*你的問題（選填）[\s\S]*請 AI 解說/)
    assert.match(form, /inspector-mode-hint/)
    assert.match(workspace, /className="live-analysis-dock"/)
    assert.match(
      workspace,
      /const \[boardExpanded,\s*setBoardExpanded\] = useState\(false\)/
    )
    assert.match(
      workspace,
      /className=\{'analyze-layout' \+ \(boardExpanded \? ' board-expanded' : ''\)\}/
    )
    assert.doesNotMatch(workspace, /board-compact/)
    assert.match(workspace, /analysis-data-drawer/)
    assert.match(workspace, /<AnalysisPanel[\s\S]*?visible[\s\S]*?activeView="coach"/)
  })

  await check('問 AI 教練表單與 Live 引擎訊息具備穩定的鍵盤及朗讀語意', () => {
    const form = readFileSync(
      resolve('src/renderer/src/features/analysis/AskCoachForm.tsx'),
      'utf8'
    )
    const table = readFileSync(
      resolve('src/renderer/src/features/analysis/LiveAnalysisTable.tsx'),
      'utf8'
    )

    // 每個欄位都有 label 與 aria-label；問題欄按 Enter（非組字中）即送出。
    for (const id of ['guess-move-input', 'guess-reason-input', 'ask-question-input']) {
      assert.match(form, new RegExp(`htmlFor="${id}"[\\s\\S]*?id="${id}"`))
    }
    assert.match(form, /event\.key === 'Enter' && !event\.nativeEvent\.isComposing\) onAsk\(\)/)
    assert.match(table, /<section className="live-analysis-table" aria-live="polite">/)
    assert.match(table, /className="live-analysis-message error-text" role="alert"/)
    assert.match(table, /className=\{`live-analysis-status \$\{stateClass\}`\}/)
  })

  await check('分析工具列透過 Portal 併入單列 Header，不另佔工作區列', () => {
    const app = readFileSync(resolve('src/renderer/src/App.tsx'), 'utf8')
    const appShell = readFileSync(
      resolve('src/renderer/src/app/AppShell.tsx'),
      'utf8'
    )
    const workspace = readFileSync(
      resolve('src/renderer/src/features/workspace/AnalysisWorkspace.tsx'),
      'utf8'
    )
    const workspaceStyles = readFileSync(
      resolve('src/renderer/src/styles/workspace.css'),
      'utf8'
    )

    assert.match(
      app,
      /const \[analysisCommandMount,\s*setAnalysisCommandMount\] = useState<HTMLDivElement \| null>\(null\)/
    )
    assert.match(app, /onAnalysisCommandMountChange=\{setAnalysisCommandMount\}/)
    assert.match(app, /headerCommandMount=\{analysisCommandMount\}/)
    assert.match(appShell, /activeTab === 'analyze'[\s\S]*?className="analysis-command-mount"/)
    assert.match(appShell, /ref=\{onAnalysisCommandMountChange\}/)
    assert.match(workspace, /import \{ createPortal \} from 'react-dom'/)
    assert.match(
      workspace,
      /const headerCommands =[\s\S]*?createPortal\([\s\S]*?<AnalysisToolbar[\s\S]*?,\s*headerCommandMount\s*\)/
    )
    assert.match(workspace, /\{headerCommands\}/)
    assert.doesNotMatch(workspaceStyles, /\.analyze-page\s*>\s*\.app-toolbar/)
    assert.match(
      cssRuleBody(workspaceStyles, '.analysis-command-mount .app-toolbar'),
      /height:\s*68px;/
    )
  })

  await check('主導覽任何寬度都点得到：只保留分析与设定两个直接入口', () => {
    const appShell = readFileSync(
      resolve('src/renderer/src/app/AppShell.tsx'),
      'utf8'
    )
    const responsiveStyles = readFileSync(
      resolve('src/renderer/src/styles/responsive.css'),
      'utf8'
    )

    // 移除錯題本／待理解后，分析与设定都维持直接、可命名的原生按钮。
    assert.match(
      appShell,
      /className=\{'nav-btn' \+ \(activeTab === 'analyze' \? ' active' : ''\)\}/
    )
    assert.match(appShell, /aria-label="設定"[\s\S]*?onClick=\{\(\) => onTabChange\('settings'\)\}/)
    assert.doesNotMatch(appShell, /mistakes|misunderstood|錯題本|待理解/)

    // 曾經有 .app-nav { display: none }，窄視窗會讓整排導覽消失、完全點不到。
    assert.doesNotMatch(responsiveStyles, /\.app-nav\s*\{[^}]*display:\s*none/s)

    assert.match(appShell, /aria-label="分析"/)
    assert.match(appShell, /aria-label="設定"/)
  })

  // v0.4.23 版面重排（使用者要求）：底部分析表變矮、寬視窗棋盤欄寬度跟著棋盤高度，
  // 其餘寬度給教練欄；「放大棋盤」改成收起底部分析表。以下釘住新的比例。
  await check('分析首頁比例：棋盤撐滿高度、教練欄拿其餘寬度、局面分析同屏', () => {
    const shellStyles = readFileSync(
      resolve('src/renderer/src/styles/shell.css'),
      'utf8'
    )
    const workspaceStyles = readFileSync(
      resolve('src/renderer/src/styles/workspace.css'),
      'utf8'
    )
    const analysisStyles = readFileSync(
      resolve('src/renderer/src/styles/analysis.css'),
      'utf8'
    )
    const responsiveStyles = readFileSync(
      resolve('src/renderer/src/styles/responsive.css'),
      'utf8'
    )

    assert.match(shellStyles, /\.app-main-analyze\s*\{[^}]*overflow:\s*hidden;/s)
    const analyzePage = cssRuleBody(workspaceStyles, '.analyze-page')
    assert.match(analyzePage, /height:\s*100%;/)
    assert.match(
      analyzePage,
      /grid-template-areas:\s*"workspace"\s*"live";/
    )
    assert.doesNotMatch(analyzePage, /"toolbar"/)
    assert.match(
      analyzePage,
      /grid-template-rows:\s*minmax\(0,\s*1fr\)\s+clamp\(190px,\s*25vh,\s*250px\);/
    )

    const layout = cssRuleBody(workspaceStyles, '.analyze-layout')
    assert.match(
      layout,
      /grid-template-columns:\s*minmax\(0,\s*45fr\)\s+minmax\(400px,\s*55fr\);/
    )
    assert.doesNotMatch(workspaceStyles, /\.analyze-layout\.board-compact/)
    assert.match(
      cssRuleBody(workspaceStyles, '.board-editor'),
      /width:\s*min\(100%,\s*560px\);/
    )
    assert.match(
      cssRuleBody(workspaceStyles, '.xiangqi-board'),
      /width:\s*min\(100%,\s*500px\);/
    )
    assert.match(
      cssRuleBody(workspaceStyles, '.analyze-layout.board-expanded .board-editor'),
      /width:\s*min\(100%,\s*682px\);/
    )
    assert.match(
      cssRuleBody(workspaceStyles, '.analyze-layout.board-expanded .xiangqi-board'),
      /width:\s*min\(100%,\s*650px\);/
    )
    // 寬視窗：棋盤卡片寬度由高度換算，棋盤欄 auto；放大棋盤時收起底部分析表。
    assert.match(responsiveStyles, /aspect-ratio:\s*0\.835;/)
    assert.match(responsiveStyles, /grid-template-columns:\s*auto\s+minmax\(400px,\s*1fr\);/)
    assert.match(
      responsiveStyles,
      /\.analyze-page:has\(> \.analyze-layout\.board-expanded\) > \.live-analysis-dock\s*\{\s*display:\s*none;/
    )
    assert.match(
      cssRuleBody(workspaceStyles, '.live-analysis-dock', -1),
      /min-height:\s*0;[\s\S]*grid-area:\s*live;/
    )
    assert.match(
      analysisStyles,
      /\.inspector-shell\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/s
    )
  })

  await check('局面分析表保留必要資料，compact 不建立整塊垂直捲軸', () => {
    const workspace = readFileSync(
      resolve('src/renderer/src/features/workspace/AnalysisWorkspace.tsx'),
      'utf8'
    )
    const toolbar = readFileSync(
      resolve('src/renderer/src/features/workspace/AnalysisToolbar.tsx'),
      'utf8'
    )
    const result = readFileSync(
      resolve('src/renderer/src/features/analysis/EngineResultSummary.tsx'),
      'utf8'
    )
    const table = readFileSync(
      resolve('src/renderer/src/features/analysis/LiveAnalysisTable.tsx'),
      'utf8'
    )
    const analysisStyles = readFileSync(
      resolve('src/renderer/src/styles/analysis.css'),
      'utf8'
    )
    const workspaceStyles = readFileSync(
      resolve('src/renderer/src/styles/workspace.css'),
      'utf8'
    )

    assert.match(table, />局面分析</)
    assert.match(table, /aria-label="逐深度局面分析數字與分析找法"/)
    assert.match(table, />分析找法</)
    assert.match(table, />分數</)
    assert.match(table, />深度</)
    assert.match(table, />時間</)
    assert.match(table, />NPS</)
    assert.match(table, />節點</)
    assert.match(table, />\s*最佳著／候選與 PV\s*</)
    const compactResult = cssRuleBody(analysisStyles, '.analysis-result.compact')
    assert.doesNotMatch(compactResult, /overflow-y:\s*auto/)
    assert.match(compactResult, /overflow:\s*hidden|overflow-y:\s*hidden/)
    assert.match(
      cssRuleBody(analysisStyles, '.live-analysis-table', -1),
      /overflow:\s*hidden;/
    )
    assert.match(
      cssRuleBody(analysisStyles, '.live-analysis-table-scroll'),
      /overflow:\s*auto;/
    )
    assert.match(
      cssRuleBody(analysisStyles, '.live-analysis-cell-line span'),
      /overflow:\s*hidden;[\s\S]*text-overflow:\s*ellipsis;[\s\S]*white-space:\s*nowrap;/
    )
    assert.doesNotMatch(
      cssRuleBody(workspaceStyles, '.live-analysis-dock', -1),
      /overflow-y:\s*auto/
    )
    assert.doesNotMatch(result, /dualEngineComparison|verificationWarning|DUAL ENGINE/)
    assert.match(workspace, /layout\?\.setAttribute\('inert', ''\)/)
    assert.match(workspace, /aria-hidden=\{detailsOpen\}/)
    assert.match(workspace, /event\.key !== 'Escape'/)
    assert.match(workspace, /analysis-details-toggle/)
    assert.match(toolbar, /aria-expanded=\{ariaExpanded\}/)
    assert.match(toolbar, /ariaControls="analysis-data-drawer"/)
  })

  await check('每次 AI 提問使用當下最新分析，並完整快照對話與模型來源', () => {
    const { ai } = analysisControllerSources()
    assert.match(ai, /analysisId: pending\.analysisId/)
    assert.match(ai, /positionFen: pending\.positionFen/)
    assert.match(ai, /const resultSnapshot = result/)
    assert.match(ai, /conversationMessages: currentConversation\?\.messages\.slice\(\) \?\? \[\]/)
    assert.match(ai, /\.\.\.pending\.conversationMessages/)
    assert.match(ai, /provider: payload\.provider \?\? pending\?\.provider/)
    // v2 備援時以實際回答的模型（actualModel）優先，仍然先於 renderer 的 pending 設定。
    assert.match(ai, /model: payload\.actualModel \?\? payload\.model \?\? pending\?\.model/)
    assert.match(ai, /if \(!result \|\| activeAiRequestId\.current\) return/)
  })

  await check('AI 只由一次性 submissionId 觸發，持續分析不會自行重跑', () => {
    const { orchestration, all } = analysisControllerSources()
    assert.match(orchestration, /const lastSubmittedExplanationId = useRef<string \| null>\(null\)/)
    assert.match(orchestration, /submittedGuess\?\.submissionId/)
    assert.match(orchestration, /lastSubmittedExplanationId\.current === submissionId/)
    assert.match(orchestration, /lastSubmittedExplanationId\.current = submissionId/)
    assert.doesNotMatch(all, /settings\.harnessAutoRun[\s\S]{0,300}generateExplanation\(null\)/)
  })

  await check('棋譜點擊只自動比較引擎；明確按一次 AI 解說才產生完整內容', () => {
    const gameImport = readFileSync(
      resolve('src/renderer/src/features/board/GameImportPanel.tsx'),
      'utf8'
    )
    const workspace = readFileSync(
      resolve('src/renderer/src/features/workspace/AnalysisWorkspace.tsx'),
      'utf8'
    )
    const { panel, engine, ai, orchestration, all } = analysisControllerSources()

    assert.match(gameImport, /position: game\.positions\[index\]/)
    assert.match(gameImport, /move: game\.moves\[index\]/)
    assert.match(gameImport, /displayMove: game\.displayMoves\[index\]/)
    assert.match(gameImport, /title=\{`分析第 \$\{i \+ 1\} 手（顯示走前局面）`\}/)
    assert.match(workspace, /positionFen: selection\.position\.fen/)
    assert.match(workspace, /highlightedMove=\{actualMove\?\.move\}/)
    assert.match(workspace, /actualMove=\{actualMove\}/)
    assert.match(panel, /const analysisMove = actualMove\?\.move \?\? submittedGuess\?\.move \?\? ''/)
    assert.match(engine, /positionFen: board\.fen,[\s\S]*?userMove: move \|\| undefined/)
    assert.match(orchestration, /explicitAnalysisTarget\.current = target[\s\S]*?startAnalysis\(true\)/)
    assert.match(ai, /submissionId:\s*submittedGuess\?\.submissionId \?\? null/)
    assert.doesNotMatch(all, /forcedByGameMove/)
    assert.match(engine, /payload\.requestId !== activeRequestId\.current/)
    assert.match(ai, /payload\.requestId !== activeAiRequestId\.current/)
    assert.match(ai, /const aiRequestedAt = Date\.now\(\)/)
    assert.match(ai, /remainingOneClickDeadlineMs\(aiRequestedAt\)/)
    assert.doesNotMatch(all, /crossEngineEnabled|verificationEngineId|engineRole/)
    assert.match(orchestration, /!hasBothKings\(board\) \|\|[\s\S]*?livePaused \|\|/)
    // 卸載時同時取消引擎與 AI 請求：引擎 hook 的卸載 effect 先取消搜尋，AI hook 的再取消解說；
    // 先後由 AnalysisPanel 呼叫兩個 hook 的順序保證。
    assert.match(
      engine,
      /useEffect\(\(\) => \(\) => \{[\s\S]*?cancelAnalysis\(activeRequestId\.current\)/
    )
    assert.match(
      ai,
      /useEffect\(\(\) => \(\) => \{[\s\S]*?cancelExplanation\(activeAiRequestId\.current\)/
    )
    assert.match(
      panel,
      /useEngineAnalysis\(\{[\s\S]*?useAiExplanation\(\{[\s\S]*?useAnalysisOrchestration\(\{/
    )
    assert.match(
      orchestration,
      /actualMove[\s\S]*?isSameAnalysisTarget\(result\?\.engineAnalysis[\s\S]*?return/
    )
    assert.match(orchestration, /actualMove && liveRetryCount > 0/)
    assert.match(
      panel,
      /actualMove[\s\S]*?\? !status\?\.available[\s\S]*?\? analysisBlockedReason[\s\S]*?: null/
    )
    assert.match(panel, /error=\{aiError \?\? \(actualMove \? error : null\)\}/)
    assert.match(
      workspace,
      /const selectImportedMove[\s\S]*?setResult\(null\)[\s\S]*?onConversationChange\(null\)/
    )
  })

  await check('局面切換開始新搜尋時保留既有分析列，直到新進度到達', () => {
    const { all } = analysisControllerSources()
    assert.doesNotMatch(all, /setEngineThoughts\(\[\]\)/)
  })

  await check('棋手預設 AI 畫面不呈現 token、證據編號或內部迴圈計數', () => {
    const coach = readFileSync(
      resolve('src/renderer/src/features/analysis/CoachView.tsx'),
      'utf8'
    )
    const progress = readFileSync(
      resolve('src/renderer/src/features/analysis/HarnessProgressCard.tsx'),
      'utf8'
    )
    const explanation = readFileSync(
      resolve('src/renderer/src/features/explanations/ExplanationView.tsx'),
      'utf8'
    )

    assert.doesNotMatch(coach, /inputTokens|outputTokens|harnessEvidence|harnessWarnings/)
    assert.doesNotMatch(coach, /證據驗證完成/)
    assert.doesNotMatch(coach, /verificationWarning/)
    assert.doesNotMatch(coach, /複核引擎尚未提供結果；本次先依主引擎完成比較/)
    assert.doesNotMatch(progress, /modelCallsUsed|engineRoundsUsed|evidenceCount/)
    assert.match(explanation, /replace\(\/\\s\*\\\[E\\d\+\\\]\/g, ''\)/)
  })

  await check('雙引擎複核已移除：設定與分析資料不再出現複核引擎 UI', () => {
    const engineSettings = readFileSync(
      resolve('src/renderer/src/features/settings/EngineSettingsSection.tsx'),
      'utf8'
    )
    const details = readFileSync(
      resolve('src/renderer/src/features/analysis/DetailsView.tsx'),
      'utf8'
    )
    assert.doesNotMatch(engineSettings, /複核|verificationEngineId/)
    assert.doesNotMatch(details, /複核|verificationEngine|crossEngineEnabled/)
  })

  await check('AI 失敗就地顯示且不清除追問，成功後才清除草稿', () => {
    const { panel, ai } = analysisControllerSources()
    const coach = readFileSync(
      resolve('src/renderer/src/features/analysis/CoachView.tsx'),
      'utf8'
    )
    const submitStart = ai.indexOf('const submitFollowUp')
    const copyStart = ai.indexOf('const copyExplanation')
    assert.equal(submitStart >= 0 && copyStart > submitStart, true)
    assert.doesNotMatch(ai.slice(submitStart, copyStart), /setFollowUp\(''\)/)
    assert.match(ai, /if \(pending\.question !== null\) setFollowUp\(''\)/)
    assert.match(panel, /error=\{aiError \?\? \(actualMove \? error : null\)\}/)
    assert.match(panel, /notice=\{aiNotice\}/)
    assert.match(coach, /role="alert"/)
    assert.match(coach, /role="status"/)
    assert.doesNotMatch(coach, /整輪模型輸出總預算|tokens/)
    assert.doesNotMatch(coach, /coach-ready-card|引擎證據已準備完成|產生完整 AI 解說/)
  })

  await check('AI IPC 只走 v2 管線：單一憑證入口，備援模型只來自 main 偏好', () => {
    const handler = readFileSync(
      resolve('src/main/ipc/aiExplanationHandlers.ts'),
      'utf8'
    )
    assert.equal(existsSync(resolve('src/main/ai/HarnessOrchestrator.ts')), false)
    assert.match(handler, /await resolveExplanationCredential\(execution/)
    assert.match(handler, /await runExplainPipelineV2\(execution/)
    assert.match(handler, /aiPreferences\(\)\.get\(\)\)\.openRouterBackupModels/)
    assert.doesNotMatch(handler, /payload\.backup/i, 'renderer cannot name a backup model')
    assert.doesNotMatch(
      handler,
      /buildAIExplanationRequest|buildExplanationPrompt|selectExplainPipeline|runExplanationHarness|XQA_EXPLAIN_PIPELINE/
    )
  })

  await check('renderer 維持 Electron / Node / main process 信任邊界', () => {
    const rendererRoot = resolve('src/renderer/src')
    const violations = sourceFiles(rendererRoot).filter((path) => {
      const source = readFileSync(path, 'utf8')
      return (
        /from\s+['"]electron['"]/.test(source) ||
        /from\s+['"]node:/.test(source) ||
        /from\s+['"][^'"]*\/main\//.test(source)
      )
    })
    assert.deepEqual(violations, [])
  })

  await check('renderer 樣式維持模組化，不回復單體 styles.css', () => {
    assert.equal(existsSync(resolve('src/renderer/src/styles.css')), false)
    const styleIndex = readFileSync(resolve('src/renderer/src/styles/index.css'), 'utf8')
    for (const moduleName of [
      'tokens.css',
      'base.css',
      'shell.css',
      'workspace.css',
      'analysis.css',
      'pages.css',
      'explanation.css',
      'responsive.css'
    ]) {
      assert.match(styleIndex, new RegExp(`@import ['"]\\./${moduleName.replace('.', '\\.')}['"]`))
    }
  })

  await check('首次設定精靈在視窗高度不足時仍可捲動到完成按鈕', () => {
    const pageStyles = readFileSync(
      resolve('src/renderer/src/styles/pages.css'),
      'utf8'
    )
    const setupWizard = cssRuleBody(pageStyles, '.setup-wizard')
    assert.match(setupWizard, /height:\s*100vh;/)
    assert.match(setupWizard, /overflow:\s*auto;/)
  })

  await check('每個原生按鈕都有作用事件與可辨識名稱', () => {
    assert.deepEqual(
      nativeButtonViolations(resolve('src/renderer/src')),
      []
    )
  })

  await check('收起擺棋工具會退出替換／清除模式', () => {
    const source = readFileSync(
      resolve('src/renderer/src/features/board/BoardEditor.tsx'),
      'utf8'
    )
    assert.match(source, /if \(toolsOpen\) return[\s\S]*setTool\(\{ kind: 'move' \}\)/)
    assert.match(source, /!toolsOpen && moveError/)
  })

  // 實測回報：點到空格時提示出現在棋盤下方，多出一列把棋盤擠小；點「你的走法」後無法回到正常走棋。
  await check('走棋提示不會擠小棋盤，選擇著法可以退出，送出時也會結束選擇', () => {
    const board = readFileSync(resolve('src/renderer/src/features/board/BoardEditor.tsx'), 'utf8')
    const workspace = readFileSync(resolve('src/renderer/src/features/workspace/AnalysisWorkspace.tsx'), 'utf8')
    const form = readFileSync(resolve('src/renderer/src/features/analysis/AskCoachForm.tsx'), 'utf8')
    assert.match(board, /board-editor-toolbar[\s\S]*?board-move-error[\s\S]*?className="board-wrap"/)
    assert.doesNotMatch(board, /<div className="error-text small board-move-error">/)
    assert.match(workspace, /const askCoach = \(\): void =>[\s\S]*?setGuessSelectionActive\(false\)/)
    assert.match(form, /if \(selectionActive\) onCancelMoveSelection\(\)/)
    assert.match(form, /取消選擇/)
  })

  await check('設定不提供加入引擎；解說只留程度選擇；只剩一個引擎時不能移除', () => {
    const engineSettings = readFileSync(resolve('src/renderer/src/features/settings/EngineSettingsSection.tsx'), 'utf8')
    const aiSettings = readFileSync(resolve('src/renderer/src/features/settings/AiSettingsSection.tsx'), 'utf8')
    assert.doesNotMatch(engineSettings, /加入本機引擎|onBrowse|onAdd/)
    assert.match(engineSettings, /registry\.installations\.length > 1 &&/)
    // 程度會影響解說講多細（老師 2026-11-07：要看使用者程度），所以加回來；語言選項仍不提供。
    assert.match(aiSettings, /解說程度/)
    assert.doesNotMatch(aiSettings, /解說語言/)
    assert.match(engineSettings, /useEndgameCloud[\s\S]*?chessdb\.cn/)
  })

  await check('不可逆刪除會先明確確認，取消時不會呼叫刪除 handler', () => {
    const boardEditor = readFileSync(
      resolve('src/renderer/src/features/board/BoardEditor.tsx'),
      'utf8'
    )
    const aiSettings = readFileSync(
      resolve('src/renderer/src/features/settings/AiSettingsSection.tsx'),
      'utf8'
    )
    const engineSettings = readFileSync(
      resolve('src/renderer/src/features/settings/EngineSettingsSection.tsx'),
      'utf8'
    )
    const systemSettings = readFileSync(
      resolve('src/renderer/src/features/settings/SystemSettingsSection.tsx'),
      'utf8'
    )

    assert.match(boardEditor, /const clearBoard[\s\S]*?if \(!window\.confirm\([\s\S]*?\)\) return[\s\S]*?reserialize\(/)
    assert.match(boardEditor, /const deleteSavedPosition[\s\S]*?if \(!window\.confirm\([\s\S]*?\)\) return[\s\S]*?onDeleteSavedPosition\(/)
    assert.match(
      aiSettings,
      /if \(!deleteConfirmation\)[\s\S]*?setDeleteConfirmation\(true\)[\s\S]*?return[\s\S]*?onDeleteKey\(\)/
    )
    assert.doesNotMatch(aiSettings, /window\.confirm/)
    assert.match(engineSettings, /const removeEngine[\s\S]*?if \(!window\.confirm\([\s\S]*?\)\) return[\s\S]*?onRemove\(id\)/)
    assert.match(systemSettings, /const clearTraces[\s\S]*?if \(!window\.confirm\([\s\S]*?\)\) return[\s\S]*?onClearTraces\(\)/)
    assert.match(systemSettings, /const installUpdate[\s\S]*?if \(!window\.confirm\([\s\S]*?\)\) return[\s\S]*?onInstallUpdate\(\)/)
  })

  console.log(`結果：${passed} 通過，${failed} 失敗`)
  if (failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error('測試執行失敗：', error)
  process.exit(1)
})
