# Demo 手寫範例

本機的 CompositionOCR/Examples 目錄保留 Google Drive「作文掃描」原件及 drive-reviewed-comparisons-1215.json。app/examples/market-review.json 指向該紀錄，僅供本機。使用者指定沿用個人版八篇雙頁稿及既有批改，並於 2026-12-16 同意上傳移除個資欄位的版本。

執行 python -m scripts.pack_drive，檢查紙張邊界、縮圖及內文後再提交。app/drive_grids/index.json 供首頁、範例目錄、上傳選單使用。01、02、03、04、05、06、08、09.json.gz 各自含新建的正文 PDF、對齊的格圖與既有批註。05、08 第二頁空白。只保留定位格線及其外緣三像素，移除原始 PDF、識別欄和來源檔案中繼資料。內文保留原有地名與校名。首頁展示 05 第一頁，逐篇按需讀取。未登入及個人訂閱帳號不可取用 /api/drive/。本機及雲端皆由 static/entry.js 顯示，測試時不需重新送批。
