import { useCallback, useEffect, useRef, useState } from 'react'
import type { AIConversation, AppDataSnapshot } from '@shared/types/AppData'
import { conversationForPosition, previousConversations } from './conversationHistory'

interface Options {
  boardFen: string
  conversations: AIConversation[]
  updateAppData: (update: (current: AppDataSnapshot) => AppDataSnapshot) => void
  openPosition: (fen: string) => void
}

/**
 * 目前顯示的解說，以及「先前的解說」。
 * 解說屬於某一個局面，但使用者會一邊看解說一邊在棋盤上試走：
 * 棋盤離開那個局面時解說不能消失（留在清單最上面並展開），走回來時要自動接回，才能繼續追問。
 */
export function useConversationHistory({
  boardFen,
  conversations,
  updateAppData,
  openPosition
}: Options) {
  const [activeConversation, setActiveConversation] = useState<AIConversation | null>(null)
  const [lastShownId, setLastShownId] = useState<string | null>(null)
  const seenIds = useRef(new Set<string>())
  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations
  const reopening = useRef<AIConversation | null>(null)

  const show = useCallback((conversation: AIConversation | null): void => {
    setActiveConversation(conversation)
    if (!conversation) return
    seenIds.current.add(conversation.id)
    setLastShownId(conversation.id)
  }, [])

  useEffect(() => {
    const requested = reopening.current
    reopening.current = null
    show(
      requested?.positionFen === boardFen
        ? requested
        : conversationForPosition(conversationsRef.current, seenIds.current, boardFen)
    )
  }, [boardFen, show])

  const changeConversation = useCallback(
    (conversation: AIConversation | null): void => {
      show(conversation)
      if (!conversation) return
      updateAppData((current) => ({
        ...current,
        conversations: [
          conversation,
          ...current.conversations.filter((item) => item.id !== conversation.id)
        ]
      }))
    },
    [show, updateAppData]
  )

  /** 從清單點回某一則：局面不同就先回到那個局面，相同就直接接回來。 */
  const reopenConversation = useCallback(
    (conversation: AIConversation): void => {
      if (conversation.positionFen === boardFen) {
        show(conversation)
        return
      }
      reopening.current = conversation
      openPosition(conversation.positionFen)
    },
    [boardFen, openPosition, show]
  )

  return {
    activeConversation,
    previous: previousConversations(conversations, activeConversation?.id ?? null, lastShownId),
    /** 沒有目前的解說時，剛才還在看的那一則保持展開。 */
    openPreviousId: activeConversation ? null : lastShownId,
    changeConversation,
    reopenConversation
  }
}
