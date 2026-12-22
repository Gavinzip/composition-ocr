// One card per source file. Keep the same buttons and order as grading progresses.
window.BatchShelf = (() => {
  const titles=new WeakMap();
  function remember(file,title) { if(title)titles.set(file,title); }

  function mount(group,inspect) {
    const {tile,file}=group;
    const controls=tile.querySelector('.file-line');
    const pages=tile.querySelector('.page-stack');
    pages.className='sample-pages';
    const status=tile.querySelector('p');
    const cover=document.createElement('button');
    cover.type='button';
    cover.className='sample-cover';
    cover.innerHTML='<figure><img alt=""></figure><span></span>';
    cover.insertBefore(controls.querySelector('b'),cover.lastElementChild);
    cover.disabled=true;
    const original=OriginalFile.button('原檔');
    original.setAttribute('aria-label','查看原檔 '+file.name);
    original.disabled=true;
    original.onclick=()=>OriginalFile.open(OriginalFile.source(group.pages[0]),1,group.pages,original);
    controls.prepend(status);
    tile.replaceChildren(cover,controls,pages);
    pages.append(original);
    const read=document.createElement('button');
    read.type='button';
    read.className='read-batch-essay';
    read.textContent='閱讀批改稿';
    read.setAttribute('aria-label','閱讀批改稿 '+file.name);
    read.hidden=true;
    read.onclick=()=>inspect(group,first,read);
    controls.append(read);
    let first;
    cover.onclick=()=>inspect(group,first,cover);
    function add(page) {
      const button=page.button;
      original.before(button);
      original.disabled=false;
      if(!first) {
        first=page;
        cover.querySelector('img').src=page.url;
        cover.disabled=false;
      }
    }
    function update(key) {
      if(!first || key==='preparing' || key==='reading')return;
      const page=group.pages.find(p=>p.doc) || group.pages.find(p=>p.scope) || first;
      first=page;
      const result=page.doc?.result;
      const title=titles.get(file) || result?.metadata?.title || (result && EssaySource.heading(result)) || '';
      cover.querySelector('span').textContent=title;
      const action=key==='done'?'開啟批改稿':page.doc?'閱讀辨識稿':'查看原稿';
      cover.setAttribute('aria-label',action+' '+file.name+' '+title);
      const image=cover.querySelector('img');
      const src=page.scope?.image || page.url;
      if(image.getAttribute('src')!==src)image.src=src;
      if(key==='ready' || key==='queued')page.cover=cover.querySelector('figure');
      read.hidden=key!=='done';
      if(key==='done') {
        status.textContent='已完成';
        for(const p of group.pages) {
          if(!p.doc)continue;
          const label='第 '+p.source.page+' 頁';
          p.button.querySelector('small').textContent=label;
          p.button.setAttribute('aria-label',file.name+' '+label+'批改');
        }
      }
    }
    return {add,update};
  }

  function summary(done,total,failed,empty) {
    return ['已完成 '+done+' / '+total+' 篇',failed && failed+' 篇需要檢查',empty && empty+' 份空白']
      .filter(Boolean).join('　');
  }
  return {mount,remember,summary};
})();
