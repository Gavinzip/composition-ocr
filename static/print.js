/* Print the current transcription without changing the editor's comparison view. */
(function(root){
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const latinGroup=text=>/^[!-~]{2,}$/.test(text);
  function groupStyle(text,size){
    const count=Array.from(text).length;
    if(count<2) return '';
    const ratio=latinGroup(text)?1.42:.86;
    return ';font-size:calc('+size+' * '+ratio+' / '+count+');line-height:1;white-space:nowrap'+
      (latinGroup(text)?';font-family:monospace':'');
  }
  function sheet(result,metadata,showSuspects=true){
    const t=result.template;
    const cells=result.cells.map(cell=>{
      const {text,flags}=root.OCRReview.display(cell,result.ocr_completed,showSuspects);
      const glyphs=Array.from(text).map((ch,i)=>{
        const classes=[flags[i]?'red':'','「」『』'.includes(ch)?'quote-glyph':''].filter(Boolean).join(' ');
        return `<span${classes?' class="'+classes+'"':''}>${escape(ch)}</span>`;
      }).join('');
      return `<div class="cell print-cell" style="grid-column:${cell.column+1};grid-row:${cell.row+1}${groupStyle(text,"6.1mm")}">${glyphs}</div>`;
    }).join('');
    return `<div class="print-heading"><h1>${escape(metadata.title||'作文文字稿')}</h1>${metadata.seat_number?'<p>座號：'+escape(metadata.seat_number)+'</p>':''}</div>${result.source?'<p class="print-source">'+escape(root.OCRReview.sourceLabel(result.source))+'</p>':''}<div class="print-grid" style="--cols:${t.columns};--rows:${t.rows}">${cells}</div>`;
  }
  // One viewBox per physical sheet. The same layout supports A4 and standalone HTML.
  function annotated(result,entries,title){
    const {columns,rows}=result.template;
    const {widths,notes,units}=root.Folio.layout(columns,rows,entries);
    const x=[];
    widths.reduce((cursor,width,i)=>{x[i]=cursor*40+12;return cursor+width;},0);
    const height=rows*40+64, width=Math.ceil(units*40)+24;
    const ink=root.Folio.colors.correction;
    const paper=[`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="直排批改稿" font-family="Songti TC, Noto Serif TC, serif" text-anchor="middle" fill="#222c27">`,
      `<title>${escape(title)}</title><text x="${width/2}" y="31" font-size="23">${escape(Array.from(title||'作文批改').slice(0,27).join(''))}</text>`];
    const kinds=new Map();
    for (const item of entries) if (item.mark && !item.unsure) for (const id of item.ids) kinds.set(id,item.type);
    for (const cell of result.cells) {
      const left=x[cell.column], top=50+40*cell.row, kind=kinds.get(cell.cell_id);
      paper.push(`<rect x="${left}" y="${top}" width="40" height="40" fill="${root.OCRReview?.unreadable(cell)?'#f7ebce':'none'}" stroke="${root.OCRReview?.unreadable(cell)?root.Folio.colors.verify:'#b0c3b8'}"/>`);
      const letters=Array.from(cell.text), step=36/letters.length;
      if (latinGroup(cell.text)) {
        const size=56/letters.length;
        paper.push(`<text x="${left+20}" y="${top+20+size*.34}" font-size="${size}" font-family="monospace" textLength="34" lengthAdjust="spacingAndGlyphs">${escape(cell.text)}</text>`);
      } else letters.forEach((c,i)=>paper.push(`<text x="${left+20}" y="${top+2+step*(i+.81)}" font-size="${Math.min(step,29)}">${escape(c)}</text>`));
      if(kind==='delete') paper.push(`<path d="M${left+16} ${top+3}v34m8 -34v34" stroke="${ink}" stroke-width="2.2"/>`);
      if(kind==='replace') paper.push(`<path d="M${left+4} ${top+36}l32 -32m-32 0l32 32" stroke="${ink}" stroke-width="2.5"/>`);
    }
    for(const {part:{side,col,row,end},inset,start,extent} of notes) {
      const left=x[col]+(1+inset)*40, top=50+40*start, capacity=Math.max(1,Math.floor((extent-.1)*2));
      const color=root.Folio.colors[side.dataset.tone] || ink;
      if(side.classList.contains('insertion')) paper.push(`<path d="M${left-4} ${50+40*(row+(side.dataset.kind==='insert'?1:0))-6}l7 6 -7 6" stroke="${color}" stroke-width="2" fill="none"/>`);
      if(side.classList.contains('range')) paper.push(`<path d="M${left} ${50+40*row}v${(end-row)*40}" stroke="${color}"/>`);
      const chars=Array.from(side.textContent), lastLine=Math.ceil(chars.length/capacity)-1;
      chars.forEach((c,i)=>paper.push(`<text x="${left+13+23*(lastLine-Math.floor(i/capacity))}" y="${top+21+20*(i%capacity)}" font-size="18" fill="${color}">${escape(c)}</text>`));
    }
    return paper.join('')+'</svg>';
  }
  root.OCRPrint={sheet,annotated,latinGroup,groupStyle};
  if(typeof module!=='undefined')module.exports=root.OCRPrint;
})(typeof window==='undefined'?globalThis:window);

// Archive one composition. Each enclosed page is still a readable v2 record.
// Page images stay in the download, original PDF bytes never leave the tab.
if (typeof window !== 'undefined') window.EssayBook = (() => {
  const limit = 256 * 1024 * 1024;
  function pageRecord(doc) {
    return {...doc.result, schema_version:2, name:doc.name, source:doc.source,
      essay_options:doc.essayOptions, selected_cell:doc===current()?selected:doc.proofCell,
      statistics:doc.result.recognition_source==='typeset_example' ? null :
        OCRReview.statistics(doc.result.cells.filter(c=>!c.excluded),doc.result.ocr_completed)};
  }
  function parseBook(raw) {
    if (raw?.schema_version===2) return {pages:[raw],index:0};
    const pages=raw?.pages;
    if (raw?.format!=='composition-book' || raw.schema_version!==3 ||
        !Array.isArray(pages) || !pages.length || pages.length>50 ||
        !Number.isInteger(raw.index) || !pages[raw.index]) throw Error('無法讀取這份作文紀錄。');
    const first=pages[0].source;
    for(const [i,page] of pages.entries()){
      validateRecord(page);
      if (pages.length>1 && (!first || !page.source || !page.ocr_completed ||
          page.source.filename!==first.filename || page.source.total_pages!==first.total_pages ||
          (i && page.source.page<=pages[i-1].source.page))) throw Error('頁次不連續或檔名不同，請檢查紀錄。');
    }
    return {pages,index:raw.index};
  }
  function reader(result) {
    const run=result?.ai_runs?.find(item=>item.stage==='image_read' && item.status==='completed');
    if (!run || typeof run.model !== 'string') return '';
    if (run.provider==='reducto') return 'Reducto Mini';
    return run.model;
  }
  function samePages(a,b) {
    return a.length===b.length && b.every((page,i)=>page.ocr_completed && page.source &&
      page.source.filename===a[i].source?.filename && page.source.page===a[i].source?.page &&
      page.source.total_pages===a[i].source?.total_pages && page.original===a[i].original);
  }
  function link(earlier,later) {
    if (!earlier.length || !later.length || !samePages(earlier.map(d=>d.result),later.map(d=>d.result))) return false;
    const books=earlier[0].modelVersions || [earlier];
    const label=reader(later[0].result);
    if (!label || books.some(book=>reader(book[0].result)===label)) return false;
    const versions=[...books,later];
    for (const doc of versions.flat()) doc.modelVersions=versions;
    return true;
  }
  function parse(raw) {
    const main=parseBook(raw);
    const compare=raw.ocr_versions;
    if (compare===undefined) return {...main, versions:[]};
    if (raw.schema_version!==3 || !Array.isArray(compare) || compare.length>7)
      throw Error('無法讀取模型比較紀錄。');
    const versions=compare.map(parseBook);
    const labels=new Set();
    for (const {pages} of [main,...versions]) {
      const label=reader(pages[0]);
      if (!label || labels.has(label) || !samePages(main.pages,pages) ||
          pages.some(page=>reader(page)!==label))
        throw Error('模型紀錄的原稿、頁次或模型不符，未載入。');
      labels.add(label);
    }
    return {...main, versions};
  }
  function bind(list) {
    // Copies of one record opened twice must not share editable pages.
    const book={images:list.map(d=>d.result.original),numbers:list.map(d=>d.source?.page||1)};
    const original=window.Lesson?.originalFor(list[0].result);
    if (original && list.every(d=>window.Lesson.originalFor(d.result)===original)) {
      book.file=original.file;
      if(original.loadFile)Object.assign(book,{loadFile:original.loadFile,loadPages:original.loadPages});
      delete book.images;
      delete book.numbers;
    }
    for(const doc of list) doc.archive=book;
  }
  function base(doc) {
    return (doc.source?.filename || doc.name).replace(/\.[^.]+$/,'').replace(/[\\/:]/g,'-').slice(0,130);
  }
  function archiveFor(list,index=0) {
    return {format:'composition-book',schema_version:3,index,pages:list.map(pageRecord)};
  }
  function save(kind) {
    const list=OriginalFile.siblings(current());
    const stem=base(list[0]);
    if (kind==='txt') return download(stem+'_原文.txt',list.map(textContent).join('\n\n'),'text/plain;charset=utf-8');
    if (kind==='html') {
      const sheets=list.map(d=>Notebook.annotatedPage(d,true)).join('');
      const html='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHTML(stem)+'</title><style>body{margin:0;background:#eeeee8}svg{display:block;margin:12px auto;background:white;width:100%;height:96vh;break-after:page}svg:last-child{break-after:auto}@page{size:A4 landscape;margin:10mm}@media print{svg{margin:0;height:186mm}}</style>'+sheets+'</html>';
      return download(stem+'_批改稿.html',html,'text/html;charset=utf-8');
    }
    const archive=archiveFor(list,Math.max(0,list.indexOf(Notebook.visibleDoc())));
    if (current().modelVersions) {
      archive.ocr_versions=current().modelVersions
        .filter(version=>!version.includes(current()))
        .map(version=>archiveFor(version));
    }
    const blob=new Blob([JSON.stringify(archive)],{type:'application/json'});
    if(blob.size>limit) throw Error('整篇超過 256 MB，請從進階工具分頁儲存。');
    download(stem+'_作文紀錄.json',blob,blob.type);
  }
  return {limit,pageRecord,parse,bind,reader,link,save};
})();
