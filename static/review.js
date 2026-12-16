/* Shared comparison/statistics helpers; independent of the page and OCR engine. */
(function (root) {
  const punctuation = (char) => /\p{P}/u.test(char);
  const symbols = (text) => Array.from(text || "");
  const count = (text) => {
    const chars = symbols(text).filter((char) => !/\s/u.test(char));
    return {
      text: chars.filter((char) => !punctuation(char)).length,
      punctuation: chars.filter(punctuation).length,
    };
  };

  function compare(actual, expected) {
    const a = symbols(actual),
      b = symbols(expected);
    const costs = Array.from({ length: a.length + 1 }, () =>
      Array(b.length + 1).fill(0),
    );
    for (let i = 0; i <= a.length; i++) costs[i][0] = i;
    for (let j = 0; j <= b.length; j++) costs[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        costs[i][j] = Math.min(
          costs[i - 1][j] + 1,
          costs[i][j - 1] + 1,
          costs[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
    }
    const flags = a.map(() => false);
    let i = a.length,
      j = b.length,
      textErrors = 0,
      punctuationErrors = 0,
      missing = 0;
    function error(char) {
      if (punctuation(char)) punctuationErrors++;
      else textErrors++;
    }
    while (i || j) {
      if (
        i &&
        j &&
        a[i - 1] === b[j - 1] &&
        costs[i][j] === costs[i - 1][j - 1]
      ) {
        i--;
        j--;
      } else if (i && j && costs[i][j] === costs[i - 1][j - 1] + 1) {
        flags[i - 1] = true;
        error(b[j - 1]);
        i--;
        j--;
      } else if (i && costs[i][j] === costs[i - 1][j] + 1) {
        flags[i - 1] = true;
        error(a[i - 1]);
        i--;
      } else {
        error(b[j - 1]);
        missing++;
        j--;
      }
    }
    return {
      flags,
      missing,
      textErrors,
      punctuationErrors,
      different: actual !== expected,
    };
  }

  function inspect(cell, completed) {
    if (!completed)
      return {
        flags: symbols(cell.text).map(() => false),
        missing: 0,
        different: false,
        source: "none",
      };
    if (typeof cell.reference_text === "string")
      return {
        ...compare(cell.text, cell.reference_text),
        source: "confirmed",
      };
    // This is an OCR disagreement, not proof of a transcription error.
    if (typeof cell.column_candidate === "string")
      return { ...compare(cell.text, cell.raw_text), source: "cross_check" };
    return {
      flags: symbols(cell.text).map(() => false),
      missing: 0,
      different: false,
      source: "none",
    };
  }

  function statistics(cells, completed) {
    const stats = {
      total_cells: cells.length,
      nonblank_cells: cells.filter((c) => !c.blank).length,
      ocr_text_characters: 0,
      ocr_punctuation: 0,
      suspected_cells: 0,
      review_cells: 0,
      checked_cells: 0,
      ocr_error_cells: 0,
      current_difference_cells: 0,
      ocr_text_errors: 0,
      ocr_punctuation_errors: 0,
      ocr_missing_characters: 0,
      edited_cells: 0,
      checked_cell_accuracy: null,
    };
    if (!completed) return stats;
    for (const cell of cells) {
      const original = cell.ocr_text ?? cell.text;
      const counts = count(original);
      stats.ocr_text_characters += counts.text;
      stats.ocr_punctuation += counts.punctuation;
      const state = inspect(cell, completed);
      if (state.source === "cross_check" && state.different)
        stats.suspected_cells++;
      if (cell.needs_review || state.different) stats.review_cells++;
      if (cell.text !== original) stats.edited_cells++;
      if (state.source === "confirmed") {
        stats.checked_cells++;
        if (state.different) stats.current_difference_cells++;
        const diff = compare(original, cell.reference_text);
        if (diff.different) stats.ocr_error_cells++;
        stats.ocr_text_errors += diff.textErrors;
        stats.ocr_punctuation_errors += diff.punctuationErrors;
        stats.ocr_missing_characters += diff.missing;
      }
    }
    if (stats.checked_cells)
      stats.checked_cell_accuracy =
        (stats.checked_cells - stats.ocr_error_cells) / stats.checked_cells;
    return stats;
  }
  function display(cell, completed, showSuspects=true, comparison='current') {
    if(cell.excluded&&cell.role!=='title')return {text:'',flags:[],missing:0,red:false,needsReview:false};
    const text=comparison==='initial'?(cell.ocr_text??''):cell.text;
    const confirmed=typeof cell.reference_text==='string';
    const diff=confirmed?compare(text,cell.reference_text):null;
    const suspect=!confirmed&&showSuspects&&completed&&cell.needs_review&&
      (!(comparison==='current'&&(cell.manual_edited||cell.ai_edited))||cell.ai_uncertain||cell.vision_uncertain);
    const original=cell.ocr_text??cell.text;
    const edited=comparison==='current'&&(cell.manual_edited===true||cell.ai_edited===true||cell.text!==original);
    const editDiff=edited?compare(text,original):null;
    const history=edited&&(cell.manual_edited===true||cell.ai_edited===true)&&text===original;
    const removed=edited&&editDiff?.missing>0;
    // When a unique column candidate supports part of a multi-glyph cell,
    // colour the differing glyphs instead of its correctly matched characters.
    const suspectDiff=suspect&&symbols(text).length>1&&typeof cell.column_candidate==='string'
      ?compare(text,cell.column_candidate):null;
    // Recognised text alone is not a change; applied edits retain red after confirmation.
    const flags=symbols(text).map((_,i)=>!!(history||removed||editDiff?.flags[i]||diff?.flags[i]||(suspect&&(suspectDiff?suspectDiff.flags[i]:true))));
    const missing=diff?.missing||(suspect&&!text?1:0);
    return {text,flags,missing,red:flags.some(Boolean)||!!missing,needsReview:!!(diff?.different||suspect||(!confirmed&&edited))};
  }
  function tokenUsage(result){
    if(!result?.ocr_completed)return {count:'—',detail:'尚未辨識'};
    if(result.ai_runs?.length){
      const runs=result.ai_runs,tokenRuns=runs.filter(r=>r.provider!=='reducto'),known=tokenRuns.length && tokenRuns.every(r=>Number.isInteger(r.usage?.total_tokens));
      const calls=runs.reduce((sum,r)=>sum+(r.api_calls??1),0);
      const labels = {image_review:'讀圖與批改', image_read:'原稿讀圖', text_review:'逐句批改', corrections:'逐句訂正', coaching:'寫作建議', location:'AI 定位', vision:'影像辨識'};
      const stages = runs.map(r => {
        const elapsed = Number.isFinite(r.elapsed_seconds) ? ' · '+r.elapsed_seconds+' 秒' : '';
        const state = r.status === 'completed' ? '已回覆' : r.status === 'partial' ? '部分回覆' : '未完成';
        const pages = r.provider==='reducto' && r.usage?.pages ? ' · '+r.usage.pages+' 頁' : '';
        return (labels[r.stage] || 'AI 整句修正')+'：'+r.provider+' · '+(r.returned_model || r.model)+' · '+state+elapsed+pages;
      });
      const first = result.timing?.submission_to_transcript_seconds;
      if (Number.isFinite(first)) stages.push('送出至看到辨識稿 '+first+' 秒');
      const mark=result.timing?.submission_to_first_mark_seconds;
      if(Number.isFinite(mark)) stages.push('送出至首筆訂正 '+mark+' 秒');
      const total = result.timing?.submission_to_display_seconds;
      if (Number.isFinite(total)) stages.push((Number.isFinite(first) ? '送出至顯示結果 ' : '首次送出至顯示 ')+total+' 秒');
      return {count:known?String(tokenRuns.reduce((sum,r)=>sum+r.usage.total_tokens,0))+(tokenRuns.length<runs.length?'（僅 OpenAI）':''):tokenRuns.length?'未完整提供':'按頁',detail:stages.join('；')+`（${runs.length} 次處理，${calls} 次 API 呼叫）`};
    }
    if(result.recognition_source==='codex_chat_fixture')return {count:'0',detail:'本次載入固定範例，非即時 AI 呼叫'};
    if(result.recognition_source==='paddleocr')return {count:'0',detail:'本地 OCR，無 API token 計費'};
    return {count:'未提供',detail:'此紀錄未提供 API token 用量'};
  }
  function applyAI(result,answer){
    result.ai_correction=answer;
    if(answer.provider&&answer.model&&answer.status!=='busy'&&answer.status!=='not_configured'){
      result.ai_runs??=[];result.ai_runs.push({provider:answer.provider,model:answer.model,status:answer.status,usage:answer.usage,api_calls:answer.api_calls});
    }
    if(!['completed','partial'].includes(answer.status))return;
    for(const edit of answer.edits){
      const c=result.cells.find(c=>c.cell_id===edit.cell_id);
      if(!c||c.excluded||c.role==='title'||typeof c.reference_text==='string'||c.manual_edited)continue;
      if(c.text!==edit.text){c.ai_edited=true;c.ai_previous_text=c.text;c.text=edit.text;c.needs_review=true;c.ai_reason=edit.reason;}
    }
    for(const item of answer.uncertain){
      const c=result.cells.find(c=>c.cell_id===item.cell_id);
      if(c&&!c.excluded&&typeof c.reference_text!=='string'){c.needs_review=true;c.ai_uncertain=true;c.ai_reason=item.reason;}
    }
  }
  function sourceLabel(source){return source?`來源：${source.filename} · 第 ${source.page}/${source.total_pages} 頁`:'';}
  function unreadable(cell) {
    return cell?.vision_uncertain === true && !cell.text && !cell.excluded &&
      typeof cell.reference_text !== 'string';
  }
  const api = { unreadable, compare, inspect, statistics, display, tokenUsage, sourceLabel, applyAI };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.OCRReview = api;
})(typeof window !== "undefined" ? window : globalThis);
