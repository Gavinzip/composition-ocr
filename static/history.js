// Activated only for a signed-in personal account with history enabled.
(() => {
  if(document.body.dataset.history!=='enabled')return;
  const member=document.body.dataset.member;
  const nav=document.createElement('button');
  nav.id='show-history';
  nav.type='button';
  nav.textContent='歷史紀錄';
  nav.setAttribute('aria-haspopup','dialog');
  $('mobile-menu').before(nav);
  const dialog=document.createElement('dialog');
  dialog.id='essay-history';
  dialog.setAttribute('aria-labelledby','history-heading');
  dialog.innerHTML=`
    <header><h2 id="history-heading">歷史紀錄</h2><button type="button" aria-label="關閉歷史紀錄">關閉</button></header>
    <p class="history-subtitle">批改完成後自動儲存文字與批註。原稿須另外保存。</p>
    <input type="search" maxlength="120" aria-label="搜尋作文標題" placeholder="搜尋作文標題" autofocus>
    <p role="status"></p><ul></ul><button type="button" class="older" hidden>載入更多</button>`;
  document.body.append(dialog);
  const search=dialog.querySelector('input'), list=dialog.querySelector('ul');
  const message=dialog.querySelector('[role=status]'), more=dialog.querySelector('.older');
  const notice=document.createElement('div');
  notice.id='history-save-status';
  notice.setAttribute('role','status');
  notice.hidden=true;
  document.body.append(notice);
  const hint=document.createElement('p');
  hint.className='history-hint';
  hint.textContent='批改後自動儲存文字與批註。若要保留原稿，請在離開前到歷史紀錄選「另存原稿」。';
  $('upload-error').before(hint);

  async function request(path='',method='GET',body) {
    const headers={'X-Member-ID':member};
    const original=body instanceof File;
    if(original) {
      headers['Content-Type']='application/octet-stream';
      headers['X-Save-Original']='yes';
    } else if(body) headers['Content-Type']='application/json';
    const r=await fetch('/api/history'+path,{method,headers,body:original?body:JSON.stringify(body),
      signal:AbortSignal.timeout(20000),mode:'same-origin',cache:'no-store'});
    if(!r.ok) {
      if(r.status===401 || r.status===403) throw Error('登入已變更，請重新登入後再試。');
      if(r.status===413) throw Error('資料超過 4 MB，無法保存。');
      const data=await r.json().catch(()=>null);
      throw Error(typeof data?.detail==='string'?data.detail:'暫時無法存取歷史紀錄。');
    }
    return r.headers.get('content-type')?.startsWith('application/octet-stream') ? r.blob() : r.json();
  }

  const failures=new Map();
  let pending=0, timer, generation=0, searchTimer;
  function progress() {
    clearTimeout(timer);
    notice.hidden=false;
    if(failures.size) {
      const [id,retry]=failures.entries().next().value;
      notice.textContent=failures.size+' 篇尚未存入歷史紀錄。';
      notice.append(action('重試儲存',()=>{failures.delete(id);retry();}));
    } else if(pending) notice.textContent='正在儲存批改紀錄…';
    else {
      notice.textContent='已存入歷史紀錄';
      timer=setTimeout(()=>{notice.hidden=true;},2600);
    }
  }
  function completed(pages) {
    if(pages.some(d=>d.historyKey || d.savedExample))return;
    const id=crypto.randomUUID();
    const doc=pages[0];
    const heading=metadata(doc).title || doc.result.essay_markup.title || EssaySource.heading(doc.result) ||
      Array.from(EssaySource.manuscript(doc.result).text).slice(0,20).join('');
    const title=Array.from(heading.trim()).slice(0,120).join('') || '未命名作文';
    const snapshot=HistoryRecord.snapshot(pages,title);
    async function write() {
      pending++;
      progress();
      try {
        await request('/'+id,'PUT',snapshot);
        doc.savedHistoryIds??=new Set();
        doc.savedHistoryIds.add(id);
        if(dialog.open) refresh();
      } catch {
        failures.set(id,write);
      } finally {
        pending--;
        progress();
      }
    }
    return write();
  }
  window.EssayHistory={completed(pages){
    // A storage failure must not change the grading result or resubmit it.
    try { return completed(pages); }
    catch { notice.hidden=false; notice.textContent='未存入歷史紀錄，請先下載批改稿。'; }
  }};

  function action(label,fn) {
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.onclick=async()=>{
      button.disabled=true;
      try { await fn(); }
      catch(error) { message.textContent=error.message || '操作未完成，請再試一次。'; }
      finally { button.disabled=false; }
    };
    return button;
  }
  // Retain only the open transcript. Live drafts and batch page objects stay intact.
  function discardTranscripts(matches) {
    const shown=current();
    for(let i=docs.length-1;i>=0;i--) {
      if(docs[i].historyKey && matches(docs[i]))docs.splice(i,1);
    }
    active=docs.indexOf(shown);
    if(shown && active<0) {
      Notebook.closeReason(false);
      Notebook.clearPages();
      selected=null;
      $('grid').replaceChildren();
      $('paragraphs').replaceChildren();
      $('result-name').textContent=$('document-source').textContent='';
      $('workspace').hidden=true;
      $('resume-work').hidden=true;
      if(!$('results').hidden)OCRHome.showPicker();
    }
    tabs();
  }
  async function reopen(id) {
    if(busy || current()?.revisionRunning)throw Error('請等目前的工作完成再開啟。');
    const revision=generation;
    const book=await request('/'+id);
    if(!dialog.open || revision!==generation || busy)return;
    const pages=HistoryRecord.restore(book,templates,id);
    const start=docs.length;
    docs.push(...pages);
    try { await activate(start,true); }
    catch(error) { docs.splice(start,pages.length); tabs(); throw error; }
    discardTranscripts(doc=>doc.archive!==pages[0].archive);
    dialog.close();
    OCRHome.showResults();
  }
  const date=new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  function row(item) {
    const li=document.createElement('li'), path='/'+item.id;
    const link=action(item.title,()=>reopen(item.id));
    link.className='history-title';
    const meta=document.createElement('small');
    meta.textContent=[date.format(new Date(item.created)),Grades.labels[item.level],item.pages+' 頁'].join(' · ');
    link.append(meta);
    const controls=document.createElement('div');
    const source=docs.find(doc=>doc.savedHistoryIds?.has(item.id));
    const file=source && OriginalFile.source(source)?.file;
    if(item.original) {
      controls.append(action('下載原稿',async()=>{
        const blob=await request(path+'/original');
        const a=document.createElement('a');
        a.download=item.title+'.'+item.original;
        a.href=URL.createObjectURL(blob);
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      }),action('移除原稿',async()=>{
        if(!confirm('刪除這份原稿？文字與批註會保留。'))return;
        await request(path+'/original','DELETE');
        await refresh();
      }));
    } else if(file instanceof File) {
      controls.append(action('另存原稿',async()=>{
        if(!confirm('將「'+file.name+'」完整原檔存入個人歷史紀錄？包含未批改的頁面與原稿上的個人資料。'))return;
        await request(path+'/original','PUT',file);
        await refresh();
      }));
    }
    controls.append(action('改名',async()=>{
      const title=prompt('作文標題',item.title)?.trim();
      if(!title || title===item.title)return;
      if(Array.from(title).length>120) throw Error('標題請勿超過 120 字。');
      await request(path,'PATCH',{title});
      for(const page of docs.filter(d=>d.historyKey===item.id)) {
        page.name=page.source.filename=metadata(page).title=page.essayOptions.title=title;
      }
      if(current()?.historyKey===item.id)render();
      await refresh();
    }),action('刪除',async()=>{
      if(!confirm('確定刪除「'+item.title+'」的歷史紀錄與已保存的原稿？刪除後無法復原。'))return;
      await request(path,'DELETE');
      source?.savedHistoryIds.delete(item.id);
      discardTranscripts(doc=>doc.historyKey===item.id);
      await refresh();
    }));
    li.append(link,controls);
    return li;
  }
  async function refresh(append=false) {
    const version=++generation;
    if(!append)list.replaceChildren();
    message.textContent='正在讀取…';
    more.hidden=true;
    try {
      const params=new URLSearchParams({q:search.value.trim(),offset:list.children.length});
      const {items,more:hasMore}=await request('?'+params);
      if(version!==generation || !dialog.open)return;
      list.append(...items.map(row));
      more.hidden=!hasMore;
      message.textContent=list.children.length ? '' : search.value.trim() ? '找不到相符的標題。' : '還沒有批改紀錄。';
    } catch(error) {
      if(version!==generation)return;
      message.textContent=error.message;
      message.append(action('重新載入',()=>refresh()));
    }
  }
  nav.onclick=()=>{dialog.showModal();refresh();};
  dialog.querySelector('header button').onclick=()=>dialog.close();
  dialog.onclose=()=>{generation++;clearTimeout(searchTimer);list.replaceChildren();};
  more.onclick=()=>refresh(true);
  search.oninput=()=>{generation++;clearTimeout(searchTimer);searchTimer=setTimeout(()=>refresh(),200);};
})();
