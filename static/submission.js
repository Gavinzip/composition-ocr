// One file is one essay. Pages retain their source addresses through preparation.
window.Submission = (() => {
  const options=()=>({level:Grades.preferred(),genre:'other',instructions:'',title:''});
  // USD estimates only. The 16-page OCR sample and the eight-essay split grading
  // example have different billing units. Round only when displaying.
  const perPage = Object.freeze({luna:0.00119820625,terra:0.008586125,sol:0.017172875,reducto:0.002});
  // Same token volume as Luna. Terra and Sol use the rate ratios from the OCR benchmark.
  const reviewRates = Object.freeze({luna:1,terra:10,sol:20});
  function estimate(reader, pages, essays, grader='luna') {
    if (!Object.hasOwn(reviewRates,grader)) throw Error('找不到批改費率。');
    const perEssay=0.001183925*reviewRates[grader];
    if (!Object.hasOwn(perPage,reader)) throw Error('找不到讀圖費率。');
    const rate=perPage[reader];
    return {
      perThousand: ((rate + perEssay) * 1000).toFixed(2),
      total:(pages*rate+essays*perEssay).toFixed(5)
    };
  }

  function create(file,list,remove) {
    const tile=document.createElement('article');
    tile.className='submission';
    tile.innerHTML='<div class="page-stack"></div><div class="file-line"><b></b><button type="button">移除</button></div><p role="status"></p>';
    tile.querySelector('b').textContent=file.name;
    tile.querySelector('button').onclick=remove;
    list.append(tile);
    const group={file,tile,pages:[],docs:[],controller:new AbortController()};
    if(list.classList.contains('example-shelf'))group.card=BatchShelf.mount(group,inspect);
    state(group,'waiting','等待處理');
    return group;
  }
  function state(group,key,message) {
    group.state=key;
    group.tile.dataset.state=key;
    group.tile.querySelector('p').textContent=message;
    if(key==='queued')group.submitted=true;
    group.tile.querySelector('.file-line button').hidden=group.submitted || ['reading','grading','done','partial'].includes(key);
    group.card?.update(key);
    if (key !== 'preparing' && key !== 'reading') activePage(group);
  }
  function activePage(group,page) {
    if (group.activePage === page) return;
    group.activePage?.button.removeAttribute('aria-current');
    page?.button.setAttribute('aria-current','page');
    group.activePage=page;
  }
  function release(group) {
    OriginalFile.close();
    group.controller.abort();
    group.pages.forEach(p=>{if(p.url)URL.revokeObjectURL(p.url);});
    group.tile.remove();
  }
  function inspect(group,page,button=page.button) {
    if(page.doc) {
      if(group.card)OCRHome.rememberBatch(button);
      return openDoc(page.doc);
    }
    return OriginalFile.open(OriginalFile.source(page),page.source.page,group.pages,button);
  }
  async function openDoc(doc){
    await activate(docs.indexOf(doc),true);
    OCRHome.showResults();
  }
  function addPage(group,page) {
    page.url=URL.createObjectURL(page.file);
    const button=page.button=document.createElement('button');
    button.type='button';
    if(group.card)button.innerHTML='<small></small>';
    else {
      button.innerHTML='<figure><img alt=""><i></i></figure><small></small>';
      button.querySelector('img').src=page.url;
    }
    button.setAttribute('aria-label',page.source.filename+'，開啟第 '+page.source.page+' 頁');
    button.querySelector('small').textContent='第 '+page.source.page+' 頁';
    button.onclick=()=>inspect(group,page);
    if(group.card)group.card.add(page);
    else group.tile.querySelector('.page-stack').append(button);
  }
  async function prepare(group,personal,remaining) {
    const {file,controller}=group;
    try {
      if(document.body.dataset.instance==='cloud' && file.size>4*1024*1024)
        throw Error('雲端版每個檔案上限 4 MB，請壓縮後再選。');
      state(group,'preparing','正在讀取原稿');
      const local=personal&&window.EdgeScan ? await EdgeScan.split(group,remaining) : {};
      if(local.overflow)throw Error('每批最多 50 頁，請分批選擇。');
      const pages=local.pages || (/\.(pdf|tiff?)$/i.test(file.name) ? await readDocumentPages(file) :
        [{file,source:{filename:file.name,page:1,total_pages:1}}]);
      if (controller.signal.aborted) return;
      if(pages.length>remaining)throw Error('每批最多 50 頁，請分批選擇。');
      group.pages=pages;
      pages.forEach(p=>addPage(group,p));
      let active=0;
      for(const p of pages){
        if (controller.signal.aborted) return;
        activePage(group,p);
        state(group,'preparing','正在定位格線　'+p.source.page+' / '+pages.length);
        if(personal){
          try{
            if(p.empty)throw Object.assign(Error(),{code:'empty_page'});
            p.scope??=await Luna.prepare(p.file,options(),controller.signal);
          } catch(error) {
            if(error.code!=='empty_page') throw error;
            const label=p.button.querySelector('small');
            label.textContent=group.card ? '空白頁' : label.textContent+' · 空白';
            p.button.setAttribute('aria-label',p.button.getAttribute('aria-label')+'，空白頁不送出');
            p.button.classList.add('empty-page');
            continue;
          }
        }
        active++;
      }
      if(!active) return state(group,'empty','未見正文筆跡，不送出');
      if(group.submitted) state(group,'queued','等待辨識');
      else state(group,'ready',active+' 頁待批改'+(active<pages.length && !group.card?'，已略過空白頁':''));
    }catch(e){
      if(!controller.signal.aborted)state(group,'error',e.userMessage || e.name==='Error' ? e.message : '無法讀取稿紙，請重新選檔。');
    }
  }
  return {create,state,activePage,prepare,release,get options(){return options()},openDoc,estimate};
})();

// Source files belong to this tab, never to the OCR payload or exported review.
// A page File identifies its original even for two uploads with identical names.
window.OriginalFile = (() => {
  const books = new WeakMap();
  function bind(file,pages) {
    const book={file,images:pages.map(p=>p.file)};
    for(const page of pages) books.set(page.file,book);
  }
  // Keep uploaded copies separate, even when the file names and bytes match.
  function siblings(doc) {
    const book = doc.archive || (doc.file ? books.get(doc.file) : doc.savedExample && window.Lesson?.originalFor(doc.result));
    if (!book) return [doc];
    if (!doc.result?.ocr_completed) return [doc];
    return docs.filter(d=>d.result?.ocr_completed &&
      (d.archive || (d.file ? books.get(d.file) : d.savedExample && window.Lesson?.originalFor(d.result)))===book)
      .sort((a,b)=>a.source.page-b.source.page);
  }
  function source(doc) {
    if(doc?.historyKey) return;
    if(doc?.archive) return doc.archive;
    if(doc?.file) return books.get(doc.file) || {file:doc.file,images:[doc.file]};
    const example=window.Lesson?.originalFor(doc?.result);
    if(example) return example;
    if(doc?.result?.original) return {images:[doc.result.original]};
  }
  let viewer;
  function init(){
    // The personal server may still have the previous HTML shell in memory.
    let panel=document.getElementById('inspect-page');
    if (panel instanceof HTMLDialogElement) {
      const aside=document.createElement('aside');
      aside.id=panel.id;
      aside.hidden=true;
      aside.append(...panel.childNodes);
      const close=aside.querySelector('form button');
      close.removeAttribute('autofocus');
      close.type='button';
      close.dataset.close='';
      aside.querySelector('form').replaceWith(close);
      panel.replaceWith(aside);
      panel=aside;
    }
    const spread=document.createElement('div');
    spread.className='compare-spread';
    const paper=document.getElementById('manuscript-view');
    let host,trigger,bookKey,followFrame,closing=false;
    const reveal=FolioControls.surface(panel,()=>({
      opacity:0,
      transform:matchMedia('(max-width:759px)').matches?'translateY(-12px)':'translateX(18px)',
    }),[260,185]);
    const dismiss=panel.querySelector('[data-close]');
    dismiss.setAttribute('aria-label','關閉原檔');
    const photo=panel.querySelector('img');
    const strips=panel.querySelector('details');
    const header=panel.querySelector('header');
    const title=header.querySelector('strong');
    header.insertAdjacentHTML('beforeend', `<nav aria-label="原檔操作">
      <button type="button" data-prev aria-label="上一頁">‹</button>
      <output aria-live="polite"></output>
      <button type="button" data-next aria-label="下一頁">›</button>
      <button type="button" data-zoom aria-pressed="false">放大</button>
      <a data-download>下載原檔</a>
    </nav>`);
    const viewport=document.createElement('div');
    viewport.className='original-viewport';
    viewport.tabIndex=0;
    viewport.setAttribute('aria-label','原檔頁面');
    photo.before(viewport);
    viewport.append(photo);
    const note=document.createElement('p');
    note.setAttribute('role','status');
    viewport.before(note);
    const prev=header.querySelector('[data-prev]'),next=header.querySelector('[data-next]');
    const counter=header.querySelector('output'), zoom=header.querySelector('[data-zoom]');
    const download=header.querySelector('[data-download]');
    const urls=new Map();
    let images=[],prepared=[],index=0,run=0,bookNumbers,overlays,markRun=0;
    const positionKeys=['left','top','width','height'];
    function clearMarks(){
      markRun++;
      for (const item of overlays?.items || []) item.node.remove();
      overlays=null;
    }
    const geometry=new WeakMap();
    // Shelf records are rectified tiles. Reconstruct the original PDF quadrilaterals
    // only when rectification reproduces exactly the same pixels. No OCR request.
    async function polygons(doc,image){
      const result=doc.result;
      if(doc.savedExample && result.pdfGrid && image instanceof Blob){
        const {digest,polygons}=result.pdfGrid;
        if(!geometry.has(result))geometry.set(result,fileSHA256(image).then(hash=>{
          if(hash!==digest || polygons.length!==result.cells.length)throw Error('頁面與格線版本不符');
          return result.cells.map((c,i)=>({cell_id:c.cell_id,original_polygon:polygons[i]}));
        }));
        return geometry.get(result);
      }
      if(!(image instanceof Blob) || result.original!==result.normalized)return result.cells;
      if(!geometry.has(result)){
        const form=new FormData();
        form.append('file',image);
        form.append('template_id',result.template.id);
        form.append('run_ocr','false');
        const job=OCRJob.request('/api/analyze',{method:'POST',body:form}).then(OCRJob.readJSON).then(page=>{
          if(page.normalized!==result.normalized)throw Error('無法核實格線');
          return page.cells;
        });
        geometry.set(result,job);
      }
      try{return await geometry.get(result);}
      catch(e){geometry.delete(result);throw e;}
    }
    const number=i=>bookNumbers?.[i] || i+1;
    const offset=n=>bookNumbers ? bookNumbers.indexOf(n) : n-1;
    function place(recenter){
      if (!overlays || overlays.i!==index) return;
      const {img,items}=overlays;
      const frame=img.parentNode;
      const sx=img.offsetWidth/img.naturalWidth,sy=img.offsetHeight/img.naturalHeight;
      for(const {node,points,active} of items) {
        const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
        const x=Math.min(...xs),y=Math.min(...ys);
        const w=(Math.max(...xs)-x)*sx,h=(Math.max(...ys)-y)*sy;
        const left=img.offsetLeft+x*sx,top=img.offsetTop+y*sy;
        [left,top,w,h].forEach((val,k)=>node.style[positionKeys[k]]=val+'px');
        if(!node.isConnected)frame.append(node);
        if(active && recenter && viewport.classList.contains('magnified')){
          viewport.scrollTo({left:left+w/2-viewport.clientWidth/2,
            top:frame.offsetTop-viewport.firstElementChild.offsetTop+top+h/2-viewport.clientHeight/2,
            behavior:'instant'});
        }
      }
    }
    async function refreshMarks(recenter=false){
      clearMarks();
      if(host!==paper || !images[index])return;
      const i=index, request=markRun;
      const active=current();
      if(!active)return;
      const doc=siblings(active).find(page=>(page.source?.page||1)===number(i));
      if(!doc)return;
      const img=viewport.children[i]?.querySelector('img');
      if(!img)return;
      const ids=new Map(doc.result.cells.filter(OCRReview.unreadable).map(cell=>[cell.cell_id,'unreadable']));
      if(active===doc && selected && !ids.has(selected))ids.set(selected,'selected');
      if(!ids.size){note.textContent='';return;}
      try{
        const [cells]=await Promise.all([polygons(doc,images[i]),img.decode()]);
        if(request!==markRun || host!==paper)return;
        const items=[];
        let missing=false;
        for (const cell of cells) {
          const kind=ids.get(cell.cell_id);
          if(!kind) continue;
          const points=cell.original_polygon;
          if(points?.length!==4 || points.some(point=>!point.every(Number.isFinite))){
            missing=true;
            continue;
          }
          const node=document.createElement('i');
          node.className='source-mark';
          node.dataset.kind=kind;
          node.dataset.cell=cell.cell_id;
          node.setAttribute('aria-hidden','true');
          items.push({node,points,active:active===doc && cell.cell_id===selected});
        }
        overlays={i,img,items};
        note.textContent=missing?'有格位無法定位，請比對原稿。':'';
        place(recenter);
      } catch {
        if(request===markRun)note.textContent='無法定位格線，請對照原稿筆跡。';
      }
    }
    function highlight(doc,id){
      if(host!==paper || !images.length)return;
      const i=offset(doc.source?.page||1);
      if(id && i!==index && images[i])showPage(i);
      else refreshMarks(!!id);
    }
    function release(){
      clearMarks();
      urls.forEach(url=>URL.revokeObjectURL(url));
      urls.clear();images=[];prepared=[];
      download.removeAttribute('href');
      viewport.replaceChildren();
      strips.querySelector('img').removeAttribute('src');
    }
    function address(obj){
      if(typeof obj==='string')return obj;
      if(urls.has(obj))return urls.get(obj);
      const url=URL.createObjectURL(obj);
      urls.set(obj,url);
      return url;
    }
    function positionPage(i){
      const page=viewport.children[i];
      if(!page) return;
      viewport.scrollTo({
        top:page.offsetTop-viewport.firstElementChild.offsetTop,
        left:viewport.classList.contains('magnified')?viewport.scrollWidth:0,
        behavior:'instant'
      });
    }
    function magnify(on){
      viewport.classList.toggle('magnified',on);
      zoom.setAttribute('aria-pressed',String(on));
      zoom.textContent=on?'適合視窗':'放大';
      positionPage(index);
      place(true);
    }
    function setPage(i) {
      index=i;
      prev.hidden=next.hidden=images.length<2;
      prev.disabled=i===0;next.disabled=i===images.length-1;
      counter.textContent=bookNumbers?'第 '+number(i)+' 頁':(i+1)+' / '+images.length;
      refreshMarks();
      strips.open=false;
      const stripImage=prepared[i]?.scope?.model_image;
      strips.hidden=!stripImage;
      const strip=strips.querySelector('img');
      if(stripImage) strip.src=stripImage;
      else strip.removeAttribute('src');
    }
    function sheet(i) {
      return paper.querySelector('.grid-scroll[data-page="'+number(i)+'"]');
    }
    function alignPaper(i){
      if(host===paper) sheet(i)?.scrollIntoView({block:'start',behavior:'instant'});
    }
    function showPage(i,movePaper=false){
      if(!images[i]) return;
      setPage(i);
      positionPage(i);
      if(movePaper) alignPaper(i);
    }
    // Follow the sheet being read. The right-hand pane can still be panned independently.
    function follow(){
      if (host!==paper || followFrame || !images.length || !sheet(index)) return;
      followFrame=requestAnimationFrame(()=>{
        followFrame=0;
        if (host!==paper) return;
        const nextPage=offset(Notebook.visibleDoc().source?.page||1);
        if (nextPage!==index && images[nextPage]) showPage(nextPage);
      });
    }
    function stacked(){return matchMedia('(max-width:759px)').matches;}
    function resize(){
      if(!host) return;
      if(host===paper) {
        spread.style.setProperty('--scan-height',panel.offsetHeight+'px');
        Notebook.measure();
      }
      positionPage(index);
      place(true);
    }
    const resizePanel=new ResizeObserver(resize);
    viewport.addEventListener('scroll',()=>{
      if(!images.length || viewport.hidden) return;
      const mid=viewport.getBoundingClientRect().top+viewport.clientHeight/2;
      const i=Array.from(viewport.children).findIndex(node=>node.getBoundingClientRect().bottom>=mid);
      if(i>=0 && index!==i) {setPage(i);alignPaper(i);}
    },{passive:true});
    function mountPages(i){
      const frag=document.createDocumentFragment();
      for (const [n,image] of images.entries()) {
        const frame=document.createElement('div');
        const img=photo.cloneNode(false);
        img.removeAttribute('id');
        img.alt=title.textContent+' 第 '+(n+1)+' 頁';
        img.loading=n===i?'eager':'lazy';
        img.onerror=()=>{frame.textContent='第 '+(n+1)+' 頁無法顯示';};
        img.src=address(image);
        frame.append(img);
        frag.append(frame);
      }
      viewport.replaceChildren(frag);
      note.textContent='';
      viewport.hidden=false;
      zoom.disabled=false;
      setPage(i);
      magnify(false);
    }
    zoom.onclick=()=>magnify(!viewport.classList.contains('magnified'));
    prev.onclick=()=>showPage(index-1,true);
    next.onclick=()=>showPage(index+1,true);
    panel.addEventListener('keydown',e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        if(viewport.classList.contains('magnified'))return;
        e.preventDefault();showPage(index+(e.key==='ArrowLeft'?-1:1),true);
      }
    });
    function onKey(e){
      if(e.key==='Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')){
        e.preventDefault();
        close(true);
      }
    }
    function close(focus=false){
      if(!host) return;
      if(focus){
        if(closing) return;
        closing=true;
        trigger?.setAttribute('aria-expanded','false');
        if(host===paper) sync(current());
        (trigger?.isConnected?trigger:document.getElementById('view-original'))?.focus({preventScroll:true});
        reveal.show(false,finishClose);
      } else finishClose();
    }
    function finishClose(){
      closing=false;
      reveal.stop();
      panel.inert=false;
      run++;
      resizePanel.disconnect();
      window.removeEventListener('scroll',follow);
      document.removeEventListener('keydown',onKey);
      cancelAnimationFrame(followFrame);
      followFrame=0;
      release();
      panel.hidden=true;
      const reading=host===paper;
      const anchor=reading && sheet(index);
      const before=anchor && anchor.getBoundingClientRect().top;
      spread.replaceWith(host);
      document.body.append(panel);
      if(trigger) trigger.setAttribute('aria-expanded','false');
      host=trigger=bookKey=null;
      if(reading){
        Notebook.measure();
        sync(current());
        if(anchor && before<innerHeight && scrollY>0) window.scrollBy(0,anchor.getBoundingClientRect().top-before);
      }
    }
    dismiss.onclick=()=>close(true);
    async function open(book,page=1,pagesForReview=[],button=document.activeElement){
      if(!book) return;
      const target=['manuscript-view','examples','welcome','select-work'].map(id=>document.getElementById(id))
        .find(node=>node?.getClientRects().length);
      if(!target) return;
      const key=book.loadFile || book.file || book.images[0];
      if(host===target && bookKey===key) {
        if(closing){
          closing=false;
          trigger?.setAttribute('aria-expanded','true');
          if(host===paper) sync(current());
          reveal.show(true);
          return;
        }
        if(button===trigger || button?.id==='view-original') return close(true);
        showPage(offset(page),true);
        return;
      }
      close();
      host=target;
      trigger=button;
      bookKey=key;
      bookNumbers=book.numbers;
      const id=++run;
      release();
      let file=book.file;
      panel.setAttribute('aria-label',file?'原檔對照':'紀錄頁圖');
      title.textContent='原稿';
      download.hidden=!file;
      if(file){download.href=address(file);download.download=file.name;}
      counter.textContent='';
      prev.hidden=next.hidden=strips.hidden=viewport.hidden=true;
      prepared=pagesForReview;
      zoom.disabled=true;
      note.textContent='正在開啟原稿…';
      const anchor=host===paper && sheet(offset(page));
      const before=anchor && anchor.getBoundingClientRect().top;
      host.before(spread);
      spread.append(host,panel);
      reveal.show(true);
      trigger?.setAttribute('aria-expanded','true');
      resizePanel.observe(panel);
      document.addEventListener('keydown',onKey);
      if(host===paper){
        sync(current());
        resize();
        if(anchor && (scrollY>0 || page>1)) {
          const header=document.querySelector('.site-header');
          const headerHeight=getComputedStyle(header).position==='sticky' ? header.offsetHeight : 0;
          const dock=document.querySelector('.reading-dock');
          const top=headerHeight+(header.classList.contains('folio-header')?0:dock.offsetHeight)+(stacked()?panel.offsetHeight+10:8);
          window.scrollBy({top:anchor.getBoundingClientRect().top-Math.max(top,Math.min(before,innerHeight*.3)),behavior:'instant'});
        }
        Notebook.frameSelection();
        window.addEventListener('scroll',follow,{passive:true});
      } else if(spread.getBoundingClientRect().top>innerHeight*.4) {
        spread.scrollIntoView({block:'start',behavior:'instant'});
      }
      try{
        if(book.loadFile && !file){
          const [pdf,rasters]=await Promise.all([book.loadFile(),book.loadPages()]);
          file=pdf;
          book.images=rasters.map(p=>p.file);
          if(id!==run || panel.hidden)return;
          book.file=file;
          panel.setAttribute('aria-label','原檔對照');
          download.href=address(file);download.download=file.name;download.hidden=false;
        }
        if(!book.images) {
          const pages=await readDocumentPages(file);
          book.images=pages.map(p=>p.file);
        }
        if(id!==run || panel.hidden)return;
        images=book.images;
        if(!images.length || (images.length>1 && !images[offset(page)])) throw Error();
        mountPages(images.length===1?0:offset(page));
        if(host===paper && (current()?.source?.page||1)===page){
          highlight(current(),selected);
        }
      }catch{
        if(id===run)note.textContent=file?'原稿無法預覽，請下載原檔查看。':'原稿載入失敗，請關閉後重試。';
      }
    }
    return {open,close,highlight,refreshMarks,get reading(){return host===paper && !closing;},get key(){return bookKey;}};
  }
  function open(...args){viewer??=init();return viewer.open(...args);}
  function close(){viewer?.close();}
  function compare(doc,button){return open(source(doc),doc.source?.page,[],button);}
  function button(label){
    const btn=document.createElement('button');
    btn.type='button';btn.textContent=label;
    btn.setAttribute('aria-expanded','false');
    btn.setAttribute('aria-controls','inspect-page');
    return btn;
  }
  function sync(doc){
    let btn=document.getElementById('view-original');
    if(!btn){
      btn=button('查看原檔');
      btn.id='view-original';
      const transcript=document.getElementById('view-manuscript');
      transcript.textContent='核對文字';
      document.querySelector('.result-actions').prepend(btn);
      btn.onclick=()=>compare(Notebook.visibleDoc(),btn);
    }
    const book=source(doc);
    if(viewer?.reading){
      if(viewer.key!==(book?.loadFile || book?.file || book?.images?.[0])) close();
      else viewer.refreshMarks();
    }
    btn.hidden=!book;
    btn.setAttribute('aria-expanded',String(!!viewer?.reading));
    btn.textContent=viewer?.reading?'收起原檔':'查看原檔';
  }
  return {bind,source,open,close,compare,button,sync,siblings,highlight:(doc,id)=>viewer?.highlight(doc,id)};
})();
