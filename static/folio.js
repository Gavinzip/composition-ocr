// Geometry in manuscript squares. Keep the printed addresses stable across zoom and resize.
(function (root) {
  function layout(columns, rows, entries, visibleRows = rows) {
    const lanes = Array.from({length:columns}, () => []);
    const widths = lanes.map(() => 0);
    const notes = [];
    for (const {parts,type} of entries) {
      for (const part of parts) {
        const {col,row,end,length} = part;
        // Expanded explanations must fit the visible section even on a short phone.
        const limit = part.explanation ? Math.min(rows, visibleRows) : rows;
        const capacity = Math.max(1, Math.floor((limit-.34)/.5));
        const lines = Math.max(1, Math.ceil(length / capacity));
        const extent = Math.min(rows, Math.max(end-row, Math.ceil(length/lines)*.5+.34));
        // Position the first inserted character at the gap below its anchor.
        const start = Math.min(type==='insert' ? row+.63 : row, rows-extent);
        const finish = start + extent;
        let inset = .03;
        for (const sibling of lanes[col]) {
          if (start < sibling.finish && finish > sibling.start) inset = Math.max(inset, sibling.outside);
        }
        const outside = inset + (length ? .58*lines+.11 : .10);
        lanes[col].push({start, finish, outside});
        widths[col] = Math.max(widths[col],outside);
        notes.push({part, inset, start, extent});
      }
    }
    return {notes, widths:widths.map(width=>1+width), units:columns+widths.reduce((sum,n)=>sum+n,0)};
  }

  // Old reports only said which paragraph. Use a unique matching quoted suggestion, never a guessed row.
  function idiomAt(item, review, source) {
    if (item.needs_review || !item.term?.trim() || source.text.includes(item.term)) return null;
    let anchor = item;
    if (!('quote' in item) && !('paragraph' in item)) {
      const paragraph = Number(/^第\s*(\d+)\s*段$/.exec(item.location)?.[1]);
      if (!paragraph) return null;
      const shared = Array.from(new Set(item.term.match(/\p{Script=Han}/gu)));
      const candidates = (review.improvements || []).filter(m=> !m.needs_review && m.paragraph===paragraph &&
        m.quote && shared.filter(c=>m.quote.includes(c)).length>=2);
      if (candidates.length!==1) return null;
      const {quote,start,end} = candidates[0];
      anchor = {...item,paragraph,quote,start,end,legacyPosition:true};
    }
    const text = source.paragraphs[anchor.paragraph-1]?.text;
    if (!text || !anchor.quote || text.indexOf(anchor.quote) !== text.lastIndexOf(anchor.quote) ||
        source.uncertain.some(s=>s.paragraph===anchor.paragraph && s.start<anchor.end && s.end>anchor.start)) return null;
    return {...anchor, interpretation:'idiom',replacement:anchor.term};
  }
  const colors = {correction:'#b6281d', detail:'#d45332', verify:'#a87516'};
  const majorFluency = /(?:缺少|缺了|缺漏|漏寫|漏了|補出|補上|補入)[「『]?((?:[我你他她它]們?)|主詞|主語)|語序錯|句子不通順|句意不完整|語法錯|重複提問|句子(?:結構)?殘缺/u;

  function toneFor(item,type,mark) {
    if (mark || type==='issue' || item.kind==='revision') return 'correction';
    if (type==='wording' && majorFluency.test(item.reason || '')) return 'correction';
    return 'detail';
  }

  function detailFor(item,type,tone) {
    // Reports saved before structured feedback contain short questions and reasons.
    // A prompt for the student's own detail is safe even when a report has no example.
    if (type!=='comment' || tone!=='detail' || item.kind) return null;
    if (/什麼畫面|怎樣的景象/.test(item.note || '')) return {
      short:'補一個看到的細節',
      next:'挑一樣你還記得的東西，寫它的樣子，或為什麼讓你驚訝。\n句型參考「最讓我印象深刻的是＿＿，因為＿＿。」',
    };
    if (/[0-9０-９]/.test(item.quote) && /機率|百分比|數字/.test(item.note || '')) return {
      short:'說清楚數字的意思',
      next:'回想原資料怎麼說，補上這個數字指的結果和來源。如果只記得大意，可以用自己的話寫當時聽到的重點。',
    };
    return null;
  }

  // Only place verified quotations beside individual cells. A page note has no inferred anchor.
  function notesFor(review,source,markCells) {
    const notes = [], page = [];
    const textReview = review.mode==='luna_text';
    const names = {replace:'錯字',delete:'刪字',insert:'補字',verify:'核對原稿',idiom:'成語',
      comment:'評語',issue:'審題',develop:'補寫',wording:'用詞',expansion:'擴寫'};
    function add(item, type, mark=false) {
      if (!item || !Object.hasOwn(names,type)) return;
      const ids = markCells(item,source);
      if (!ids.length || mark && (!Array.isArray(item.cell_ids) || ids.length!==item.cell_ids.length ||
          ids.some((id,i)=>item.cell_ids[i]!==id))) {
        if (textReview) return;
        page.push('待核對「'+(item.quote || '原稿')+'」'+(item.note || item.suggestion || item.reason || ''));
        return;
      }
      const unsure = type==='verify' || item.needs_review ||
        (mark && !['confirmed_reference','vision_read','luna_transcription','reducto_transcription','typeset_original','taiwan_spelling','local_grammar'].includes(item.evidence));
      // Uncertain language and unverified anchors never become OCR warnings.
      if (unsure) {
        if (!textReview) page.push('批註待核對「'+(item.quote || '原稿')+'」');
        return;
      }
      // The review format stores omitted punctuation and missing words as insertions.
      if (type==='insert') {
        if (!mark || !item.replacement?.trim()) return;
        if (!/[\p{L}\p{N}]/u.test(item.replacement)) type='punctuation';
      }
      const tone = toneFor(item,type,mark);
      const text = {
        verify:'核對原字',delete:'刪',idiom:item.term,comment:item.note,
        punctuation:'補「'+item.replacement+'」',
        issue:item.suggestion, develop:item.suggestion,
        expansion:'若有此經驗，可寫「'+item.replacement+'」',
        wording:tone==='correction' && Array.from(item.replacement || '').length>12 ? '調整語句' : '可改「'+item.replacement+'」'
      }[type] || item.replacement;
      const detail = detailFor(item,type,tone);
      const change = detail?.short || text;
      if (!change) return;
      const reason = type==='idiom' ? [item.rewrite && '改寫「'+item.rewrite+'」', item.meaning, !item.rewrite && item.example && (item.example.startsWith('【自編例句】') ? item.example : '舊例句「'+item.example+'」'),
          item.location, item.legacyPosition && '依舊紀錄的同段引句對照。'].filter(Boolean).join('\n') :
        [type==='wording' && tone==='correction' && '可改成「'+item.replacement+'」', item.basis,item.reason,detail?.next].filter(Boolean).join('\n');
      const label = tone==='correction' ? '訂正' : ({idiom:'成語建議',wording:'用詞建議'})[type] || '可補細節';
      notes.push({item, mark, type, label, tone, unsure, ids, change, reason, parts:[]});
    }
    for (const m of review.marks) if (['replace','insert','delete','verify'].includes(m?.kind)) add(m,m.kind,true);
    for (const item of review.idioms) {
      const located = idiomAt(item,review,source);
      if (located) add(located,'idiom');
      else if (!textReview && item.term && !source.text.includes(item.term))
        page.push([item.needs_review && '待核對',item.location,item.term,item.meaning,item.rewrite || item.example].filter(Boolean).join('　'));
    }
    for (const m of review.comments || []) add(m,'comment');
    if (!textReview && !review.comments?.length) page.push(...review.suggestions.filter(s=>typeof s==='string' && s.trim()));
    for (const m of [...(review.focus || []),...(review.improvements || [])]) add(m,m.interpretation);
    if (page.length) notes.push({type:'page',label:'全篇',tone:'detail',mark:false,ids:[],parts:[],reason:'',
      change:'全篇　'+page.join('　／　')});
    return notes;
  }
  const api = {layout, idiomAt, notesFor, colors};
  if (typeof module !== 'undefined') module.exports = api;
  else {
    root.Folio = api;
    for (const [tone, color] of Object.entries(colors)) {
      document.documentElement.style.setProperty('--annotation-' + tone, color);
    }
  }
})(typeof window === 'undefined' ? globalThis : window);
