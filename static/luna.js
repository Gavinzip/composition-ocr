// Personal workbench only. Preparing or cancelling a draft never starts OCR.
(() => {
  const el = id => document.getElementById(id);
  const dialog = el('luna-confirm');
  const paper = el('luna-paper');
  let preview = el('luna-image');
  let stopPageTurn;
  const note = el('luna-note');
  const heading = el('luna-title');
  const summary = el('luna-summary');

  async function post(path, body, headers, signal) {
    const response = await OCRLocal.request('/api/luna/' + path, {method:'POST', body, headers, signal});
    const data = await response.json();
    if (!response.ok) {
      const detail = data.detail;
      const message = typeof detail === 'string' ? detail : detail?.message;
      if (!message) throw Error('無法確認工作台回覆。');
      throw Object.assign(Error(message), {userMessage:true, code:detail?.code, audit:detail?.audit});
    }
    return data;
  }

  // Both the automatic second step and an explicit re-review use this text-only route.
  function textPage(result) {
    const columns = {};
    for (const cell of result.cells) {
      if (cell.excluded || cell.role === 'title') continue;
      const [col,row] = cell.cell_id.split('_');
      columns[col] ??= {};
      columns[col][row] = cell.vision_uncertain && !cell.text && typeof cell.reference_text !== 'string'
        ? null : cell.text;
    }
    return {template_id:result.template.id, columns};
  }
  async function grade(result, options, revision, rest=[], onWait) {
    const body = JSON.stringify({...textPage(result),source:result.recognition_source,options,continuations:rest.map(textPage)});
    await pace(onWait);
    const headers = {'Content-Type':'application/json'};
    const {ticket} = await post('prepare-text', body, headers, AbortSignal.timeout(12000));
    try {
      const {audit, continuations=[], ...review} = await post('annotate',body,{
        ...headers,'X-Local-Revision':revision,'X-Luna-Ticket':ticket,'X-Luna-Consent':'grade-text-paid'
      },AbortSignal.timeout(145000));
      result.ai_runs ??= [];
      result.ai_runs.push(audit);
      const checked = [review,...continuations];
      if (continuations.length!==rest.length || [result,...rest].some((p,i)=>
          checked[i].original_text !== EssaySource.manuscript(p).text)) {
        throw Object.assign(Error('格位已變更，未套用舊批註。'), {userMessage:true});
      }
      return rest.length ? checked : review;
    } catch (e) {
      if (e.audit) (result.ai_runs ??= []).push(e.audit);
      if (e.userMessage) throw e;
      throw Error('文字批改結果無法確認，可能已計費。未重送。');
    }
  }

  function documentFrom(result, page, options) {
    validateRecord(result);
    if (!['luna_image','reducto_image'].includes(result.recognition_source)) throw Error('來源不符');
    const t = result.template;
    const source = result.source = page.source;
    return {
      file:page.file, source, name:source.filename, confirmed:true, templateId:t.id, templateChosen:true,
      titleColumn:t.excluded_columns.length ? t.columns - t.excluded_columns[0] : 0,
      corners:result.corners, essayOptions:options, result, view:'manuscript',
      revisionRunning:true, revisionStatus:'Terra 正在逐句批改'
    };
  }

  function stamp(page, field, started) {
    // Recording a paint must never hold up the next request (e.g. background tabs).
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      page.timing[field] = Math.round((performance.now()-started)/10)/100;
      if (current()?.result===page) el('token-source').textContent = OCRReview.tokenUsage(page).detail;
    }));
  }

  async function gradeVisible(doc, options, revision, rest=[]) {
    const page = doc.result;
    const workspace = el('workspace');
    const header = document.querySelector('.site-header');
    const status = el('revision-status');
    let stop, stopWatch;
    const update = seconds => {
      if (current() !== doc) return;
      status.textContent = seconds ? '等候送批 · '+seconds+' 秒' : '正在逐句批改';
      if (!seconds && !stop) {
        stop = LunaProgress.grade(el('grid'),page);
        stopWatch = LunaProgress.watchRequest(elapsed=>{
          if (current() === doc) status.textContent = '逐句批改中 · '+elapsed+' 秒';
        });
      }
    };
    try {
      workspace.classList.add('luna-grading');
      header.inert = true;
      Notebook.measure();
      return await grade(page, options, revision, rest, update);
    } finally {
      stopWatch?.();
      stop?.();
      workspace.classList.remove('luna-grading');
      header.inert = false;
    }
  }

  // OCR has already completed. The caller supplies exactly the levels confirmed
  // for this run. Keep grading sequential so separate versions do not overlap.
  async function reviewBook(pages,options,revision,levels,visible,onWait,check=()=>true){
    const [doc,...others]=pages;
    const rest=others.map(d=>d.result);
    const guard=()=>{if(!check()) throw Error('稿件或批改要求已變更，未繼續批改。')};
    return Grades.collect(pages,options,levels,async(config,index)=>{
      guard();
      const reply=visible ? await gradeVisible(doc,config,revision,rest)
                          : await grade(doc.result,config,revision,rest,onWait);
      guard();
      return reply;
    });
  }

  const selectedReader = () => el('reader-choice').querySelector('input:checked').value;
  const readerName = reader => ({luna:'Luna',terra:'Terra',sol:'Sol',reducto:'Reducto'})[reader];
  function formFor(file, options, reader) {
    const form = new FormData();
    form.append('file',file,'manuscript');
    form.append('reader',reader);
    form.append('template_id','auto');
    form.append('options',JSON.stringify(options));
    return form;
  }
  async function prepare(file, options, signal, reader=selectedReader()) {
    const scope = await post('prepare',formFor(file,options,reader),{},signal);
    if (scope.reader !== reader) throw Error('讀圖方式未確認，請重新載入工作台。');
    scope.created = performance.now();
    scope.level = options.level;
    return scope;
  }

  // One queue per tab. Respect the personal reviewer's eight calls/minute.
  const starts=[];
  async function pace(onWait) {
    while (starts.length >= 8) {
      const wait = starts[0] + 61000 - performance.now();
      if (wait <= 0) { starts.shift(); continue; }
      onWait?.(Math.ceil(wait/1000));
      await new Promise(resolve=>setTimeout(resolve, Math.min(wait,1000)));
    }
    onWait?.(0);
    starts.push(performance.now());
  }

  async function showScanPage(page, reader) {
    const {scope,source}=page;
    const next=new Image();
    next.id=preview.id;
    next.alt=preview.alt;
    next.src=scope.image;
    await next.decode();
    stopPageTurn?.();
    const previous=preview;
    previous.replaceWith(next);
    preview=next;
    heading.textContent=readerName(reader)+' 正在讀稿';
    summary.textContent=(source.total_pages>1 ? '第 '+source.page+' / '+source.total_pages+' 頁 · ' : '')+scope.ink_count+' 格有筆跡';
    note.textContent='辨識完成後，先讀原文，再看紅筆批註。';
    if (!dialog.open) {
      paper.hidden=false;
      dialog.classList.add('sending');
      dialog.oncancel=e=>e.preventDefault();
      dialog.showModal();
      return;
    }
    stopPageTurn=LunaProgress.turnPage(paper,previous,next);
  }

  function closeScan() {
    stopPageTurn?.();
    stopPageTurn=undefined;
    if (!dialog.open) return;
    dialog.close();
    dialog.classList.remove('sending');
    preview.removeAttribute('src');
  }

  async function readPage(page, options, revision, single, renew, progress, reader) {
    await pace(progress);
    const scope=page.scope;
    // Get a fresh page-specific ticket and verify that the preview has not changed.
    if(renew || scope.level!==options.level || scope.reader!==reader || performance.now()-scope.created>230000){
      const next=await prepare(page.file,options,AbortSignal.timeout(45000),reader);
      if(next.model_image!==scope.model_image || JSON.stringify(next.ink_rows)!==JSON.stringify(scope.ink_rows)){
        throw Error('字格已改變，請重新確認稿件。');
      }
      Object.assign(scope,next);
    }
    const target=single ? paper : page.button.querySelector('figure');
    const image=single ? null : target.querySelector('img');
    if (single) await showScanPage(page,reader);
    else image.src=scope.image;
    const stop=LunaProgress.scan(target,scope);
    const stopWatch=LunaProgress.watchRequest(elapsed=>{
      if (single) note.textContent = '等候 '+readerName(reader)+' 回覆 · 已過 '+elapsed+' 秒。辨識稿回來後會自動批改。';
      else progress(0, elapsed);
    });
    try{
      const data=await post('read',formFor(page.file,options,reader),{
        'X-Local-Revision':revision,'X-Luna-Ticket':scope.ticket,'X-Luna-Consent':'read-image-paid'
      },AbortSignal.timeout(210000));
      return documentFrom(data,page,options);
    }finally{
      stopWatch();
      stop();
      if (image) image.src=page.url;
    }
  }

  async function scan(groups,options,refresh,selectionSize) {
    const reader=selectedReader();
    const settings=await OCRLocal.settings();
    if(!settings.configured && settings.source==='platform')throw Error('平台尚未設定批改服務。');
    if(!settings.configured)throw Error('本機尚未設定 OpenAI 金鑰。請開啟本機設定，稿紙已保留。');
    const single=selectionSize===1;
    const renew=!single || groups[0].pages.length>1;
    for(const g of groups)Submission.state(g,'queued','等待辨識');
    for(const g of groups){
      const started=performance.now();
      const active=g.pages.filter(p=>p.scope);
      try{
        // Keep at most two paid reads in flight. Save by source order, not
        // completion order; never grade a partial essay or retry a paid read.
        for(let offset=0;offset<active.length;offset+=2){
          const pair=active.slice(offset,offset+2);
          const lead=pair[0];
          const reading = (seconds, elapsed) => {
            const range=pair.length===1 ? String(offset+1) : (offset+1)+'–'+(offset+pair.length);
            Submission.state(g, seconds ? 'queued' : 'reading',
              seconds ? '等候辨識 · '+seconds+' 秒' : readerName(reader)+' 辨識中　'+range+' / '+active.length+(elapsed ? ' · '+elapsed+' 秒' : ''));
            if (!seconds) Submission.activePage(g,lead);
            if (!elapsed) refresh();
          };
          const outcomes=await Promise.allSettled(pair.map((page,index)=>
            readPage(page,options,settings.revision,single && index===0,renew,index===0?reading:()=>{},reader)));
          for(const [index,outcome] of outcomes.entries()){
            if(outcome.status!=='fulfilled') continue;
            const page=pair[index];
            page.doc=outcome.value;
            docs.push(page.doc);
            g.docs.push(page.doc);
            page.button.querySelector('small').textContent+=' · 已辨識';
          }
          const failure=outcomes.find(outcome=>outcome.status==='rejected');
          if(failure) throw failure.reason;
        }
        if (single) closeScan();
        const [doc]=g.docs;
        Submission.state(g,'grading','已辨識，正在逐句批改');
        refresh();
        if(single){
          await Submission.openDoc(doc);
          stamp(doc.result,'submission_to_transcript_seconds',started);
        }
        const grading = seconds => {
          Submission.state(g, seconds ? 'queued' : 'grading',
            seconds ? '已辨識，等候送批 · '+seconds+' 秒' : '正在批改，點稿紙讀原文');
          refresh();
        };
        const version=await reviewBook(g.docs,options,settings.revision,[options.level],single,grading);
        Grades.activate(g.docs,version);
        g.docs.forEach(d=>{d.freshInk=true});
        if (g.compareWith && !EssayBook.link(g.compareWith,g.docs)) {
          doc.revisionStatus='本次結果已儲存為獨立稿件。頁次、來源影像或模型版本未能配對。';
        }
        stamp(doc.result,'submission_to_display_seconds',started);
        Submission.state(g,'done','批改完成，點稿紙閱讀');
      }catch(error){
        const message=error.userMessage || error.name==='Error' ? error.message : '未取得完整回覆，可能已計費，沒有重送。';
        for(const doc of g.docs){
          doc.revisionStatus='已保留辨識稿。'+message;
          doc.revisionError=true;
        }
        Submission.state(g,'error',message);
      }finally{
        if (single) closeScan();
        for (const d of g.docs)d.revisionRunning=false;
        if (g.docs.includes(current())) render();
        refresh();
      }
    }
  }

  const textOnly = result => ['luna_image','reducto_image','typeset_example'].includes(result?.recognition_source);
  window.Luna = {selectedReader,readerName,prepare,scan,gradeVisible,reviewBook,textOnly};
})();
