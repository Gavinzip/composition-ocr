/* Print the current transcription without changing the editor's comparison view. */
(function(root){
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function sheet(result,metadata,showSuspects=true){
    const t=result.template;
    const cells=result.cells.map(cell=>{
      const {text,flags}=root.OCRReview.display(cell,result.ocr_completed,showSuspects);
      const glyphs=Array.from(text).map((ch,i)=>{
        const classes=[flags[i]?'red':'','「」『』'.includes(ch)?'quote-glyph':''].filter(Boolean).join(' ');
        return `<span${classes?' class="'+classes+'"':''}>${escape(ch)}</span>`;
      }).join('');
      return `<div class="cell print-cell" style="grid-column:${cell.column+1};grid-row:${cell.row+1}">${glyphs}</div>`;
    }).join('');
    return `<div class="print-heading"><h1>${escape(metadata.title||'作文文字稿')}</h1>${metadata.seat_number?'<p>座號：'+escape(metadata.seat_number)+'</p>':''}</div>${result.source?'<p class="print-source">'+escape(root.OCRReview.sourceLabel(result.source))+'</p>':''}<div class="print-grid" style="--cols:${t.columns};--rows:${t.rows}">${cells}</div>`;
  }
  root.OCRPrint={sheet};
  if(typeof module!=='undefined')module.exports=root.OCRPrint;
})(typeof window==='undefined'?globalThis:window);
