# 雲端稿紙定位資產

- static/grid/pdf.min.mjs、pdf.worker.min.mjs 與 PDFJS-LICENSE 來自 npm pdfjs-dist 5.4.624 的 build 及 LICENSE。只在 PDF 選檔後載入，使用同源 Worker，禁止動態求值。保留此版本以便核對光柵結果。
- static/grid/grid.wasm 由 scripts/projection.ts 使用 assemblyscript 0.28.9 建置。重建用 asc scripts/projection.ts --runtime stub -O --noAssert -o static/grid/grid.wasm。static/grid/locate.mjs 為專案背景定位程式。雲端以內容 SHA 產生快取網址。
- app/drive_grids/*-geometry.json.gz 只含同目錄已去識別 PDF 的 SHA-256 與逐格四角，沒有文字答案。只隨登入 demo 的 PDF 回傳。以 200 dpi 的 PDF.js 畫面交給 locate.mjs，依欄、列儲存 polygons，已確認的空白頁填 null，壓成 {sha256,points} 的 gzip JSON。原稿異動時舊座標失效，必須重新定位。自選檔案獨立偵測格線，僅完整 SHA 相同時沿用已確認的空白頁碼。
- 限有批註欄的 400 格稿紙。格線不明、筆跡稀少、TIFF、裝置無法處理等情形顯示原因後由既有雲端定位。未按開始批改不會觸發模型。
