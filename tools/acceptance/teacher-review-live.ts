/**
 * 老師評測局面的端到端 live 驗收（不納入 npm test）：真的引擎＋真的模型，走和 App 相同的解說管線。
 *
 * explain-v2-live.ts 的題目附的是固定引擎資料、不會驗證理由；老師在 2026-11-07 指出的問題
 * 多半出在「程式給模型的事實」，所以這支工具連引擎搜尋、雲庫、理由驗證與事實表都重新跑一次，
 * 報告同時列出送給模型的完整 prompt 與回答，方便判斷錯誤來自事實還是來自模型。
 *
 * 用法：
 *   OPENROUTER_API_KEY=… npx tsx --tsconfig tsconfig.node.json tools/acceptance/teacher-review-live.ts \
 *     --engine <pikafish 執行檔> --model anthropic/claude-sonnet-5.6 --out teacher-after.md
 * 選項：--fixture <json>（換一份題目，格式同 teacher-2026-11-07.json，teacher 可省略）、--cases id1,id2、--facts-only（只跑引擎與事實表，不呼叫模型、不需要金鑰）、--repeat N。
 * 付費模型會計費；金鑰只從環境變數讀取。輸出只寫入已 gitignore 的 .local-review/。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyEndgameCloud, EndgameCloudService } from '../../src/main/engine/EndgameCloudService'
import { PikafishAdapter } from '../../src/main/engine/PikafishAdapter'
import { OpenRouterProvider } from '../../src/main/ai/providers/OpenRouterProvider'
import { trustSystemCertificates } from '../../src/main/security/SystemCertificates'
import type { AIProvider } from '../../src/shared/types/AIProviderTypes'
import { runLiveCase, type LiveCase, type LiveRow } from './explain-v2-live'
import { resolveLocalReviewPath } from './openrouter-smoke'

export interface TeacherCase {
  id: string
  fen: string
  mode: LiveCase['mode']
  userMove?: string
  question?: string
  userMoveReason?: string
  /** 老師對這題的意見（人工評分時對照）。 */
  teacher: string[]
}

/** 和 App 預設相同的搜尋設定（Settings.ts）。 */
const ANALYSIS_CONFIG = { rootAnalysisMovetimeMs: 3_000, userMoveEvalMovetimeMs: 1_000, multiPv: 3 }

export function loadTeacherCases(fixturePath?: string): TeacherCase[] {
  const path = fixturePath ? resolve(fixturePath) : resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../tests/fixtures/explain-v2/teacher-2026-11-07.json'
  )
  const { cases } = JSON.parse(readFileSync(path, 'utf8')) as { cases: TeacherCase[] }
  return cases.map((item) => ({ ...item, teacher: item.teacher ?? [] }))
}

/** 把送給模型的 prompt 記下來；其他行為完全交給真的 provider。 */
function recordPrompts(provider: AIProvider, prompts: string[], callModel: boolean): AIProvider {
  return new Proxy(provider, {
    get(target, key, receiver) {
      if (key !== 'generateExplanationStream') return Reflect.get(target, key, receiver)
      return (...args: Parameters<AIProvider['generateExplanationStream']>) => {
        prompts.push(args[0].prompt)
        if (!callModel) throw new Error('facts-only')
        return target.generateExplanationStream(...args)
      }
    }
  })
}

function argValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

function report(teacherCase: TeacherCase, rows: Array<{ row: LiveRow; prompts: string[] }>, factsOnly: boolean): string {
  const lines = [`## ${teacherCase.id}`, '', `局面：\`${teacherCase.fen}\``, '']
  for (const note of teacherCase.teacher) lines.push(`- 老師：${note}`)
  for (const { row, prompts } of rows) {
    lines.push('', '<details><summary>送給模型的 prompt</summary>', '', '```', prompts[0] ?? '（沒有呼叫模型）', '```', '</details>', '')
    if (factsOnly) continue
    lines.push(
      `### 回答（${row.actualModel || row.model}；${row.answerKind}${row.repairUsed ? '，修正過' : ''}；${row.calls} 次呼叫；${(row.durationMs / 1000).toFixed(1)} 秒）`
    )
    if (row.attemptLog.length) lines.push(`呼叫紀錄：${row.attemptLog.join(' → ')}`)
    if (row.firstHardErrors?.length) lines.push(`首輪硬錯：${row.firstHardErrors.join('；')}`)
    if (row.hardErrors.length) lines.push(`最後硬錯：${row.hardErrors.join('；')}`)
    if (row.softWarnings.length) lines.push(`軟警告：${row.softWarnings.join('；')}`)
    lines.push('', row.error ? `（失敗：${row.error}）` : row.answer)
  }
  return `${lines.join('\n')}\n`
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const factsOnly = argv.includes('--facts-only')
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? ''
  if (!factsOnly && !apiKey) {
    console.error('請先設定環境變數 OPENROUTER_API_KEY（不要把金鑰寫進檔案），或加 --facts-only。')
    process.exitCode = 1
    return
  }
  trustSystemCertificates()
  const adapter = new PikafishAdapter(argValue(argv, '--engine') ?? process.env.PIKAFISH_PATH ?? null)
  if (!adapter.isAvailable()) {
    console.error('找不到引擎，請用 --engine 指定 Pikafish 執行檔（pikafish.nnue 要在同一個資料夾）。')
    process.exitCode = 1
    return
  }
  const model = argValue(argv, '--model') ?? 'anthropic/claude-sonnet-5.6'
  const repeat = factsOnly ? 1 : Math.max(1, Number(argValue(argv, '--repeat') ?? 1))
  const wanted = new Set((argValue(argv, '--cases') ?? '').split(',').filter(Boolean))
  const cases = loadTeacherCases(argValue(argv, '--fixture')).filter((item) => wanted.size === 0 || wanted.has(item.id))
  const sections: string[] = []
  const endgameCloud = new EndgameCloudService()
  for (const teacherCase of cases) {
    // 和 App 的 engineAnalysisHandlers 相同：引擎分析後，殘局再套用雲庫結果。
    const engineResult = await adapter.analyzePosition(
      { positionFen: teacherCase.fen, ...(teacherCase.userMove ? { userMove: teacherCase.userMove } : {}) },
      ANALYSIS_CONFIG
    )
    const cloud = await endgameCloud.lookup(teacherCase.fen)
    const analysis = cloud ? applyEndgameCloud(engineResult, cloud) : engineResult
    const fixture: LiveCase = {
      id: teacherCase.id,
      mode: teacherCase.mode,
      language: 'zh-TW',
      ...(teacherCase.question ? { question: teacherCase.question } : {}),
      ...(teacherCase.userMoveReason ? { userMoveReason: teacherCase.userMoveReason } : {}),
      analysis
    }
    const rows: Array<{ row: LiveRow; prompts: string[] }> = []
    for (let round = 0; round < repeat; round++) {
      const prompts: string[] = []
      const row = await runLiveCase(fixture, model, {
        provider: recordPrompts(new OpenRouterProvider(), prompts, !factsOnly),
        apiKey,
        adapter
      })
      rows.push({ row, prompts })
      console.log(`${teacherCase.id}: ${factsOnly ? '事實表' : `${row.answerKind}${row.error ? ` (${row.error})` : ''} · ${row.calls} calls · ${(row.durationMs / 1000).toFixed(1)}s`}`)
    }
    sections.push(report(teacherCase, rows, factsOnly))
  }
  const out = resolveLocalReviewPath(argValue(argv, '--out') ?? `teacher-review-${Date.now()}.md`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `# 老師評測局面 live 驗收（${factsOnly ? '只看事實表' : model}）\n\n${sections.join('\n')}`)
  console.log(`報告已寫入 ${out}`)
}

main().catch((error: unknown) => {
  console.error('live 驗收失敗：', error instanceof Error ? error.message : 'unknown')
  process.exitCode = 1
})
