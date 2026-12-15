# 作文批改網站的 ChatGPT 授權

正式網址 https://composition-ocr.vercel.app/ 。登入頁 https://composition-ocr.vercel.app/account 。

## 申請資料
[OpenAI 申請表](https://openai.com/form/sign-in-with-chatgpt-interest/) 選「Sign in and ChatGPT plan use for AI requests」。由申請人填寫工作信箱、姓名、單位，送出前確認使用目的與資料處理規則。

> Composition OCR is a Traditional Chinese writing review tool. Teachers upload manuscript pages, verify the grid, then explicitly request handwriting transcription and feedback. We request web sign-in and delegated Responses API access for eligible individual accounts. Only the writing area and the resulting text with review instructions are sent for inference. The shared demo uses a separate platform key. Personal accounts cannot spend that balance. Users can revoke the connection and sign out. The site stores encrypted credentials on the server and does not save essays in the account database.

## 啟用條件
- 將 https://composition-ocr.vercel.app/auth/openai/callback 登記為機密網站客戶端回呼。確認由合作方核發的 scope、支援模型及串流結構化輸出。未取得網站授權前不可使用本機動態註冊取代。
- 先建帳號、批改資料表及受限角色，再套用 neon_plans.sql。只在伺服器端設定 PLAN_TOKEN_KEY（Fernet）、OPENAI_CLIENT_ID、OPENAI_CLIENT_SECRET。依正式發布流程讓新設定生效。憑證齊全且加密金鑰格式有效時顯示登入入口。實際用量依使用者授權範圍和可用模型判斷。
- 驗證已授權、拒絕、取消、過期、不同身分、重放、撤銷與無 Terra 權限。檢查個人帳號使用前後 demo 額度相同，任何失敗不可改扣平台。未驗證前不得宣稱個人訂閱可用。
- 個人身分依發行者、客戶端與主體識別。重新登入同一帳號會撤銷舊的站內工作階段。解除時清除授權並向 OpenAI 撤銷更新權杖，遠端撤銷未確認時須提示使用者到 ChatGPT 設定檢查。
