/* Grid positions stay fixed; reference text is never inferred from confidence. */
const $ = id => document.getElementById(id);
const docs = []; let active = -1, templates = [], selected = null, picking = false, picked = [], busy = false;
let batchRunning=false, stopBatch=false, batchId=0;
let originalImage = null, normalizedImage = null;
const current = () => docs[active];
function metadata(d=current()){if(!d)return {title:'',seat_number:'',title_source:'manual'};d.metadata??={title:'',seat_number:'',title_source:'manual',...d.result?.metadata};if(d.result)d.result.metadata=d.metadata;return d.metadata;}
function titleCells(d=current()){return d?.result?.cells.filter(c=>c.role==='title').sort((a,b)=>b.column-a.column||a.row-b.row)||[];}
function syncMetadata(){const d=current(),info=metadata(d),cells=titleCells(d);if(cells.length){info.title=cells.map(c=>c.text).join('').trim();info.title_source='grid';}else if(info.title_source==='grid'){info.title_source='manual';}$('composition-title').value=info.title;$('composition-title').readOnly=!!cells.length;$('seat-number').value=info.seat_number;$('title-help').textContent=cells.length?'標題與正文分開辨識；可點標題格位修正，不計入正文。':'稿紙外標題可在此輸入；內建範例已帶入標題。';}
const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function status(text, error=false) { $('status').textContent=text; $('status').className=error?'error':''; }
let countdownTimer=null;
function showRecognitionProgress(record,d=current()) {
  clearInterval(countdownTimer);countdownTimer=null;
  if(record){
    const updatedAt=performance.now();
    const update=()=>{const eta=$('progress-eta');eta.textContent='預估剩餘時間：'+OCRJob.countdown(record,(performance.now()-updatedAt)/1000);eta.dataset.active=String(record.status==='running'&&!record.connectionLost);};
    update();if(record.status==='running'&&!record.connectionLost)countdownTimer=setInterval(update,1000);
  }
  const panel=$('recognition-progress');panel.hidden=!record;if(!record)return;
  const percent=OCRJob.percent(record),finished=record.status==='completed'&&record.result?.ocr_completed;
  panel.dataset.state=record.status;
  $('progress-label').textContent=d?.source?`第 ${d.source.page}／${d.source.total_pages} 頁辨識進度`:'本篇辨識進度';
  if(percent!==null)$('ocr-progress').value=percent;else if(['failed','interrupted'].includes(record.status))$('ocr-progress').value=0;else $('ocr-progress').removeAttribute('value');
  $('progress-percent').textContent=record.status==='failed'?'辨識失敗':record.status==='interrupted'?'連線中斷':percent===null?'準備中':`${percent}%`;
  const stage={loading:'正在載入並拆頁',locating:'AI 正在判斷格數與正文範圍',relocating:'AI 正在重新核對四角與格線',queued:'排隊等待辨識',preparing:'準備影像與模型',vision:'AI 正在閱讀原圖、完整正文與原格位置',ai:'AI 正在依整句上下文校正',columns:`整欄核對 ${record.completed}／${record.total} 欄`,cells:`逐格辨識 ${record.completed}／${record.total} 格`}[record.stage]||'處理中';
  const detail=finished?'辨識完成，文字已回填。':record.status==='failed'?record.error:record.status==='interrupted'?'連線中斷，伺服器工作可能仍在執行；按重新辨識可嘗試取得結果。':stage+(record.elapsed_seconds!=null?` · 已等候 ${Math.round(record.elapsed_seconds)} 秒`:'');
  $('progress-detail').textContent=(d?.source?d.source.filename+' · ':'')+detail;
}
function setBusy(value) { busy=value||batchRunning; for(const id of ['locate','corners','template','title-column','composition-title','seat-number','files','import','comparison','suspects','sample-autumn','sample-alishan','sample-multipage','sample-multipage-400','chat-test','confirmed','txt','json','html','next']) $(id).disabled=busy; document.querySelectorAll('[name="upload-template"]').forEach(r=>r.disabled=busy);$('files').disabled=busy||!uploadTemplate(); $('print').disabled=busy||!current()?.result?.ocr_completed; $('sentence-ai').disabled=busy||!current()?.result?.ocr_completed; $('ocr').disabled=busy||!current()?.file||current()?.templateChosen===false||!$('confirmed').checked;for(const id of ['txt','json','html'])$(id).disabled=busy||!current()?.result;$('next').disabled=busy||!current()?.result?.ocr_completed;document.querySelectorAll('#documents button').forEach(b=>b.disabled=busy); setPunctuationEnabled(); updateVerificationState(); window.OCRHome?.setBusy(busy); }
function uploadTemplate(){return document.querySelector('[name="upload-template"]:checked')?.value||'';}
async function sentenceAI(d=current()){
  const result=d?.result;if(!result?.ocr_completed)return;
  $('sentence-ai').disabled=true;$('ai-status').textContent='AI 正在依整句上下文修正……';
  try{
    const answer=await OCRJob.readJSON(await fetch('/api/sentence-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({template_id:result.template.id,cells:result.cells}),signal:AbortSignal.timeout(200000)}));
    OCRReview.applyAI(result,answer);
    if(current()===d)render();
  }catch(error){result.ai_correction={status:'failed',message:'AI 整句修正未完成：'+error.message+'。目前 OCR 與修改已保留。'};if(current()===d)render();}
}
$('sentence-ai').onclick=async()=>{if(busy)return;const d=current();setBusy(true);try{await sentenceAI(d);}finally{setBusy(false);render();}};
function chooseUploadTemplate(id){document.querySelectorAll('[name="upload-template"]').forEach(r=>r.checked=r.value===id);}
document.querySelectorAll('[name="upload-template"]').forEach(r=>r.onchange=()=>setBusy(false));
function tabs() {
  $('documents').replaceChildren(...docs.map((doc,i)=>{const b=document.createElement('button'); b.textContent=doc.name+(doc.processing?' · 辨識中':doc.ocrError?' · 失敗':doc.result?.ocr_completed?' · 已辨識':' · 待辨識');b.disabled=busy; b.setAttribute('aria-current',String(i===active)); b.onclick=()=>activate(i); return b;}));
}
async function activate(i, internal=false) {
  if(busy&&!internal) return; active=i; selected=null; picking=false; picked=[]; tabs(); $('workspace').hidden=false; $('empty').hidden=true;
  const d=current(); $('template').value=d.templateChosen===false?'':d.templateId; $('title-column').value=d.titleColumn; $('title-column').max=templates.find(t=>t.id===d.templateId)?.columns||24;
  if(!batchRunning)showRecognitionProgress(d.progressRecord,d);
  $('confirmed').checked=d.confirmed||false; $('comparison').value=d.comparison||'current';
  originalImage=await loadImage(d.result?.original||d.preview); normalizedImage=d.result?await loadImage(d.result.normalized):null;
  if(current()!==d) return; $('document-source').textContent=OCRReview.sourceLabel(d.source);drawOriginal(); render(); setBusy(false);
}
function loadImage(src) { return new Promise((resolve,reject)=>{const img=new Image(); img.onload=()=>resolve(img); img.onerror=()=>reject(new Error('影像無法載入')); img.src=src;}); }
function drawOriginal() {
  if(!originalImage) return; const canvas=$('original'); canvas.width=originalImage.naturalWidth; canvas.height=originalImage.naturalHeight;
  const ctx=canvas.getContext('2d'); ctx.drawImage(originalImage,0,0);
  const points=picking?picked:current().result?.corners;
  if(points?.length) { ctx.strokeStyle='#245d46'; ctx.fillStyle='#245d46'; ctx.lineWidth=Math.max(2,canvas.width/500); ctx.beginPath(); points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y)); if(points.length===4)ctx.closePath(); ctx.stroke(); for(const [x,y] of points){ctx.beginPath();ctx.arc(x,y,Math.max(4,canvas.width/200),0,Math.PI*2);ctx.fill();} }
  $('corner-help').textContent=picking?`依序點選左上、右上、右下、左下（已選 ${picked.length}/4）。排除評語、姓名及分數。`:'確認外框只包含作文網格；標題若占網格，使用排除標題欄。';
}
async function analyze(runOCR=false,d=current(),automatic=false) {
  if(!d?.file) { status('載入的核對紀錄可直接編輯；重新辨識需加入原始圖片。',true); return; }
  const confirmed=d===current()?$('confirmed').checked:d.confirmed;
  d.processing=runOCR;setBusy(true);tabs();status(runOCR?'正在定位並建立辨識工作……':'正在定位正文格位……');
  if(runOCR){d.progressRecord={status:'running',stage:'locating'};showRecognitionProgress(d.progressRecord,d);}else{delete d.progressRecord;showRecognitionProgress(null);}
  try {
    const form=new FormData(); form.append('file',d.file); form.append('template_id',d.templateId); form.append('title_column',String(d.titleColumn)); form.append('run_ocr',String(runOCR));form.append('confirmed',String(confirmed));
    form.append('automatic',String(automatic));
    form.append('vision_first','true');
    if(d.corners)form.append('corners',JSON.stringify(d.corners));
    let data;
    if(runOCR){
      if(!d.jobId){
        const started=await OCRJob.readJSON(await fetch('/api/ocr-jobs',{method:'POST',body:form}));d.jobId=started.job_id;
        if(started.initial){metadata(d);d.result=started.initial;d.result.metadata=d.metadata;if(d.source)d.result.source=d.source;
          if(started.initial.ai_location){d.corners=started.initial.corners;d.titleColumn=started.initial.ai_location.title_column;if(current()===d)$('title-column').value=d.titleColumn;}
          if(current()===d){originalImage=await loadImage(d.result.original);normalizedImage=await loadImage(d.result.normalized);drawOriginal();render();}}
      }
      data=await OCRJob.wait(d.jobId,{progress:record=>{d.progressRecord={...record,result:record.result?{ocr_completed:record.result.ocr_completed}:undefined};showRecognitionProgress(d.progressRecord,d);const message=$('progress-label').textContent+'：'+$('progress-detail').textContent+(current()!==d?'。目前保留上一頁已完成結果。':'');status(message);$('grid-progress').textContent=message;},reconnecting:n=>{showRecognitionProgress({...d.progressRecord,connectionLost:true},d);status(`連線暫時中斷，正在重試 ${n}／3；伺服器仍在辨識。`);$('progress-detail').textContent=`連線暫時中斷，正在重試 ${n}／3；已完成的進度保留。`;}});
      d.jobId=null;
    }else data=await OCRJob.readJSON(await fetch('/api/analyze',{method:'POST',body:form}));
    if(data.automatic_review){d.templateId=data.template.id;d.corners=data.corners;d.titleColumn=data.ai_location.title_column;d.confirmed=true;if(current()===d){$('template').value=d.templateId;$('title-column').value=d.titleColumn;$('title-column').max=data.template.columns;$('confirmed').checked=true;}}
    metadata(d);d.result=data;data.metadata=d.metadata;if(d.source)data.source=d.source;d.ocrError=null;d.confirmed=data.automatic_review||confirmed;selected=null;
    if(runOCR&&d.sample){for(const check of d.sample.checks||[]){const cell=data.cells.find(c=>c.column===data.template.columns-check.column_from_right&&c.row===check.row-1);if(cell)cell.reference_text=check.reference_text;}for(const mark of d.sample.uncertain||[]){const cell=data.cells.find(c=>c.column===data.template.columns-mark.column_from_right&&c.row===mark.row-1);if(cell){cell.needs_review=true;cell.review_reason='原稿設計形狀符號筆形不清，需人工確認';}}}
    if(runOCR){if(current()===d)render();if(!data.automatic_review&&!['vision_ai','vision_context_ai'].includes(data.recognition_source)){status('本地 OCR 已完成，AI 正在依整句上下文修正……');d.progressRecord={status:'running',stage:'ai',overall_completed:99,overall_total:100};showRecognitionProgress(d.progressRecord,d);await sentenceAI(d);}d.progressRecord={status:'completed',result:{ocr_completed:true}};showRecognitionProgress(d.progressRecord,d);}
    if(current()===d){originalImage=await loadImage(data.original); normalizedImage=await loadImage(data.normalized); drawOriginal(); render();}
    const nonempty=data.cells.some(c=>!c.excluded&&c.text.trim());
    tabs();status(runOCR?(nonempty?`辨識完成（${data.timing?.total_seconds??'—'} 秒）。請逐格對照原稿，紅字包含待確認項目。`:'辨識完成但未取得正文文字。請檢查格數、正文四角，或重新辨識。'):data.notice);return true;
  } catch(e){if(e.jobFailed||e.httpStatus===404)d.jobId=null;if(e.httpStatus===422){d.confirmed=false;if(current()===d)$('confirmed').checked=false;}if(runOCR){d.progressRecord={...d.progressRecord,status:d.jobId&&!e.jobFailed?'interrupted':'failed',error:e.message};showRecognitionProgress(d.progressRecord,d);}d.ocrError=e.message;tabs();status(e.message,true);$('grid-progress').textContent=e.message;return false;} finally{d.processing=false;setBusy(false);tabs();}
}
function state(cell) {
  return OCRReview.display(cell,current()?.result?.ocr_completed,$('suspects').checked,$('comparison').value);
}
function glyphHTML(cell) {
  const s=state(cell); let value=Array.from(s.text).map((ch,i)=>{const classes=[s.flags[i]?'red':'','「」『』'.includes(ch)?'quote-glyph':''].filter(Boolean).join(' ');return `<span${classes?' class="'+classes+'"':''}>${escapeHTML(ch)}</span>`;}).join('');
  if(s.missing)value+='<span class="red missing">□</span>';
  return value;
}
function render() {
  const d=current(), result=d?.result; $('grid').replaceChildren(); $('paragraphs').replaceChildren();
  $('sentence-ai').disabled=busy||!result?.ocr_completed;
  $('ai-status').textContent=result?.recognition_source==='codex_chat_fixture'?result.source_notice:[result?.vision_recognition?.message,result?.ai_correction?.message].filter(Boolean).join(' ')||'先由影像 AI 閱讀原稿，再依整句上下文校正與回填；僅修改字與疑點標紅。';
  $('grid').hidden=!result;$('grid-progress').textContent=result?.ocr_completed?'':d?.ocrError|| (d?.processing?'正在辨識，文字尚未回填；請等待進度完成。':'這篇尚未辨識，請等待批次處理或按「重新辨識」。');
  syncMetadata();
  const usage=OCRReview.tokenUsage(result);$('token-usage').textContent='Token：'+usage.count;$('token-usage').setAttribute('aria-label','本篇紀錄累計 API token 用量：'+usage.count);$('token-source').textContent=usage.detail;
  $('chat-test').hidden=!d?.sample||d.sample.custom; $('chat-test').disabled=!result||busy;
  $('statistics').textContent='';
  if(result) {
    const t=result.template; $('grid').style.setProperty('--cols',t.columns);$('grid').style.setProperty('--rows',t.rows);
    for(const cell of result.cells) { const b=document.createElement('button');const verified=(!cell.excluded||cell.role==='title')&&typeof cell.reference_text==='string';b.className='cell'+(cell.cell_id===selected?' selected':'');b.dataset.cellId=cell.cell_id;b.style.gridColumn=cell.column+1;b.style.gridRow=cell.row+1;b.innerHTML=glyphHTML(cell)+(verified?'<span class="confirmed-mark" aria-hidden="true">✓</span>':'');const label=`右起第 ${t.columns-cell.column} 欄，第 ${cell.row+1} 格`;b.title=label+(cell.role==='title'?'（標題，不列入正文）':cell.excluded?'（排除區）':'')+(verified?'（原稿已確認）':'（尚未確認）');b.setAttribute('aria-label',label+' '+(cell.text||'空白')+(cell.role==='title'?'（標題）':'')+(verified?'（原稿已確認）':''));b.onclick=()=>selectCell(cell.cell_id);$('grid').append(b); }
    const included=result.cells.filter(c=>!c.excluded); const stats=OCRReview.statistics(included,result.ocr_completed);
    $('statistics').textContent=`來源：${['vision_ai','vision_context_ai'].includes(result.recognition_source)?'原圖上下文 AI → 格位核對 → 整句校正':result.recognition_source==='codex_chat_fixture'?'對話 AI 固定測試結果（非即時呼叫）':result.ocr_completed?'Paddle OCR':'尚未辨識'} · ${t.columns*t.rows} 格 · 不列入正文 ${result.cells.length-included.length} 格 · 正文已確認 ${stats.checked_cells} 格 · 初次辨識差異 ${stats.ocr_error_cells} 格 · 目前差異 ${stats.current_difference_cells} 格 · 待核對 ${included.filter(c=>typeof c.reference_text!=='string'&&c.needs_review).length} 格 · 已核對格正確率 ${stats.checked_cell_accuracy===null?'—':(stats.checked_cell_accuracy*100).toFixed(1)+'%'}（不代表整篇辨識率）`;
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
}
function selectCell(id) {if(busy)return;selected=id;render();}
function showSelected() {
  const cell=current()?.result?.cells.find(c=>c.cell_id===selected); const ctx=$('crop').getContext('2d');ctx.clearRect(0,0,220,180);
  for(const id of ['cell-text','reference','verify','unverify','exclude'])$(id).disabled=!cell||busy;
  setPunctuationEnabled();
  if(!cell){$('selected-label').textContent='選取一格，對照原稿。';$('evidence').textContent='';$('cell-text').value='';$('reference').value='';updateVerificationState();return;}
  const t=current().result.template; $('selected-label').textContent=`右起第 ${t.columns-cell.column} 欄，第 ${cell.row+1} 格`+(cell.role==='title'?' · 標題':'');
  $('exclude').disabled=busy||cell.role==='title';$('exclude').textContent=cell.role==='title'?'標題欄（不列入正文）':'排除此格／恢復內文';
  if(normalizedImage){const [x0,y0,x1,y1]=cell.bbox;ctx.drawImage(normalizedImage,x0,y0,x1-x0,y1-y0,20,0,180,180);}
  $('cell-text').value=cell.text;$('reference').value=cell.reference_text??cell.text;
  const extra=current().result.columns?.find(c=>c.column===cell.column)?.extra_characters||0;
  $('evidence').textContent=`初次 OCR：${cell.ocr_text||'空白'}；單格：${cell.raw_text||'空白'}；整欄候選：${cell.column_candidate??'未能對齊'}。${cell.review_reason||''}${extra?` 整欄候選多出 ${extra} 字，尚未定位；保留單格文字。`:''}`;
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
  $('review-state').textContent=!cell?'':cell.excluded&&cell.role!=='title'?'此格已排除，不列入正文與統計。':!confirmed?'尚未確認原稿。':draftChanged?'原稿確認文字已修改，尚未套用。':applied?'✓ 已確認並套用。':'✓ 原稿已確認；目前回填有差異，需重新套用。';
  $('review-state').classList.toggle('confirmed-state',!!cell&&(!cell.excluded||cell.role==='title')&&confirmed&&!draftChanged);
}
function setPunctuationEnabled(){const disabled=busy||!selectedCell();$('punctuation-target').disabled=disabled;document.querySelectorAll('#punctuation-buttons button').forEach(button=>button.disabled=disabled);}
const punctuation=[['，','逗號'],['。','句號'],['、','頓號'],['；','分號'],['：','冒號'],['？','問號'],['！','驚嘆號'],['「','前引號'],['」','後引號'],['『','前雙引號'],['』','後雙引號'],['（','左括號'],['）','右括號'],['《','左書名號'],['》','右書名號'],['〈','左篇名號'],['〉','右篇名號'],['…','刪節號（單格）'],['—','破折號（單格）'],['·','間隔號']];
for(const [symbol,name] of punctuation){const button=document.createElement('button');button.type='button';button.textContent=symbol;button.title=name;button.setAttribute('aria-label',name+' '+symbol);button.disabled=true;button.onclick=()=>{const cell=selectedCell();if(!cell||busy)return;const target=$('punctuation-target').value;if(target==='cell-text'){const draft=$('reference').value;if(cell.text!==symbol)cell.manual_edited=true;cell.text=symbol;render();$('reference').value=draft;}else{$('reference').value=symbol;}updateVerificationState();$(target).focus();$(target).select();};$('punctuation-buttons').append(button);}
for(const id of ['cell-text','reference'])$(id).addEventListener('focus',()=>{$('punctuation-target').value=id;});
$('cell-text').oninput=()=>{const cell=selectedCell();if(cell){if(cell.text!==$('cell-text').value)cell.manual_edited=true;cell.text=$('cell-text').value;const cursor=$('cell-text').selectionStart;render();$('cell-text').focus();$('cell-text').setSelectionRange(cursor,cursor);}};
$('reference').oninput=updateVerificationState;
$('verify').onclick=()=>{const cell=selectedCell();if(!cell)return;if(cell.text!==$('reference').value)cell.manual_edited=true;cell.reference_text=$('reference').value;cell.text=cell.reference_text;render();};
$('unverify').onclick=()=>{const cell=selectedCell();if(cell){cell.reference_text=null;render();}};
$('exclude').onclick=()=>{const cell=selectedCell();if(cell){cell.excluded=!cell.excluded;render();}};
$('next').onclick=()=>{const cells=current()?.result?.cells.filter(c=>!c.excluded||c.role==='title').sort((a,b)=>b.column-a.column||a.row-b.row)||[];const start=cells.findIndex(c=>c.cell_id===selected);for(let n=1;n<=cells.length;n++){const c=cells[(start+n)%cells.length];if(state(c).needsReview){selectCell(c.cell_id);document.querySelector(`[data-cell-id="${c.cell_id}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'});return;}}status('目前沒有標示的差異或疑點；其他未確認格仍可逐格核對。');};
$('corners').onclick=()=>{picking=true;picked=[];current().confirmed=false;$('confirmed').checked=false;setBusy(false);drawOriginal();};
$('original').onclick=event=>{if(!picking||busy)return;const rect=$('original').getBoundingClientRect();picked.push([(event.clientX-rect.left)*$('original').width/rect.width,(event.clientY-rect.top)*$('original').height/rect.height]);drawOriginal();if(picked.length===4){current().corners=picked;picking=false;analyze(false);}};
$('locate').onclick=()=>analyze(false);$('ocr').onclick=()=>analyze(true);
$('confirmed').onchange=()=>{current().confirmed=$('confirmed').checked;setBusy(false);};
function resetTemplate(){const d=current();d.result=null;d.jobId=null;delete d.progressRecord;showRecognitionProgress(null);d.confirmed=false;$('confirmed').checked=false;selected=null;render();setBusy(false);status('設定已變更，請重新定位格位。');}
async function runBatch(items,templateId){
  batchRunning=true;stopBatch=false;$('stop-batch').hidden=false;$('stop-batch').disabled=false;setBusy(true);
  const summary=await OCRBatch.run(items,async d=>{
    d.templateId=templateId==='auto'&&d.hasCalibration?d.calibration.template_id:templateId;if(!d.sampleGroup&&!d.hasCalibration)d.titleColumn=templates.find(t=>t.id===templateId)?.excluded_columns.length?1:0;d.templateChosen=true;d.confirmed=true;
    if(!current()?.result?.ocr_completed)await activate(docs.indexOf(d),true);
    const fixed=d.sample&&!d.sample.custom;const ok=await analyze(!fixed,d,true);if(ok&&fixed)await applyChatFixture(d);if(ok)await activate(docs.indexOf(d),true);return ok;
  },(d,n,total)=>{$('batch-progress').textContent=`正在辨識 ${n}/${total}：${d.name}`;},()=>stopBatch);
  batchRunning=false;setBusy(false);$('stop-batch').hidden=true;
  await activate(docs.indexOf(items.find(d=>d.ocrError)||items[0]));
  $('batch-progress').textContent=`本次處理已完成 ${summary.completed} 篇，失敗 ${summary.failed} 篇，尚未處理 ${summary.remaining} 篇。`;
  status(summary.failed?(templateId==='auto'?'部分頁面未完成，原圖已保留；可按重新辨識再執行全自動。':'辨識失敗的頁面已保留，可切換到該頁重新定位或重新辨識。'):summary.remaining?'已停止後續辨識；選取待辨識頁即可繼續。':'本批辨識完成，修改與疑點已標紅。',!!summary.failed);
}
$('stop-batch').onclick=()=>{stopBatch=true;$('stop-batch').disabled=true;$('batch-progress').textContent+='；目前這篇完成後停止。';};
$('template').onchange=async()=>{if(!$('template').value||busy)return;const d=current(),templateId=$('template').value;if(d.templateChosen===false&&d.batchId){const pending=docs.filter(x=>x.batchId===d.batchId&&x.templateChosen===false);await runBatch(pending,templateId);return;}d.templateId=templateId;d.templateChosen=true;const t=templates.find(t=>t.id===d.templateId);$('title-column').value=t.excluded_columns.length?1:0;$('title-column').max=t.columns;d.titleColumn=Number($('title-column').value);if(d.sample&&d.sample.template_id!==d.templateId)d.sample=null;resetTemplate();d.confirmed=true;$('confirmed').checked=true;await analyze(true);};
$('title-column').onchange=()=>{current().titleColumn=Number($('title-column').value);resetTemplate();};
$('comparison').onchange=()=>{current().comparison=$('comparison').value;render();};$('suspects').onchange=render;
$('composition-title').oninput=()=>{const info=metadata();info.title=$('composition-title').value;info.title_source='manual';};
$('seat-number').oninput=()=>{metadata().seat_number=$('seat-number').value;};
function preparePrint(){const d=current();$('print-sheet').innerHTML=d?.result?.ocr_completed?OCRPrint.sheet(d.result,metadata(d),$('suspects').checked):'';}
$('print').onclick=()=>{if(busy||!current()?.result?.ocr_completed)return;preparePrint();window.print();};
window.addEventListener('beforeprint',preparePrint);
async function processFiles(files){
  const templateId=uploadTemplate();if(!templateId){status('請選擇 AI 全自動或稿紙格數。',true);return;}
  if(busy||!files.length)return;window.OCRHome?.showResults();
  const added=[],errors=[],id=++batchId;setBusy(true);showRecognitionProgress({status:'running',stage:'loading'},null);
  for(const file of files){
    try{
      const multipage=/\.(pdf|tiff?)$/i.test(file.name)||['application/pdf','image/tiff','image/x-tiff'].includes(file.type);
      if(file.size>(multipage?50:15)*1024*1024)throw Error(file.name+` 超過 ${multipage?50:15} MB`);
      let pages;
      if(multipage){status('正在拆頁：'+file.name);pages=await readDocumentPages(file);if(added.length+pages.length>50)throw Error('本批最多 50 頁，請分批上傳');}
      else{if(added.length>=50)throw Error('本批最多 50 頁，請分批上傳');const preview=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('圖片無法讀取'));reader.readAsDataURL(file);});await loadImage(preview);pages=[{file,preview,source:{filename:file.name.slice(0,200),page:1,total_pages:1}}];}
      if(templateId!=='auto'&&pages.some(p=>p.calibration&&p.calibration.template_id!==templateId))throw Error(file.name+' 的原稿為 '+(pages[0].calibration.template_id==='composition_400'?'400':'600')+' 格，請改選正確格數後上傳。');
      for(const page of pages){const d={...page,name:page.source.filename+` · 第 ${page.source.page}/${page.source.total_pages} 頁`,templateId:'composition_600',titleColumn:1,templateChosen:false,batchId:id};if(page.calibration){const image=await loadImage(page.preview),cal=page.calibration;d.hasCalibration=true;d.corners=cal.corners_normalized.map(([x,y])=>[x*image.naturalWidth,y*image.naturalHeight]);d.titleColumn=cal.title_column;d.metadata={title:cal.title,seat_number:'',title_source:'sample'};}docs.push(d);added.push(d);}
    }catch(e){errors.push(e.message);}
  }
  setBusy(false);$('files').value='';if(added.length){await activate(docs.indexOf(added[0]));await runBatch(added,templateId);if(errors.length)status('未載入：'+errors.join('；'),true);}else{showRecognitionProgress(null);status(errors.join('；')||'未選擇檔案',!!errors.length);}
}
$('files').onchange=()=>processFiles(Array.from($('files').files));
async function readDocumentPages(file){
  const form=new FormData();form.append('file',file);
  const response=await fetch('/api/pages',{method:'POST',body:form});const data=await response.json();
  if(!response.ok)throw Error(data.detail||'拆頁失敗');
  return Promise.all(data.pages.map(async p=>{const blob=await fetch(p.image).then(r=>r.blob());return {file:new File([blob],`page-${p.page}.jpg`,{type:'image/jpeg'}),preview:p.image,calibration:p.calibration,source:{filename:data.filename,page:p.page,total_pages:p.total_pages}};}));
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
function textContent(){const result=current().result,t=result.template;const lines=[];for(let c=t.columns-1;c>=0;c--){const line=result.cells.filter(x=>x.column===c).sort((a,b)=>a.row-b.row).map(x=>x.excluded?'':x.text||'　').join('');lines.push(line);}let para='',out=[];for(const line of lines){if(!line.trim()){if(para){out.push(para);para='';}continue;}if(line.startsWith('　')&&para){out.push(para);para='';}para+=line.replace(/　+$/,'');}if(para)out.push(para);return out.join('\n\n');}
$('txt').onclick=()=>download(filename('txt'),textContent(),'text/plain;charset=utf-8');
$('json').onclick=()=>download(filename('json'),JSON.stringify({schema_version:2,name:current().name,...current().result,statistics:OCRReview.statistics(current().result.cells.filter(c=>!c.excluded),current().result.ocr_completed)},null,2),'application/json');
$('html').onclick=()=>{const d=current(),t=d.result.template;const cells=d.result.cells.map(c=>`<div class="cell" style="grid-column:${c.column+1};grid-row:${c.row+1}" title="右起第 ${t.columns-c.column} 欄，第 ${c.row+1} 格">${glyphHTML(c)}</div>`).join('');const page=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(d.name)}</title><style>body{font-family:serif;margin:20px}.scroll{overflow-x:auto}.grid{display:grid;grid-template-columns:repeat(${t.columns},32px);grid-template-rows:repeat(${t.rows},32px);width:max-content;border-top:1px solid #888;border-left:1px solid #888}.cell{width:32px;height:32px;border-right:1px solid #888;border-bottom:1px solid #888;display:flex;justify-content:center;align-items:center;font-size:23px}.cell span{writing-mode:vertical-rl;text-orientation:upright}.cell .quote-glyph{writing-mode:horizontal-tb;text-orientation:mixed;font-feature-settings:"vert" 0,"vrt2" 0}.red{color:#c01818}.missing{font-size:17px}@page{size:A4 landscape;margin:10mm}</style><h1>${escapeHTML(metadata(d).title||d.name)}</h1>${metadata(d).seat_number?'<p>座號：'+escapeHTML(metadata(d).seat_number)+'</p>':''}${d.source?'<p>'+escapeHTML(OCRReview.sourceLabel(d.source))+'</p>':''}<p>由上而下、由右往左。比較來源：${$('comparison').value==='initial'?'初次 OCR':'目前回填'}。紅字表示 手動或 AI 修改、辨識差異或待確認，不代表一定有錯。</p><div class="scroll"><div class="grid">${cells}</div></div></html>`;download(filename('html'),page,'text/html;charset=utf-8');};
async function refreshReview(data){
  if(!data.ocr_completed||data.recognition_source!=='paddleocr'||data.review_policy==='minimal_evidence_v3'||!data.columns?.length)return '';
  const keys=['cell_id','column','row','raw_text','confidence','blank','excluded','role','needs_review','review_reason'];
  const cells=data.cells.map(c=>Object.fromEntries(keys.filter(k=>k in c).map(k=>[k,c[k]])));
  const review=await OCRJob.readJSON(await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({template_id:data.template.id,cells,columns:data.columns})}));
  const byId=new Map(review.cells.map(c=>[c.cell_id,c]));
  for(const cell of data.cells){delete cell.column_candidate;Object.assign(cell,byId.get(cell.cell_id));}
  data.columns=review.columns;data.review_policy=review.review_policy;
  return ' 已依逐格差異重新標記疑點。';
}
$('import').onchange=async()=>{try{const file=$('import').files[0];if(!file)return;if(file.size>40*1024*1024)throw new Error('紀錄不可超過 40 MB');const data=JSON.parse(await file.text());validateRecord(data);let notice='',reviewFailed=false;try{notice=await refreshReview(data);}catch(e){notice=' 疑點評估未更新：'+e.message;reviewFailed=true;}docs.push({name:data.name||file.name,templateId:data.template.id,titleColumn:data.template.excluded_columns?.length?data.template.columns-data.template.excluded_columns[0]:0,result:data,source:data.source,confirmed:true});await activate(docs.length-1);status('核對紀錄已載入，原始 OCR 與確認值均已保留。'+notice,reviewFailed);}catch(e){status(e.message,true);}};
function validateRecord(data){const t=templates.find(t=>t.id===data.template?.id);if(data.schema_version!==2||!t||data.cells?.length!==t.columns*t.rows)throw new Error('核對紀錄格式或格數不符');if(data.template.columns!==t.columns||data.template.rows!==t.rows||data.template.width!==t.width||data.template.height!==t.height)throw new Error('模板尺寸不符');const ids=new Set();for(const c of data.cells){if(!Number.isInteger(c.column)||c.column<0||c.column>=t.columns||!Number.isInteger(c.row)||c.row<0||c.row>=t.rows||c.cell_id!==`c${String(c.column).padStart(2,'0')}_r${String(c.row).padStart(2,'0')}`||ids.has(c.cell_id)||typeof c.text!=='string'||(c.manual_edited!=null&&typeof c.manual_edited!=='boolean')||(c.reference_text!=null&&typeof c.reference_text!=='string')||!Array.isArray(c.bbox)||c.bbox.length!==4||c.bbox.some(v=>!Number.isFinite(v)))throw new Error('格位資料格式不符');ids.add(c.cell_id);}const source=data.source;if(source!=null&&(typeof source!=='object'||Array.isArray(source)||typeof source.filename!=='string'||!source.filename||source.filename.length>200||!Number.isInteger(source.page)||!Number.isInteger(source.total_pages)||source.page<1||source.page>source.total_pages||source.total_pages>50))throw new Error('來源檔名或頁碼格式不符');const info=data.metadata;if(info!=null&&(typeof info!=='object'||Array.isArray(info)||typeof info.title!=='string'||info.title.length>120||typeof info.seat_number!=='string'||info.seat_number.length>8||!['grid','manual','sample'].includes(info.title_source)))throw new Error('標題或座號資料格式不符');for(const c of data.cells){c.role=data.template.excluded_columns?.includes(c.column)?'title':'body';if(c.role==='title')c.excluded=true;}if(!/^data:image\/(jpeg|png|webp);base64,/.test(data.original)||!/^data:image\/(jpeg|png|webp);base64,/.test(data.normalized))throw new Error('缺少有效原稿影像');}
fetch('/api/templates').then(r=>{if(!r.ok)throw Error('模板無法載入');return r.json();}).then(data=>{templates=data;const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='正在判斷格數';placeholder.disabled=true;$('template').replaceChildren(placeholder,...data.map(t=>{const o=document.createElement('option');o.value=t.id;o.textContent=t.name;return o;}));}).catch(e=>status(e.message,true));
async function sampleManifest(){
  const response=await fetch('/api/samples',{cache:'no-store'});if(!response.ok)throw Error('範例清單無法載入');
  const samples=await response.json();
  for(const [id,buttonId] of [['mid-autumn','sample-autumn'],['alishan','sample-alishan'],['multipage-600','sample-multipage'],['multipage-400','sample-multipage-400']]){
    const sample=samples.find(s=>s.id===id);if(!sample)continue;
    const button=$(buttonId);button.querySelector('strong').textContent=sample.short_name;
    button.querySelector('small').textContent=(sample.template_id==='composition_600'?'600':'400')+' 格 · '+(sample.kind==='multipage'?sample.page_count+' 頁 · '+(sample.custom?'逐頁 OCR':'對話 AI 固定結果'):'單篇原稿');
    button.querySelector('.sample-type').textContent=sample.filename.split('.').pop().toUpperCase();
  }
  return samples;
}
sampleManifest().catch(e=>status(e.message,true));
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
    const sample=manifest.find(s=>s.id===id);chooseUploadTemplate(sample.template_id);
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
  d.progressRecord={status:'completed',result:{ocr_completed:true}};tabs();
  if(current()===d){render();showRecognitionProgress(d.progressRecord,d);}
}
$('chat-test').onclick=async()=>{const d=current();if(!d?.sample||d.sample.custom||!d.result||busy)return;setBusy(true);try{await applyChatFixture(d);status('已載入此頁對話 AI 固定結果，非即時 AI 呼叫；人工修改與已確認格保留。仍需對照原稿核對。');}catch(e){status(e.message,true);}finally{setBusy(false);}};
