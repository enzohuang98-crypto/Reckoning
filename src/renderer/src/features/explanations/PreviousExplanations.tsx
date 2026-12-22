import type { AIConversation } from '@shared/types/AppData'
import { ConversationMessages } from './ConversationMessages'
import { conversationTitle } from './conversationHistory'

interface Props {
  conversations: AIConversation[]
  openId: string | null
  boardFen: string
  onReopen: (conversation: AIConversation) => void
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

/** 先前的解說：試走棋或問了新問題之後，舊的解說都還在這裡，可以展開、也可以回到當時的局面。 */
export function PreviousExplanations({
  conversations,
  openId,
  boardFen,
  onReopen
}: Props): JSX.Element | null {
  if (conversations.length === 0) return null
  return (
    <section className="previous-explanations" aria-label="先前的解說">
      <h4>先前的解說</h4>
      {conversations.map((conversation) => {
        const samePosition = conversation.positionFen === boardFen
        return (
          <details key={conversation.id} open={conversation.id === openId}>
            <summary>
              <span className="previous-explanation-title">{conversationTitle(conversation)}</span>
              <span className="muted small">
                {samePosition ? '目前局面' : '其他局面'}・{formatTime(conversation.updatedAt)}
              </span>
            </summary>
            <ConversationMessages messages={conversation.messages} />
            <button
              type="button"
              className="btn ghost small"
              onClick={() => onReopen(conversation)}
            >
              {samePosition ? '接著追問這一則' : '回到這個局面'}
            </button>
          </details>
        )
      })}
    </section>
  )
}
