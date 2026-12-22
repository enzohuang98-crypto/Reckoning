/**
 * 雲庫殘局查詢（chessdb.cn「象棋雲庫」）。
 *
 * 短時間搜尋的引擎在例勝殘局常選到「也能贏」甚至看不出必勝的著法（老師 2026-11-07 評測：
 * 雙馬對雙士雙象講成「很有希望」）。殘局庫是從終局倒推算到底的結果，查得到時直接以它為準。
 *
 * 只採用殘局庫的確定結果（note 帶 W-M／D-M／L-M）；雲庫對中局的評分來自別人上傳的引擎分數，
 * 覆蓋不全、品質不一，一律不用。查詢失敗、逾時或沒有結果都安靜退回引擎分析。
 *
 * 送出的只有棋盤與輪走方（FEN 前兩欄），不含棋手資料、對話或其他設定；設定頁可以關閉。
 * learn=0：請雲庫不要把查詢的局面排進它的自動學習佇列。
 */

import { MATE_SCORE } from '@shared/types/EngineAnalysis'
import type {
  EngineAnalysis,
  EngineCandidateMove,
  EngineScore,
  TablebaseMove,
  TablebaseResult,
  TablebaseVerdict
} from '@shared/types/EngineAnalysis'
import { formatChineseMove, formatChineseVariation } from '@shared/logic/board/ChineseNotation'
import { parseFen, serializeFen } from '@shared/logic/board/fen'
import { applyUciMove, legalMoveCheck } from '@shared/logic/board/moves'
import { logger } from '../logger'

const ENDPOINT = 'https://www.chessdb.cn/chessdb.php'
export const ENDGAME_CLOUD_SOURCE = '象棋雲庫'
/**
 * 盤面總子數超過這個數就不查：雙方仕相齊全加將帥共 10 子，再加各方一兩個攻子就是殘局庫的極限，
 * 更多子的局面一定沒有殘局庫結果，查了只是白送請求。
 */
export const MAX_TABLEBASE_PIECES = 14
const REQUEST_TIMEOUT_MS = 3_000
/** 含往後逐手查主線的整體時限；和引擎搜尋同時進行，通常不會讓分析變慢。 */
const TOTAL_TIMEOUT_MS = 5_000
/** 主線往後查幾手。 */
const LINE_PLIES = 6
const MAX_RESPONSE_BYTES = 64 * 1024
const CACHE_LIMIT = 300

const RESULT_BY_LETTER: Record<string, TablebaseResult> = { W: 'win', D: 'draw', L: 'loss' }

/** 輪走方視角的好壞：先看結果；贏要快、輸要拖。 */
function compareMoves(left: TablebaseMove, right: TablebaseMove): number {
  const order: Record<TablebaseResult, number> = { win: 0, draw: 1, loss: 2 }
  if (left.result !== right.result) return order[left.result] - order[right.result]
  return left.result === 'loss' ? right.plies - left.plies : left.plies - right.plies
}

/**
 * 解析 queryall 回應：`move:e0f0,score:29957,rank:2,note:! (W-M-0043)|move:…`。
 * 任何一步缺少殘局庫結果就回 null——只有一部分著法有結果時，不能說「這步最好」。
 */
export function parseTablebaseResponse(text: string): TablebaseMove[] | null {
  const entries = text.replace(/\0/g, '').trim().split('|').filter(Boolean)
  const moves: TablebaseMove[] = []
  for (const entry of entries) {
    const match = /^move:([a-i][0-9][a-i][0-9]),.*\(([WDL])-M-(\d{1,5})\)/.exec(entry.trim())
    if (!match) return null
    moves.push({ move: match[1], result: RESULT_BY_LETTER[match[2]], plies: Number(match[3]) })
  }
  return moves.length > 0 ? moves.sort(compareMoves) : null
}

async function readBounded(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_RESPONSE_BYTES || !response.body) throw new Error('雲庫回應大小異常')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    received += value.byteLength
    if (received > MAX_RESPONSE_BYTES) {
      await reader.cancel()
      throw new Error('雲庫回應大小異常')
    }
    text += decoder.decode(value, { stream: true })
  }
}

export interface EndgameCloudResult {
  verdict: TablebaseVerdict
  /** 雙方都照殘局庫最好的著法走下去（含第一手）。 */
  line: string[]
}

export class EndgameCloudService {
  /** 同一局面只查一次；null 表示查過、沒有殘局庫結果。失敗不記，下次再試。 */
  private readonly cache = new Map<string, TablebaseMove[] | null>()

  constructor(
    private readonly options: { fetch?: typeof fetch; endpoint?: string; totalTimeoutMs?: number } = {}
  ) {}

  /** 查目前局面；不是殘局、沒有殘局庫結果、逾時或連不上都回 null。取消時也回 null，由呼叫端處理取消。 */
  async lookup(positionFen: string, signal?: AbortSignal): Promise<EndgameCloudResult | null> {
    const parsed = parseFen(positionFen)
    if (!parsed.valid) return null
    const pieces = parsed.board.grid.flat().filter(Boolean).length
    if (pieces > MAX_TABLEBASE_PIECES) return null

    const controller = new AbortController()
    const forwardAbort = (): void => controller.abort()
    if (signal?.aborted) return null
    signal?.addEventListener('abort', forwardAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), this.options.totalTimeoutMs ?? TOTAL_TIMEOUT_MS)
    try {
      const moves = await this.query(parsed.board.fen, controller.signal)
      // 雲庫和本機規則認定的合法著法要一致，否則不採用。
      if (!moves || !legalMoveCheck(parsed.board.grid, parsed.board.sideToMove, moves[0].move).ok) return null
      return {
        verdict: {
          source: ENDGAME_CLOUD_SOURCE,
          result: moves[0].result,
          plies: moves[0].plies,
          moves
        },
        line: await this.followLine(parsed.board.fen, moves[0].move, controller.signal)
      }
    } catch (error) {
      if (!signal?.aborted) {
        logger.warn('雲庫殘局查詢失敗，改用引擎結果', error instanceof Error ? error.name : 'unknown')
      }
      return null
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forwardAbort)
    }
  }

  /** 逐手查後續；中途查不到就停，已有的前段仍然有效。 */
  private async followLine(fen: string, first: string, signal: AbortSignal): Promise<string[]> {
    const line = [first]
    let board = parseFen(fen)
    while (line.length < LINE_PLIES && board.valid) {
      const applied = applyUciMove(board.board, line[line.length - 1])
      if (!applied.valid) break
      try {
        const next = await this.query(applied.board.fen, signal)
        if (!next) break
        line.push(next[0].move)
        board = { valid: true, board: applied.board }
      } catch {
        break
      }
    }
    return line
  }

  private async query(fen: string, signal: AbortSignal): Promise<TablebaseMove[] | null> {
    const parsed = parseFen(fen)
    if (!parsed.valid) return null
    const board = serializeFen(parsed.board.grid, parsed.board.sideToMove).split(' ').slice(0, 2).join(' ')
    const cached = this.cache.get(board)
    if (cached !== undefined) return cached
    const url = new URL(this.options.endpoint ?? ENDPOINT)
    url.search = new URLSearchParams({ action: 'queryall', board, learn: '0' }).toString()
    const response = await (this.options.fetch ?? fetch)(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      redirect: 'error',
      credentials: 'omit'
    })
    if (!response.ok) throw new Error(`雲庫回應 ${response.status}`)
    const moves = parseTablebaseResponse(await readBounded(response))
    if (this.cache.size >= CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    this.cache.set(board, moves)
    return moves
  }
}

/** 殘局庫結果 → EngineScore，讓既有的比較、顯示與事實表直接沿用。 */
function tablebaseScore(item: TablebaseMove): EngineScore {
  const raw = `tablebase ${item.result} ${item.plies}`
  if (item.result === 'draw') {
    return {
      type: 'cp',
      cp: 0,
      value: 0,
      comparableValue: 0,
      raw,
      displayText: '必和',
      wasInverted: false,
      source: 'candidate_move'
    }
  }
  const rounds = Math.max(1, Math.ceil(item.plies / 2))
  const sign = item.result === 'win' ? 1 : -1
  return {
    type: 'mate',
    mateIn: sign * rounds,
    comparableValue: sign * (MATE_SCORE - Math.min(rounds, 100)),
    raw,
    displayText: item.result === 'win' ? `必勝（約 ${rounds} 回合）` : `必敗（約 ${rounds} 回合）`,
    isTerminalMate: false,
    wasInverted: false,
    source: 'candidate_move'
  }
}

/** 把殘局庫結論套到引擎分析上：首選、評估與候選都改以殘局庫為準，引擎續著只保留能沿用的部分。 */
export function applyEndgameCloud(analysis: EngineAnalysis, cloud: EndgameCloudResult): EngineAnalysis {
  const parsed = parseFen(analysis.positionFen)
  if (!parsed.valid) return analysis
  const board = parsed.board
  const { verdict } = cloud
  const best = verdict.moves[0]
  const display = (move: string): string => formatChineseMove(board, move) ?? '無法辨識著法'
  const lineOf = (move: string): string[] =>
    move === best.move
      ? cloud.line
      : analysis.candidateMoves.find((item) => item.move === move)?.principalVariation ??
        (move === analysis.userMove ? analysis.userMovePrincipalVariation : undefined) ?? [move]
  const candidateMoves = verdict.moves
    .slice(0, Math.max(1, analysis.candidateMoves.length))
    .map((item): EngineCandidateMove => {
      const score = tablebaseScore(item)
      const line = lineOf(item.move)
      return {
        move: item.move,
        displayMove: display(item.move),
        score,
        evaluation: score.comparableValue,
        depth: analysis.depth,
        principalVariation: line,
        displayPrincipalVariation: formatChineseVariation(board, line)
      }
    })
  const played = verdict.moves.find((item) => item.move === analysis.userMove)
  const userScore = played ? tablebaseScore(played) : analysis.scoreAfterUserMove
  const userLine = analysis.userMove ? lineOf(analysis.userMove) : undefined
  const bestScore = tablebaseScore(best)
  return {
    ...analysis,
    bestMove: best.move,
    displayBestMove: display(best.move),
    scoreAfterBestMove: bestScore,
    evaluationAfterBestMove: bestScore.comparableValue,
    scoreAfterUserMove: userScore,
    evaluationAfterUserMove: userScore?.comparableValue ?? null,
    ...(played ? { userMoveEvaluationSource: 'candidate_move' as const } : {}),
    ...(userLine
      ? {
          userMovePrincipalVariation: userLine,
          displayUserMovePrincipalVariation: formatChineseVariation(board, userLine)
        }
      : {}),
    candidateMoves,
    principalVariation: cloud.line,
    displayPrincipalVariation: formatChineseVariation(board, cloud.line),
    tablebase: verdict
  }
}
