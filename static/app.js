/* Grid positions stay fixed; reference text is never inferred from confidence. */
const $ = id => document.getElementById(id);
const docs = []; let active = -1, templates = [], selected = null, picking = false, picked = [], busy = false;
let batchRunning=false, stopBatch=false, batchId=0;
let latestBatch = [], activationRequest = 0;
let originalImage = null, normalizedImage = null;
const current = () => docs[active];
function metadata(d=current()){if(!d)return {title:'',seat_number:'',title_source:'manual'};d.metadata??={title:'',seat_number:'',title_source:'manual',...d.result?.metadata};if(d.result)d.result.metadata=d.metadata;return d.metadata;}
function titleCells(d=current()){return d?.result?.cells.filter(c=>c.role==='title').sort((a,b)=>b.column-a.column||a.row-b.row)||[];}
function syncMetadata(){
  const d=current(), info=metadata(d), cells=titleCells(d);
  if (d?.historyKey) return;
  const skippedTitle=['luna_image','reducto_image'].includes(d?.result?.recognition_source) && cells.length && !cells.some(c=>c.text);
  if (skippedTitle) {
    info.title_source='manual';
    $('composition-title').value=info.title;
    $('composition-title').readOnly=false;
    $('seat-number').value=info.seat_number;
    $('title-help').textContent='讀圖時只傳送正文，標題欄未送出。可在這裡補上題目。';
    return;
  }
  if(cells.length){info.title=cells.map(c=>c.text).join('').trim();info.title_source='grid';}else if(info.title_source==='grid'){info.title_source='manual';}$('composition-title').value=info.title;$('composition-title').readOnly=!!cells.length;$('seat-number').value=info.seat_number;$('title-help').textContent=cells.length?'標題與正文分開辨識；可點標題格位修正，不計入正文。':'稿紙外標題可在此輸入；內建範例已帶入標題。';}
const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function status(text, error=false) { $('status').textContent=text; $('status').className=error?'error':''; }
function updateBatchProgress() {
  if (batchRunning) return;
  const output = $('batch-progress');
  document.querySelector(current()?.retry ? '.progress-info' : '.result-info').append(output);
  if (latestBatch.length < 2 || !latestBatch.includes(current())) {
    output.textContent = '';
    return;
  }
  const failed = latestBatch.filter(doc => doc.ocrError).length;
  const completed = latestBatch.filter(doc => !doc.ocrError && doc.result?.ocr_completed).length;
  const remaining = latestBatch.length - completed - failed;
  output.textContent = `本批已辨識 ${completed} · 失敗 ${failed} · 待辨識 ${remaining}`;
}
let countdownTimer=null;
function showRecognitionProgress(record,d=current()) {
  const revising = record?.stage === 'revision';
  const panel=$('recognition-progress');
  panel.hidden=!record||revising||record.status==='completed'||record.kind==='fixture';
  if(d&&record?.scan_layout)d.scanLayout=record.scan_layout;
  ScanProgress.render(record,d);
  clearInterval(countdownTimer);countdownTimer=null;
  const showETA = !panel.hidden && ['queued','running'].includes(record.status) && !record.connectionLost;
  $('progress-eta').hidden = !showETA;
  if(showETA){
    const updatedAt=performance.now();
    const started=d?.recognitionStarted ?? updatedAt;
    const update=()=>{
      const now=performance.now();
      const seconds=Math.floor((now-started)/1000);
      const left=OCRJob.countdown(record,(now-updatedAt)/1000);
      const elapsed=seconds>0?`已用 ${seconds} 秒`:'已用不到 1 秒';
      if($('progress-left').textContent!==left)$('progress-left').textContent=left;
      if($('progress-elapsed').textContent!==elapsed)$('progress-elapsed').textContent=elapsed;
    };
    update();countdownTimer=setInterval(update,250);
  }else $('progress-left').textContent = $('progress-elapsed').textContent = '';
  if(!record)return;
  const percent=OCRJob.percent(record),finished=record.status==='completed'&&record.result?.ocr_completed;
  const fixture = record.kind === 'fixture';
  const pageLabel = d?.source ? `第 ${d.source.page}／${d.source.total_pages} 頁` : '本篇';
  panel.dataset.state=record.status;
  panel.classList.toggle('scanning', ['queued','running'].includes(record.status));
  panel.dataset.stage=record.stage||'';
  const reading = !!record.scan_layout || ['vision','columns','cells','ai'].includes(record.stage);
  $('progress-label').textContent = record.status === 'queued' ? '排隊等待辨識' : revising ? '正在批註辨識稿' :
    record.stage === 'loading' ? '準備作文' : record.stage === 'columns' ? '校正稿紙・整欄辨識' :
      record.stage === 'cells' ? '逐格辨識' : reading ? '已定位稿紙' : '定位正文格線';
  const title = d?.metadata?.title || d?.essayOptions?.title;
  $('progress-title').textContent = title || d?.source?.filename || '';
  $('progress-source').textContent = d && docs.length > 1 ? OCRRevision.levelName(d) :
    d?.source ? [title && d.source.filename, pageLabel].filter(Boolean).join(' · ') : '';
  if (!panel.hidden && panel.classList.contains('scanning')) tabs(d, true);
  $('retry-options').hidden = !d?.retry || record.status !== 'failed';
  $('retry-page').hidden = !['failed','interrupted'].includes(record.status) || !d?.file;
  $('retry-page').disabled = false;
  $('retry-page').textContent = record.status === 'interrupted' ? '繼續取得結果' : '重新辨識這篇';
  $('ocr-progress').hidden = fixture;
  if(percent!==null)$('ocr-progress').value=percent;else if(['failed','interrupted'].includes(record.status))$('ocr-progress').value=0;else $('ocr-progress').removeAttribute('value');
  $('progress-percent').textContent = percent == null ? '' : `${percent}%`;
  const stage = {
    loading:'讀取檔案與頁次', relocating:'重新核對四角與格線',
    preparing:record.scan_layout ? `已定位 ${record.scan_layout.columns} 欄 × ${record.scan_layout.rows} 格` : '準備影像與模型',
    vision:'影像模型核對中', ai:'正在依上下文校正辨識文字',
    columns:`整欄讀取 ${record.completed}／${record.total} 欄`,
    cells:`已讀 ${record.completed}／${record.total} 格`+(record.completed>record.cached_inputs?' · 綠線標出剛讀過的格子':'')
  }[record.stage];
  if (record.status === 'failed' || record.status === 'interrupted') {
    $('progress-source').textContent = [d?.source?.filename,pageLabel,OCRRevision.levelName(d)].filter(Boolean).join(' · ');
    $('progress-label').textContent = d?.chooseGrid ? '請核對稿紙規格' : record.status === 'failed' ? '辨識失敗' : '連線中斷';
    $('progress-detail').textContent = record.error || '工作可能仍在執行；按重新辨識可嘗試取得結果。';
    $('ocr-progress').hidden = true;
    if (!$('retry-options').hidden && current() === d) showRetry(d);
  } else {
    $('progress-detail').textContent = finished ? '' : stage || '';
  }
}
function setBusy(value) { busy=value||batchRunning; for(const id of ['locate','corners','template','title-column','composition-title','seat-number','files','import','comparison','suspects','sample-autumn','sample-alishan','sample-multipage','sample-multipage-400','chat-test','confirmed','txt','json','html','next']) $(id).disabled=busy; document.querySelectorAll('[name="upload-template"]').forEach(r=>r.disabled=busy);$('files').disabled=busy||!uploadTemplate(); $('print').disabled=busy||!current()?.result?.ocr_completed; $('sentence-ai').disabled=busy||!current()?.result?.ocr_completed; $('ocr').disabled=busy||!current()?.file||current()?.templateChosen===false||!$('confirmed').checked;for(const id of ['txt','json','html'])$(id).disabled=busy||!current()?.result;$('next').disabled=busy||!current()?.result?.ocr_completed;documentControls(); $('review-options').disabled=busy||!current()?.result?.ocr_completed; setPunctuationEnabled(); updateVerificationState(); window.OCRHome?.setBusy(busy); }
function uploadTemplate(){return 'auto';}
async function sentenceAI(d=current()){
  const result=d?.result;if(!result?.ocr_completed)return;
  $('sentence-ai').disabled=true;$('ai-status').textContent='AI 正在依整句上下文修正……';
  try{
    const answer=await OCRJob.readJSON(await OCRJob.request('/api/sentence-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({template_id:result.template.id,cells:result.cells}),signal:AbortSignal.timeout(200000)}));
    OCRReview.applyAI(result,answer);
    if(current()===d)render();
  }catch(error){result.ai_correction={status:'failed',message:'AI 整句修正未完成：'+error.message+'。目前 OCR 與修改已保留。'};if(current()===d)render();}
}
$('sentence-ai').onclick=async()=>{if(busy)return;const d=current();setBusy(true);try{await sentenceAI(d);}finally{setBusy(false);render();}};
function chooseUploadTemplate(id){document.querySelectorAll('[name="upload-template"]').forEach(r=>r.checked=r.value===id);}
document.querySelectorAll('[name="upload-template"]').forEach(r=>r.onchange=()=>setBusy(false));
function documentState(doc) {
  if (doc.processing) return '辨識中';
  if (doc.ocrError) return '失敗';
  if (doc.savedExample) return '手寫範例';
  if (doc.imported) return doc.result?.essay_markup ? '已載入舊批註' : '已載入';
  if (doc.result?.essay_markup) return OCRRevision.showing(doc) ? '已回覆' : '已辨識';
  return doc.result?.ocr_completed ? '已辨識' : '待辨識';
}
function documentLabel(doc, index, state = documentState(doc)) {
  const title = doc.metadata?.title || doc.essayOptions?.title;
  const page = doc.source && `第 ${doc.source.page}／${doc.source.total_pages} 頁`;
  const name = doc.source?.filename || doc.name;
  return [`稿 ${index + 1}`,title,title !== name && name,page,state].filter(Boolean).join(' · ');
}
function canResume(doc) {
  return doc?.templateChosen === false && !!doc.uploadTemplate;
}
// Saved examples have their own shelf. Never count them as user uploads.
function draftList() {
  return docs.filter(d=>!d.savedExample && !d.historyKey && (d.modelVersions?.[0][0] || OriginalFile.siblings(d)[0])===d);
}
function draftIndex(list,doc){
  return doc ? list.indexOf(doc.modelVersions?.[0][0] || OriginalFile.siblings(doc)[0]) : -1;
}
function documentControls() {
  const drafts=draftList(), i=draftIndex(drafts,current());
  $('previous-document').disabled = busy || i <= 0;
  $('next-document').disabled = busy || i < 0 || i >= drafts.length - 1;
  $('choose-document').disabled = $('resume-document').disabled = busy;
  if (busy && $('document-picker').open) $('document-picker').close();
}
function tabs(doc = current(), scanning = false) {
  const preparing = scanning && !doc;
  const drafts=draftList();

  $('document-rail').hidden = !!doc?.savedExample || !!doc?.historyKey || (preparing ? !drafts.length : drafts.length<2);
  $('resume-document').hidden = scanning || !canResume(doc);
  documentControls();
  if ($('document-rail').hidden && !preparing) return;
  const index = draftIndex(drafts,doc);
  const file = doc?.source?.filename;
  const title = doc?.metadata?.title || doc?.essayOptions?.title;
  $('document-index').textContent = doc ? `稿 ${index + 1}／${drafts.length}` : '準備稿件';
  $('document-file').textContent = title && file && title !== file ? file : '';
  $('document-page').textContent = doc?.source ? `第 ${doc.source.page}／${doc.source.total_pages} 頁` : '';
  $('document-state').textContent = preparing ? '' : scanning ? '辨識中' : documentState(doc);
  const label = doc ? documentLabel(doc,index,$('document-state').textContent) : '準備稿件';
  $('choose-document').title = label;
  $('choose-document').setAttribute('aria-label', `選擇稿件，目前${label}`);
}
async function chooseDocument(index, resume = false) {
  const doc = docs[index];
  if (busy || !doc) return;
  $('document-picker').close();
  try {
    if (resume && canResume(doc)) await runBatch([doc],doc.uploadTemplate);
    else if (index !== active) { await activate(index); Notebook.jumpToPage(); }
  } catch (error) {
    status(error.message,true);
  } finally {
    const focus = document.activeElement;
    if (!busy && (focus === document.body || focus.disabled)) $('choose-document').focus({preventScroll:true});
  }
}
function stepDraft(delta) {
  const list=draftList();
  const i=draftIndex(list,current());
  if(i>=0 && list[i+delta]) chooseDocument(docs.indexOf(list[i+delta]));
}
$('previous-document').onclick = () => stepDraft(-1);
$('next-document').onclick = () => stepDraft(1);
$('resume-document').onclick = () => chooseDocument(active,true);
$('close-picker').onclick = () => $('document-picker').close();
$('choose-document').onclick = () => {
  if (busy) return;
  $('documents').replaceChildren(...draftList().map((doc, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = documentLabel(doc,index) + (canResume(doc) ? ' · 繼續辨識這篇' : '');
    button.setAttribute('aria-current', String(index === draftIndex(draftList(),current())));
    button.onclick = () => chooseDocument(docs.indexOf(doc),true);
    return button;
  }));
  $('document-picker').showModal();
  const chosen = $('documents').querySelector('[aria-current=true]') || $('documents').firstElementChild;
  chosen.focus({preventScroll:true});
  chosen.scrollIntoView({block:'nearest'});
};
$('documents').onkeydown = event => {
  if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const list = $('documents');
  const target = event.key === 'Home' ? list.firstElementChild : event.key === 'End' ? list.lastElementChild :
    event.key === 'ArrowUp' ? event.target.previousElementSibling : event.target.nextElementSibling;
  target?.focus();
};
async function activate(i, internal=false) {
  if (busy && !internal) return;
  if ($('revision-dialog').open) return;
  const d = docs[i];
  if (d !== current()) { Notebook.closeReason(false); ScanProgress.cancel(); }
  const request = ++activationRequest;
  setBusy(true);
  $('workspace').inert = true;
  $('workspace').setAttribute('aria-busy','true');
  let images;
  try {
    images = d.historyKey || (d.savedExample && !d.result.normalized) ? [null,null] : await Promise.all([
      loadImage(d.result?.original || d.preview),
      d.result ? loadImage(d.result.normalized) : null
    ]);
  } finally {
    if (request === activationRequest) {
      $('workspace').inert = false;
      $('workspace').removeAttribute('aria-busy');
      setBusy(false);
    }
  }
  if (request !== activationRequest) return;
  const [source, normalized] = images;
  const changed = d !== current();
  if (changed && current()) {
    current().proofCell = selected;
    current().proofColumn = Notebook.columnOffset();
    current().toolsOpen = $('review-tools').open;
  }
  active=i; selected=d.proofCell||d.initialCell||null; picking=false; picked=[]; tabs(); $('workspace').hidden=false; $('empty').hidden=true;
  if (!internal && d.savedExample && location.hash.startsWith('#example/')) history.replaceState(history.state,'','#example/'+d.savedExample);
  if(!source)$('original').width=0;
  originalImage = source;
  normalizedImage = normalized;
  $('template').value=d.templateChosen===false?'':d.templateId; $('title-column').value=d.titleColumn; $('title-column').max=templates.find(t=>t.id===d.templateId)?.columns||24;
  if(!batchRunning)showRecognitionProgress(d.progressRecord,d);
  $('confirmed').checked=d.confirmed||false; $('comparison').value=d.comparison||'current';
  $('document-source').textContent=OCRReview.sourceLabel(d.source);drawOriginal(); render(); setBusy(false);
  if (changed) {
    $('review-tools').open = !!d.toolsOpen;
    if (!batchRunning) status('');
    if (d.proofColumn != null) Notebook.restoreColumns(d.proofColumn);
  }
  updateBatchProgress();
}
function loadImage(src) { return new Promise((resolve,reject)=>{const img=new Image(); img.onload=()=>resolve(img); img.onerror=()=>reject(new Error('影像無法載入')); img.src=src;}); }
function drawOriginal() {
  $('original-stage').dataset.picking = String(picking);
  if(!originalImage) return; const canvas=$('original'); canvas.width=originalImage.naturalWidth; canvas.height=originalImage.naturalHeight;
  const ctx=canvas.getContext('2d'); ctx.drawImage(originalImage,0,0);
  const points=picking?picked:null;
  if(points?.length) { ctx.strokeStyle='#265bce'; ctx.fillStyle='#265bce'; ctx.lineWidth=Math.max(2,canvas.width/500); ctx.beginPath(); points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y)); if(points.length===4)ctx.closePath(); ctx.stroke(); for(const [x,y] of points){ctx.beginPath();ctx.arc(x,y,Math.max(4,canvas.width/200),0,Math.PI*2);ctx.fill();} }
  $('corner-help').textContent=picking?`依序點選左上、右上、右下、左下（已選 ${picked.length}/4）。排除評語、姓名及分數。`:'確認外框只包含作文網格；標題若占網格，使用排除標題欄。';
}
async function analyze(runOCR=false,d=current(),automatic=false) {
  if(!d?.file) { status('載入的核對紀錄可直接編輯；重新辨識需加入原始圖片。',true); return; }
  if (runOCR && !d.jobId) d.scanLayout=null;
  if (runOCR && !d.jobId && !batchRunning) d.recognitionStarted=performance.now();
  d.chooseGrid = false;
  const confirmed=d===current()?$('confirmed').checked:d.confirmed;
  d.processing=runOCR;setBusy(true);tabs();status(runOCR?'正在定位並建立辨識工作……':'正在定位正文格位……');
  if(runOCR){d.progressRecord={status:'running',stage:'locating'};showRecognitionProgress(d.progressRecord,d);}else{delete d.progressRecord;showRecognitionProgress(null);}
  try {
    const form=new FormData(); form.append('file',d.file); form.append('template_id',d.templateId); form.append('title_column',String(d.titleColumn)); form.append('run_ocr',String(runOCR));form.append('confirmed',String(confirmed));
    form.append('automatic',String(automatic));
    form.append('vision_first',String(!window.OCRLocal));
    if(d.corners)form.append('corners',JSON.stringify(d.corners));
    let data;
    if(runOCR){
      if(!d.jobId){
        const started=await OCRJob.readJSON(await OCRJob.request('/api/ocr-jobs',{method:'POST',body:form}));d.jobId=started.job_id;
        if(started.initial){metadata(d);d.result=started.initial;d.result.metadata=d.metadata;if(d.source)d.result.source=d.source;
          if (started.initial.scan_layout && (started.initial.ai_location || d.corners)) {
            d.scanLayout = started.initial.scan_layout;
            showRecognitionProgress({status:'running',stage:'preparing',scan_layout:d.scanLayout},d);
          }
          if(started.initial.ai_location){d.corners=started.initial.corners;d.titleColumn=started.initial.ai_location.title_column;if(current()===d)$('title-column').value=d.titleColumn;}
          if(current()===d){originalImage=await loadImage(d.result.original);normalizedImage=await loadImage(d.result.normalized);drawOriginal();render();}}
      }
      data = await OCRJob.wait(d.jobId, {
        progress: record => {
          if (record.status === 'completed') return;
          d.progressRecord = {...record,scan_layout:record.scan_layout || d.scanLayout};
          showRecognitionProgress(d.progressRecord,d);
          status('');
        },
        reconnecting: n => {
          showRecognitionProgress({...d.progressRecord, connectionLost:true},d);
          $('progress-detail').textContent = `連線暫時中斷，正在重新取得進度 ${n}／3，未重送稿件。`;
        }
      });
      d.jobId=null;
    }else data=await OCRJob.readJSON(await OCRJob.request('/api/analyze',{method:'POST',body:form}));
    if(data.automatic_review){d.templateId=data.template.id;d.corners=data.corners;d.titleColumn=data.ai_location.title_column;d.confirmed=true;if(current()===d){$('template').value=d.templateId;$('title-column').value=d.titleColumn;$('title-column').max=data.template.columns;$('confirmed').checked=true;}}
    if (d.preview?.startsWith('data:image/')) data.original = d.preview;
    metadata(d);d.result=data;data.metadata=d.metadata;if(d.source)data.source=d.source;d.ocrError=null;d.confirmed=data.automatic_review||confirmed;
    d.proofCell = null;
    d.proofColumn = 0;
    if (current() === d) selected = null;
    if(runOCR&&d.sample){for(const check of d.sample.checks||[]){const cell=data.cells.find(c=>c.column===data.template.columns-check.column_from_right&&c.row===check.row-1);if(cell)cell.reference_text=check.reference_text;}for(const mark of d.sample.uncertain||[]){const cell=data.cells.find(c=>c.column===data.template.columns-mark.column_from_right&&c.row===mark.row-1);if(cell){cell.needs_review=true;cell.review_reason='原稿設計形狀符號筆形不清，需人工確認';}}}
    if (runOCR && !window.OCRLocal && !data.automatic_review && !['vision_ai','vision_context_ai'].includes(data.recognition_source)) {
      d.progressRecord = {status:'running',stage:'ai'};
      showRecognitionProgress(d.progressRecord,d);
      await sentenceAI(d);
    }
    if (current() === d) {
      [originalImage,normalizedImage] = await Promise.all([loadImage(data.original),loadImage(data.normalized)]);
      drawOriginal();
    }
    const transfer = runOCR && current() === d && !d.sample && !$('progress-preview').hidden;
    if (runOCR) {
      d.progressRecord = {status:'completed',result:{ocr_completed:true}};
      delete d.retry;
      d.processing = false;
      showRecognitionProgress(d.progressRecord,d);
    }
    status('');
    if (current() === d) {
      render();
      if (transfer) ScanProgress.arrange();
    }
    const nonempty=data.cells.some(c=>!c.excluded&&c.text.trim());
    tabs();
    if (!runOCR) status(data.notice);
    else if (!nonempty) status('辨識完成但未取得正文文字。請檢查格數、正文四角，或重新辨識。');
    return true;
  } catch(e) {
    if (e.jobFailed || e.httpStatus===404) d.jobId = null;
    d.chooseGrid = e.code === 'grid_not_found' || e.code === 'grid_mismatch';
    if (d.chooseGrid || e.code === 'invalid_image') {
      d.retry = {template:d.templateId, image:originalImage};
      d.confirmed = false;
      if (current()===d) $('confirmed').checked = false;
    }
    if (runOCR) {
      d.progressRecord = {...d.progressRecord,status:d.jobId&&!e.jobFailed?'interrupted':'failed',
        error:e.message,http_status:e.httpStatus,error_code:e.code};
      showRecognitionProgress(d.progressRecord,d);
    }
    d.ocrError = e.message;
    status(runOCR ? '' : e.message,true);
    return false;
  } finally {
    d.processing = false;
    setBusy(false);
    tabs();
    updateBatchProgress();
  }
}
function state(cell,completed=current()?.result?.ocr_completed) {
  return OCRReview.display(cell,completed,$('suspects').checked,$('comparison').value);
}
function glyphHTML(cell, teacherMarks=false, completed) {
  const unconfirmedGap = OCRReview.unreadable(cell);
  const s=teacherMarks ? {text:cell.excluded&&cell.role!=='title'?'':cell.text,flags:[],missing:unconfirmedGap ? 1 : 0} : state(cell,completed);
  let value=Array.from(s.text).map((ch,i)=>{const classes=[s.flags[i]?'red':'','「」『』'.includes(ch)?'quote-glyph':''].filter(Boolean).join(' ');return `<span${classes?' class="'+classes+'"':''}>${escapeHTML(ch)}</span>`;}).join('');
  if(s.missing)value+='<span class="red missing">□</span>';
  return value;
}
function drawGrid(grid,result,teacherMarks,focusId,onPage) {
    const t=result.template; grid.style.setProperty('--cols',t.columns);grid.style.setProperty('--rows',t.rows);
    const readingOrder = [...result.cells].sort((a,b)=>b.column-a.column||a.row-b.row);
    const tabbableCell = focusId || readingOrder[0]?.cell_id;
    const keys = document.createDocumentFragment();
    let column;
    for (const cell of readingOrder) {
      if (!column || column.dataset.column!==String(cell.column)) {
        column=document.createElement('div');
        column.className='paper-column';
        column.dataset.column=cell.column;
        column.setAttribute('role','group');
        column.setAttribute('aria-label','右起第 '+(t.columns-cell.column)+' 欄');
        keys.append(column);
      }
      const button = document.createElement('button');
      const verified = (!cell.excluded || cell.role === 'title') && typeof cell.reference_text === 'string';
      const isSelected = !onPage && cell.cell_id === selected;
      button.type = 'button';
      button.className = isSelected ? 'cell selected' : 'cell';
      button.tabIndex = cell.cell_id === tabbableCell ? 0 : -1;
      button.dataset.cellId = cell.cell_id;
      button.style.gridColumn = cell.column + 1;
      button.style.gridRow = cell.row + 1;
      const glyph = document.createElement('span');
      glyph.className = 'original-glyph';
      glyph.innerHTML = glyphHTML(cell, teacherMarks,result.ocr_completed);
      const rendered = glyph.textContent;
      if (glyph.childElementCount > 1) {
        glyph.classList.add('several');
        glyph.style.setProperty('--glyph-count',glyph.childElementCount);
        if (OCRPrint.latinGroup(rendered)) glyph.classList.add('latin');
      }
      if (verified && !teacherMarks && result.recognition_source!=='typeset_example') {
        const tick = document.createElement('span');
        tick.className = 'confirmed-mark';
        tick.setAttribute('aria-hidden','true');
        tick.textContent = '✓';
        glyph.append(tick);
      }
      button.append(glyph);
      const label = `右起第 ${t.columns-cell.column} 欄，第 ${cell.row+1} 格`;
      button.title = label + (cell.role === 'title' ? '（標題，不列入正文）' : cell.excluded ? '（排除區）' : '') + (verified ? '（原稿已確認）' : '（尚未確認）');
      button.setAttribute('aria-label', label + ' ' + (cell.text || '空白') + (cell.role === 'title' ? '（標題）' : '') + (verified ? '（原稿已確認）' : ''));
      if (OCRReview.unreadable(cell)) {
        button.dataset.unreadable='';
        button.setAttribute('aria-label',label+' 待辨識，有筆跡但無法辨清');
      } else if (!teacherMarks && state(cell,result.ocr_completed).needsReview) {
        button.setAttribute('aria-label',button.getAttribute('aria-label') + '，辨識待核，請對照原稿');
        button.classList.add('unconfirmed');
      }
      button.dataset.baseLabel = button.getAttribute('aria-label');
      button.setAttribute('aria-pressed', String(isSelected));
      button.onclick = event => {
        const editing= $('cell-review').open || current()?.view==='manuscript' && !!current()?.result?.essay_markup;
        if (event.detail && cell.blank && !cell.text && !OCRReview.unreadable(cell) && !editing)
          return Notebook.clearSelection();
        return onPage ? onPage(cell.cell_id) : Notebook.open(cell.cell_id);
      };
      column.append(button);
    }
    grid.append(keys);
}
function render() {
  const d=current(), result=d?.result;
  $('workspace').classList.toggle('history-reading',Boolean(d?.historyKey));
  const grid = $('grid');
  const focusedCell = grid.contains(document.activeElement) ? document.activeElement.dataset.cellId : null;
  grid.replaceChildren();
  $('paragraphs').replaceChildren();
  $('sentence-ai').disabled=busy||!result?.ocr_completed;
  const sourceNotice = ['typeset_example','codex_chat_fixture'].includes(result?.recognition_source)
    ? result.source_notice : ['luna_image','reducto_image'].includes(result?.recognition_source) ? result.notice : result?.vision_recognition?.message;
  $('ai-status').textContent = [sourceNotice, result?.ai_correction?.message].filter(Boolean).join(' ')
    || '先由影像 AI 閱讀原稿，再依整句上下文校正與回填；僅修改字與疑點標紅。';
  $('grid').hidden=!result;$('grid-progress').textContent=result?.ocr_completed?'':d?.ocrError|| (d?.processing?'正在辨識，文字尚未回填；請等待進度完成。':'這篇尚未辨識，請等待批次處理或按「重新辨識」。');
  syncMetadata();
  const usage=OCRReview.tokenUsage(result);$('token-usage').textContent='Token：'+usage.count;$('token-usage').setAttribute('aria-label','本篇紀錄累計 API token 用量：'+usage.count);$('token-source').textContent=usage.detail;
  $('chat-test').hidden=!d?.sample||d.sample.custom; $('chat-test').disabled=!result||busy;
  $('statistics').textContent='';
  if(result) {
    const t=result.template, teacherMarks=OCRRevision.showing(d);
    drawGrid(grid,result,teacherMarks,focusedCell || selected);
    if (focusedCell) gridButton(focusedCell)?.focus({preventScroll:true});
    const included=result.cells.filter(c=>!c.excluded); const stats=OCRReview.statistics(included,result.ocr_completed);
    $('statistics').textContent = result.recognition_source==='typeset_example'
      ? `自編原文 · ${result.cells.length} 格 · 正文 ${included.filter(c=>c.text.trim()).length} 格有字（含標點） · 未執行影像辨識`
      : `來源：${result.recognition_source==='reducto_image'?'Reducto 讀圖、OpenAI 批改':result.recognition_source==='luna_image'?'OpenAI 讀圖與批改':['vision_ai','vision_context_ai'].includes(result.recognition_source)?'原圖上下文 AI → 格位核對 → 整句校正':result.recognition_source==='codex_chat_fixture'?'對話 AI 固定測試結果（非即時呼叫）':result.ocr_completed?'Paddle OCR':'尚未辨識'} · ${t.columns*t.rows} 格 · 不列入正文 ${result.cells.length-included.length} 格 · 正文已確認 ${stats.checked_cells} 格 · 初次辨識差異 ${stats.ocr_error_cells} 格 · 目前差異 ${stats.current_difference_cells} 格 · 待核對 ${included.filter(c=>typeof c.reference_text!=='string'&&c.needs_review).length} 格 · 已核對格正確率 ${stats.checked_cell_accuracy===null?'—':(stats.checked_cell_accuracy*100).toFixed(1)+'%'}（不代表整篇辨識率）`;
    let para='';const paragraphs=[];
    for(let c=t.columns-1;c>=0;c--) {
      const line=result.cells.filter(x=>x.column===c).sort((a,b)=>a.row-b.row);const nonempty=line.some(x=>!x.excluded&&state(x).text.trim());
      if(!nonempty){if(para){paragraphs.push(para);para='';}continue;}
      if(!state(line[0]).text.trim()&&para){paragraphs.push(para);para='';}
      let last=line.length-1;while(last>=0&&!state(line[last]).text.trim())last--;
      para+=line.slice(0,last+1).map(x=>state(x).text?glyphHTML(x):'　').join('');
    }
    if(para)paragraphs.push(para); for(const text of paragraphs){const p=document.createElement('p');p.innerHTML=text;$('paragraphs').append(p);}
  }
  showSelected(); for(const id of ['txt','json','html'])$(id).disabled=busy||!result; $('print').disabled=busy||!result?.ocr_completed; $('next').disabled=busy||!result?.ocr_completed;
  OCRRevision.render(d);
}
function gridButton(id) {
  return $('grid').querySelector(`[data-cell-id="${CSS.escape(id)}"]`);
}
function openCellReview(id) {
  if (busy || !id || current()?.historyKey) return;

  selectCell(id);
  if (!$('cell-review').open) {
    $('cell-review').querySelectorAll('details').forEach(item => item.open=false);
    $('punctuation-target').value = 'reference';
    $('cell-review').showModal();
    $('cell-review').scrollTop = 0;
  }
}
function selectCell(id) {
  const next = id && gridButton(id);
  if (id && !next) return;
  const grid = $('grid');
  const previous = grid.querySelector('.selected');
  previous?.classList.remove('selected');
  previous?.setAttribute('aria-pressed','false');
  if (!next) {
    selected=null;
    showSelected();
    return;
  }
  const tabStop = grid.querySelector('[tabindex="0"]');
  if (tabStop) tabStop.tabIndex = -1;
  selected = id;
  next.classList.add('selected');
  next.setAttribute('aria-pressed','true');
  next.tabIndex = 0;
  showSelected();
}
const gridSteps = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
$('grid').addEventListener('keydown', event => {
  const step = gridSteps[event.key];
  if (busy || !step || !event.target.dataset.cellId) return;
  const cells = current().result.cells;
  const cell = cells.find(item => item.cell_id === event.target.dataset.cellId);
  if (!cell) return;
  event.preventDefault();
  const next = cells.find(item => item.column === cell.column + step[0] && item.row === cell.row + step[1]);
  if (!next) return;
  Notebook.locate(next.cell_id);
});
// Only the selected cell needs the original pixels. Ignore late replies after navigation.
async function loadInk(doc){
  await Lesson.hydrate(doc);
  const image=await loadImage(doc.result.normalized);
  if(doc===current()){
    originalImage=normalizedImage=image;
    drawOriginal();
    showSelected();
  }
  return image;
}
const inkRequests=new WeakMap();
function requestInk(doc){
  if(!inkRequests.has(doc))inkRequests.set(doc,loadInk(doc).finally(()=>inkRequests.delete(doc)));
  return inkRequests.get(doc);
}
function showSelected() {
  const cell=current()?.result?.cells.find(c=>c.cell_id===selected);
  if(cell && current()?.savedExample && !normalizedImage)
    requestInk(current()).catch(()=>status('無法讀取筆跡，請重新點選。',true));
  const crop = $('crop');
  crop.hidden = !cell || !normalizedImage;
  const ctx = crop.getContext('2d');
  ctx.clearRect(0,0,crop.width,crop.height);
  for(const id of ['cell-text','reference','verify','unverify','exclude'])$(id).disabled=!cell||busy;
  setPunctuationEnabled();
  if(!cell){$('selected-label').textContent='選取一格，對照原稿。';$('evidence').textContent='';$('cell-text').value='';$('reference').value='';updateVerificationState();return;}
  const t=current().result.template; $('selected-label').textContent=`右起第 ${t.columns-cell.column} 欄，第 ${cell.row+1} 格`+(cell.role==='title'?' · 標題':'');
  $('exclude').disabled=busy||cell.role==='title';$('exclude').textContent=cell.role==='title'?'標題欄（不列入正文）':'排除此格／恢復內文';
  if (normalizedImage) {
    const [x0,y0,x1,y1] = cell.bbox;
    const scale = Math.min(crop.width / (x1-x0),crop.height / (y1-y0));
    const width = (x1-x0)*scale, height = (y1-y0)*scale;
    ctx.drawImage(normalizedImage,x0,y0,x1-x0,y1-y0,(crop.width-width)/2,(crop.height-height)/2,width,height);
    const neighbors = $('neighboring');
    const context = neighbors.getContext('2d');
    context.clearRect(0,0,neighbors.width,neighbors.height);
    const polygon = cell.original_polygon;
    const projected = originalImage && Array.isArray(polygon) && polygon.length === 4 &&
      polygon.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
    const image = projected ? originalImage : normalizedImage;
    const [left,top,right,bottom] = projected ?
      [Math.min(...polygon.map(p=>p[0])),Math.min(...polygon.map(p=>p[1])),
       Math.max(...polygon.map(p=>p[0])),Math.max(...polygon.map(p=>p[1]))] : cell.bbox;
    const side = 3*Math.max(right-left,bottom-top);
    if (side > 0) context.drawImage(image,(left+right-side)/2,(top+bottom-side)/2,side,side,0,0,360,360);
  }
  $('restore-ocr').disabled = busy || typeof cell.ocr_text !== 'string' || cell.text === cell.ocr_text;
  $('cell-text').value=cell.text;$('reference').value=cell.reference_text??cell.text;
  const extra=current().result.columns?.find(c=>c.column===cell.column)?.extra_characters||0;
  $('evidence').textContent=['luna_image','reducto_image'].includes(current().result.recognition_source)
    ? '讀圖原字：'+(OCRReview.unreadable(cell)?'待辨識':cell.ocr_text||'空白')
    :current().result.recognition_source==='typeset_example'?`自編排版原字：${cell.raw_text||'空白'}`:`初次 OCR：${cell.ocr_text||'空白'}；單格：${cell.raw_text||'空白'}；整欄候選：${cell.column_candidate??'未能對齊'}。${cell.review_reason||''}${extra?` 整欄候選多出 ${extra} 字，尚未定位；保留單格文字。`:''}`;
  if(cell.ai_reason)$('evidence').textContent+=' AI 整句修正：'+cell.ai_reason+'；請核對原稿，必要時重新書寫。';
  updateVerificationState();
}
function selectedCell(){return current()?.result?.cells.find(c=>c.cell_id===selected);}
function updateVerificationState(){
  const cell=selectedCell(),confirmed=typeof cell?.reference_text==='string';
  const draftChanged=confirmed&&$('reference').value!==cell.reference_text;
  const applied=confirmed&&!draftChanged&&cell.text===cell.reference_text;
  $('verify').textContent=applied?'✓ 原稿已確認':confirmed?'更新確認並套用':'確認原稿並套用';
  $('verify').disabled=busy||!cell||(cell.excluded&&cell.role!=='title')||applied;
  $('unverify').disabled=busy||!confirmed;
  $('unverify').hidden=!confirmed;
  $('review-state').textContent=!cell?'':cell.excluded&&cell.role!=='title'?'此格已排除，不列入正文與統計。':!confirmed?'尚未確認原稿。':draftChanged?'原稿確認文字已修改，尚未套用。':applied?'✓ 已確認並套用。':'✓ 原稿已確認；目前回填有差異，需重新套用。';
  $('review-state').classList.toggle('confirmed-state',!!cell&&(!cell.excluded||cell.role==='title')&&confirmed&&!draftChanged);
}
function setPunctuationEnabled(){const disabled=busy||!selectedCell();$('punctuation-target').disabled=disabled;document.querySelectorAll('#punctuation-buttons button').forEach(button=>button.disabled=disabled);}
const punctuation=[['，','逗號'],['。','句號'],['、','頓號'],['；','分號'],['：','冒號'],['？','問號'],['！','驚嘆號'],['「','前引號'],['」','後引號'],['『','前雙引號'],['』','後雙引號'],['（','左括號'],['）','右括號'],['《','左書名號'],['》','右書名號'],['〈','左篇名號'],['〉','右篇名號'],['…','刪節號（單格）'],['—','破折號（單格）'],['·','間隔號']];
for(const [symbol,name] of punctuation){const button=document.createElement('button');button.type='button';button.textContent=symbol;button.title=name;button.setAttribute('aria-label',name+' '+symbol);button.disabled=true;button.onclick=()=>{const cell=selectedCell();if(!cell||busy)return;const target=$('punctuation-target').value;if(target==='cell-text'){const draft=$('reference').value;if(cell.text!==symbol)cell.manual_edited=true;cell.text=symbol;render();$('reference').value=draft;}else{$('reference').value=symbol;}updateVerificationState();$(target).focus();$(target).select();};$('punctuation-buttons').append(button);}
for(const id of ['cell-text','reference'])$(id).addEventListener('focus',()=>{$('punctuation-target').value=id;});
$('punctuation-target').onchange=()=>{if($('punctuation-target').value==='cell-text')$('transcript-options').open=true;};
$('cell-text').oninput=()=>{const cell=selectedCell();if(cell){if(cell.text!==$('cell-text').value)cell.manual_edited=true;cell.text=$('cell-text').value;const cursor=$('cell-text').selectionStart;render();$('cell-text').focus();$('cell-text').setSelectionRange(cursor,cursor);}};
$('reference').oninput=updateVerificationState;
$('verify').onclick=()=>{const cell=selectedCell();if(!cell)return;if(cell.text!==$('reference').value)cell.manual_edited=true;cell.reference_text=$('reference').value;cell.text=cell.reference_text;render();};
$('unverify').onclick=()=>{const cell=selectedCell();if(cell){cell.reference_text=null;render();}};
$('restore-ocr').onclick=()=>{
  const cell = selectedCell();
  if (busy || typeof cell?.ocr_text !== 'string') return;
  cell.text = cell.ocr_text;
  cell.manual_edited = false;
  render();
};
$('check-suspects').onclick=() => Notebook.nextUnreadable();
$('exclude').onclick=()=>{const cell=selectedCell();if(cell){cell.excluded=!cell.excluded;render();}};
$('next').onclick=()=>{const cells=current()?.result?.cells.filter(c=>!c.excluded||c.role==='title').sort((a,b)=>b.column-a.column||a.row-b.row)||[];const start=cells.findIndex(c=>c.cell_id===selected);for(let n=1;n<=cells.length;n++){const c=cells[(start+n)%cells.length];if(state(c).needsReview){openCellReview(c.cell_id);gridButton(c.cell_id)?.scrollIntoView({block:'nearest',inline:'nearest'});return;}}status('目前沒有標示的差異或疑點；其他未確認格仍可逐格核對。');};
$('corners').onclick=()=>{picking=true;picked=[];current().confirmed=false;$('confirmed').checked=false;setBusy(false);drawOriginal();};
$('original').onclick=event=>{
  if (!picking || busy) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left - canvas.clientLeft) * canvas.width / canvas.clientWidth;
  const y = (event.clientY - rect.top - canvas.clientTop) * canvas.height / canvas.clientHeight;
  picked.push([Math.max(0,Math.min(canvas.width-1,x)),Math.max(0,Math.min(canvas.height-1,y))]);
  if (picked.length === 4) {
    current().corners = picked;
    picking = false;
    analyze(false);
  } else {
    drawOriginal();
  }
};
$('locate').onclick=()=>analyze(false);
$('ocr').onclick=()=>analyze(true,current(),!current().corners);
function showRetry(doc) {
  const r = doc.retry, canvas = $('retry-image');
  const image = r.image || originalImage;
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  ctx.strokeStyle = ctx.fillStyle = '#155648';
  ctx.lineWidth = Math.max(1,canvas.width/900);
  for (const polygon of r.grid || []) {
    ctx.beginPath();
    for (const [x,y] of polygon) ctx.lineTo(x,y);
    ctx.closePath();
    ctx.stroke();
  }
  for (const [x,y] of r.points || []) {
    ctx.beginPath();
    ctx.arc(x,y,canvas.width/96,0,Math.PI*2);
    ctx.fill();
  }
  const fixed = r.template !== 'auto';
  const manual = !!r.points;
  $('retry-template').value = r.template;
  $('retry-spec').hidden = !doc.chooseGrid && !r.file;
  $('retry-corners').hidden = doc.progressRecord.error_code !== 'grid_not_found' || !!r.file || !fixed;
  $('retry-corners').textContent = manual ? '重選正文四角' : '手動標出正文四角';
  $('retry-check').hidden = !r.grid;
  $('retry-confirm').checked = !!r.confirmed;
  $('retry-original').hidden = !r.file && !doc.previousImage;
  $('retry-instruction').textContent = r.grid ? '請比對綠線與原稿，再勾選確認。' : manual ?
    `點選正文的左上、右上、右下、左下角（已選 ${r.points.length}/4）。` :
    fixed || !doc.chooseGrid ? '' : '若看得清格線，選格數後可手動標出四角。';
  canvas.classList.toggle('picking',manual&&!r.grid);
  $('retry-notice').textContent = r.file ? `準備改用 ${r.file.name}，按下辨識才會替換。` : '';
  $('retry-page').hidden = !r.file && !manual && (!doc.chooseGrid || r.template === doc.templateId || !fixed);
  $('retry-page').disabled = manual && !r.confirmed;
  $('retry-page').textContent = fixed ? `用 ${r.template.split('_')[1]} 格重新辨識` : '用新照片重新辨識';
}
$('retry-template').onchange=()=>{
  const d=current();
  if (busy || !d?.retry) return;
  Object.assign(d.retry,{template:$('retry-template').value,points:null,grid:null,confirmed:false});
  showRetry(d);
};
$('retry-corners').onclick=()=>{
  const d=current();
  if (busy || !d?.retry) return;
  Object.assign(d.retry,{points:[],grid:null,confirmed:false});
  showRetry(d);
  $('retry-instruction').scrollIntoView({block:'start'});
};
$('retry-image').onclick=async event=>{
  const d=current(),r=d?.retry,canvas=event.currentTarget;
  if (busy || !r?.points || r.points.length>=4) return;
  const box=canvas.getBoundingClientRect();
  r.points.push([(event.clientX-box.left)*canvas.width/box.width,(event.clientY-box.top)*canvas.height/box.height]);
  showRetry(d);
  if (r.points.length!==4) return;
  setBusy(true);
  $('retry-choose').disabled = $('retry-template').disabled = true;
  const form=new FormData();
  form.append('file',d.file);
  form.append('template_id',r.template);
  form.append('corners',JSON.stringify(r.points));
  try {
    const data=await OCRJob.readJSON(await OCRJob.request('/api/analyze',{method:'POST',body:form}));
    r.grid=data.cells.map(cell=>cell.original_polygon);
    showRetry(d);
  } catch (error) {
    $('retry-instruction').textContent=error.message+'。請重選正文四角。';
  } finally {
    $('retry-choose').disabled = $('retry-template').disabled = false;
    setBusy(false);
  }
};
$('retry-confirm').onchange=()=>{
  const d=current();
  if (busy || !d?.retry?.grid) return;
  d.retry.confirmed=$('retry-confirm').checked;
  showRetry(d);
};
$('retry-choose').onclick=()=>{if(!busy)$('retry-file').click();};
$('retry-file').onchange=async event=>{
  const file=event.target.files[0],d=current();
  event.target.value='';
  if (busy || !d?.retry || !file) return;
  setBusy(true);
  try {
    if (file.size>15*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type))
      throw Error('請選 15 MB 以內的 JPG、PNG 或 WebP 圖片。');
    const preview=await readPicture(file),image=await loadImage(preview);
    if (Math.min(image.width,image.height)<100 || image.width*image.height>30000000)
      throw Error('照片太小或超過 3000 萬像素，請換清晰原圖。');
    d.retry={file,preview,image,template:d.retry.template};
    showRetry(d);
  } catch (error) {
    $('retry-notice').textContent=error.message+' 未替換原圖。';
  } finally { setBusy(false); }
};
$('retry-original').onclick=()=>{
  const d=current();
  if (busy || !d?.retry) return;
  d.retry=d.retry.file ? {image:originalImage,template:d.templateId} : {...d.previousImage,template:d.templateId};
  showRetry(d);
};
$('retry-page').onclick = async () => {
  const doc = current();
  if (busy || !doc?.file || !doc.ocrError) return;
  const r=doc.retry;
  if (r) {
    if (r.points && !r.confirmed) return;
    if (r.file) {
      doc.previousImage={file:doc.file,preview:doc.preview,image:originalImage,source:doc.source};
      doc.source=r.source || {filename:r.file.name.slice(0,200),page:1,total_pages:1};
      Object.assign(doc,{file:r.file,name:doc.source.filename,preview:r.preview,hasCalibration:false,sample:null});
      originalImage=r.image;
      drawOriginal();
    }
    doc.templateId=doc.uploadTemplate=r.template;
    doc.titleColumn=templates.find(t=>t.id===r.template)?.excluded_columns.length ? 1 : 0;
    doc.corners=r.points;
    doc.confirmed=$('confirmed').checked=true;
    $('template').value=doc.templateId;
    $('title-column').value=doc.titleColumn;
    delete doc.retry;
  }
  $('recognition-progress').scrollIntoView({block:'start'});
  if(await analyze(true,doc,true)) {
    delete doc.previousImage;
    $('results').scrollIntoView({block:'start'});
  }
};
$('confirmed').onchange=()=>{current().confirmed=$('confirmed').checked;setBusy(false);};
function resetTemplate(){const d=current();d.result=null;d.jobId=null;delete d.progressRecord;showRecognitionProgress(null);d.confirmed=false;$('confirmed').checked=false;selected=null;render();setBusy(false);status('設定已變更，請重新定位格位。');}
async function runBatch(items,templateId){
  if (busy || !items.length) return;
  const first = items[0];
  latestBatch = first?.sampleGroup ? docs.filter(doc => doc.sampleGroup === first.sampleGroup)
    : first?.batchId ? docs.filter(doc => doc.batchId === first.batchId) : items;
  document.querySelector('.progress-info').append($('batch-progress'));
  batchRunning=true;stopBatch=false;$('stop-batch').hidden=items.length < 2;$('stop-batch').disabled=false;setBusy(true);
  const summary=await OCRBatch.run(items,async d=>{
    const requested = d.uploadTemplate || templateId;
    d.templateId = requested==='auto' && d.hasCalibration ? d.calibration.template_id : requested;
    if (!d.sampleGroup && !d.hasCalibration) {
      d.titleColumn=templates.find(t=>t.id===requested)?.excluded_columns.length ? 1 : 0;
    }
    d.templateChosen = d.confirmed = true;
    d.recognitionStarted=performance.now();
    showRecognitionProgress({status:'running',stage:'loading'},d);
    await activate(docs.indexOf(d),true);
    const fixed=d.sample&&!d.sample.custom;const ok=await analyze(!fixed,d,true);
    if(ok&&fixed)await applyChatFixture(d);
    if(ok){
      await activate(docs.indexOf(d),true);
    }
    return ok;
  },(d,n,total)=>{
    $('batch-progress').textContent = total > 1 ? `本批第 ${n}／${total} 篇` : '';
    $('stop-batch').hidden = n === total;
  },()=>stopBatch);
  batchRunning=false;setBusy(false);$('stop-batch').hidden=true;
  await activate(docs.indexOf(items.find(d=>d.ocrError)||items[0]));
  if (summary.failed && current()?.retry)
    (current().chooseGrid ? $('retry-template') : $('retry-choose')).focus({preventScroll:true});
  updateBatchProgress();
  const missing = summary.failed && !items.some(d=>d.ocrError);
  status(missing ? '有頁面未完成，請切換至該頁查看。' : '',!!missing);
}
$('stop-batch').onclick=()=>{stopBatch=true;$('stop-batch').disabled=true;$('batch-progress').textContent+=' · 本篇完成後停止';};
$('template').onchange=async()=>{
  const templateId = $('template').value;
  if (!templateId || busy) return;
  const d = current(), template = templates.find(t=>t.id===templateId);
  d.templateId = d.uploadTemplate = templateId;
  d.templateChosen = true;
  $('title-column').value = template.excluded_columns.length ? 1 : 0;
  $('title-column').max = template.columns;
  d.titleColumn = Number($('title-column').value);
  if (d.sample && d.sample.template_id!==templateId) d.sample=null;
  d.corners=null;
  d.confirmed = $('confirmed').checked = true;
  setBusy(false);
  status('已選格數。按重新辨識才會替換目前結果。');
};
$('title-column').onchange=()=>{current().titleColumn=Number($('title-column').value);resetTemplate();};
$('comparison').onchange=()=>{current().comparison=$('comparison').value;render();};$('suspects').onchange=render;
$('composition-title').oninput=()=>{const info=metadata();info.title=$('composition-title').value;info.title_source='manual';OCRRevision.render(current());};
$('seat-number').oninput=()=>{metadata().seat_number=$('seat-number').value;};
function preparePrint() {
  const d = current();
  $('print-sheet').innerHTML = d?.result?.ocr_completed ?
    OriginalFile.siblings(d).map(page=>Notebook.annotatedPage(page) || OCRPrint.sheet(page.result,metadata(page),$('suspects').checked)).join('') : '';
}
$('print').onclick=()=>{if(busy||!current()?.result?.ocr_completed)return;preparePrint();window.print();};
window.addEventListener('beforeprint',preparePrint);
function readPicture(file) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('圖片無法讀取'));
    reader.readAsDataURL(file);
  });
}
async function processFiles(files, essayOptions){
  const templateId=uploadTemplate();if(!templateId){status('請選擇 AI 全自動或稿紙格數。',true);return;}
  if(busy||!files.length)return;window.OCRHome?.showResults();
  const added=[],errors=[],id=++batchId;setBusy(true);showRecognitionProgress({status:'running',stage:'loading'},null);
  if (files.length > 1) $('document-rail').hidden = false;
  for(const file of files){
    try{
      const multipage=/\.(pdf|tiff?)$/i.test(file.name)||['application/pdf','image/tiff','image/x-tiff'].includes(file.type);
      if(file.size>(multipage?50:15)*1024*1024)throw Error(file.name+` 超過 ${multipage?50:15} MB`);
      let pages;
      if(multipage){status('正在拆頁：'+file.name);pages=await readDocumentPages(file);if(added.length+pages.length>50)throw Error('本批最多 50 頁，請分批上傳');}
      else{if(added.length>=50)throw Error('本批最多 50 頁，請分批上傳');const preview=await readPicture(file);await loadImage(preview);pages=[{file,preview,source:{filename:file.name.slice(0,200),page:1,total_pages:1}}];}
      if(templateId!=='auto'&&pages.some(p=>p.calibration&&p.calibration.template_id!==templateId))throw Error(file.name+' 的原稿為 '+(pages[0].calibration.template_id==='composition_400'?'400':'600')+' 格，請改選正確格數後上傳。');
      for(const page of pages){const d={...page,name:page.source.filename+` · 第 ${page.source.page}/${page.source.total_pages} 頁`,templateId,uploadTemplate:templateId,titleColumn:0,templateChosen:false,batchId:id,essayOptions:{...essayOptions}};if(page.calibration){const image=await loadImage(page.preview),cal=page.calibration;d.hasCalibration=true;d.corners=cal.corners_normalized.map(([x,y])=>[x*image.naturalWidth,y*image.naturalHeight]);d.titleColumn=cal.title_column;d.metadata={title:cal.title,seat_number:'',title_source:'sample'};}docs.push(d);added.push(d);}
    }catch(e){errors.push(e.message);}
  }
  setBusy(false);
  $('files').value = '';
  if (!added.length) {
    showRecognitionProgress(null);
    tabs();
    OCRHome.showPicker();
    $('upload-error').textContent = errors.join('；') || '未選擇檔案';
    return false;
  }
  await activate(docs.indexOf(added[0]));
  await runBatch(added,templateId);
  if (errors.length) status('未載入：' + errors.join('；'), true);
  return true;
}
async function readDocumentPages(file){
  const form=new FormData();form.append('file',file);
  const response=await OCRJob.request('/api/pages',{method:'POST',body:form});const data=await response.json();
  if(!response.ok)throw Error(data.detail||'拆頁失敗');
  const pages=documentPageFiles(data);
  OriginalFile.bind(file,pages);
  return pages;
}
function documentPageFiles(data){
  return data.pages.map(p => {
    const prefix = 'data:image/jpeg;base64,';
    if (!p.image.startsWith(prefix)) throw Error('拆頁影像格式錯誤。');
    const bytes = Uint8Array.from(atob(p.image.slice(prefix.length)), ch => ch.charCodeAt(0));
    return {
      file: new File([bytes], `page-${p.page}.jpg`, {type:'image/jpeg'}),
      preview: p.image, calibration: p.calibration,
      source: {filename:data.filename, page:p.page, total_pages:p.total_pages}
    };
  });
}
async function loadMultipageSample(sampleId){
  if(busy)return;
  const existing=docs.filter(d=>d.sampleGroup===sampleId);
  if(existing.length){
    await activate(docs.indexOf(existing[0]));
    const pending=existing.filter(d=>!d.result?.ocr_completed);
    chooseUploadTemplate(existing[0].templateId);if(pending.length)await runBatch(pending,existing[0].templateId);
    else status('已切換至 '+existing[0].name+'，保留各篇核對內容。');setBusy(false);
    return;
  }
  setBusy(true);status('正在載入多頁作文並拆頁……');showRecognitionProgress({status:'running',stage:'loading'},null);
  try{
    const manifest=await sampleManifest();const sample=manifest.find(s=>s.id===sampleId);
    if (!sample) throw Error('這份範例目前無法使用，請重新選擇。');
    const response=await fetch(sample.url);if(!response.ok)throw Error('多頁範本無法載入');
    const file=new File([await response.blob()],sample.filename,{type:sample.mime_type});const pages=await readDocumentPages(file);
    if(pages.length!==sample.page_count)throw Error('多頁範本頁數不符');
    const id=++batchId,added=[],fixtureHash=await fileSHA256(file);
    for(const page of pages){
      const calibration=sample.pages?.find(p=>p.page===page.source.page);
      let corners;
      if(calibration?.corners_normalized){const image=await loadImage(page.preview);corners=calibration.corners_normalized.map(([x,y])=>[x*image.naturalWidth,y*image.naturalHeight]);}
      added.push({...page,name:`${sample.short_name} · 第 ${page.source.page}/${page.source.total_pages} 頁`,templateId:sample.template_id,titleColumn:calibration?.title_column??sample.title_column,metadata:{title:calibration?.title||'',seat_number:'',title_source:'sample'},corners,sample:{...sample,checks:[],uncertain:[]},fixtureHash,templateChosen:false,batchId:id,sampleGroup:sample.id,hasCalibration:!!corners});
    }
    docs.push(...added);chooseUploadTemplate(sample.template_id);setBusy(false);await activate(docs.indexOf(added[0]));await runBatch(added,sample.template_id);
  }catch(e){showRecognitionProgress({status:'failed',error:e.message},null);status(e.message,true);}finally{setBusy(false);}
}
$('sample-multipage').onclick=()=>loadMultipageSample('multipage-600');
$('sample-multipage-400').onclick=()=>loadMultipageSample('multipage-400');
function download(name,contents,type){const url=URL.createObjectURL(new Blob([contents],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function filename(ext){const d=current();return (d.source?d.source.filename.slice(0,150)+`_第${String(d.source.page).padStart(3,'0')}頁`:d.name.replace(/\.[^.]+$/,''))+'_核對.'+ext;}
function textContent(doc=current()){const result=doc.result,t=result.template;const lines=[];for(let c=t.columns-1;c>=0;c--){const line=result.cells.filter(x=>x.column===c).sort((a,b)=>a.row-b.row).map(x=>x.excluded?'':x.text||'　').join('');lines.push(line);}let para='',out=[];for(const line of lines){if(!line.trim()){if(para){out.push(para);para='';}continue;}if(line.startsWith('　')&&para){out.push(para);para='';}para+=line.replace(/　+$/,'');}if(para)out.push(para);return out.join('\n\n');}
$('txt').onclick=()=>download(filename('txt'),textContent(),'text/plain;charset=utf-8');
$('json').onclick = async () => {
  const doc = current();
  try {if(doc.savedExample)await Lesson.hydrate(doc);}
  catch {status('無法取得原稿影像，請重新儲存。',true);return;}
  if(doc!==current())return;
  const record = EssayBook.pageRecord(doc);
  download(filename('json'), JSON.stringify(record, null, 2), 'application/json');
};
$('html').onclick=()=>{
  const d=current(),t=d.result.template;
  const ink = Notebook.annotatedPage(d);
  if (ink) {
    const html = '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHTML(d.name)+'</title><style>body{margin:0}svg{width:100%;height:98vh}@page{size:A4 landscape;margin:10mm}@media print{svg{height:186mm}}</style>'+ink+'</html>';
    download(filename('html'),html,'text/html;charset=utf-8');
    return;
  }
  const cells=d.result.cells.map(c=>`<div class="cell" style="grid-column:${c.column+1};grid-row:${c.row+1}${OCRPrint.groupStyle(state(c).text,"32px")}" title="右起第 ${t.columns-c.column} 欄，第 ${c.row+1} 格">${glyphHTML(c)}</div>`).join('');const page=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(d.name)}</title><style>body{font-family:serif;margin:20px}.scroll{overflow-x:auto;direction:rtl}.grid{display:grid;direction:ltr;grid-template-columns:repeat(${t.columns},32px);grid-template-rows:repeat(${t.rows},32px);width:max-content;border-top:1px solid #888;border-left:1px solid #888}.cell{width:32px;height:32px;border-right:1px solid #888;border-bottom:1px solid #888;display:flex;justify-content:center;align-items:center;font-size:23px}.cell span:only-child{writing-mode:vertical-rl;text-orientation:upright}.cell .quote-glyph{writing-mode:horizontal-tb;text-orientation:mixed;font-feature-settings:"vert" 0,"vrt2" 0}.red{color:#c01818}.missing{font-size:17px}@page{size:A4 landscape;margin:10mm}@media print{.scroll{overflow:visible;direction:ltr}}</style><h1>${escapeHTML(metadata(d).title||d.name)}</h1>${metadata(d).seat_number?'<p>座號：'+escapeHTML(metadata(d).seat_number)+'</p>':''}${d.source?'<p>'+escapeHTML(OCRReview.sourceLabel(d.source))+'</p>':''}<p>由上而下、由右往左。比較來源：${$('comparison').value==='initial'?'初次 OCR':'目前回填'}。紅字表示 手動或 AI 修改、辨識差異或待確認，不代表一定有錯。</p><div class="scroll"><div class="grid">${cells}</div></div></html>`;download(filename('html'),page,'text/html;charset=utf-8');};
async function refreshReview(data){
  if(!data.ocr_completed||data.recognition_source!=='paddleocr'||data.review_policy==='minimal_evidence_v3'||!data.columns?.length)return '';
  const keys=['cell_id','column','row','raw_text','confidence','blank','excluded','role','needs_review','review_reason'];
  const cells=data.cells.map(c=>Object.fromEntries(keys.filter(k=>k in c).map(k=>[k,c[k]])));
  const review=await OCRJob.readJSON(await OCRJob.request('/api/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({template_id:data.template.id,cells,columns:data.columns})}));
  const byId=new Map(review.cells.map(c=>[c.cell_id,c]));
  for(const cell of data.cells){delete cell.column_candidate;Object.assign(cell,byId.get(cell.cell_id));}
  data.columns=review.columns;data.review_policy=review.review_policy;
  return ' 已依逐格差異重新標記疑點。';
}
function readOptions(data) {
  const options = data.essay_options || data.essay_markup || data.essay_revision;
  if (!options) return;
  const {level = '', genre = 'narrative', instructions = '', title = ''} = options;
  if (!['', ...Object.keys(Grades.labels)].includes(level) ||
      !['narrative', 'descriptive', 'argumentative', 'other'].includes(genre) ||
      typeof title !== 'string' || title.length > 120 ||
      typeof instructions !== 'string' || instructions.length > 600) {
    throw Error('紀錄的題意、學段或批改要求格式不符。');
  }
  return {level, genre, instructions, title};
}

$('import').onchange = async event => {
  const file = event.target.files[0];
  if (busy || !file) return;
  event.target.value = '';
  return loadRecord(file);
};

async function recordDocument(data,file) {
    validateRecord(data,!file && !!startupData?.catalog);
    const essayOptions = readOptions(data);
    if (data.essay_markup) data.essay_markup = AdvicePolicy.interpret(data.essay_markup);
    let notice = '';
    try { notice = await refreshReview(data); }
    catch (error) { notice = '疑點評估未更新：' + error.message; }
    const doc = {
      name: typeof data.name === 'string' && data.name || file?.name || '校對紀錄',
      templateId: data.template.id, essayOptions,
      titleColumn: data.template.excluded_columns?.length ? data.template.columns - data.template.excluded_columns[0] : 0,
      result: data, source: data.source, imported: true, savedExample: file ? false : data.id, confirmed: true,
      proofCell: data.cells.some(c => c.cell_id === data.selected_cell) ? data.selected_cell : null
    };
    return {doc,notice};
}

async function loadRecord(file, exampleId, present = OCRHome.showResults) {
  if (busy) return;
  setBusy(true);
  try {
    let notice = '';
    const existing = !file && docs.find(doc=>doc.savedExample===exampleId);
    if (existing) {
      await activate(docs.indexOf(existing),true);
    } else {
      if (file && file.size > EssayBook.limit) throw Error('紀錄不可超過 256 MB');
      if (!file) await window.Lesson.ready;
      const archive = file ? EssayBook.parse(JSON.parse(await file.text())) : window.Lesson.copyBook(exampleId);
      const {pages,index,versions} = archive;
      if (file && window.Lesson) await Lesson.ready;
      const loaded = await Promise.all(pages.map(data=>recordDocument(data,file)));
      const main=loaded.map(item=>item.doc);
      const books=[main];
      for (const {pages:versionPages} of versions) {
        const version=await Promise.all(versionPages.map(data=>recordDocument(data,file)));
        books.push(version.map(item=>item.doc));
      }
      if (file || books.length>1) for (const book of books) EssayBook.bind(book);
      if (books.length>1) for (const doc of books.flat()) doc.modelVersions=books;
      if (!file && archive.levels) {
        const editions=[archive,...versions];
        books.forEach((book,i)=>Grades.attach(book,editions[i].levels));
      }
      notice = loaded[index].notice;
      const start = docs.length;
      const incoming=books.flat();
      docs.push(...incoming);
      try { await activate(start+index,true); }
      catch (error) { docs.splice(start,incoming.length); tabs(); throw error; }
    }
    await present();
    status(notice, !!notice);
  } catch (error) {
    const message = error instanceof SyntaxError ? '不是有效的核對紀錄。請選擇先前儲存的 JSON 檔。' : error.message;
    if ($('results').hidden) $('upload-error').textContent = message;
    else status(message, true);
  } finally {
    setBusy(false);
  }
}
function validateRecord(data,deferred=false){const t=templates.find(t=>t.id===data.template?.id);if(data.schema_version!==2||!t||data.cells?.length!==t.columns*t.rows)throw new Error('核對紀錄格式或格數不符');if(data.template.columns!==t.columns||data.template.rows!==t.rows||data.template.width!==t.width||data.template.height!==t.height)throw new Error('模板尺寸不符');const ids=new Set();for(const c of data.cells){if(!Number.isInteger(c.column)||c.column<0||c.column>=t.columns||!Number.isInteger(c.row)||c.row<0||c.row>=t.rows||c.cell_id!==`c${String(c.column).padStart(2,'0')}_r${String(c.row).padStart(2,'0')}`||ids.has(c.cell_id)||typeof c.text!=='string'||(c.manual_edited!=null&&typeof c.manual_edited!=='boolean')||(c.reference_text!=null&&typeof c.reference_text!=='string')||!Array.isArray(c.bbox)||c.bbox.length!==4||c.bbox.some(v=>!Number.isFinite(v)))throw new Error('格位資料格式不符');ids.add(c.cell_id);}const source=data.source;if(source!=null&&(typeof source!=='object'||Array.isArray(source)||typeof source.filename!=='string'||!source.filename||source.filename.length>200||!Number.isInteger(source.page)||!Number.isInteger(source.total_pages)||source.page<1||source.page>source.total_pages||source.total_pages>50))throw new Error('來源檔名或頁碼格式不符');const info=data.metadata;if(info!=null&&(typeof info!=='object'||Array.isArray(info)||typeof info.title!=='string'||info.title.length>120||typeof info.seat_number!=='string'||info.seat_number.length>8||!['grid','manual','sample'].includes(info.title_source)))throw new Error('標題或座號資料格式不符');for(const c of data.cells){c.role=data.template.excluded_columns?.includes(c.column)?'title':'body';if(c.role==='title')c.excluded=true;}if(deferred && data.original===undefined && data.normalized===undefined)return;if(!/^data:image\/(jpeg|png|webp);base64,/.test(data.original)||!/^data:image\/(jpeg|png|webp);base64,/.test(data.normalized))throw new Error('缺少有效原稿影像');}
const startupData=JSON.parse($('startup-data')?.textContent || 'null');
const templatesReady = (async () => {
  if(startupData)templates=startupData.templates;
  else {
  const response = await OCRJob.request('/api/templates', { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error('稿紙模板無法載入。');
  templates = await response.json();
  }
  const placeholder = new Option('正在判斷格數', '');
  placeholder.disabled = true;
  $('template').replaceChildren(placeholder, ...templates.map(template => new Option(template.name, template.id)));
  return true;
})().catch(error => {
  window.OCRStartup?.fail(error.code === 'local-session-limit' ? error.message : '稿紙模板無法載入。');
  return false;
});

async function sampleManifest(){
  if(startupData)return [];
  const response=await OCRJob.request('/api/samples',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error('範例清單無法載入');
  const samples=await response.json();
  if (!Array.isArray(samples)) throw Error('範例清單格式不符');
  for(const [id,buttonId] of [['mid-autumn','sample-autumn'],['alishan','sample-alishan'],['multipage-600','sample-multipage'],['multipage-400','sample-multipage-400']]){
    const sample=samples.find(s=>s.id===id);
    const button=$(buttonId);
    button.hidden=!sample;
    if(!sample)continue;
    $('library').hidden=$('select-work').hidden||!$('essay-upload').hidden;
    button.querySelector('strong').textContent=sample.short_name;
    button.querySelector('small').textContent=(sample.template_id==='composition_600'?'600':'400')+' 格 · '+(sample.kind==='multipage'?sample.page_count+' 頁 · '+(sample.custom?'逐頁 OCR':'對話 AI 固定結果'):'單篇原稿');
    button.querySelector('.sample-type').textContent=sample.filename.split('.').pop().toUpperCase();
  }
  $('samples-status').hidden = true;
  return samples;
}
sampleManifest().catch(error => {
  if (error.code === 'local-session-limit') return;
  const notice = $('samples-status');
  notice.textContent = '無法更新其他範例。請重新載入頁面再試。';
  notice.hidden = false;
});
async function loadSample(id) {
  if(busy)return;
  const existing=docs.findIndex(d=>d.sample?.id===id);
  if(existing>=0) {
    chooseUploadTemplate(docs[existing].templateId);await activate(existing);
    if(current().result){status('已切換至 '+current().name+'，保留目前核對內容。');return;}
    await analyze(current().sample.custom,current(),!!current().sample.custom);
    if(!current().result)return;
    current().confirmed=true;$('confirmed').checked=true;if(!current().sample.custom)await $('chat-test').onclick();return;
  }
  setBusy(true);status('正在載入內建原稿……');
  try {
    const manifest=await sampleManifest();
    const sample=manifest.find(s=>s.id===id);
    if (!sample) throw Error('這份範例目前無法使用，請重新選擇。');
    chooseUploadTemplate(sample.template_id);
    const response=await fetch(sample.url);if(!response.ok)throw Error('測試原圖無法載入');
    const blob=await response.blob();const file=new File([blob],sample.filename,{type:sample.mime_type});
    const preview=URL.createObjectURL(blob);const image=await loadImage(preview);
    const corners=sample.corners_normalized?.map(([x,y])=>[x*image.naturalWidth,y*image.naturalHeight]);
    docs.push({name:sample.name,file,preview,templateId:sample.template_id,titleColumn:sample.title_column,corners,sample,fixtureHash:await fileSHA256(file),confirmed:!!sample.custom,metadata:{title:sample.title||'',seat_number:'',title_source:sample.title_column?'grid':'sample'}});
    setBusy(false);await activate(docs.length-1);await analyze(!!sample.custom,current(),!!sample.custom);if(!current().result)return;
    current().confirmed=true;$('confirmed').checked=true;if(!sample.custom)await $('chat-test').onclick();
  }catch(e){status(e.message,true);}finally{setBusy(false);}
}
$('sample-autumn').onclick=()=>loadSample('mid-autumn');$('sample-alishan').onclick=()=>loadSample('alishan');
let chatFixtureSource;
async function fileSHA256(file){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');}
async function applyChatFixture(d){
  if(!d?.sample||d.sample.custom||!d.result)throw Error('僅內建原稿可載入固定測試結果');
  chatFixtureSource??=await OCRJob.readJSON(await fetch('/static/samples/chat-results.json',{cache:'no-store'}));
  const source=chatFixtureSource;
  d.fixtureHash??=await fileSHA256(d.file);
  if(source.asset_sha256[d.sample.id]!==d.fixtureHash)throw Error('範本內容已變更，無法套用舊對話結果；請重新辨識');
  OCRFixtures.apply(d.result,OCRFixtures.entry(source,d.sample.id,d.source?.page||1),d.sample,source.source);
  d.progressRecord={status:'completed',kind:'fixture',result:{ocr_completed:true}};tabs();
  if(current()===d){render();showRecognitionProgress(d.progressRecord,d);}
}
$('chat-test').onclick=async()=>{const d=current();if(!d?.sample||d.sample.custom||!d.result||busy)return;setBusy(true);try{await applyChatFixture(d);status('已載入此頁對話 AI 固定結果，非即時 AI 呼叫；人工修改與已確認格保留。仍需對照原稿核對。');}catch(e){status(e.message,true);}finally{setBusy(false);}};
