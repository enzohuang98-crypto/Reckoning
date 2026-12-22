import type { ConversationMessage } from '@shared/types/AppData'
import { ExplanationView } from './ExplanationView'

/** 一段問答：回答一律用 ExplanationView 排版，舊的追問紀錄才不會露出星號、擠成一段。 */
export function ConversationMessages({
  messages
}: {
  messages: readonly ConversationMessage[]
}): JSX.Element {
  return (
    <>
      {messages.map((message) => (
        <div className="conversation-history-message" key={message.id}>
          <b>{message.role === 'user' ? '問' : '答'}</b>
          {message.role === 'user' ? (
            <p>{message.text}</p>
          ) : (
            <div>
              <ExplanationView text={message.text} />
            </div>
          )}
        </div>
      ))}
    </>
  )
}
