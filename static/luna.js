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
  const direct=(_step,send)=>send({});
  async function grade(result, options, revision, rest=[], onWait, previewMarks, dispatch=direct) {
    const pages=[result,...rest];
    const draft={...textPage(result),grader:Grades.grader,source:result.recognition_source,options,continuations:rest.map(textPage)};
    const headers={'Content-Type':'application/json'};
    function verify(reviews){
      if(reviews?.length!==pages.length || pages.some((p,i)=>
          reviews[i].level!==options.level || reviews[i].original_text!==EssaySource.manuscript(p).text))
        throw Error('稿件或學段已變更，未套用批註。');
      return reviews;
    }
    async function requestPart(part){
      const body=JSON.stringify({...draft,part});
      const {ticket,local}=await post('prepare-text',body,headers,AbortSignal.timeout(30000));
      if(part==='corrections'){
        verify(local);
        if(local.some(r=>r.marks.length)) previewMarks?.(local,true);
      }
      try {
        const {audit,continuations=[],proposed,...first}=await dispatch(part,async (job,rpm)=>{
          await pace(onWait,rpm);
          return post('annotate',body,{
            ...headers,...job,'X-Local-Revision':revision,'X-Luna-Ticket':ticket,'X-Luna-Consent':'grade-text-paid'
          },AbortSignal.timeout(145000));
        });
        (result.ai_runs??=[]).push(audit);
        const reviews=verify([first,...continuations]);
        if(part==='corrections') previewMarks?.(reviews,false);
        return reviews;
      } catch(e){
        if(e.audit) (result.ai_runs??=[]).push(e.audit);
        throw e;
      }
    }
    const [edits,advice]=await Promise.allSettled(['corrections','coaching'].map(requestPart));
    if(edits.status==='rejected' || advice.status==='rejected'){
      const failed=edits.status==='rejected' ? '訂正' : '寫作建議';
      const cause=edits.reason||advice.reason;
      throw Error(failed+'未完成。'+(cause.userMessage?cause.message:'可能已計費，沒有自動重送。'));
    }
    const checked=verify(advice.value).map((review,i)=>{
      const {marks,discarded}=edits.value[i];
      return {...review,marks,discarded};
    });
    return rest.length ? checked : checked[0];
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
      revisionRunning:true, revisionStatus:readerName(Grades.grader)+' 正在逐句批改'
    };
  }

  function stamp(page, field, started) {
    // Recording a paint must never hold up the next request (e.g. background tabs).
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      page.timing[field] = Math.round((performance.now()-started)/10)/100;
      if (current()?.result===page) el('token-source').textContent = OCRReview.tokenUsage(page).detail;
    }));
  }

  async function gradeVisible(doc, options, revision, rest=[], previewMarks) {
    const page = doc.result;
    const workspace = el('workspace');
    const header = document.querySelector('.site-header');
    const status = el('revision-status');
    let stop, stopWatch;
    const update = seconds => {
      if (current() !== doc) return;
      status.textContent = seconds ? '等候送批 · '+seconds+' 秒' : doc.revisionStatus;
      if (!seconds && !stop) {
        stop = LunaProgress.grade(el('grid'),page);
        stopWatch = LunaProgress.watchRequest(elapsed=>{
          if (current() === doc) status.textContent = doc.revisionStatus+' · '+elapsed+' 秒';
        });
      }
    };
    try {
      workspace.classList.add('luna-grading');
      header.inert = true;
      Notebook.measure();
      return await grade(page, options, revision, rest, update, previewMarks);
    } finally {
      stopWatch?.();
      stop?.();
      workspace.classList.remove('luna-grading');
      header.inert = false;
    }
  }

  // OCR has already completed. The caller supplies exactly the levels confirmed
  // for this run. Keep levels sequential so each pair fits the concurrency limit.
  async function reviewBook(pages,options,revision,levels,visible,onWait,check=()=>true,previewMarks,dispatch){
    const [doc,...others]=pages;
    const rest=others.map(d=>d.result);
    const guard=()=>{if(!check()) throw Error('稿件或批改要求已變更，未繼續批改。')};
    return Grades.collect(pages,options,levels,async(config,index)=>{
      guard();
      const reply=visible ? await gradeVisible(doc,config,revision,rest,previewMarks)
                          : await grade(doc.result,config,revision,rest,onWait,undefined,dispatch);
      guard();
      return reply;
    });
  }

  const selectedReader = () => el('reader-choice').querySelector('input:checked').value;
  const readerName = reader => ({luna:'Luna',terra:'Terra',sol:'Sol',reducto:'Reducto'})[reader];
  // Keep the recommendation tied to the product default, not the current selection.
  function markRecommended(node, name) {
    const recommended = el('reader-choice').querySelector('input[checked]');
    if (!recommended || recommended.disabled || name !== readerName(recommended.value)) return;
    const badge = document.createElement('em');
    badge.className = 'reader-recommendation';
    badge.textContent = '推薦';
    node.append(badge);
    if (node.hasAttribute('aria-label')) node.setAttribute('aria-label',node.getAttribute('aria-label')+'，推薦');
  }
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

  // Keep the same rolling window across batches, including manual reviews.
  const starts=[];
  async function pace(onWait,rpm=8) {
    while (starts.length >= rpm) {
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

  async function readPage(page, options, revision, single, progress, reader, job, rpm, early) {
    await pace(progress,rpm);
    const scope=page.scope;
    if(!scope.edge && (scope.used || scope.level!==options.level || scope.reader!==reader || performance.now()-scope.created>230000)){
      const next=await prepare(page.file,options,AbortSignal.timeout(45000),reader);
      if(next.model_image!==scope.model_image || JSON.stringify(next.ink_rows)!==JSON.stringify(scope.ink_rows)){
        throw Error('字格已改變，請重新確認稿件。');
      }
      Object.assign(scope,next);
    }
    const target=single ? null : page.cover || page.button.querySelector('figure');
    const image=target?.querySelector('img');
    if(image) image.src=scope.image;
    const stop=target && LunaProgress.scan(target,scope);
    const stopWatch=target && LunaProgress.watchRequest(elapsed=>progress(0,elapsed));
    scope.used=true;
    try{
      const data=scope.edge ? await EdgeScan.read(page,options,reader,post,job,early) : await post('read',formFor(page.file,options,reader),{
        ...job,'X-Local-Revision':revision,'X-Luna-Ticket':scope.ticket,'X-Luna-Consent':'read-image-paid'
      },AbortSignal.timeout(210000));
      return documentFrom(data,page,options);
    }finally{
      stopWatch?.();
      stop?.();
      if (image) image.src=page.cover ? scope.image : page.url;
    }
  }

  async function scan(groups,options,refresh,selectionSize,streaming=false) {
    const submitted=performance.now();
    const reader=selectedReader();
    const settings=await OCRLocal.settings();
    if(!settings.configured && settings.source==='platform')throw Error('平台尚未設定批改服務。');
    if(!settings.configured)throw Error('本機尚未設定 OpenAI 金鑰。請開啟本機設定，稿紙已保留。');
    const single=selectionSize===1;
    if(settings.source==='subscription' && el('reader-choice').querySelector('input:checked').disabled)
      throw Error('訂閱不支援所選的讀圖模型。');
    const tickets=streaming ? EdgeScan.prime(groups,options,reader,post) : null;
    async function processEssay(g,dispatch=direct){
      const started=submitted;
      const active=g.pages.filter(p=>p.scope);
      try{
        for(let index=0;index<active.length;index+=2){
          const pair=active.slice(index,index+2);
          let stopScan,stopWatch;
          if(single){
            await showScanPage(pair[0],reader);
            stopScan=LunaProgress.scan(paper,pair[0].scope);
            stopWatch=LunaProgress.watchRequest(elapsed=>{
              note.textContent=(pair.length===2?'兩頁同時辨識':'辨識中')+' · '+elapsed+' 秒';
            });
          }
          const pending=new Set(pair);
          const replies=await Promise.allSettled(pair.map(async (page,offset)=>{
            const progress=(seconds,elapsed)=>{
              Submission.state(g,seconds?'queued':'reading',seconds?'等候辨識 · '+seconds+' 秒':
                readerName(reader)+' 辨識中　'+(index+pair.length-pending.size)+' / '+active.length+(elapsed?' · '+elapsed+' 秒':''));
              if(!seconds) Submission.activePage(g,page);
              if(!elapsed) refresh();
            };
            const doc=await dispatch(index+offset,(job,rpm)=>
              readPage(page,options,settings.revision,single,progress,reader,job,rpm,tickets?.early));
            pending.delete(page);
            if(!g.card)page.button.querySelector('small').textContent+=' · 已辨識';
            if(single && pending.has(pair[1]) && page===pair[0]){
              stopScan();
              await showScanPage(pair[1],reader);
              stopScan=LunaProgress.scan(paper,pair[1].scope);
            }
            return doc;
          }));
          stopWatch?.();
          stopScan?.();
          const failed=replies.find(r=>r.status==='rejected');
          replies.forEach(({status,value},i)=>{
            if(status==="rejected") return;
            pair[i].doc=value;
            docs.push(value);
            g.docs.push(value);
          });
          if(failed) throw failed.reason;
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
        let firstMark=false;
        const previewMarks=(reviews,local)=>{
          if(!g.docs.every(d=>d.revisionRunning)) return;
          Grades.activate(g.docs,{options,reviews:reviews.map(r=>AdvicePolicy.interpret(r))});
          for(const d of g.docs) d.revisionStatus=local?'已標出規則訂正，正在逐句批改':'訂正已完成，正在整理寫作建議';
          if(!g.docs.includes(current())) return;
          render();
          if(!firstMark && current().result.essay_markup.marks.length){
            firstMark=true;
            stamp(current().result,'submission_to_first_mark_seconds',started);
          }
        };
        const version=await reviewBook(g.docs,options,settings.revision,[options.level],single,grading,undefined,previewMarks,dispatch);
        Grades.activate(g.docs,version);
        window.EssayHistory?.completed(g.docs);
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
    if(groups.length>1 && document.body?.dataset.classroom==='enabled'){
      try{return await window.ClassroomQueue.run(groups,processEssay,refresh,streaming)}
      finally{tickets?.stop()}
    }
    for(const g of groups)Submission.state(g,'queued','等待辨識');
    for(const g of groups)await processEssay(g);
  }

  const textOnly = result => ['luna_image','reducto_image','typeset_example'].includes(result?.recognition_source);
  window.Luna = {selectedReader,readerName,markRecommended,prepare,scan,gradeVisible,reviewBook,textOnly};
})();
