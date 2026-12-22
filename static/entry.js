// Both the animated excerpt and the opened review use the same personal record.
window.Lesson = (() => {
  const lesson = document.querySelector('#lesson');
  const grid = document.querySelector('#lesson-grid');
  const stages = [...document.querySelectorAll('.lesson-nav button')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const caption = lesson.querySelector('figcaption');
  caption.replaceChildren();
  document.querySelector('#example-figure')?.remove();
  let cover, tasks=[];
  function stop(){tasks.forEach(clearTimeout);tasks=[];}
  function set(n){
    lesson.dataset.phase=n;
    stages.forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.phase===n)));
  }
  function play(){
    stop();
    if(reduced.matches){set(3);return;}
    set(1);
    tasks=[setTimeout(()=>set(2),1450),setTimeout(()=>set(3),3050)];
  }
  function display(data, paper) {
    const cells=new Map(data.cells.map(c=>[c.cell_id,c]));
    const byColumn=n=>data.cells.filter(c=>c.column===n).sort((a,b)=>a.row-b.row);
    // Two excerpts from Drive 05, reflowed into the small nine-column cover only.
    const body=[...byColumn(16),...byColumn(15),...byColumn(14).slice(0,9)];
    const end=byColumn(5).filter(c=>c.text);
    const lines=[byColumn(19).filter(c=>c.text)];
    for(const section of [body,end]){
      for(let i=0;i<section.length;i+=9) lines.push(section.slice(i,i+9));
    }
    const mark=data.essay_markup.marks.find(m=>m.kind==='delete' && m.cell_ids.length===1);
    const source=EssaySource.manuscript(data);
    const question=data.essay_markup.comments.find(c=>!c.needs_review && EssaySource.markCells(c,source).length);
    const anchor=question && cells.get(EssaySource.markCells(question,source)[0]);
    for(const [i,line] of lines.entries()){
      const column=document.createElement('div');
      column.className='ruled';
      column.style.setProperty('--n',i);
      for(let j=0;j<9;j++){
        const cell=document.createElement('span');
        column.append(cell);
        const c=line[i===0 ? j-1 : j];
        if(!c?.text) continue;
        cell.textContent=c.text;
        const [x,y,r,b]=c.bbox;
        const ink=document.createElement('canvas');
        ink.width=r-x-6; ink.height=b-y-6;
        ink.getContext('2d').drawImage(paper,x+3,y+3,ink.width,ink.height,0,0,ink.width,ink.height);
        cell.append(ink);
        if(mark && c===cells.get(mark.cell_ids[0]) && c.text===mark.quote){
          cell.className='proof';
          cell.insertAdjacentHTML('beforeend','<svg viewBox="0 0 40 40"><path pathLength="1" d="M16 3V37 M24 3V37"/></svg>');
        }
        if(question && c===anchor){
          const note=document.createElement('em');
          note.className='question';
          note.textContent=question.note;
          cell.append(note);
        }
      }
      grid.append(column);
    }
    const label=document.createElement('span');
    label.textContent='手寫稿節錄';
    caption.replaceChildren('〈'+data.metadata.title+'〉',label);
  }
  const pages = new Map();
  const listing = document.createElement('section');
  listing.id = 'examples';
  listing.hidden = true;
  listing.setAttribute('aria-labelledby','examples-title');
  document.getElementById('welcome').after(listing);

  function showCatalog(files) {
    listing.innerHTML = `<header><div><h1 id="examples-title" tabindex="-1">手寫批改範例</h1>
      <p></p></div><a href="#upload">開始使用</a></header><div class="example-shelf"></div>`;
    const shelf = listing.querySelector('.example-shelf');
    listing.querySelector('p').textContent = 'Google Drive 原稿 · '+files.length+' 份作文';
    for (const item of files) {
      const first = item.pages[0];
      const entry = document.createElement('article');
      entry.innerHTML = `<a class="sample-cover"><img alt="" loading="lazy"><b></b><span></span></a>
        <div class="sample-pages"></div>`;
      const cover = entry.querySelector('a');
      cover.href = '#example/'+first.id;
      if(first.normalized) cover.querySelector('img').src = first.normalized;
      cover.querySelector('b').textContent = item.filename;
      cover.querySelector('span').textContent = item.title;
      const links = entry.querySelector('.sample-pages');
      for (const page of item.pages) {
        const link = document.createElement('a');
        link.href = '#example/'+page.id;
        link.textContent = '第 '+page.source.page+' 頁';
        link.setAttribute('aria-label',item.filename+' '+link.textContent+'批改');
        links.append(link);
      }
      for (const n of item.blank) {
        const note = document.createElement('span');
        note.textContent = '第 '+n+' 頁空白';
        links.append(note);
      }
      const view = OriginalFile.button('原檔');
      view.setAttribute('aria-label','查看原檔 '+item.filename);
      view.onclick = async () => {
        view.disabled=true;
        try {const book=cloud ? remoteBook(item) : await ensure(first.id);if(!listing.hidden)OriginalFile.open(book,1,[],view);}
        catch {view.textContent='重新讀取原檔';}
        finally {view.disabled=false;}
      };
      links.append(view);
      shelf.append(entry);
    }
  }
  const cloud=document.body.dataset.instance==='cloud' && document.body.dataset.source==='platform';
  const personal=document.body.dataset.instance==='personal';
  const pending=new Map();
  let catalog;
  async function read(url){
    const response=await OCRLocal.request(url,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('無法讀取範例，請重新登入或稍後重試。');
    return response.json();
  }
  // Keep PDF identity stable across reader/grade switches. No disk cache for student data.
  const originals=new Map();
  function remoteBook(item){
    const name=item.filename;
    if(originals.has(name))return originals.get(name);
    const key=name.slice(0,-4);
    let pdf,scans;
    const book={
      async loadPages(){
        const data=await read('/api/drive/'+key+'-pages');
        if(data.sha256!==item.sha256 || data.filename!==name)throw Error('頁面版本不符');
        return documentPageFiles(data);
      },
      loadFile(){
        return pdf??=read('/api/drive/'+key+'-pdf').then(async data=>{
          if(data.filename!==name || data.sha256!==item.sha256)throw Error('原檔版本不符');
          const file=await decodeFile(data);
          if(data.points&&window.EdgeScan)EdgeScan.samples.set(file,data.points);
          return file;
        }).catch(e=>{pdf=null;throw e;});
      },
      loadScans(){
        return scans??=read('/api/drive/'+key+'-scans').catch(e=>{scans=null;throw e;});
      }
    };
    originals.set(name,book);
    return book;
  }
  async function hydrate(doc){
    if(!cloud || !doc?.savedExample || doc.result.normalized)return;
    const {book}=pages.get(doc.savedExample);
    const scans=await book.loadScans();
    for(const d of (doc.modelVersions?.flat() || [doc])){
      const src=scans[d.savedExample];
      if(!/^data:image\/(jpeg|png|webp);base64,/.test(src))throw Error('原稿影像不完整');
      d.result.original=d.result.normalized=src;
    }
  }
  let thumbnails;
  function showThumbnails(){
    if(!cloud)return;
    thumbnails??=read('/api/drive/index').then(data=>{
      for(const item of data.files){
        const first=item.pages[0];
        const img=listing.querySelector('a[href="#example/'+CSS.escape(first.id)+'"] img');
        if(img)img.src=first.normalized;
      }
    }).catch(()=>{thumbnails=null;listing.querySelector('p').textContent='縮圖暫時無法載入，仍可點選作文。';});
  }
  async function ensure(id){
    if(pages.has(id))return pages.get(id).book;
    const summary=catalog.files.find(item=>item.pages.some(p=>p.id===id));
    if(!summary)throw Error('找不到這份範例。');
    const name=summary.filename;
    if(!pending.has(name)){
      const key=name.slice(0,-4);
      pending.set(name,read('/api/drive/'+key+'-read').then(async item=>{
        if(item.filename!==name)throw Error('範例檔名不符。');
        const pack=item.levelsPack;
        if(pack?.filename!==name)throw Error('批註檔名不符。');
        await register(item,summary,pack);
      }).finally(()=>pending.delete(name)));
    }
    await pending.get(name);
    return pages.get(id).book;
  }
  // Fetch in parallel with the selected book. No paid endpoint is used here.
  const packs=new Map();
  async function openSample(id){
    if(cloud || !document.body.dataset.levelPacks)return ensure(id);
    const key=id.split('-')[0];
    if(!packs.has(key)) packs.set(key,read('/api/drive/'+key+'-levels').catch(error=>{
      packs.delete(key);
      throw error;
    }));
    const [book,pack]=await Promise.all([ensure(id),packs.get(key)]);
    if(book.pack)return;
    if(pack.filename!==book.filename)throw Error('批註檔名不符。');
    book.pack=Grades.prepare(book.pages,pack);
  }
  async function decodeFile(item){

    const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(item.content) :
      Uint8Array.from(atob(item.content),c=>c.charCodeAt(0));
    const file = new File([bytes],item.filename,{type:'application/pdf'});
    if(await fileSHA256(file)!==item.sha256) throw Error();
    return file;
  }
  async function register(item,summary,pack){
    const validated=[];
    const file=summary ? null : await decodeFile(item);
    if(summary && item.sha256!==summary.sha256)throw Error('範例版本不符');
    // The sample title ends at the first empty square after the heading.
    // Keep isolated marks elsewhere in the column on the transcript itself.
    const first=item.pages[0];
    const cells=first.cells.filter(c=>c.column===first.template.columns-1).sort((a,b)=>a.row-b.row);
    const title=EssaySource.heading(first);
    if(title && item.title===cells.map(c=>c.text).join('')){
      item.title=title;
      for(const page of item.pages)page.metadata.title=title;
    }
    const book = Object.assign(summary ? remoteBook(summary) : {file},
      {filename:item.filename,title:item.title,pages:item.pages});
    const numbers = new Set(item.blank);
    for (const page of item.pages) {
      page.original = page.normalized;
      validateRecord(page,!!summary);
      if (page.source.filename!==item.filename || numbers.has(page.source.page) || pages.has(page.id) ||
          page.source.total_pages!==item.pages.length+item.blank.length ||
          page.id!==item.filename.replace(/\.pdf$/i,'')+'-'+page.source.page ||
          !OCRFixtures.matchesGridReview(page,EssaySource)) throw Error();
      numbers.add(page.source.page);
      validated.push(page);
    }
    if (item.ocr_versions?.length) {
      const versions=item.ocr_versions.map(version=>({...version,pages:version.pages.map((result,index)=>{
        const original=item.pages[index];
        if (!original || result.id!==original.id || result.source.page!==original.source.page ||
            result.source.filename!==item.filename) throw Error('範例模型版本與原稿頁次不符。');
        return {...result,original:original.original,normalized:original.normalized};
      })}));
      book.versions=EssayBook.parse({format:'composition-book',schema_version:3,index:0,pages:item.pages,ocr_versions:versions}).versions;
    }
    if(pack)book.pack=Grades.prepare(validated,pack);
    for(const page of validated)pages.set(page.id,{page,book});
  }
  async function load(){
    if(!personal && !cloud)return;
    if(cloud){
      lesson.setAttribute('aria-busy','true');
      caption.textContent='正在載入手寫稿…';
    }
    if(!await templatesReady)throw Error();
    catalog=cloud ? startupData.catalog : await read('/api/local/market-example');
    if(catalog.version!==3 || !Array.isArray(catalog.files))throw Error();
    for(const item of catalog.files){
      if(cloud)item.title=EssaySource.heading(item.heading)||item.title;
      else await register(item);
    }
    showCatalog(catalog.files);
  }
  async function showCover(){
    await ready;
    if(!catalog || cover)return cover;
    cover=loadCover().catch(()=>{
      cover=null;
      lesson.removeAttribute('aria-busy');
      caption.textContent='手寫稿節錄暫時無法載入。';
    });
    return cover;
  }
  async function loadCover(){
    const book=cloud ? remoteBook(catalog.files.find(f=>f.pages[0].id===catalog.defaultId)) : await ensure(catalog.defaultId);
    const featured=cloud ? {page:catalog.excerpt} : pages.get(catalog.defaultId);
    const paper=new Image();
    paper.src=featured.page.normalized;
    await paper.decode();
    display(featured.page,paper);
    lesson.removeAttribute('aria-busy');

    play();
    const view=OriginalFile.button('查看原檔');
    view.id='example-original';
    view.onclick=()=>OriginalFile.open(book,featured.page.source?.page || 1,[],view);
    caption.append(view);
    if(current()?.imported) OriginalFile.sync(current());
  }
  stages.forEach(b=>b.addEventListener('click',()=>{stop();set(+b.dataset.phase);}));
  reduced.addEventListener('change',play);
  const ready=load().catch(()=>{
    lesson.removeAttribute('aria-busy');
    catalog=null;
    pages.clear();
    caption.textContent='手寫範例暫時無法載入。';
    if(personal || cloud){
      listing.innerHTML='<header><div><h1 id="examples-title" tabindex="-1">手寫批改範例</h1>'+
        '<p role="status">Drive 範例暫時無法讀取。</p></div><button type="button">重新載入</button></header>';
      listing.querySelector('button').onclick=()=>location.reload();
    }
  });
  function originalFor(result){
    if (!result?.source) return;
    for (const {page,book} of pages.values()) {
      if(result.source.filename===page.source.filename && result.source.page===page.source.page &&
         ((book.loadScans && result.id===page.id && !page.normalized && !result.normalized) || (page.normalized && result.original===page.original && result.normalized===page.normalized))) return book;
    }
  }
  function uploadSamples() {
    if(cloud && catalog)return catalog.files.map(item=>({file:{name:item.filename},title:item.title,
      blankCount:item.blank.length,pageCount:item.pages.length+item.blank.length,loadFile:()=>remoteBook(item).loadFile()}));
    return [...pages.values()].filter(({page,book})=>page===book.pages[0])
      .map(({page,book})=>({file:book.file,title:book.title,blankCount:page.source.total_pages-book.pages.length,pageCount:page.source.total_pages}));
  }
  return {ready,hydrate,showThumbnails,openSample,showCover,originalFor,uploadSamples,get available(){return !!catalog;},get defaultId(){return catalog?.defaultId;},
    ensure,has:id=>pages.has(id) || Boolean(cloud && catalog && catalog.files.some(item=>item.pages.some(p=>p.id===id))),copyBook(id){
      if(!pages.has(id)) throw Error('找不到這一頁的手寫範例。');
      const {book}=pages.get(id);
      const index=book.pages.findIndex(page=>page.id===id);
      if(book.pack)return structuredClone({...book.pack,index});
      return structuredClone({pages:book.pages,index,versions:book.versions || []});
    }};
})();
