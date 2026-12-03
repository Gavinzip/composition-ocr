# 作文 OCR 工作快照

這是 `panggihsieh/OCR` 的獨立初始快照，來源 commit `35e91887d8256eae5b976e2edcb1e72601343983`；沒有複製原 Git 歷史。未確認去識別的內建作文圖檔、PDF、TIFF、文字結果與校準資料均已排除，範例清單為空。原有說明文件、測試、腳本及海報也暫未納入；範例相關 UI 與管理功能尚待重新處理，不應依賴。密碼重設收件人改為必須設定 `ADMIN_RECOVERY_EMAIL`，未設定時不寄信。

這是開發基礎，不是正式服務。不要上傳真實學生資料；上線前必須重新完成隱私、安全、資料保存、存取控制與端到端驗證。

使用 Python 3.11 安裝 `requirements.txt`，再以 `python -m uvicorn app.main:app --host 127.0.0.1 --port 18766` 啟動。真正 OCR 需要額外依賴和模型，外部 AI 需要獨立設定。
