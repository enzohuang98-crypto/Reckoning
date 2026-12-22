import type { UserGuess } from './UserGuess'
import {
  ALL_PROVIDER_IDS,
  type AIProviderId
} from './AIProviderTypes'

export const APP_DATA_SCHEMA_VERSION = 2

export interface SavedPosition {
  id: string
  name: string
  fen: string
  createdAt: string
  updatedAt: string
}

export interface ConversationMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  provider?: AIProviderId
  model?: string
}

export interface AIConversation {
  id: string
  analysisId: string
  positionFen: string
  /** 這段解說比較的著法（UCI）；回到局面後追問「這步」要知道是哪一步。沒有指定著法時省略。 */
  move?: string
  displayMove?: string
  createdAt: string
  updatedAt: string
  messages: ConversationMessage[]
}

export interface AppDataSnapshot {
  schemaVersion: number
  savedPositions: SavedPosition[]
  conversations: AIConversation[]
  userGuesses: UserGuess[]
}

export interface AppDataImportSummary {
  savedPositions: number
  conversations: number
  userGuesses: number
}

export interface RetiredStudyDataBackup {
  schemaVersion: 1
  retiredAt: string
  mistakeBookEntries: unknown[]
  misunderstoodPositions: unknown[]
}

export const EMPTY_APP_DATA: AppDataSnapshot = {
  schemaVersion: APP_DATA_SCHEMA_VERSION,
  savedPositions: [],
  conversations: [],
  userGuesses: []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasString<K extends string>(
  value: Record<string, unknown>,
  key: K
): value is Record<string, unknown> & Record<K, string> {
  return typeof value[key] === 'string'
}

const SENSITIVE_FIELD_PATTERN =
  /^(apiKey|api_key|token|secret|password|authorization|licenseKey)$/i

function stripSensitiveFields<T>(value: T, depth = 0): T {
  if (depth > 8) return value
  if (Array.isArray(value)) {
    return value.map((item) => stripSensitiveFields(item, depth + 1)) as T
  }
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SENSITIVE_FIELD_PATTERN.test(key))
      .map(([key, item]) => [key, stripSensitiveFields(item, depth + 1)])
  ) as T
}

function sanitizeArray<T>(
  value: unknown,
  isValid: (entry: unknown) => entry is T
): T[] {
  return Array.isArray(value)
    ? value.filter(isValid).slice(0, 5000).map((entry) => stripSensitiveFields(entry))
    : []
}

function isSavedPosition(value: unknown): value is SavedPosition {
  return (
    isRecord(value) &&
    hasString(value, 'id') &&
    hasString(value, 'name') &&
    hasString(value, 'fen') &&
    hasString(value, 'createdAt') &&
    hasString(value, 'updatedAt')
  )
}

function isAIProviderId(value: unknown): value is AIProviderId {
  return (
    typeof value === 'string' &&
    ALL_PROVIDER_IDS.includes(value as AIProviderId)
  )
}

function sanitizeConversationMessage(value: unknown): ConversationMessage | null {
  if (
    !isRecord(value) ||
    !hasString(value, 'id') ||
    (value.role !== 'user' && value.role !== 'assistant') ||
    !hasString(value, 'text') ||
    !hasString(value, 'createdAt')
  ) {
    return null
  }

  const message: ConversationMessage = {
    id: value.id,
    role: value.role,
    text: value.text,
    createdAt: value.createdAt
  }
  if (isAIProviderId(value.provider)) message.provider = value.provider
  if (typeof value.model === 'string' && value.model.trim()) {
    message.model = value.model.trim()
  }
  return message
}

function sanitizeConversation(value: unknown): AIConversation | null {
  if (
    !isRecord(value) ||
    !hasString(value, 'id') ||
    !hasString(value, 'analysisId') ||
    !hasString(value, 'positionFen') ||
    !hasString(value, 'createdAt') ||
    !hasString(value, 'updatedAt') ||
    !Array.isArray(value.messages)
  ) {
    return null
  }

  const messages = value.messages.map(sanitizeConversationMessage)
  if (messages.some((message) => message === null)) return null
  return {
    id: value.id,
    analysisId: value.analysisId,
    positionFen: value.positionFen,
    ...(typeof value.move === 'string' && /^[a-i][0-9][a-i][0-9]$/.test(value.move)
      ? { move: value.move }
      : {}),
    ...(typeof value.displayMove === 'string' && value.displayMove.length <= 12
      ? { displayMove: value.displayMove }
      : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    messages: messages as ConversationMessage[]
  }
}

function sanitizeConversations(value: unknown): AIConversation[] {
  if (!Array.isArray(value)) return []
  return value
    .map(sanitizeConversation)
    .filter((conversation): conversation is AIConversation => conversation !== null)
    .slice(0, 5000)
}

function isUserGuess(value: unknown): value is UserGuess {
  return (
    isRecord(value) &&
    hasString(value, 'id') &&
    hasString(value, 'fen') &&
    hasString(value, 'guessMoveUci') &&
    hasString(value, 'bestMoveUci') &&
    typeof value.createdAt === 'number'
  )
}

export function sanitizeAppData(value: unknown): AppDataSnapshot {
  if (!isRecord(value)) return { ...EMPTY_APP_DATA }
  return {
    schemaVersion: APP_DATA_SCHEMA_VERSION,
    savedPositions: sanitizeArray(value.savedPositions, isSavedPosition),
    conversations: sanitizeConversations(value.conversations),
    userGuesses: sanitizeArray(value.userGuesses, isUserGuess)
  }
}

/**
 * 建立供備份用的獨立快照，避免匯出期間的 UI 更新改動同一個物件。
 * API key 不屬於 AppDataSnapshot，也不會由此函式加入備份。
 */
export function cloneAppDataSnapshot(snapshot: AppDataSnapshot): AppDataSnapshot {
  return {
    schemaVersion: snapshot.schemaVersion,
    savedPositions: snapshot.savedPositions.map((position) => ({ ...position })),
    conversations: snapshot.conversations.map((conversation) => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({ ...message }))
    })),
    userGuesses: snapshot.userGuesses.map((guess) => ({ ...guess }))
  }
}

/**
 * 驗證 renderer 傳入的完整備份快照；不接受「sanitize 後變成空陣列」的假成功。
 * 允許額外非敏感欄位存在，既有 sanitizer 仍負責移除敏感欄位。
 */
export function parseAppDataSnapshot(value: unknown): AppDataSnapshot | null {
  if (
    !isRecord(value) ||
    value.schemaVersion !== APP_DATA_SCHEMA_VERSION ||
    !Array.isArray(value.savedPositions) ||
    !Array.isArray(value.conversations) ||
    !Array.isArray(value.userGuesses)
  ) {
    return null
  }

  const snapshot = sanitizeAppData(value)
  if (
    snapshot.savedPositions.length !== value.savedPositions.length ||
    snapshot.conversations.length !== value.conversations.length ||
    snapshot.userGuesses.length !== value.userGuesses.length
  ) {
    return null
  }
  return snapshot
}

export function extractRetiredStudyData(
  value: unknown,
  retiredAt = new Date().toISOString()
): RetiredStudyDataBackup | null {
  if (!isRecord(value) || value.schemaVersion === APP_DATA_SCHEMA_VERSION) return null
  const mistakes = Array.isArray(value.mistakeBookEntries)
    ? value.mistakeBookEntries.slice(0, 5000).map((entry) => stripSensitiveFields(entry))
    : []
  const misunderstood = Array.isArray(value.misunderstoodPositions)
    ? value.misunderstoodPositions.slice(0, 5000).map((entry) => stripSensitiveFields(entry))
    : []
  if (mistakes.length === 0 && misunderstood.length === 0) return null
  return {
    schemaVersion: 1,
    retiredAt,
    mistakeBookEntries: mistakes,
    misunderstoodPositions: misunderstood
  }
}

function mergeUnique<T>(
  current: T[],
  incoming: T[],
  identity: (entry: T) => string
): { entries: T[]; imported: number } {
  const identities = new Set(current.map(identity))
  const additions = incoming.filter((entry) => {
    const key = identity(entry)
    if (identities.has(key)) return false
    identities.add(key)
    return true
  })
  return { entries: [...current, ...additions], imported: additions.length }
}

export function mergeAppData(
  currentValue: unknown,
  incomingValue: unknown
): { snapshot: AppDataSnapshot; summary: AppDataImportSummary } {
  const current = sanitizeAppData(currentValue)
  const incoming = sanitizeAppData(incomingValue)
  const saved = mergeUnique(
    current.savedPositions,
    incoming.savedPositions,
    (entry) => `${entry.fen}|${entry.name}`
  )
  const conversations = mergeUnique(
    current.conversations,
    incoming.conversations,
    (entry) => entry.id
  )
  const guesses = mergeUnique(
    current.userGuesses,
    incoming.userGuesses,
    (entry) =>
      `${entry.fen}|${entry.guessMoveUci}|${entry.bestMoveUci}|${entry.createdAt}`
  )
  return {
    snapshot: {
      schemaVersion: APP_DATA_SCHEMA_VERSION,
      savedPositions: saved.entries,
      conversations: conversations.entries,
      userGuesses: guesses.entries
    },
    summary: {
      savedPositions: saved.imported,
      conversations: conversations.imported,
      userGuesses: guesses.imported
    }
  }
}
