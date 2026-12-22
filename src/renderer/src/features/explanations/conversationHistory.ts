import type { AIConversation } from '@shared/types/AppData'

/** 清單最多列這麼多則；更早的仍保存在本機，匯出備份時會一起帶走。 */
export const MAX_LISTED_CONVERSATIONS = 20

/**
 * 回到某個局面時要接回哪一則解說：只接回這次開啟 App 之後看過的，
 * 很久以前的解說留在清單裡，由使用者自己點開。conversations 依時間由新到舊。
 */
export function conversationForPosition(
  conversations: readonly AIConversation[],
  seenIds: ReadonlySet<string>,
  positionFen: string
): AIConversation | null {
  return (
    conversations.find((item) => item.positionFen === positionFen && seenIds.has(item.id)) ?? null
  )
}

/** 「先前的解說」清單：不含目前顯示的那一則；剛才還在看的排最前面。 */
export function previousConversations(
  conversations: readonly AIConversation[],
  activeId: string | null,
  lastShownId: string | null
): AIConversation[] {
  const others = conversations.filter((item) => item.id !== activeId && item.messages.length > 0)
  const lastShown = others.find((item) => item.id === lastShownId)
  return (lastShown ? [lastShown, ...others.filter((item) => item !== lastShown)] : others).slice(
    0,
    MAX_LISTED_CONVERSATIONS
  )
}

/** 清單上的標題：先用棋手問的問題，其次是解說的著法，都沒有就用回答的第一句。 */
export function conversationTitle(conversation: AIConversation): string {
  const question = conversation.messages.find((message) => message.role === 'user')?.text.trim()
  if (question) return question
  if (conversation.displayMove) return `解說 ${conversation.displayMove}`
  const firstLine = conversation.messages[0]?.text.split('\n').find((line) => line.trim()) ?? ''
  return firstLine.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim() || '局面解說'
}
