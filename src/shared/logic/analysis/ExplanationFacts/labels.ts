/**
 * 事實表文字的各語言字串表（zh-TW／zh-CN／en）。只有字串與組字規則，不含事實計算。
 * 改動任何字串都會改變送給模型的事實表（tests/fixtures/explain-v2/prompt-snapshots.json）。
 */

import type { ExplanationLanguage } from '../../../types/AIExplanationTypes'
import type { PieceColor, PieceType } from '../../../types/BoardState'
import type { MistakeLevel } from '../../../types/MoveComparisonResult'
import type { BoardShape } from '../../board/shapes'
import type { PlyDescriptor } from './types'

export interface FactLabels {
  side: Record<PieceColor, string>
  piece: Record<PieceColor, Record<PieceType, string>>
  /** 「黑5路卒」「黑中卒」；第 5 路的兵卒用棋手慣用的「中兵／中卒」。 */
  located: (side: string, file: string, piece: string, central: boolean) => string
  descriptor: Record<PlyDescriptor, (piece: string) => string>
  shape: Record<BoardShape, string>
  level: Record<Exclude<MistakeLevel, 'unknown'>, string>

  toMove: (side: string) => string
  inCheck: (side: string) => string
  inventory: (pieces: string) => string
  inventorySide: (side: string, pieces: string) => string
  inventoryEmpty: string
  outlook: {
    even: string
    slight: (side: string) => string
    clear: (side: string) => string
    winning: (side: string) => string
    mate: (side: string) => string
    tablebaseWin: (side: string, rounds: number) => string
    tablebaseDraw: string
  }
  bestMove: (move: string) => string
  userIsBest: string

  reasonsHeading: string
  noReasons: string
  reasonsUnchecked: string
  effect: {
    captures: (move: string, target: string) => string
    trades: (move: string, target: string) => string
    attacks: (move: string, target: string) => string
    checks: (move: string) => string
    shape: (shape: string) => string
  }
  mates: (line: string) => string
  winsMaterial: (line: string, target: string) => string
  stopsThreat: (side: string, other: string, threat: string) => string
  threatAnswer: (best: string, threatMove: string, answer: string) => string
  threatGone: (best: string) => string
  /** blocked：被首選擋住的子（可能沒有，例如首選吃掉或牽制了它）。 */
  preventsMove: (best: string, side: string, move: string, blocked?: string) => string
  prepares: (best: string, next: string) => string
  tooEarly: (move: string, reply: string) => string
  notYetLegal: (move: string) => string
  avoidsCheck: (best: string, other: string, check: string) => string

  comparedHeading: string
  compared: (move: string, isUserMove: boolean, verdict: string) => string
  equalMove: string
  worse: (level: string) => string
  gapUnknown: string
  tablebaseChanges: Record<'win' | 'draw' | 'loss', string>
  losesMaterial: (setup: string, last: string, best: string) => string
  /** captured：對手這一手順便吃掉的子（可能沒有）。 */
  losesTempo: (item: {
    move: string
    reply: string
    captured?: string
    target: string
    answer?: string
    best: string
    instead?: string
  }) => string
  getsMated: (line: string) => string
  ignoresThreat: (threat: string) => string
  allowsMove: (move: string) => string
  /** 沒有查到代價：首選有已確認的理由／連首選的理由也沒有。 */
  noCost: string
  noDifference: string

  linesHeading: string
  lineAfter: (move: string) => string
  capture: (piece: string) => string
  check: string
  onlyLegalMove: string
  checkmate: (side: string) => string
  stalemate: (side: string) => string
  alternatives: (moves: string) => string
  listSeparator: string
}

const PIECES_TW: Record<PieceColor, Record<PieceType, string>> = {
  red: { king: '帥', advisor: '仕', elephant: '相', horse: '馬', rook: '車', cannon: '炮', pawn: '兵' },
  black: { king: '將', advisor: '士', elephant: '象', horse: '馬', rook: '車', cannon: '炮', pawn: '卒' }
}
const PIECES_CN: Record<PieceColor, Record<PieceType, string>> = {
  red: { king: '帅', advisor: '仕', elephant: '相', horse: '马', rook: '车', cannon: '炮', pawn: '兵' },
  black: { king: '将', advisor: '士', elephant: '象', horse: '马', rook: '车', cannon: '炮', pawn: '卒' }
}
const PIECES_EN: Record<PieceType, string> = {
  king: 'king', advisor: 'advisor', elephant: 'elephant', horse: 'horse', rook: 'rook', cannon: 'cannon', pawn: 'pawn'
}

export const LABELS: Record<ExplanationLanguage, FactLabels> = {
  'zh-TW': {
    side: { red: '紅', black: '黑' },
    piece: PIECES_TW,
    located: (side, file, piece, central) => (central ? `${side}中${piece}` : `${side}${file}路${piece}`),
    descriptor: {
      enters_center: (piece) => `${piece}進入中路`,
      rook_develops: () => '出車',
      horse_develops: () => '跳馬出動',
      pawn_crosses_river: (piece) => `${piece}過河`,
      king_moves: (piece) => `${piece}移動`
    },
    shape: { empty_center_cannon: '空頭炮（炮在中路直對將帥，中間沒有任何棋子）' },
    level: {
      acceptable_or_tiny_inaccuracy: '幾乎一樣好',
      inaccuracy: '緩手',
      mistake: '明顯錯誤',
      serious_mistake: '嚴重錯誤',
      major_blunder: '重大敗著'
    },
    toMove: (side) => `輪到：${side}方`,
    inCheck: (side) => `${side}方正被將軍，這一手必須應將。`,
    inventory: (pieces) => `盤面上全部的棋子：${pieces}。`,
    inventorySide: (side, pieces) => `${side}方 ${pieces}`,
    inventoryEmpty: '無',
    outlook: {
      even: '形勢：雙方差不多。',
      slight: (side) => `形勢：${side}方稍好。`,
      clear: (side) => `形勢：${side}方明顯占優。`,
      winning: (side) => `形勢：${side}方勝勢。`,
      mate: (side) => `形勢：${side}方已經有殺棋。`,
      tablebaseWin: (side, rounds) =>
        `形勢：${side}方必勝（殘局庫已經算到底，雙方都走最好約 ${rounds} 回合分出勝負）。`,
      tablebaseDraw: '形勢：必和（殘局庫已經算到底，雙方都走對就是和棋）。'
    },
    bestMove: (move) => `首選：${move}`,
    userIsBest: '棋手的著法就是首選。',
    reasonsHeading: '已確認的理由（每一條都用引擎驗證過；這就是全部的理由）：',
    noReasons: '已確認的理由：沒有。逐條檢查過，首選和吃子、將軍、化解威脅都沒有直接關係。',
    reasonsUnchecked: '已確認的理由：沒有（這次沒有引擎可以驗證）。',
    effect: {
      captures: (move, target) => `${move} 吃${target}`,
      trades: (move, target) => `${move} 吃${target}（會被吃回，等於兌子）`,
      attacks: (move, target) => `${move}，接著要吃${target}`,
      checks: (move) => `${move} 將軍`,
      shape: (shape) => `，形成${shape}`
    },
    mates: (line) => `首選開始就有殺棋${line ? `：${line}` : ''}。`,
    winsMaterial: (line, target) => `得子：${line}，吃到${target}，之後也沒有被吃回同等的子。`,
    stopsThreat: (side, other, threat) => `化解威脅：${side}方這手如果不處理，${other}方就有 ${threat}。`,
    threatAnswer: (best, threatMove, answer) => `先走 ${best}，${threatMove} 就不成立：會被 ${answer}。`,
    threatGone: (best) => `先走 ${best}，這一手就不成立了。`,
    preventsMove: (best, side, move, blocked) =>
      `不讓對方走成好棋：${side}方下一手最想走 ${move}；先走 ${best}，${blocked ? `就擋住了${blocked}，` : ''}這一步走不出來。`,
    prepares: (best, next) => `準備後續：走了 ${best}，下一手就可以 ${next}。`,
    tooEarly: (move, reply) => `現在直接走 ${move} 不行，對方有 ${reply}。`,
    notYetLegal: (move) => `現在還走不到 ${move}。`,
    avoidsCheck: (best, other, check) =>
      `不讓對方將軍：如果改走 ${other}，對方就有 ${check} 將軍，而且吃不掉它；走 ${best} 就沒有這一手。`,
    comparedHeading: '和首選比較：',
    compared: (move, isUserMove, verdict) => `${move}${isUserMove ? '（棋手走的）' : ''}：${verdict}`,
    equalMove: '和首選幾乎一樣好，兩步都可以走。',
    worse: (level) => `比首選差，程度是「${level}」。`,
    gapUnknown: '這次沒有算出和首選的差距。',
    tablebaseChanges: {
      win: '殘局庫結果仍是必勝。',
      draw: '殘局庫結果變成和棋。',
      loss: '殘局庫結果變成必敗。'
    },
    losesMaterial: (setup, last, best) =>
      `代價：${setup} 之後，對方有 ${last}；換成先走 ${best}，對方就沒有這一手。`,
    losesTempo: ({ move, reply, captured, target, answer, best, instead }) =>
      `代價：丟先手。${move} 之後，對方有 ${reply}${captured ? ` 吃${captured}，同時` : '，'}要吃${target}${answer ? `，只能先花一手 ${answer} 處理` : ''}；換成先走 ${best}，對方再走 ${reply} 就捉不到子${instead ? `，而且可以接著走 ${instead}` : ''}。`,
    getsMated: (line) => `代價：對方有殺棋${line ? `：${line}` : ''}。`,
    ignoresThreat: (threat) => `沒有處理上面說的威脅 ${threat}。`,
    allowsMove: (move) => `代價：讓對方走成了 ${move}。`,
    noCost: '沒有查到對方能立刻占到的便宜；差別在於沒做到首選做到的事。',
    noDifference: '查不到具體的差別（吃子、將軍、先手都沒有），只知道引擎評估比較差。',
    linesHeading: '之後的走法（引擎認為雙方最好的下法；只供說明後續，不是理由）：',
    lineAfter: (move) => `${move} 之後`,
    capture: (piece) => `吃${piece}`,
    check: '將軍',
    onlyLegalMove: '唯一合法著法',
    checkmate: (side) => `${side}方被將死`,
    stalemate: (side) => `${side}方無子可動（困斃，算輸）`,
    alternatives: (moves) => `和首選差不多好的其他著法：${moves}`,
    listSeparator: '、'
  },
  'zh-CN': {
    side: { red: '红', black: '黑' },
    piece: PIECES_CN,
    located: (side, file, piece, central) => (central ? `${side}中${piece}` : `${side}${file}路${piece}`),
    descriptor: {
      enters_center: (piece) => `${piece}进入中路`,
      rook_develops: () => '出车',
      horse_develops: () => '跳马出动',
      pawn_crosses_river: (piece) => `${piece}过河`,
      king_moves: (piece) => `${piece}移动`
    },
    shape: { empty_center_cannon: '空头炮（炮在中路直对将帅，中间没有任何棋子）' },
    level: {
      acceptable_or_tiny_inaccuracy: '几乎一样好',
      inaccuracy: '缓手',
      mistake: '明显错误',
      serious_mistake: '严重错误',
      major_blunder: '重大败着'
    },
    toMove: (side) => `轮到：${side}方`,
    inCheck: (side) => `${side}方正被将军，这一手必须应将。`,
    inventory: (pieces) => `盘面上全部的棋子：${pieces}。`,
    inventorySide: (side, pieces) => `${side}方 ${pieces}`,
    inventoryEmpty: '无',
    outlook: {
      even: '形势：双方差不多。',
      slight: (side) => `形势：${side}方稍好。`,
      clear: (side) => `形势：${side}方明显占优。`,
      winning: (side) => `形势：${side}方胜势。`,
      mate: (side) => `形势：${side}方已经有杀棋。`,
      tablebaseWin: (side, rounds) =>
        `形势：${side}方必胜（残局库已经算到底，双方都走最好约 ${rounds} 回合分出胜负）。`,
      tablebaseDraw: '形势：必和（残局库已经算到底，双方都走对就是和棋）。'
    },
    bestMove: (move) => `首选：${move}`,
    userIsBest: '棋手的着法就是首选。',
    reasonsHeading: '已确认的理由（每一条都用引擎验证过；这就是全部的理由）：',
    noReasons: '已确认的理由：没有。逐条检查过，首选和吃子、将军、化解威胁都没有直接关系。',
    reasonsUnchecked: '已确认的理由：没有（这次没有引擎可以验证）。',
    effect: {
      captures: (move, target) => `${move} 吃${target}`,
      trades: (move, target) => `${move} 吃${target}（会被吃回，等于兑子）`,
      attacks: (move, target) => `${move}，接着要吃${target}`,
      checks: (move) => `${move} 将军`,
      shape: (shape) => `，形成${shape}`
    },
    mates: (line) => `首选开始就有杀棋${line ? `：${line}` : ''}。`,
    winsMaterial: (line, target) => `得子：${line}，吃到${target}，之后也没有被吃回同等的子。`,
    stopsThreat: (side, other, threat) => `化解威胁：${side}方这手如果不处理，${other}方就有 ${threat}。`,
    threatAnswer: (best, threatMove, answer) => `先走 ${best}，${threatMove} 就不成立：会被 ${answer}。`,
    threatGone: (best) => `先走 ${best}，这一手就不成立了。`,
    preventsMove: (best, side, move, blocked) =>
      `不让对方走成好棋：${side}方下一手最想走 ${move}；先走 ${best}，${blocked ? `就挡住了${blocked}，` : ''}这一步走不出来。`,
    prepares: (best, next) => `准备后续：走了 ${best}，下一手就可以 ${next}。`,
    tooEarly: (move, reply) => `现在直接走 ${move} 不行，对方有 ${reply}。`,
    notYetLegal: (move) => `现在还走不到 ${move}。`,
    avoidsCheck: (best, other, check) =>
      `不让对方将军：如果改走 ${other}，对方就有 ${check} 将军，而且吃不掉它；走 ${best} 就没有这一手。`,
    comparedHeading: '和首选比较：',
    compared: (move, isUserMove, verdict) => `${move}${isUserMove ? '（棋手走的）' : ''}：${verdict}`,
    equalMove: '和首选几乎一样好，两步都可以走。',
    worse: (level) => `比首选差，程度是“${level}”。`,
    gapUnknown: '这次没有算出和首选的差距。',
    tablebaseChanges: {
      win: '残局库结果仍是必胜。',
      draw: '残局库结果变成和棋。',
      loss: '残局库结果变成必败。'
    },
    losesMaterial: (setup, last, best) =>
      `代价：${setup} 之后，对方有 ${last}；换成先走 ${best}，对方就没有这一手。`,
    losesTempo: ({ move, reply, captured, target, answer, best, instead }) =>
      `代价：丢先手。${move} 之后，对方有 ${reply}${captured ? ` 吃${captured}，同时` : '，'}要吃${target}${answer ? `，只能先花一手 ${answer} 处理` : ''}；换成先走 ${best}，对方再走 ${reply} 就捉不到子${instead ? `，而且可以接着走 ${instead}` : ''}。`,
    getsMated: (line) => `代价：对方有杀棋${line ? `：${line}` : ''}。`,
    ignoresThreat: (threat) => `没有处理上面说的威胁 ${threat}。`,
    allowsMove: (move) => `代价：让对方走成了 ${move}。`,
    noCost: '没有查到对方能立刻占到的便宜；差别在于没做到首选做到的事。',
    noDifference: '查不到具体的差别（吃子、将军、先手都没有），只知道引擎评估比较差。',
    linesHeading: '之后的走法（引擎认为双方最好的下法；只供说明后续，不是理由）：',
    lineAfter: (move) => `${move} 之后`,
    capture: (piece) => `吃${piece}`,
    check: '将军',
    onlyLegalMove: '唯一合法着法',
    checkmate: (side) => `${side}方被将死`,
    stalemate: (side) => `${side}方无子可动（困毙，算输）`,
    alternatives: (moves) => `和首选差不多好的其他着法：${moves}`,
    listSeparator: '、'
  },
  en: {
    side: { red: 'Red', black: 'Black' },
    piece: { red: PIECES_EN, black: PIECES_EN },
    located: (side, file, piece, central) =>
      central ? `${side}'s central pawn` : `${side}'s ${piece} on file ${file}`,
    descriptor: {
      enters_center: (piece) => `${piece} moves to the central file`,
      rook_develops: () => 'rook develops',
      horse_develops: () => 'horse develops',
      pawn_crosses_river: (piece) => `${piece} crosses the river`,
      king_moves: (piece) => `${piece} moves`
    },
    shape: {
      empty_center_cannon:
        'an "empty head cannon" (a cannon on the central file facing the king with nothing in between)'
    },
    level: {
      acceptable_or_tiny_inaccuracy: 'about as good',
      inaccuracy: 'small inaccuracy',
      mistake: 'clear mistake',
      serious_mistake: 'serious mistake',
      major_blunder: 'losing blunder'
    },
    toMove: (side) => `To move: ${side}`,
    inCheck: (side) => `${side} is in check and must answer it.`,
    inventory: (pieces) => `All pieces on the board: ${pieces}.`,
    inventorySide: (side, pieces) => `${side} ${pieces}`,
    inventoryEmpty: 'none',
    outlook: {
      even: 'Standing: about equal.',
      slight: (side) => `Standing: ${side} is slightly better.`,
      clear: (side) => `Standing: ${side} is clearly better.`,
      winning: (side) => `Standing: ${side} is winning.`,
      mate: (side) => `Standing: ${side} has a forced mate.`,
      tablebaseWin: (side, rounds) =>
        `Standing: ${side} wins by force (endgame tablebase, solved to the end; about ${rounds} moves with best play).`,
      tablebaseDraw: 'Standing: a draw with best play (endgame tablebase, solved to the end).'
    },
    bestMove: (move) => `Best move: ${move}`,
    userIsBest: "The player's move is the best move.",
    reasonsHeading: 'Verified reasons (each one checked with the engine; these are all the reasons there are):',
    noReasons:
      'Verified reasons: none. Every candidate was checked; the best move is not directly about a capture, a check or a threat.',
    reasonsUnchecked: 'Verified reasons: none (no engine was available to check them).',
    effect: {
      captures: (move, target) => `${move} capturing ${target}`,
      trades: (move, target) => `${move} capturing ${target} (it is recaptured, so this is an exchange)`,
      attacks: (move, target) => `${move}, which then threatens to capture ${target}`,
      checks: (move) => `${move} giving check`,
      shape: (shape) => `, forming ${shape}`
    },
    mates: (line) => `The best move starts a forced mate${line ? `: ${line}` : ''}.`,
    winsMaterial: (line, target) => `Wins material: ${line} captures ${target} and the opponent does not get it back.`,
    stopsThreat: (side, other, threat) => `Stops a threat: if ${side} does nothing about it, ${other} has ${threat}.`,
    threatAnswer: (best, threatMove, answer) => `After ${best}, ${threatMove} no longer works because of ${answer}.`,
    threatGone: (best) => `After ${best} that move no longer works.`,
    preventsMove: (best, side, move, blocked) =>
      `Prevents a good move: ${side} most wants to play ${move} next; after ${best}${blocked ? `, which blocks ${blocked},` : ''} that move is not possible.`,
    prepares: (best, next) => `Prepares a follow-up: after ${best}, the next move can be ${next}.`,
    tooEarly: (move, reply) => `Playing ${move} right now fails to ${reply}.`,
    notYetLegal: (move) => `${move} is not possible yet.`,
    avoidsCheck: (best, other, check) =>
      `Denies a check: after ${other} instead, the opponent has ${check} with check and the checking piece cannot be captured; ${best} rules that out.`,
    comparedHeading: 'Compared with the best move:',
    compared: (move, isUserMove, verdict) => `${move}${isUserMove ? " (the player's move)" : ''}: ${verdict}`,
    equalMove: 'about as good as the best move; both are fine.',
    worse: (level) => `worse than the best move: ${level}.`,
    gapUnknown: 'the difference from the best move was not computed this time.',
    tablebaseChanges: {
      win: 'the tablebase still says it wins.',
      draw: 'the tablebase says it only draws.',
      loss: 'the tablebase says it loses.'
    },
    losesMaterial: (setup, last, best) =>
      `Cost: after ${setup}, the opponent has ${last}; if ${best} is played first, that move is not there.`,
    losesTempo: ({ move, reply, captured, target, answer, best, instead }) =>
      `Cost: the initiative. After ${move}, the opponent has ${reply}${captured ? `, capturing ${captured} and` : ','} attacking ${target}${answer ? `, so a move must be spent on ${answer}` : ''}; if ${best} is played first, ${reply} attacks nothing${instead ? ` and can be answered by ${instead}` : ''}.`,
    getsMated: (line) => `Cost: the opponent has a forced mate${line ? `: ${line}` : ''}.`,
    ignoresThreat: (threat) => `It does nothing about the threat above: ${threat}.`,
    allowsMove: (move) => `Cost: it lets the opponent play ${move}.`,
    noCost: 'No immediate gain for the opponent was found; the difference is that it does not do what the best move does.',
    noDifference: 'No concrete difference was found (captures, checks or initiative); the engine only evaluates it lower.',
    linesHeading: 'What follows (best play for both sides according to the engine; background only, not reasons):',
    lineAfter: (move) => `After ${move}`,
    capture: (piece) => `captures ${piece}`,
    check: 'check',
    onlyLegalMove: 'the only legal move',
    checkmate: (side) => `${side} is checkmated`,
    stalemate: (side) => `${side} has no legal move (a loss in xiangqi)`,
    alternatives: (moves) => `Other moves about as good: ${moves}`,
    listSeparator: ', '
  }
}
