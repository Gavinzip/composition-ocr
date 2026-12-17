# Demo 手寫範例

本機的 CompositionOCR/Examples 目錄保留 Google Drive「作文掃描」原件及 drive-reviewed-comparisons-1215.json。app/examples/market-review.json 指向該紀錄，僅供本機。使用者指定沿用個人版八篇雙頁稿及既有批改，並於 2026-12-16 同意上傳移除個資欄位的版本。

執行 python -m scripts.pack_drive，檢查紙張邊界、縮圖及內文後再提交。app/drive_grids/index.json 供首頁、範例目錄、上傳選單使用。01、02、03、04、05、06、08、09.json.gz 各自含新建的正文 PDF、對齊的格圖與既有批註。05、08 第二頁空白。只保留定位格線及其外緣三像素，移除原始 PDF、識別欄和來源檔案中繼資料。內文保留原有地名與校名。首頁展示 05 第一頁，逐篇按需讀取。未登入及個人訂閱帳號不可取用 /api/drive/。本機及雲端皆由 static/entry.js 顯示，測試時不需重新送批。

## 學段套件

每篇的 `app/drive_grids/NN-levels.json.gz` 保留四種逐格辨識結果、辨識來源與四學段批註，不放 PDF、原始影像或姓名欄。只經本機工作階段或 demo 帳號的 `/api/drive/NN-levels` 讀取，禁止放在 public。首頁節錄與送件批改流程獨立，瀏覽批改範例不送模型。學段資料按需和單篇稿並行載入，之後以稿件物件與全文格位簽章查找。

來源為本機已保留的 Drive 八份教材。01 用原包四稿，其餘 Sol 用原包、Luna 和 Terra 用 parallel 的讀圖存檔、Reducto Mini Latest 用 ocr-16/hybrid/red 的回覆與當時的筆跡、原格圖復位。05、08 跳過空白次頁。以同一版本的兩頁連續文字呼叫 Luna Low 訂正和建議，保留原字。打包使用 scripts.pack_levels.pack(item, runs)，item 順序為 Sol、Luna、Terra、Reducto，runs 為工作區外的分路輸出，檔名格式為 NN-模型序號-學段代碼-分路.json，序號自 0 起。預設缺件拒絕打包。只在已知建議缺件且需保留真實訂正時明確開啟 partial，前端顯示缺件訊息。使用 node --test tests/test_level_packs.js 核對每頁逐格來源，勿提交本機原稿或 API 中間檔。
