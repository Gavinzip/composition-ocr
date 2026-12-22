// A transcript contains the displayed text, its grid addresses and the final review.
// File names, images, provider metadata, student numbers and grading prompts stay out.
(function(root) {
  const keys = 'paragraph quote kind start end needs_review replacement reason cell_ids evidence note term meaning location example rewrite basis suggestion category interpretation anchor_reason'.split(' ');
  function annotation(item) {
    return Object.fromEntries(keys.filter(key=>item[key]!=null).map(key=>[key,item[key]]));
  }
  function snapshot(pages,title) {
    return {title, pages:pages.map(({result,source},i)=>{
      const {template,cells,essay_markup:review}=result;
      if (!review || review.missing_coaching || review.original_text!==root.EssaySource.manuscript(result).text)
        throw Error('批註尚未完成或原文已更改。');
      const rows=Array(template.columns*template.rows);
      for (const c of cells) {
        rows[c.row*template.columns+c.column]=[
          c.excluded && c.role!=='title' ? null : c.text,
          Boolean(c.needs_review && typeof c.reference_text!=='string'),
          root.OCRReview.unreadable(c)
        ];
      }
      const {original_text,level,mode='text',suggestions=[]}=review;
      const notes={original_text,level,mode,suggestions};
      for (const field of ['marks','comments','idioms','focus','improvements'])
        notes[field]=(review[field] || []).map(annotation);
      return {template:template.id,number:source?.page || i+1,total:source?.total_pages || pages.length,
        cells:rows,review:notes};
    })};
  }
  function restore({title,pages},templates,key) {
    const archive={historyKey:key};
    return pages.map(({template:id,cells,number,total,review})=>{
      const t=templates.find(t=>t.id===id);
      if(!t || cells.length!==t.columns*t.rows) throw Error('找不到相符的稿紙格式。');
      const source={filename:title,page:number,total_pages:total};
      const result={template:t,source,ocr_completed:true,recognition_source:'history',
        metadata:{title,title_source:'manual',seat_number:''},
        cells:cells.map(([text,needs_review,vision_uncertain],i)=>{
          const row=Math.floor(i/t.columns),column=i%t.columns;
          const heading=t.excluded_columns.includes(column);
          return {row,column,cell_id:'c'+String(column).padStart(2,'0')+'_r'+String(row).padStart(2,'0'),
            role:heading?'title':'body',text:text??'',blank:!text,excluded:text===null || heading,needs_review,vision_uncertain};
        }),essay_markup:review};
      if(root.EssaySource.manuscript(result).text!==review.original_text) throw Error('批註與作文內容不符。');
      return {archive,name:title,templateId:id,source,result,imported:true,view:'markup',historyKey:key,
        essayOptions:{level:review.level,title},titleColumn:0};
    });
  }
  const api={snapshot,restore};
  if (typeof module!=='undefined') module.exports=api;
  else root.HistoryRecord=api;
})(typeof window==='undefined'?globalThis:window);
