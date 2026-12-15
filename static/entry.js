// Both the animated excerpt and the opened review use the same personal record.
window.Lesson = (() => {
  const lesson = document.querySelector('#lesson');
  const grid = document.querySelector('#lesson-grid');
  const stages = [...document.querySelectorAll('.lesson-nav button')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const caption = lesson.querySelector('figcaption');
  caption.replaceChildren();
  document.querySelector('#example-figure')?.remove();
  let record, tasks=[];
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
          cell.insertAdjacentHTML('beforeend','<svg viewBox="0 0 40 40"><path pathLength="1" d="M6 4Q17 21 35 37 M34 3Q20 24 5 35"/></svg><em>刪</em>');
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
      cover.querySelector('img').src = first.normalized;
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
      view.onclick = () => OriginalFile.open(pages.get(first.id).book,1,[],view);
      links.append(view);
      shelf.append(entry);
    }
  }
  async function load(){
    if(document.body.dataset.instance!=='personal') return;
    const response=await OCRLocal.request('/api/local/market-example');
    if(!response.ok || !await templatesReady) throw Error();
    const catalog = await response.json();
    // A legacy single review cannot establish the fixed-grid source or page identity.
    if(catalog.version!==3 || !Array.isArray(catalog.files)) throw Error();
    for (const item of catalog.files) {
      const file = new File([Uint8Array.from(atob(item.content),c=>c.charCodeAt(0))],item.filename,{type:'application/pdf'});
      if(await fileSHA256(file)!==item.sha256) throw Error();
      // The sample title ends at the first empty square after the heading.
      // Keep isolated marks elsewhere in the column on the transcript itself.
      const first=item.pages[0];
      const cells=first.cells.filter(c=>c.column===first.template.columns-1).sort((a,b)=>a.row-b.row);
      const title=EssaySource.heading(first);
      if(title && item.title===cells.map(c=>c.text).join('')){
        item.title=title;
        for(const page of item.pages)page.metadata.title=title;
      }
      const book = {file, title:item.title, pages:item.pages};
      const numbers = new Set(item.blank);
      for (const page of item.pages) {
        page.original = page.normalized;
        validateRecord(page);
        if (page.source.filename!==file.name || numbers.has(page.source.page) || pages.has(page.id) ||
            page.source.total_pages!==item.pages.length+item.blank.length ||
            page.id!==file.name.replace(/\.pdf$/i,'')+'-'+page.source.page ||
            !OCRFixtures.matchesGridReview(page,EssaySource)) throw Error();
        numbers.add(page.source.page);
        pages.set(page.id,{page,book});
      }
      if (item.ocr_versions?.length) {
        const versions=item.ocr_versions.map(version=>({...version,pages:version.pages.map((result,index)=>{
          const original=item.pages[index];
          if (!original || result.id!==original.id || result.source.page!==original.source.page ||
              result.source.filename!==file.name) throw Error('範例模型版本與原稿頁次不符。');
          return {...result,original:original.original,normalized:original.normalized};
        })}));
        book.versions=EssayBook.parse({format:'composition-book',schema_version:3,index:0,pages:item.pages,ocr_versions:versions}).versions;
      }
    }
    const featured = pages.get(catalog.defaultId);
    const paper=new Image();
    paper.src=featured.page.normalized;
    await paper.decode();
    showCatalog(catalog.files);
    display(featured.page,paper);
    record=featured.page;
    play();
    const view=OriginalFile.button('查看原檔');
    view.id='example-original';
    view.onclick=()=>OriginalFile.open(featured.book,record.source.page,[],view);
    caption.append(view);
    if(current()?.imported) OriginalFile.sync(current());
  }
  stages.forEach(b=>b.addEventListener('click',()=>{stop();set(+b.dataset.phase);}));
  reduced.addEventListener('change',play);
  const ready=load().catch(()=>{
    record=null;
    pages.clear();
    caption.textContent='手寫範例暫時無法載入。';
    if(document.body.dataset.instance==='personal'){
      listing.innerHTML='<header><div><h1 id="examples-title" tabindex="-1">手寫批改範例</h1>'+
        '<p role="status">本機的 Drive 範例暫時無法讀取。</p></div><button type="button">重新載入</button></header>';
      listing.querySelector('button').onclick=()=>location.reload();
    }
  });
  function originalFor(result){
    if (!result?.source) return;
    for (const {page,book} of pages.values()) {
      if(result.source.filename===page.source.filename && result.source.page===page.source.page &&
         result.original===page.original && result.normalized===page.normalized) return book;
    }
  }
  function uploadSamples() {
    return [...pages.values()].filter(({page,book})=>page===book.pages[0])
      .map(({page,book})=>({file:book.file,title:book.title,pageCount:page.source.total_pages}));
  }
  return {ready,originalFor,uploadSamples,get available(){return !!record;},get defaultId(){return record?.id;},
    has:id=>pages.has(id),copyBook(id){
      if(!pages.has(id)) throw Error('找不到這一頁的手寫範例。');
      const {book}=pages.get(id);
      const index=book.pages.findIndex(page=>page.id===id);
      return structuredClone({pages:book.pages,index,versions:book.versions || []});
    }};
})();
