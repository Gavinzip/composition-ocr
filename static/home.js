(() => {
  const get = id => document.getElementById(id);
  const form = get('essay-upload');
  const entry = get('select-work');
  const picker = get('files');
  const zone = get('upload-dropzone');
  // Keep the return action clear of the sticky batch controls.
  const resume = get('resume-work');
  resume.textContent='← 返回稿件';
  get('home-title').before(resume);
  let working = false, files = [], pickingVersion = 0, groups = [], preparing = false, processing = false;

  let routePending=false;
  let batchReturn;
  const backBatch=get('back-batch');
  get('mobile-menu').before(backBatch);
  function rememberBatch(button) {
    batchReturn={button,top:button.getBoundingClientRect().top};
  }
  function returnToBatch() {
    showPicker();
    if(!batchReturn?.button.isConnected || entry.hidden)return;
    const {button,top}=batchReturn;
    button.focus({preventScroll:true});
    window.scrollBy({top:button.getBoundingClientRect().top-top,behavior:'instant'});
  }
  const root=document.documentElement;
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let exampleTransition, exampleAnimation;

  async function changeExampleView(direction, before, after, render) {
    exampleTransition?.skipTransition();
    exampleAnimation?.cancel();
    delete root.dataset.exampleMotion;
    if (!direction || reducedMotion.matches) {
      render();
      return;
    }
    if (typeof document.startViewTransition==='function') {
      root.dataset.exampleMotion=direction;
      const transition=exampleTransition=document.startViewTransition(render);
      // The browser can skip a snapshot if the viewport changes while it is captured.
      transition.ready.catch(()=>{});
      const finish=()=>{
        if(exampleTransition!==transition)return;
        exampleTransition=null;
        delete root.dataset.exampleMotion;
      };
      transition.finished.then(finish,finish);
      return transition.updateCallbackDone;
    }

    // Older browsers can fade both real surfaces without shifting the sticky bars.
    const easing='cubic-bezier(.22,1,.36,1)';
    if (before?.animate) {
      const exit=exampleAnimation=before.animate(
        [{opacity:1},{opacity:.60}],
        {duration:90,easing,fill:'forwards'}
      );
      await exit.finished.catch(()=>{});
      if(exampleAnimation!==exit || exit.playState==='idle')return;
      render();
      exit.cancel();
    } else {
      render();
    }
    exampleAnimation=after?.animate(
      [{opacity:.55},{opacity:1}],
      {duration:190,easing}
    );
  }

  function setWorkspace(open) {
    OriginalFile.close();
    collapse();
    document.body.classList.remove('on-welcome');
    get('examples').hidden = true;
    get('welcome').hidden = true;
    document.body.classList.toggle('workspace-open',open);
    get('new-essay').hidden = get('results').hidden = !open;
    updateExampleLinks();
    get('back-batch').hidden = !open || !groups.some(g=>g.docs?.length);
    OCRRevision.positionActions();
  }

  function showResults() {
    entry.classList.remove('debut');
    entry.hidden = get('library').hidden = true;
    setWorkspace(true);
    get('results-title').focus({preventScroll:true});
    window.scrollTo({top:0, behavior:'instant'});
    window.Notebook?.measure();
    if (selected) window.Notebook.locate(selected, false);
    window.Notebook?.jumpToPage();
  }

  function showPicker() {
    if (working && !processing) return;
    if(cloud && document.body.dataset.source==='platform')OCRLocal.refresh();
    entry.hidden = false;
    get('library').hidden = true;
    setWorkspace(false);
    get('resume-work').hidden = !current() || groups.some(g=>g.card && g.docs.includes(current()));
    (files.length ? get('replace-file') : get('start-restore')).focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }

  const cloud = document.body.dataset.instance === 'cloud';
  const personal = cloud || document.body.dataset.instance === 'personal';
  const examplesEnabled=personal && (!cloud || document.body.dataset.source==='platform');
  function updateExampleLinks() {
    if (!examplesEnabled) return;
    const onExample=!get('results').hidden && !!current()?.savedExample;
    const onCatalog=!get('examples').hidden;
    const back=get('all-examples');
    const link=get('browse-examples');
    document.querySelector('.site-bar .brand').hidden=onExample;
    back.hidden=!onExample;
    back.disabled=working || processing;
    link.hidden=onExample;
    if(onCatalog)link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
    if(working || processing)link.setAttribute('aria-disabled','true');
    else link.removeAttribute('aria-disabled');
  }
  if (examplesEnabled) {
    const browse=document.createElement('a');
    browse.id='browse-examples';
    browse.href='#examples';
    browse.textContent='作文範例';
    browse.onclick=event=>{
      if (working || processing) event.preventDefault();
    };
    get('mobile-menu').before(browse);
    const all = document.createElement('button');
    all.type = 'button';
    all.id = 'all-examples';
    all.hidden = true;
    all.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 10H3m6-6-6 6 6 6"/></svg>返回範例';
    all.setAttribute('aria-label','返回範例清單');
    document.querySelector('.site-bar .brand').after(all);
    get('open-reviewed').textContent = '看全部範例';
    get('open-reviewed').onclick = () => { location.hash = 'examples'; };
    get('examples').addEventListener('click',event=>{
      const link=event.target.closest('a[href^="#example/"]');
      if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (working || processing) return;
      history.replaceState({catalogY:scrollY, catalogFocus:link.getAttribute('aria-label') || link.hash},'');
      history.pushState({fromCatalog:true},'',link.hash);
      route();
    });
    all.onclick = () => {
      if (history.state?.fromCatalog && location.hash.startsWith('#example/')) return history.back();
      // Direct links have no guaranteed in-app history entry.
      history.replaceState(null,'','#examples');
      route();
    };
  }
  function showDrivePicker() {
    const samples=Lesson.uploadSamples();
    if(!samples.length) return;
    const row=document.createElement('div');
    row.className='upload-file-choices';
    const deck=document.createElement('div');
    deck.id='upload-drive-picker';
    deck.innerHTML='<button id="upload-drive-examples" type="button" class="tray-trigger" aria-expanded="false" aria-controls="upload-drive-options">選擇 Drive 範例</button>'+
      '<div id="upload-drive-options" class="control-tray" role="group" aria-label="Google Drive 作文範例" hidden></div>';
    const trigger=deck.firstElementChild;
    const list=deck.lastElementChild;
    const choose=FolioControls.menu(trigger,list,{
      axis:()=>list.dataset.placement,
      beforeOpen:()=>{
        const button=trigger.getBoundingClientRect();
        const header=document.querySelector('.site-header').getBoundingClientRect();
        const above=button.top-Math.max(0,header.bottom)-14;
        const below=innerHeight-button.bottom-14;
        const up=below<Math.min(above,240);
        const width=Math.min(278,document.documentElement.clientWidth-24);
        const center=button.left+button.width/2;
        const left=Math.max(12,Math.min(document.documentElement.clientWidth-width-12,center-width/2));
        list.dataset.placement=up?'up':'down';
        list.style.left=(left-deck.getBoundingClientRect().left)+'px';
        list.style.setProperty('--tray-origin',(center-left)+'px');
        list.style.setProperty('--tray-room',Math.max(68,up?above:below)+'px');
      },
      focusOnOpen:()=>list.querySelector('button'),
    });
    const available=()=>!trigger.disabled && !files.length && !working && !preparing && !processing && !entry.hidden;
    async function load(selected) {
      if(!available())return;
      const version=pickingVersion;
      const inputs=[];
      get('upload-error').textContent='';
      trigger.disabled=true;
      try {
        for(const {file,loadFile,title} of selected) {
          trigger.textContent='正在讀取 '+file.name+(selected.length>1?'（'+(inputs.length+1)+' / '+selected.length+'）':'');
          const input=loadFile ? await loadFile() : file;
          BatchShelf.remember(input,title);
          inputs.push(input);
          if(version!==pickingVersion || files.length || entry.hidden || working || processing)return;
        }
      } catch {
        if(version===pickingVersion && !entry.hidden)
          get('upload-error').textContent=selected[inputs.length].file.name+' 讀取失敗，請重新選擇。';
        return;
      } finally {
        trigger.disabled=false;
        trigger.textContent='選擇 Drive 範例';
      }
      selectFiles(inputs);
      const status=get('preparation');
      status.tabIndex=-1;
      status.focus({preventScroll:true});
    }
    function option(label,detail,action) {
      const button=document.createElement('button');
      button.type='button';
      const name=document.createElement('strong');
      name.textContent=label;
      const meta=document.createElement('small');
      meta.textContent=detail;
      button.append(name,meta);
      button.onclick=()=>{
        if(!available())return;
        const version=pickingVersion;
        choose.close(true,()=>{if(version===pickingVersion && available())action();});
      };
      list.append(button);
      return button;
    }
    if(samples.length>1) {
      const batch=option('整批選擇','多選或全選 '+samples.length+' 篇',()=>chooseDriveBatch(samples,load));
      batch.setAttribute('aria-haspopup','dialog');
    }
    for(const sample of samples)
      option(sample.title,sample.file.name+' · '+sample.pageCount+' 頁',()=>load([sample]));
    const original=get('start-restore');
    original.before(row);
    row.append(original,deck);
  }
  function showReaderPrices() {
    const choices = get('reader-choice');
    for (const name of choices.querySelectorAll('label small')) Luna.markRecommended(name,name.textContent);
    choices.insertAdjacentHTML('afterbegin', `<div class="reader-heading">讀圖方式<div id="price-help">
            <button type="button" id="price-trigger" aria-label="比較每千篇費用" aria-expanded="false" aria-controls="price-comparison">!</button>
            <div id="price-comparison" hidden>
              <table aria-label="每千篇讀圖與批改估價"><thead><tr><th>讀圖模型</th><th>每千篇（美元）</th></tr></thead><tbody></tbody></table>
              <div id="price-basis"></div>
              <div id="price-current"></div>
            </div>
          </div></div>`);
    const help = get('price-help');
    const trigger = get('price-trigger');
    const panel = get('price-comparison');
    for (const input of choices.querySelectorAll('input')) {
      const row = panel.querySelector('tbody').insertRow();
      row.dataset.reader = input.value;
      row.insertCell().textContent = Luna.readerName(input.value);
      row.insertCell().textContent = '$' + Submission.estimate(input.value,1,1).perThousand;
    }
    function display(open) {
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded',String(open));
      if (open) {
        panel.style.removeProperty('max-height');
        panel.style.removeProperty('top');
        panel.style.removeProperty('left');
        const rect = panel.getBoundingClientRect();
        const dx = Math.max(10 - rect.left, Math.min(0, innerWidth - 10 - rect.right));
        panel.style.left = 'calc(50% + ' + dx + 'px)';
        if (rect.top < 8) {
          panel.style.top = '100%';
          panel.style.maxHeight = Math.max(80,innerHeight - trigger.getBoundingClientRect().bottom - 8)+'px';
        }
      }
    }
    help.onpointerenter = e => { if (e.pointerType === 'mouse') display(true); };
    help.onpointerleave = e => { if (e.pointerType === 'mouse') display(false); };
    // WebKit reports a touch-generated click as a mouse click.
    let mouseDown = false;
    trigger.onpointerdown = e => { mouseDown = e.pointerType === 'mouse'; };
    trigger.onclick = e => display((e.detail > 0 && mouseDown) || panel.hidden);
    document.addEventListener('pointerdown',e => { if (!help.contains(e.target)) display(false); });
    document.addEventListener('focusin',e => { if (!help.contains(e.target)) display(false); });
    document.addEventListener('keydown',e => { if (e.key === 'Escape') display(false); });
    window.addEventListener('resize',()=>{ if (!panel.hidden) display(true); });
    const summary=document.createElement('div');
    summary.className='reader-summary glide-picker';
    summary.id='upload-reader';
    summary.addEventListener('graderchange',()=>updateSubmit());
    summary.innerHTML='<button type="button" id="change-reader" class="ocr-model-trigger tray-trigger" aria-expanded="false" aria-controls="upload-reader-options"><span>辨識模型</span><strong></strong></button>';
    summary.append(help);
    if(document.body.dataset.source==='subscription')help.hidden=true;
    const toggle=summary.firstElementChild;
    const panelBox=document.createElement('div');
    panelBox.className='reader-list control-tray';
    panelBox.id='upload-reader-options';
    entry.querySelector('.entry-title').after(summary);
    summary.append(panelBox);
    choices.querySelector('.reader-heading').remove();
    panelBox.append(choices,get('local-only'));
    choices.hidden=false;
    const highlight=FolioControls.highlight(choices,'label','label:has(input:checked)');
    const uploadMenu=FolioControls.menu(toggle,panelBox,{
      inside:toggle,
      focusOnOpen:()=>{
        highlight.place(undefined,false);
        return choices.querySelector('input:checked');
      },
    });
    choices.onchange=()=>{updateSubmit();highlight.place();};
    choices.onclick=e=>{
      if(e.target.matches('input'))uploadMenu.close(true);
    };
    choices.onkeydown=e=>{
      if(e.key==='Enter' || e.key===' '){
        e.preventDefault();
        uploadMenu.close(true);
      }
    };
    get('local-only').addEventListener('click',()=>uploadMenu.close());
    const same=document.createElement('button');
    same.type='button';
    same.textContent='用範例設定上傳';
    same.id='match-example';
    same.onclick=()=>{
      const reader=EssayBook.reader(current()?.result);
      const value={'gpt-6-luna':'luna','gpt-6.1-terra':'terra','gpt-6.2-sol':'sol','Reducto Mini':'reducto'}[reader];
      const choice=value && choices.querySelector('[value='+value+']');
      if(choice && !choice.disabled) choice.checked=true;
      updateSubmit();
      get('begin').click();
    };
    get('extra-options').append(same);
  }
  // Selection is always free. The same explicit submit authorizes the whole batch.
  function canStream(){
    return preparing && groups.length>1 && groups.every(g=>g.prepared &&
      ['waiting','preparing','ready'].includes(g.state));
  }
  function updateSubmit(pending = false) {
    const streaming=canStream();
    const ready = streaming ? groups : groups.filter(g => g.state === 'ready');
    get('open-reviewed').hidden = !personal || !window.Lesson?.available;
    get('open-reviewed').disabled = working || processing;
    updateExampleLinks();
    if(get('match-example'))get('match-example').hidden=!current()?.savedExample;
    get('consent').hidden = !files.length || (preparing && !streaming) || processing || !ready.length;
    const submit = get('start-analysis');
    const grade=get('upload-grade');
    if(grade) grade.disabled=(preparing && !streaming) || working || processing;
    submit.disabled = pending || (preparing && !streaming) || working || processing || !ready.length;
    if (personal) {
      const pages = ready.reduce((n,g)=>n+(streaming ? g.planned : g.pages.filter(p=>p.scope).length),0);
      const skipped = groups.length - ready.length;
      const reader = Luna.selectedReader();
      const label = {luna:'省錢 Luna',terra:'均衡 Terra',sol:'精準 Sol',reducto:'Reducto Mini'}[reader];
      const picker=get('change-reader');
      const selectedLabel=picker.querySelector('strong');
      selectedLabel.textContent=label;
      selectedLabel.dataset.short=Luna.readerName(reader);
      Luna.markRecommended(selectedLabel,Luna.readerName(reader));
      picker.disabled=(preparing && !streaming) || working || processing;
      get('upload-grader').disabled=picker.disabled;
      const grader=Luna.readerName(Grades.grader);
      const cost = Submission.estimate(reader,pages,ready.length,Grades.grader);
      get('price-basis').textContent='每篇一頁，含 '+grader+' 兩次批改，依相同文字用量估算。';
      const count = ready.length+(streaming?' 篇最多 ':' 篇共 ')+pages+' 頁'+(skipped ? '（略過 '+skipped+' 份）' : '');
      get('price-current').textContent = ready.length ? '本次 '+count+'，約 US$'+cost.total : '';
      for (const row of get('price-comparison').querySelectorAll('tbody tr')) {
        row.cells[1].textContent='$'+Submission.estimate(row.dataset.reader,1,1,Grades.grader).perThousand;
        row.classList.toggle('chosen',row.dataset.reader === reader);
      }
      get('send-note').textContent = (streaming?'稿紙準備好就能並行批改。':'')+count+' · '+(reader==='reducto'?'Reducto 讀圖，':'')+grader+' Low 訂正與寫作建議';
      get('local-only').hidden = cloud || submit.disabled;
      get('local-only').disabled = cloud || submit.disabled;
    }
  }

  function clearFiles() {
    pickingVersion++;
    batchReturn=null;
    backBatch.textContent='回到整批';
    entry.classList.remove('batch-active');
    get('file-list').classList.remove('example-shelf');
    groups.forEach(Submission.release);
    groups = [];
    files = [];
    preparing = false;
    get('file-list').replaceChildren();
    get('preparation').textContent = get('upload-error').textContent = '';
    entry.classList.remove('has-files');
    get('home-title').textContent = '上傳作文';
    get('empty-picker').hidden = false;
    get('selected-files').hidden = true;
    get('back-batch').hidden = true;
    get('remove-file').textContent = '移除全部';
    get('replace-file').hidden = false;
    updateSubmit();
  }

  function refresh() {
    const ready = groups.filter(g=>g.state==='ready').length;
    const done = groups.filter(g=>g.state==='done').length;
    const failed = groups.filter(g=>g.state==='error').length;
    const empty = groups.filter(g=>g.state==='empty').length;
    const batch=groups.some(g=>g.card && (processing || g.submitted));
    const backLabel=batch ? '回到整批 '+done+'/'+groups.length : '回到整批';
    if(backBatch.textContent!==backLabel)backBatch.textContent=backLabel;
    entry.classList.toggle('batch-active',batch);
    const stage = groups.some(g=>g.state==='reading') ? '正在辨識原稿' :
      groups.some(g=>g.state==='grading') ? '正在逐句批改' :
      groups.some(g=>g.state==='queued') ? '等待處理' : '整理結果';
    const title=batch ? (processing?'整批批改中':'批改結果') : processing ? stage :
      preparing ? '正在整理稿紙' : done ? '批改結果' : '確認稿紙';
    const report=batch ? BatchShelf.summary(done,groups.length,failed,empty) :
      preparing ? (cloud ? '正在檢查稿紙格線，尚未呼叫模型。' : '正在這台電腦上檢查格線，尚未送出。') :
      [done ? done+' 篇完成' : '', ready ? ready+' 篇待批改' : '',failed ? failed+' 篇需要檢查' : '',empty ? empty+' 份空白' : ''].filter(Boolean).join('　');
    if(get('home-title').textContent!==title)get('home-title').textContent=title;
    if(get('preparation').textContent!==report)get('preparation').textContent=report;
    for (const id of ['replace-file','remove-file','new-essay']) get(id).disabled = processing || working;
    get('replace-file').hidden = !!done;
    get('remove-file').textContent = done ? '上傳新作文' : '移除全部';
    get('back-batch').hidden = !groups.some(g=>g.docs?.length) || get('results').hidden;
    updateSubmit();
  }

  async function setSelection(next) {
    clearFiles();
    if (!next.length) return;
    const version = pickingVersion;
    files = next;
    preparing = true;
    entry.classList.add('has-files');
    get('empty-picker').hidden = get('library').hidden = true;
    get('selected-files').hidden = false;
    const shelf=personal && files.length>1;
    get('file-list').classList.toggle('example-shelf',shelf);
    if(shelf)get('file-list').before(get('preparation'));
    else get('file-list').after(get('preparation'));
    groups = files.map(file=>Submission.create(file,get('file-list'), () => {
      if (!working && !processing) setSelection(files.filter(f=>f!==file));
    }));
    refresh();
    if(cloud && personal && document.body.dataset.source==='platform' &&
       document.body.dataset.classroom==='enabled' && window.EdgeScan){
      const layout=await ClassroomQueue.plan(groups,EdgeScan.pageCount,navigator.hardwareConcurrency);
      if(version!==pickingVersion)return;
      if(layout){
        const batch=groups;
        const pending=ClassroomQueue.prepare(batch,layout,(g,limit)=>Submission.prepare(g,personal,limit));
        refresh();
        await pending;
        if(version!==pickingVersion)return;
        preparing=false;
        refresh();
        return;
      }
    }
    let count = 0;
    for (const group of groups) {
      if (version !== pickingVersion) return;
      await Submission.prepare(group,personal,50-count);
      if (version !== pickingVersion) { Submission.release(group); return; }
      count += group.pages.length;
    }
    preparing = false;
    refresh();
  }

  async function selectFiles(selection) {
    if (working || processing || !selection.length) return;
    const version = pickingVersion;
    const next = Array.from(selection);
    const error = get('upload-error');
    error.textContent = '';
    picker.value = '';
    updateSubmit(true);
    try {
      if (next.length > 50) throw Error('每批最多 50 頁。');
      for (const file of next) {
        const multi = /\.(pdf|tiff?)$/i.test(file.name);
        if (!multi && !/\.(png|jpe?g|webp)$/i.test(file.name)) throw Error('請選擇 JPG、PNG、WebP、PDF 或 TIFF。');
        if (!file.size || file.size > (multi ? 50 : 15) * 1024 * 1024) throw Error('檔案空白或過大，請重新選擇。');
        if (!multi) {
          const url = URL.createObjectURL(file);
          try { await loadImage(url); } finally { URL.revokeObjectURL(url); }
        }
      }
      if (version === pickingVersion) await setSelection(next);
    } catch (err) {
      if (version === pickingVersion) error.textContent = err.message;
    } finally {
      if (version === pickingVersion) updateSubmit();
    }
  }

  async function prepareReader(doc,reader) {
    if (!personal || working || processing) return;
    const file=OriginalFile.source(doc)?.file;
    const choice=get('reader-choice').querySelector('input[value="'+CSS.escape(reader)+'"]');
    if (!file || !choice) return;
    const comparison=OriginalFile.siblings(doc);
    choice.checked=true;
    if (location.hash!=='#upload') history.pushState(null,'','#upload');
    showPicker();
    const copy=new File([file],file.name,{type:file.type,lastModified:file.lastModified});
    await setSelection([copy]);
    if (groups[0]?.file===copy) groups[0].compareWith=comparison;
  }

  window.OCRHome = {showResults, showPicker, rememberBatch, prepareReader, setBusy(value) {
    working = value;
    for(const id of ['start-restore','new-essay','replace-file','remove-file'])get(id).disabled = value;
    if (current()?.imported || current()?.result?.recognition_source === 'typeset_example') {
      for(const id of ['template','title-column','locate','corners','confirmed'])get(id).disabled = true;
    }
    if (processing) {
      get('replace-file').disabled = get('remove-file').disabled = get('new-essay').disabled = true;
    }
    updateSubmit();
    if (routePending && !value && !processing) queueMicrotask(()=>{
      if(routePending && !working && !processing)route();
    });
  }};
  const menu = get('mobile-menu');
  const actions = get('document-actions');
  function collapse() {
    if (menu.getAttribute('aria-expanded') !== 'true') return;
    if (actions.contains(document.activeElement)) menu.focus({preventScroll:true});
    menu.setAttribute('aria-expanded','false');
  }
  menu.onclick = () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('focusin', event => {
    if (event.target !== menu && !actions.contains(event.target)) collapse();
  });
  document.addEventListener('click', event => { if (event.target !== menu) collapse(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {collapse(); menu.focus();}
  });
  get('start-restore').onclick = get('replace-file').onclick = () => picker.click();
  zone.addEventListener('click', event => {
    if (!working && !files.length && !event.target.closest('button,input,#upload-drive-picker')) get('start-restore').click();
  });
  get('remove-file').onclick = () => { clearFiles(); get('start-restore').focus(); };
  get('new-essay').onclick = () => { if(!processing){clearFiles();get('begin').click();} };
  backBatch.onclick = returnToBatch;
  async function route(animate=true){
    if (processing || working) {
      routePending=true;
      return;
    }
    routePending=false;
    const hash=location.hash;
    if (hash==='#upload') return showPicker();
    const match = /^#example(?:s|(?:\/([\w-]+))?)$/.exec(hash);
    if (examplesEnabled && match) {
      await window.Lesson.ready;
      if (location.hash !== hash) return;
      if (working || processing) {routePending=true;return;}
      const catalog=get('examples');
      const results=get('results');
      const id = match[1] || window.Lesson.defaultId;
      if (hash !== '#examples' && window.Lesson.has(id)) {
        {
          catalog.setAttribute('aria-busy','true');
          try {await Lesson.openSample(id);}
          catch {catalog.querySelector('header p').textContent='範例暫時無法讀取，請重試。';location.hash='examples';return;}
          finally {catalog.removeAttribute('aria-busy');}
          if(hash!==location.hash || working || processing)return;
        }
        const fromCatalog=!catalog.hidden;
        return loadRecord(null,id,()=>changeExampleView(animate && fromCatalog && location.hash===hash ? 'forward' : '',
          catalog,results,()=>{ if(location.hash===hash)showResults(); }));
      }
      if (get('examples-title')) {
        const fromReader=!results.hidden && !!current()?.savedExample;
        const previousSurface=fromReader ? results : !entry.hidden ? entry : get('welcome');
        const direction=animate && catalog.hidden ? (fromReader ? 'back' : 'forward') : '';
        return changeExampleView(direction,previousSurface,catalog,()=>{
          if(location.hash!==hash)return;
          setWorkspace(false);
          entry.hidden=get('library').hidden=true;
          catalog.hidden=false;
          Lesson.showThumbnails();
          updateExampleLinks();
          const {catalogFocus,catalogY}=history.state || {};
          const previous=catalogFocus && Array.from(catalog.querySelectorAll('a')).find(link=>
            (link.getAttribute('aria-label') || link.hash)===catalogFocus);
          (previous || get('examples-title')).focus({preventScroll:true});
          window.scrollTo({top:catalogY || 0,behavior:'instant'});
          if (previous) {
            const box=previous.getBoundingClientRect();
            if (box.bottom<=document.querySelector('.site-header').getBoundingClientRect().bottom || box.top>=innerHeight) previous.scrollIntoView({block:'nearest'});
          }
        });
      }
    }
    setWorkspace(false);
    entry.hidden = get('library').hidden = true;
    document.body.classList.add('on-welcome');
    get('welcome').hidden = false;
    window.Lesson.showCover();
    window.scrollTo(0,0);
  }
  window.addEventListener('hashchange',route);
  get('begin').onclick = event => {
    event.preventDefault();
    if(location.hash !== '#upload') history.pushState(null,'','#upload');
    showPicker();
  };
  get('resume-work').onclick = () => {
    showResults();
    if (selected) gridButton(selected)?.focus({preventScroll:true});
  };
  document.querySelector('.brand').onclick = event => {event.preventDefault();if(!working && !processing){history.pushState(null,'','/');route();}};
  entry.addEventListener('focusin', () => entry.classList.remove('debut'), {once:true});
  entry.addEventListener('animationend', event => {
    if (event.target === form) entry.classList.remove('debut');
  });
  // The personal server keeps its startup HTML until the next restart.
  get('open-import')?.remove();
  get('import').addEventListener('click', () => { get('upload-error').textContent = ''; });
  for (const id of ['sample-autumn','sample-alishan','sample-multipage','sample-multipage-400']) {
    get(id).addEventListener('click', showResults);
  }
  zone.addEventListener('dragover', event => {event.preventDefault(); if(!working)zone.classList.add('drag-over');});
  zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('drag-over');
    if(event.dataTransfer.files.length)selectFiles(event.dataTransfer.files);
  });
  picker.addEventListener('change', () => selectFiles(picker.files));
  form.onsubmit = async event => {
    event.preventDefault();
    const streaming=canStream();
    if (working || (preparing && !streaming) || processing || !files.length) return;
    const ready = streaming ? groups.slice() : groups.filter(g=>g.state==='ready');
    if (!ready.length) return;
    const options = Submission.options;
    get('upload-error').textContent = '';
    if (personal && event.submitter !== get('start-analysis') && event.submitter !== get('local-only')) return;
    if (personal && event.submitter === get('start-analysis')) {
      processing = true;
      refresh();
      try {
        await Luna.scan(ready, options, refresh, groups.length,streaming);
        if (groups.length===1 && groups[0].state==='done' && !get('results').hidden) clearFiles();
      } catch (error) {
        get('upload-error').textContent = error.message;
      } finally {
        processing = false;
        setBusy(false);
        if (files.length) refresh();
      }
    } else if (await processFiles(ready.map(g=>g.file), options)) clearFiles();
  };
  templatesReady.then(ready => {
    if (!ready) return;
    if ((personal && (!window.Luna || !window.Submission?.estimate || !window.LunaProgress || !window.OCRLocal?.settings)) || ![window.OCRReview,window.OCRPrint,window.OCRBatch,window.OCRJob,window.OCRRevision,
        window.EssaySource,window.Notebook,window.ScanProgress].every(Boolean)) {
      return window.OCRStartup?.fail('工作台資源載入不完整。');
    }
    if (personal) {
      showReaderPrices();
      window.Lesson.ready.then(() => {if(examplesEnabled)showDrivePicker();updateSubmit();});
    }
    Grades.mountUpload();
    setBusy(false);
    window.OCRStartup?.ready();
    if (location.hash && !files.length && !current()) route(false);
    else if (!location.hash) window.Lesson.showCover();

  });
})();
