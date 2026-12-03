/* Fixed conversation results are bound to the bundled file bytes and page. */
(function(root){
  function entry(source,id,page=1){
    const value=source[`${id}:${page}`]??(page===1?source[id]:null);
    if(!value)throw Error('此頁尚無對話 AI 固定結果');
    return Array.isArray(value)?{columns:value.map(line=>Array.from(line)),uncertain:[]}:value;
  }
  function apply(result,value,sample,notice){
    if(value.columns.length>result.template.columns||value.columns.some(col=>col.length>result.template.rows))throw Error('固定結果格數不符');
    for(const c of result.cells){
      if(c.manual_edited||c.ai_edited||c.reference_text!=null)continue;
      const text=(value.columns[result.template.columns-c.column-1]?.[c.row]||'').replace(/　/g,'');
      Object.assign(c,{text,ocr_text:text,raw_text:text,confidence:null,reference_text:null,manual_edited:false,needs_review:false,review_reason:''});
      delete c.column_candidate;
    }
    for(const check of sample.checks||[]){const c=result.cells.find(c=>c.column===result.template.columns-check.column_from_right&&c.row===check.row-1);if(c&&c.reference_text==null)c.reference_text=check.reference_text;}
    for(const mark of [...(sample.uncertain||[]),...(value.uncertain||[])]){const c=result.cells.find(c=>c.column===result.template.columns-mark.column_from_right&&c.row===mark.row-1);if(c&&c.reference_text==null){c.needs_review=true;c.review_reason='對話 AI 候選符號，原稿筆形不清；尚未確認';}}
    result.ocr_completed=true;result.recognition_source='codex_chat_fixture';result.source_notice=notice;
  }
  const api={entry,apply};if(typeof module!=='undefined')module.exports=api;else root.OCRFixtures=api;
})(typeof window==='undefined'?globalThis:window);
