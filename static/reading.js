(() => {
  const get = id => document.getElementById(id);
  const scroll = document.querySelector('.grid-scroll');
  const grid = get('grid');
  const paper = get('manuscript-view');
  const scope = get('paper-scope');
  const marks = new Map();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let previous, expanded = null, entries = [], offsets = [0];

  // Reading controls stay with the whole essay, even when a different page owns the editor.
  const bar=document.querySelector('.result-bar');
  const actions=bar.querySelector('.result-actions');
  const dock=el('div','','reading-dock');
  bar.before(dock);
  dock.append(bar);
  bar.classList.add('folio-bar');
  const menu=el('div','','book-menu');
  menu.innerHTML=`
    <button id="save-book" type="button" class="primary tray-trigger" aria-expanded="false" aria-controls="book-options">儲存整篇</button>
    <div id="book-options" class="control-tray" hidden>
      <button type="button" data-kind="json">
        <span>儲存核對紀錄<small></small></span><span class="save-format">JSON</span>
      </button>
      <button type="button" data-kind="html">
        <span class="save-label">下載批改稿</span><span class="save-format">HTML</span>
      </button>
      <button type="button" data-kind="txt">
        <span>下載純文字</span><span class="save-format">TXT</span>
      </button>
    </div>`;
  const extra=el('div');
  extra.id='extra-options';
  if(document.body.dataset.instance==='personal') extra.append(el('span','用戶 A','account-id'));
  extra.hidden=true;
  extra.append(get('review-options'),get('view-manuscript'),get('open-tools'));
  get('document-actions').append(extra);
  actions.append(menu);
  const suspects=get('check-suspects');
  scope.after(suspects);
  get('open-tools').textContent='進階工具';
  get('review-tools').querySelector('summary').textContent='進階工具 · 目前單頁';
  get('review-tools').querySelector('.exports').prepend(el('span','僅匯出這一頁'));
  const info=el('div','','reading-context');
  info.hidden=true;
  info.innerHTML='<canvas width="96" height="96" aria-label="原稿筆跡"></canvas><div aria-live="polite"><strong></strong> <span></span></div><button id="edit-glyph">修改文字</button><button aria-label="收起說明">×</button>';
  dock.append(info);
  const modelControl=el('div','','model-view glide-picker');
  const modelTrigger=el('button','','ocr-model-trigger tray-trigger');
  modelTrigger.id='result-reader';
  modelTrigger.type='button';
  modelTrigger.setAttribute('aria-expanded','false');
  modelTrigger.setAttribute('aria-controls','result-reader-options');
  const modelList=el('div','','model-choices control-tray');
  modelList.id='result-reader-options';
  const modelHeading=el('div','辨識模型','model-choices-label');
  modelControl.append(modelTrigger,modelList);
  modelControl.hidden=true;
  let modelPageOnOpen=null;
  const modelHighlight=FolioControls.highlight(modelList,'button','button[aria-current=true]');
  const modelMenu=FolioControls.menu(modelTrigger,modelList,{
    beforeOpen:()=>{modelPageOnOpen=visibleDoc();},
    focusOnOpen:()=>{
      modelHighlight.place(undefined,false);
      return modelList.querySelector('button[aria-current=true]');
    },
  });
  modelList.addEventListener('keydown',event=>{
    const options=[...modelList.querySelectorAll('button')];
    const index=options.indexOf(document.activeElement);
    const target={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:options.length-1}[event.key];
    if(target===undefined) return;
    event.preventDefault();
    options[Math.max(0,Math.min(options.length-1,target))]?.focus({preventScroll:true});
  });
  const modelLabel=el('span','','reading-model');
  const settings=el('div','','essay-settings');
  const gradePicker=Grades.picker('result',level=>OCRRevision.chooseLevel(level));
  settings.append(modelControl,modelLabel,gradePicker.node);
  bar.querySelector('.title-row').after(settings);
  const siteBar=document.querySelector('.site-bar');
  const siteHeader=siteBar.closest('header');
  const navigation=siteBar.querySelector('.site-actions');
  const siteSettings=navigation.querySelector('a[href="/admin"]');
  const account=get('logout');
  if(account && siteSettings)siteSettings.hidden=true;
  const compactNav=matchMedia('(max-width: 560px)');
  function positionToolbar(){
    const navItems=get('document-actions');
    const mounted=!get('results').hidden && !get('workspace').hidden && !paper.hidden;
    siteHeader.classList.toggle('folio-header',mounted);
    extra.hidden=!mounted;
    const band=get('revision-band');
    if(mounted && band.parentNode!==bar) bar.append(band);
    if(!mounted && band.parentNode===bar) priority.before(band);
    const compose=get('new-essay');
    if(mounted && !compactNav.matches) get('mobile-menu').before(compose);
    else navItems.insertBefore(compose,extra);
    if(account) (mounted ? navItems : navigation).append(account);
    if(siteSettings){
      if(mounted) navItems.insertBefore(siteSettings,extra);
      else navigation.append(siteSettings);
    }
  }
  const toolbarState=new MutationObserver(positionToolbar);
  for(const node of [get('results'),get('workspace'),paper]){
    toolbarState.observe(node,{attributes:true,attributeFilter:['hidden']});
  }
  compactNav.addEventListener('change',positionToolbar);

  function shortReader(label) {
    return {'gpt-6.2-sol':'Sol','gpt-6.1-terra':'Terra','gpt-6-luna':'Luna'}[label] || label;
  }
  function refreshModels(doc) {
    const versions=doc.modelVersions || [OriginalFile.siblings(doc)];
    const label=EssayBook.reader(doc.result);
    const source=OriginalFile.source(doc);
    const canRead=!!source?.file && !doc.savedExample && ['cloud','personal'].includes(document.body.dataset.instance) && !doc.revisionRunning;
    modelControl.hidden=!label || (!canRead && versions.length<2);
    modelLabel.hidden=!modelControl.hidden || !label;
    modelLabel.textContent=shortReader(label);
    if (modelControl.hidden) return;
    modelTrigger.textContent=shortReader(label);
    modelTrigger.setAttribute('aria-label','辨識模型 '+label);
    const buttons=versions.map(version=>{
      const label=EssayBook.reader(version[0].result);
      const button=el('button',shortReader(label));
      button.setAttribute('aria-label',label);
      window.Luna?.markRecommended(button,shortReader(label));
      button.type='button';
      if (version.includes(doc)) button.setAttribute('aria-current','true');
      button.onclick=async()=>{
        if (busy) return;
        // Keep the page visible when opening the picker. Focusing an option can
        // scroll the manuscript under a sticky toolbar on touch browsers.
        const visible=modelPageOnOpen || visibleDoc();
        modelPageOnOpen=null;
        const target=version.find(page=>page.source.page===visible.source.page);
        if (!target) return;
        modelHighlight.place(button);
        modelMenu.close(true);
        if (target!==visible) {
          try {
            if(target.savedExample){
              const matching=Grades.versions(version).get(Grades.target(visible));
              if(matching)Grades.activate(version,matching);
            }
            await activate(docs.indexOf(target));
            if (current()===target) jumpToPage();
          } catch(error){status(error.message,true);}
        }
        modelTrigger.focus({preventScroll:true});
      };
      return button;
    });
    const modelIds={luna:'gpt-6-luna',terra:'gpt-6.1-terra',sol:'gpt-6.2-sol',reducto:'Reducto Mini'};
    const existing=new Set(versions.map(version=>EssayBook.reader(version[0].result)));
    const missing=canRead ? Object.keys(modelIds).filter(key=>!existing.has(modelIds[key]) &&
      (key!=='reducto'||document.body.dataset.instance!=='cloud')) : [];
    const options=missing.map(key=>{
      const button=el('button',Luna.readerName(key));
      button.type='button';
      Luna.markRecommended(button,Luna.readerName(key));
      button.append(el('small','準備辨識'));
      button.onclick=async()=>{
        modelMenu.close(true);
        try{await OCRHome.prepareReader(doc,key);}
        catch(error){status(error.message,true);}
      };
      return button;
    });
    modelList.replaceChildren(modelHighlight.glide,modelHeading,...buttons,...options);
    if (!modelList.hidden) modelHighlight.place();
  }
  let unreadable=[];
  const workspace=get('workspace');
  const priority=el('div','','ink-priority');
  priority.hidden=true;
  priority.setAttribute('role','group');
  priority.setAttribute('aria-label','優先程度');
  priority.append(el('strong','優先程度'));
  get('revision-band').after(priority);
  const filters=new Map();
  function focusInk(tone){
    workspace.dataset.priority=tone;
    for(const [key,button] of filters) button.setAttribute('aria-pressed',String(key===tone));
  }
  for(const [key,label] of Object.entries({all:'全部',correction:'訂正',detail:'建議',verify:'待辨識'})){
    const button=el('button',label);
    button.type='button';
    button.dataset.filter=key;
    button.onclick=()=>focusInk(workspace.dataset.priority===key?'all':key);
    filters.set(key,button);
    priority.append(button);
  }
  let priorityDoc;
  function refreshPriority(list){
    const tones=new Set(list.flatMap(sheet=>sheet.entries.map(note=>note.tone)));
    if(unreadable.length) tones.add('verify');
    priority.hidden=!tones.size;
    for(const [key,button] of filters) button.disabled=key!=='all' && !tones.has(key);
    if(priorityDoc!==list[0].doc || !tones.has(workspace.dataset.priority)) focusInk('all');
    priorityDoc=list[0].doc;
  }

  const reviewActions=el('div','','folio-review-actions');
  reviewActions.id='folio-review-actions';
  get('revision-band').prepend(reviewActions);
  const dockResize=new ResizeObserver(()=>{
    workspace.style.setProperty('--dock',siteHeader.classList.contains('folio-header')?'0px':dock.offsetHeight+'px');
  });
  dockResize.observe(dock);
  const saveList=get('book-options');
  const saveMenu=FolioControls.menu(get('save-book'),saveList,{
    focusOnOpen:()=>saveList.querySelector('button:not([hidden])'),
  });
  saveList.addEventListener('click',async event=>{
    const kind=event.target.closest('button')?.dataset.kind;
    saveMenu.close(!!kind);
    if(kind && !busy){
      try {
        const doc=current();
        if(doc?.savedExample && !['txt','html'].includes(kind))await Lesson.hydrate(doc);
        if(current()===doc)EssayBook.save(kind);
      }
      catch(error){status(error.message,true);}
    }
  });
  function sheets(){
    return [{doc:current(),grid,scroll,entries},...others].sort((a,b)=>(a.doc.source?.page||1)-(b.doc.source?.page||1));
  }
  function readingTop(){
    const panel=get('inspect-page');
    const headerBottom=siteHeader.classList.contains('folio-header') ? siteHeader.getBoundingClientRect().bottom : dock.getBoundingClientRect().bottom;
    return Math.max(headerBottom,
      panel && !panel.hidden && paper.closest('.compare-spread') && innerWidth<760 ? panel.getBoundingClientRect().bottom : 0);
  }
  function visibleDoc(){
    if(!others.length)return current();
    const top=readingTop();
    const cell=!info.hidden && selected && gridButton(selected);
    if(cell){
      const r=cell.getBoundingClientRect();
      if(r.bottom>top && r.top<innerHeight)return current();
    }
    let best=0,doc=current();
    for(const item of sheets()){
      const rect=item.scroll.getBoundingClientRect();
      const height=Math.min(rect.bottom,innerHeight)-Math.max(top,rect.top);
      if(height>best){best=height;doc=item.doc;}
    }
    return doc;
  }
  async function activateVisible(){
    const doc=visibleDoc();
    const other=others.find(s=>s.doc===doc);
    if(other)await selectSheet(other);
  }
  function refreshDesk(){
    info.hidden=true;
    const list=sheets();
    unreadable=list.flatMap(({doc})=>doc.result.cells
      .filter(OCRReview.unreadable)
      .sort((a,b)=>b.column-a.column || a.row-b.row)
      .map(cell=>({doc,id:cell.cell_id})));
    refreshPriority(list);
    suspects.hidden=!unreadable.length;
    suspects.textContent='待辨識 '+unreadable.length+' 格';
    suspects.title='跳到下一個待辨識的字格';
    const doc=list[0].doc;
    refreshModels(doc);
    gradePicker.update(Grades.target(doc));
    const legacy=Grades.legacy(doc.result.essay_markup?.level);
    const grade=get('result-grade');
    grade.title=legacy?'舊批註未指定年級。選擇學段後可重新批改。':'選擇批改學段';
    if(legacy) grade.setAttribute('aria-label','重新批改學段 '+grade.textContent+'，舊批註未指定年級');
    gradePicker.node.hidden=!doc.result.ocr_completed;
    const heading=metadata(doc).title || doc.result.essay_markup?.title || EssaySource.heading(doc.result);
    get('result-name').textContent=doc.historyKey ? '歷史紀錄 · '+heading : heading || '未命名作文';
    saveList.querySelector('[data-kind=json]').hidden=!!doc.historyKey;
    const n=list.length;
    menu.querySelector('small').textContent=n+' 頁';
    const annotated=list.some(s=>s.doc.result.essay_markup);
    menu.querySelector('[data-kind=html] .save-label').textContent=annotated?'下載批改稿':'下載辨識稿';
    get('view-manuscript').textContent='核對文字';
  }
  function showRewrite(item, heading, body){
    heading.textContent='成語　'+item.term;
    body.replaceChildren();
    function row(label, ...content){
      const line=el('span');
      line.append(el('b',label), ...content);
      body.append(line);
    }
    const at=item.rewrite.indexOf(item.term);
    row('原句',item.quote);
    row('改寫',item.rewrite.slice(0,at),el('mark',item.term),item.rewrite.slice(at+item.term.length));
    row('詞義',item.meaning);
    row('用法',item.location);
  }

  function context(id,entry){
    const cell=selectedCell();
    if(!cell)return;

    const verify=OCRReview.unreadable(cell);
    const label=verify ? '待辨識' : entry?.label || '原字';
    const quote=entry?.item?.quote || cell.text;
    info.dataset.kind=verify?'verify':entry?.tone || 'plain';
    const rewrite=!verify && entry?.type==='idiom' && typeof entry.item.rewrite==='string' &&
      entry.item.rewrite.includes(entry.item.term);
    info.classList.toggle('idiom-rewrite',rewrite);
    const heading=info.querySelector('strong'), body=info.querySelector('span');
    if(rewrite){
      showRewrite(entry.item,heading,body);
    } else {
      const canvas=info.querySelector('canvas');
      const c=canvas.getContext('2d');
      c.clearRect(0,0,96,96);
      const [x,y,r,b]=cell.bbox || [];
      if(normalizedImage) {
        c.drawImage(normalizedImage,x,y,r-x,b-y,0,0,96,96);
      }
      else if(current()?.savedExample){
        const owner=current();
        requestInk(owner).then(image=>{
          if(current()===owner && selected===id)c.drawImage(image,x,y,r-x,b-y,0,0,96,96);
        }).catch(()=>status('無法讀取原稿筆跡。',true));
      }
      heading.textContent=label+'　'+(entry?.type==='page' || !quote ? '' : '「'+quote+'」');
      body.textContent=verify
        ? '這格筆跡尚未辨清，請對照原稿。'
        : [
            entry?.type==='replace' ? '改為「'+entry.change+'」' : entry?.change,
            entry?.reason || (!entry && '右起第 '+(current().result.template.columns-cell.column)+' 欄，第 '+(cell.row+1)+' 格'),
          ].filter(Boolean).join('\n');
    }
    info.hidden=false;
    info.children[1].scrollTop=0;
    get('edit-glyph').hidden=!!entry && !verify;
    OriginalFile.highlight(current(),id);
  }
  async function nextUnreadable(){
    if(busy || !unreadable.length)return;
    const index=unreadable.findIndex(item=>item.doc===current() && item.id===selected);
    const target=unreadable[(index+1)%unreadable.length];
    if(target.doc!==current()){
      try{await activate(docs.indexOf(target.doc));}
      catch(error){status(error.message,true);return;}
    }
    if(target.doc===current()){
      open(target.id,null,true);
      (target.doc.historyKey ? info.lastElementChild : get('edit-glyph')).focus({preventScroll:true});
    }
  }
  get('edit-glyph').onclick=()=>openCellReview(selected);
  info.lastElementChild.onclick=()=>closeReason();

  function checkTitle(row) {
    const label = row.querySelector('h3');
    row.querySelector('button').hidden = !row.clientWidth || label.scrollWidth <= label.clientWidth;
  }
  const titleSize = new ResizeObserver(entries => entries.forEach(({target}) => checkTitle(target)));
  for (const row of document.querySelectorAll('.title-row')) {
    const label = row.querySelector('h3');
    titleSize.observe(row,{box:'border-box'});
    new MutationObserver(() => checkTitle(row)).observe(label,{childList:true});
    row.querySelector('button').onclick = () => {
      get('title-text').textContent = label.textContent;
      get('title-detail').showModal();
    };
  }

  function el(tag, text, style) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (style) node.className = style;
    return node;
  }

  function decorate(entry, sheet) {
    const {ids, unsure, type, label, change} = entry;
    const optional = entry.tone === 'detail';
    const pageNote = type === 'page';
    const sections = [];
    for (const id of pageNote ? ['c00_r00'] : ids) {
      const button = sheet ? sheet.grid.querySelector('[data-cell-id="'+CSS.escape(id)+'"]') : gridButton(id);
      if (!button) continue;
      if (!pageNote) {
        if (!sheet) {
          if (!marks.has(id)) marks.set(id,[]);
          marks.get(id).push(entry);
        }
        if (type === 'delete' || type === 'replace' || !button.dataset.ink) button.dataset.ink = unsure ? 'verify' : type;
        button.setAttribute('aria-expanded','false');
      }
      button.setAttribute('aria-label',button.getAttribute('aria-label') + '，' + label + ' ' + change +
        (entry.reason ? '，'+entry.reason : ''));
      const col = Number(button.style.gridColumn)-1, row = Number(button.style.gridRow)-1;
      const last = sections.at(-1);
      if (last && last.col === col) last.end = row+1;
      else sections.push({button,col,row,end:row+1});
    }
    // Deletions remain selectable on the glyph without taking a margin lane.
    if (type === 'delete') return;
    sections.forEach(({button,col,row,end},index) => {
      const side = el('span','', 'side-note');
      side.dataset.kind = unsure ? 'verify' : type;
      side.dataset.tone = entry.tone;
      side.setAttribute('aria-hidden','true');
      if (optional) side.classList.add('optional');
      if (!index) side.append(el('span',change,'ink-text'));
      if (!pageNote && type !== 'insert' && (end-row>1 || sections.length>1 || optional || type === 'punctuation')) {
        side.classList.add('range');
      }
      side.dataset.reviewRegion = 'advice';
      side.onclick = event => {
        event.stopPropagation();
        if (sheet) return selectSheet(sheet,button.dataset.cellId,sheet.entries.indexOf(entry));
        open(button.dataset.cellId,entry);
      };
      button.append(side);
      entry.parts.push({side,col,row,end,length:Array.from(side.textContent).length});
    });
  }

  function columnOffset() {
    const left = Math.abs(scroll.scrollLeft);
    return Math.max(0,offsets.findIndex(end=>end>left+.5)-1);
  }

  function measure() {
    // The first observer delivery can precede app.js while this panel is hidden.
    const width = paper.clientWidth;
    if (!width) return;
    const doc = current();
    if (!doc?.result) return;
    const {columns,rows} = doc.result.template;
    const zoom = doc.enlarged ?? (innerWidth<760);
    for(const item of sheets()) item.doc.enlarged=zoom;
    scope.hidden = false;
    scope.textContent = zoom ? '整頁' : '放大';
    scope.setAttribute('aria-pressed', String(zoom));
    get('column-status').textContent = columns+' × '+rows+' 格';
    for (const key of ['previous-columns','next-columns','continue-columns']) get(key).hidden = true;
    paper.classList.toggle('magnified',zoom);
    sizePage({doc,grid,scroll,entries},width,zoom);
    for (const sheet of others) sizePage(sheet,width,zoom);

  }

  function sizePage({doc,grid,scroll,entries},available,zoom) {
    const {columns,rows} = doc.result.template;

    const remaining = innerHeight - siteHeader.offsetHeight - 42;
    const height = Math.max(160,remaining-28);
    const edge = available < 520 ? 6 : 14;
    const usableHeight = height-edge*2-2;
    const maxSquare = Math.max(44, usableHeight/rows*1.52);
    const visibleRows = zoom ? Math.max(1,(usableHeight-10)/maxSquare) : rows;
    const {widths,notes,units} = Folio.layout(columns,rows,entries,visibleRows);
    // In enlarged view a margin and a text column must share the same pitch.
    // Otherwise snapping one edge leaves a partial character at the other edge.
    if(zoom) widths.forEach((w,i)=>{ widths[i]=Math.ceil(w); });
    const lanes = new Set(notes.map(n=>n.part.col));
    for (const button of grid.querySelectorAll('.cell')) button.classList.toggle('has-margin',lanes.has(+button.style.gridColumn-2));
    const fit = Math.min((available-edge*2-2)/units,usableHeight/rows);
    const minSize = Math.max(innerWidth<760 ? 36 : 44,fit*1.52);
    // Fit complete character + annotation tracks at the right reading edge.
    const capacity = Math.max(1,Math.floor((available-2)/minSize));
    let tracks=0;
    for(let col=columns-1;col>=0;col--){
      if(tracks && tracks+widths[col]>capacity)break;
      tracks+=widths[col];
    }
    const size = zoom ? Math.floor((available-2)/tracks*64)/64 : Math.floor(fit*64)/64;
    grid.style.setProperty('--square',size+'px');
    scroll.style.setProperty('--edge',edge+'px');
    grid.style.gridTemplateColumns = widths.map(w=>w*size+'px').join(' ');
    if (doc===current()) {
      offsets = [0];
      for (let col=columns-1;col>=0;col--) offsets.push(offsets.at(-1)+widths[col]*size);
    }
    scroll.style.width = zoom ? available+'px' : Math.min(available, Math.ceil(size*units+edge*2+2))+'px';
    scroll.style.height = Math.ceil(size*rows+edge*2+2)+'px';
    for (const {part:{side,row,end},inset,start,extent} of notes) {
      side.style.height = extent*size+'px';
      side.style.setProperty('--span',(end-row)*size+'px');
      side.style.left = (1+inset)*size+'px';
      side.style.top = (start-row)*size+'px';
      side.style.setProperty('--anchor',(row-start)*size+'px');
    }
    if (!zoom) scroll.scrollTo(0,0);
    scroll.onscroll = zoom ? () => syncColumnFocus(grid,scroll) : null;
    syncColumnFocus(grid,scroll);
  }

  // Keep Tab on a readable column when a phone user pans away from the
  // selected character. Arrow navigation still reaches the complete sheet.
  function syncColumnFocus(grid,frame) {
    const left=frame.getBoundingClientRect().left+frame.clientLeft;
    const right=left+frame.clientWidth;
    let first;
    const stop=grid.querySelector('.cell[tabindex="0"]');
    for(const column of grid.children){
      const cell=column.firstElementChild;
      if(!cell) continue;
      const rect=cell.getBoundingClientRect();
      // A rounded fractional track may expose a sliver of the next
      // column. Keep it out of the tab order until its centre is visible.
      const centre=(rect.left+rect.right)/2;
      const outside=centre<left || centre>right;
      if(column.inert!==outside) column.inert=outside;
      if(!outside) first ??= cell;
    }
    if(first && stop?.parentElement.inert){
      stop.tabIndex=-1;
      first.tabIndex=0;
    }
  }

  function reveal(button) {
    if (!current()?.enlarged) return;
    const box = button.getBoundingClientRect(), frame = scroll.getBoundingClientRect();
    if (box.left < frame.left+4 || box.right > frame.right-4) scroll.scrollLeft += (box.left+box.right-frame.left-frame.right)/2;
    if (box.top < frame.top+4 || box.bottom > frame.bottom-4) scroll.scrollTop += (box.top+box.bottom-frame.top-frame.bottom)/2;
  }

  function locate(id, focus = true) {
    const button = id && gridButton(id);
    if (!button) return;
    selectCell(id);
    reveal(button);
    if (focus) {
      button.parentElement.inert=false;
      button.focus({preventScroll:true});
    }
  }

  function restoreColumns(offset) {
    if (!scroll.clientWidth) return;
    scroll.scrollLeft = -(offsets[offset] || 0);
    const anchor = selected && gridButton(selected);
    if (anchor) reveal(anchor);
  }

  scope.onclick = () => {
    const doc = current();
    const enlarged = !doc.enlarged;
    for (const page of OriginalFile.siblings(doc)) page.enlarged=enlarged;
    measure();
    const button = selected && gridButton(selected);
    if (button) reveal(button);
  };

  // Only the current page owns the editor. Neighbours use the same cells, notes
  // and geometry, then acquire the editor on interaction without scrolling away.
  let others = [];
  function clearPages() {
    for (const sheet of others) sheet.scroll.remove();
    for (const label of paper.querySelectorAll('.sheet-label')) label.remove();
    others = [];
    paper.classList.remove('continuous');
  }
  function jumpToPage() {
    if (!others.length) return;
    if (others.some(s=>s.doc.source.page<current().source.page)) {
      scroll.scrollIntoView({block:'start',behavior:'instant'});
    } else window.scrollTo({top:0,behavior:'instant'});
  }
  async function selectSheet(sheet,id,noteIndex) {
    if (busy || !sheet.scroll.isConnected) return;
    const top = sheet.scroll.getBoundingClientRect().top;
    const {scrollLeft,scrollTop} = sheet.scroll;
    try {
      await activate(docs.indexOf(sheet.doc));
      if (current()!==sheet.doc) return;
      scroll.scrollTo(scrollLeft,scrollTop);
      window.scrollBy({top:scroll.getBoundingClientRect().top-top,behavior:'instant'});
      if (id) {
        const note = entries[noteIndex];

        open(id,note);
      }
    } catch (error) { status(error.message,true); }
  }
  function pageStack(doc) {
    clearPages();
    scroll.dataset.page=doc.source?.page || 1;
    const pages = OriginalFile.siblings(doc);
    paper.classList.add('continuous');
    let anchor=scroll;
    for (const page of pages) {
      const label = el('div','', 'sheet-label');
      const number=page.source?.page || 1;
      const total=page.source?.total_pages || pages.length;
      label.append(el('span',pages.length===1 && total>1 ? '僅第 '+number+' 頁' : number+' / '+total+' 頁'));
      let frame = scroll;
      if (page!==doc) {
        const otherGrid=el('div','','continuation-grid');
        otherGrid.setAttribute('role','group');
        otherGrid.setAttribute('aria-label','第 '+page.source.page+' 頁作文格位');
        frame=el('div','','grid-scroll');
        frame.dataset.page=page.source.page;
        const wrap=el('div','','grid-paper');
        wrap.append(otherGrid);
        frame.append(wrap);
        const show=OCRRevision.showing(page);
        const notes=show ? Folio.notesFor(page.result.essay_markup,EssaySource.manuscript(page.result),EssaySource.markCells) : [];
        const sheet={doc:page,grid:otherGrid,scroll:frame,entries:notes};
        drawGrid(otherGrid,page.result,show,page.proofCell,id=>selectSheet(sheet,id));
        notes.forEach(note=>decorate(note,sheet));
        others.push(sheet);
      }
      if (page.source?.page<doc.source?.page) scroll.before(frame,label);
      else {
        if(frame!==scroll) anchor.after(frame);
        frame.after(label);
        anchor=label;
      }
    }
  }
  function setView(mode) {
    for (const page of OriginalFile.siblings(current())) page.view=mode;
  }

  function paint(doc, show) {
    expanded = null;
    entries = [];
    marks.clear();
    for (const button of grid.querySelectorAll('[data-ink],.cell:has(.side-note)')) {
      delete button.dataset.ink;
      button.removeAttribute('aria-expanded');
      button.setAttribute('aria-label',button.dataset.baseLabel);
      button.querySelectorAll('.side-note').forEach(side=>side.remove());
    }
    const opened = doc !== previous || !doc.reading;
    previous = doc;
    doc.reading = true;
    get('open-tools').textContent='進階工具';
    if (show) {
      const review = doc.result.essay_markup;
      entries = Folio.notesFor(review, EssaySource.manuscript(doc.result), EssaySource.markCells);
      entries.forEach(entry=>decorate(entry));
      const hint = get('revision-view');
      hint.hidden = !entries.some(entry=>entry.reason);
      const discarded=review.discarded || 0;
      const unplaced=review.comments?.filter(comment=>comment.needs_review).length || 0;
      const remaining=[discarded && discarded+' 則未採用',unplaced && unplaced+' 則未定位'].filter(Boolean);

      get('open-tools').textContent=['進階工具',...remaining].join(' · ');
      if (!doc.revisionStatus) {
        get('revision-status').textContent =
          !entries.length ? '這次沒有標出修改或評語' : '';
      }
    }
    pageStack(doc);
    refreshDesk();
    measure();
    if (selected && opened && scroll.clientWidth) locate(selected,false);

    if (doc.freshInk && !reduce.matches) {
      const box = scroll.getBoundingClientRect();
      const targets = grid.querySelectorAll('[data-ink=replace],[data-ink=insert],[data-ink=delete],.cell:has(.side-note)');
      let index = 0;
      for (const target of targets) {
        const r = target.getBoundingClientRect();
        if (!r.width || r.top >= innerHeight || r.bottom <= 0 || r.left < box.left || r.right > box.right) continue;
        target.style.setProperty('--pen-delay',Math.min(index++,5)*65+'ms');
        target.classList.add('new-ink');
      }
    }
    doc.freshInk = false;
  }

  function open(id,requested,jump=false) {
    if(busy || current()?.revisionRunning)return;
    if(!OCRRevision.showing(current()) && current().view==='manuscript' && current().result.essay_markup)
      return openCellReview(id);
    const choices=marks.get(id) || [];
    const choice=requested===null ? null : requested || choices[choices.indexOf(expanded)+1] || choices[0];
    const same=choice && expanded===choice;
    closeReason(false);
    locate(id,!jump);
    if(same && !jump)return;
    expanded=choice;
    for(const cell of choice?.ids || [])gridButton(cell)?.setAttribute('aria-expanded','true');
    context(id,choice);
    if(!current()?.historyKey && OCRReview.unreadable(selectedCell()) && get('inspect-page').hidden){
      OriginalFile.compare(current(),get('view-original')).then(()=>frameSelection(jump));
    }
    // Keep a wrapped note on the selected column when reading a magnified page.
    if (choice?.parts.length) {
      const col = Number(gridButton(id).style.gridColumn)-1;
      const part = choice.parts.find(part=>part.col===col);
      if (part) reveal(part.side);
    }
    frameSelection(jump);
  }
  function frameSelection(jump=false){
    const button=selected && gridButton(selected);
    if(!button || info.hidden)return;
    requestAnimationFrame(()=>{
      if(!button?.isConnected)return;
      const r=button.getBoundingClientRect(), top=readingTop()+10;
      const bottom=Math.max(top+44,info.hidden ? innerHeight-8 : info.getBoundingClientRect().top-8);
      if(r.top<top || r.bottom>bottom || jump){
        const target=Math.max(scroll.getBoundingClientRect().top-top,Math.min(r.top-top-(bottom-top)*.4,
          scroll.getBoundingClientRect().bottom-bottom));
        window.scrollBy({top:target,behavior:'instant'});
      }
    });
  }

  function clearSelection() {
    if (busy || !current()) return;
    closeReason(false);
    selectCell(null);
    current().proofCell=null;
    OriginalFile.highlight(current(),null);
  }

  // Keep selected ink and the original marker in sync when clicking the paper or scan background.
  document.addEventListener('click',event=>{
    if (event.defaultPrevented || typeof selected==="undefined" || !selected || !(event.target instanceof Element)) return;
    const target=event.target;
    if (target.closest('button,a,input,select,summary,[role=dialog],.reading-context')) return;
    if (target.closest('#workspace .compare-spread,#workspace #manuscript-view') ||
        target.matches('#workspace')) clearSelection();
  });
  function closeReason(restore=true) {
    for(const cell of expanded?.ids || [])gridButton(cell)?.setAttribute('aria-expanded','false');
    expanded=null;
    info.hidden=true;
    if(restore && selected)locate(selected);
  }
  grid.addEventListener('keydown',event => {
    if (!info.hidden && event.key==='Escape') {event.preventDefault();closeReason();}
  });
  get('cell-review').addEventListener('close', () => gridButton(selected)?.focus({preventScroll:true}));
  grid.addEventListener('focusin',event => {
    const id = event.target.dataset.cellId;
    if (id && id !== selected && !busy) {
      selectCell(id);
    }
  });
  grid.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key) || busy)return;
    queueMicrotask(()=>{
      const id=selected;
      if(!id || !grid.contains(document.activeElement))return;
      closeReason(false);
      context(id,marks.get(id)?.[0]);
      const rect=gridButton(id).getBoundingClientRect();
      if(rect.top<readingTop() || rect.bottom>innerHeight)window.scrollBy(0,rect.top-(innerHeight+readingTop())/2);
    });
  });
  const resizer = new ResizeObserver(measure);
  for (const node of [get('revision-band'),document.querySelector('.result-bar'),get('status'),get('document-rail')]) {
    if (node) resizer.observe(node);
  }
  window.addEventListener('resize', () => {
    const active = document.activeElement;
    const anchor = grid.contains(active) ? active :
      expanded || get('cell-review').open ? gridButton(selected) : null;
    measure();
    if (anchor && scroll.clientWidth) reveal(anchor);
  });
  function annotatedPage(doc,force=false) {
    const annotated=OCRRevision.showing(doc) || (force && OCRRevision.showing({...doc,view:'markup'}));
    if(!annotated && !force)return '';
    let notes=[];
    if(annotated){
      const sheet=sheets().find(s=>s.doc===doc);
      if(sheet && OCRRevision.showing(doc)) notes=sheet.entries;
      else {
        const offscreen=el('div');
        drawGrid(offscreen,doc.result,true,null,()=>{});
        notes=Folio.notesFor(doc.result.essay_markup,EssaySource.manuscript(doc.result),EssaySource.markCells);
        for(const note of notes)decorate(note,{grid:offscreen,entries:notes});
      }
    }
    return OCRPrint.annotated(doc.result,notes,metadata(doc).title || doc.name);
  }
  window.Notebook = {nextUnreadable,frameSelection,visibleDoc,clearSelection,activateVisible,jumpToPage,clearPages,setView,annotatedPage, paint, measure, open, locate, columnOffset, restoreColumns, closeReason};
})();
