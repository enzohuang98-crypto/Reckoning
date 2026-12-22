/**
 * 老師 2026-11-07：在棋盤上試走一步，解說就消失；問了新問題，前一則答案找不回來。
 * 解說要留得住、走回來要自動接回、從清單可以回到當時的局面。
 */
import assert from 'node:assert/strict'
import * as React from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { BoardEditor } from '../../../src/renderer/src/features/board/BoardEditor'
import {
  conversationTitle,
  MAX_LISTED_CONVERSATIONS,
  previousConversations
} from '../../../src/renderer/src/features/explanations/conversationHistory'
import { PreviousExplanations } from '../../../src/renderer/src/features/explanations/PreviousExplanations'
import { useConversationHistory } from '../../../src/renderer/src/features/explanations/useConversationHistory'
import { parseFen } from '../../../src/shared/logic/board/fen'
import { EMPTY_APP_DATA, type AIConversation, type AppDataSnapshot } from '../../../src/shared/types/AppData'
import { START_FEN, type BoardState } from '../../../src/shared/types/BoardState'

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('')

function conversation(id: string, positionFen: string, answer: string, question?: string): AIConversation {
  return {
    id,
    analysisId: `analysis-${id}`,
    positionFen,
    createdAt: '2026-12-01T01:00:00.000Z',
    updatedAt: '2026-12-01T01:00:00.000Z',
    messages: [
      ...(question ? [{ id: `${id}-q`, role: 'user' as const, text: question, createdAt: 't' }] : []),
      { id: `${id}-a`, role: 'assistant' as const, text: answer, createdAt: 't' }
    ]
  }
}

// 標題：問題 → 著法 → 回答第一句。
assert.equal(conversationTitle(conversation('a', 'x', '**答案**', '車八平六跟車八進五差在哪？')), '車八平六跟車八進五差在哪？')
assert.equal(conversationTitle({ ...conversation('a', 'x', '**答案**'), displayMove: '炮七進一' }), '解說 炮七進一')
assert.equal(conversationTitle(conversation('a', 'x', '**紅方必勝。**\n- 其他')), '紅方必勝。')
const many = Array.from({ length: 30 }, (_, index) => conversation(`c${index}`, 'x', '答'))
assert.equal(previousConversations(many, 'c0', null).length, MAX_LISTED_CONVERSATIONS)
assert.equal(previousConversations(many, 'c0', 'c29')[0].id, 'c29', '剛才在看的排最前面')

const OTHER_FEN = START_FEN.replace(' w ', ' b ')
type History = ReturnType<typeof useConversationHistory>
const current: { history: History | null } = { history: null }
/** 目前顯示的是哪一則；每次重新讀，TypeScript 才不會沿用前一次斷言的結果。 */
const activeId = (): string | null => current.history!.activeConversation?.id ?? null
let setFen: (fen: string) => void = () => undefined
let data: AppDataSnapshot = {
  ...EMPTY_APP_DATA,
  // 上次開啟 App 時留下的解說：列得出來，但不會自己跳出來。
  conversations: [conversation('old', START_FEN, '很久以前的答案')]
}
const opened: string[] = []

function Harness(): JSX.Element {
  const [fen, updateFen] = React.useState(START_FEN)
  const [appData, updateData] = React.useState(data)
  data = appData
  setFen = updateFen
  const history = useConversationHistory({
    boardFen: fen,
    conversations: appData.conversations,
    updateAppData: updateData,
    openPosition: (next) => {
      opened.push(next)
      updateFen(next)
    }
  })
  current.history = history
  return (
    <PreviousExplanations
      conversations={history.previous}
      openId={history.openPreviousId}
      boardFen={fen}
      onReopen={history.reopenConversation}
    />
  )
}

let renderer = null as ReactTestRenderer | null
act(() => {
  renderer = create(<Harness />)
})
assert.equal(activeId(), null)
assert.deepEqual(current.history!.previous.map((item) => item.id), ['old'])

const first = conversation('first', START_FEN, '**炮七進一 是緩手。**\n- 黑方有 炮3進4')
act(() => current.history!.changeConversation(first))
assert.equal(activeId(), 'first')
assert.deepEqual(data.conversations.map((item) => item.id), ['first', 'old'])

// 試走一步：解說留在畫面上，而且是展開的。
act(() => setFen(OTHER_FEN))
assert.equal(activeId(), null)
const details = (): ReactTestInstance[] => renderer!.root.findAllByType('details')
assert.equal(details()[0].props.open, true)
assert.equal(details()[1].props.open, false)
assert.match(text(details()[0]), /炮七進一 是緩手。/)
assert.match(text(details()[0]), /其他局面/)
assert.equal(text(details()[0]).includes('**'), false, '舊解說也要排版，不能露出星號')

// 走回來：自動接回，可以繼續追問；不會誤接很久以前的那一則。
act(() => setFen(START_FEN))
assert.equal(activeId(), 'first')

// 同一局面問新問題（先清空、再有新答案）：前一則仍找得到。
act(() => current.history!.changeConversation(null))
assert.equal(details()[0].props.open, true, '等新答案時前一則還看得到')
act(() => current.history!.changeConversation(conversation('second', START_FEN, '新答案', '為什麼？')))
assert.deepEqual(current.history!.previous.map((item) => item.id), ['first', 'old'])
assert.equal(details()[0].props.open, false)

// 從清單接回同局面的舊解說；在別的局面則先回到當時的局面。
const button = (index: number): ReactTestInstance => details()[index].findByType('button')
assert.equal(text(button(0)), '接著追問這一則')
act(() => button(0).props.onClick())
assert.equal(activeId(), 'first')
assert.equal(opened.length, 0)
act(() => setFen(OTHER_FEN))
const oldIndex = current.history!.previous.findIndex((item) => item.id === 'old')
assert.equal(text(button(oldIndex)), '回到這個局面')
act(() => button(oldIndex).props.onClick())
assert.deepEqual(opened, [START_FEN])
assert.equal(activeId(), 'old', '回到局面後要顯示點選的那一則')
act(() => renderer!.unmount())

// 輪到哪一方：不必打開擺棋工具，棋盤上方就能切換（老師找不到這個功能）。
const parsed = parseFen(START_FEN)
if (!parsed.valid) throw new Error(parsed.message)
const changes: BoardState[] = []
const editor = (selecting: boolean): JSX.Element => (
  <BoardEditor
    board={parsed.board}
    onChange={(next) => changes.push(next)}
    toolsOpen={false}
    guessSelectionActive={selecting}
    onGuessMoveSelected={() => undefined}
    onGuessSelectionCancel={() => undefined}
    savedPositions={[]}
    onSavePosition={() => undefined}
    onLoadSavedPosition={() => undefined}
    onDeleteSavedPosition={() => undefined}
    replayCandidates={[]}
  />
)
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { addEventListener: () => undefined, removeEventListener: () => undefined }
})
try {
  act(() => {
    renderer = create(editor(false))
  })
  const side = (label: string): ReactTestInstance | undefined =>
    renderer!.root.findAllByType('button').find((item) => text(item) === label)
  assert.equal(side('紅方走')?.props['aria-pressed'], true)
  act(() => side('紅方走')!.props.onClick())
  assert.equal(changes.length, 0, '點目前這一方不算變更')
  act(() => side('黑方走')!.props.onClick())
  assert.equal(changes[0].sideToMove, 'black')
  assert.match(changes[0].fen, / b /)
  // 正在棋盤上選著法時不能切換，免得局面被換掉。
  act(() => renderer!.update(editor(true)))
  assert.equal(side('黑方走'), undefined)
  act(() => renderer!.unmount())
} finally {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
  else Reflect.deleteProperty(globalThis, 'window')
}

console.log('Conversation history renderer checks passed.')
