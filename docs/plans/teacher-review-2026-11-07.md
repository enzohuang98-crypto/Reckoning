# 老師評測（2026-11-07）改善紀錄

老師現場評測 v0.4.30，問了 8 題。這份文件記錄根因、改法、驗證方式與還沒做到的事。
評測題目在 `tests/fixtures/explain-v2/teacher-2026-11-07.json`。

## 根因

- **把主線當成理由。** 引擎主線假設雙方都走最好，主線上看到的吃子不等於「為什麼走這步」。
  舊的事實表把威脅、下一手可吃、子數全交給模型，又規定固定段落，模型只好拿來湊理由。
- **殘局只看引擎分數。** 引擎短時間算不出必勝，就只會說「優勢很大」。
- **解說綁在當下局面。** 其實每次解說都有存檔，但介面沒有顯示，試走一步就看不到。

## 改法

| 項目 | 做法 | 位置 |
| --- | --- | --- |
| 理由 | 解說前用引擎驗證每個理由；沒有就直說沒有 | `reasonResearch.ts`、`verifiedReasons.ts` |
| 威脅「不成立」 | 要有具體反擊，或照走已打不到原目標；只看評分回升不算 | `verifiedReasons.ts` |
| 實戰比較 | 預設就講實戰差在哪；問題裡寫到的兩步也會比較 | `ExplanationFacts/`、`promptV2.ts` |
| 殘局 | 14 子以下先查象棋雲庫，可在設定關閉 | `EndgameCloudService.ts` |
| 解說程度 | 初學／會下棋／棋力高，預設會下棋 | 設定 → AI 與金鑰 |
| 先前的解說 | 試走後保留，悔棋自動接回 | `features/explanations/` |
| 取消與閒置逾時 | 記憶體回收後 `fetch` 會漏掉 signal，改由包裝後的串流自己監聽 | `ai/http.ts` |

## 驗證

- 真模型（OpenRouter `anthropic/claude-sonnet-5.6`）前後各跑 8 題，前後同一個模型。
  8 題裡 7 題對上老師的意見；雙馬殘局會說必勝，但講不出帥五平四好在哪。
  這是開發端比對的結果，尚未請老師複核。
- 另用 10 個沒有拿來調規則的真實對局局面測試。抓到 1 個錯的理由
  （說威脅「不成立」，但那步照樣走得出來），已從規則修正並加入回歸測試
  `threat-still-works`。修正後 10 題中有 4 題回答「沒有明確的戰術理由」。
- 重跑方式見 `tools/acceptance/teacher-review-live.ts`（會計費）。

## 還沒做到

- 只能驗證戰術理由（吃子、將軍、捉子、擋路、準備下一手）。陣形、占位這類理由查不出來。
- 「差半個兵以上才算理由」是試出來的，主要依據老師這幾題。
- 試走棋時如果 AI 還在生成，那次解說仍會取消。

## 畫面

| 修正前 | 修正後 |
| --- | --- |
| ![試走一步後解說消失](teacher-review-2026-11-07/trial-move-before.webp) | ![解說留在先前的解說](teacher-review-2026-11-07/trial-move-after.webp) |
| ![追問紀錄露出星號](teacher-review-2026-11-07/followup-before.webp) | ![追問紀錄排版正常](teacher-review-2026-11-07/followup-after.webp) |

新增的設定：

![解說程度](teacher-review-2026-11-07/settings-level-after.webp)

![殘局雲庫](teacher-review-2026-11-07/settings-cloud-after.webp)
