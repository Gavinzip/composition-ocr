window.Grades=(()=>{
  const labels={primary34:'國小三、四年級',primary56:'國小五、六年級',middle:'國中',high:'高中',auto:'依原稿',elementary:'國小（舊紀錄）'};
  const legacy=k=>k==='auto'||k==='elementary';
  const choices=Object.keys(labels).filter(k=>!legacy(k));
  const key='essay.grade.'+(document.body.dataset.member||document.body.dataset.instance||'default');
  function preferred(){
    try {
      const value=localStorage.getItem(key);
      if(choices.includes(value)) return value;
    } catch {}
    return 'primary56';
  }
  function target(doc){
    const current=doc.result.essay_markup?.level;
    return [current,doc.essayOptions?.level].find(level=>choices.includes(level)) || preferred();
  }
  function remember(value){
    if(!choices.includes(value)) return;
    try {localStorage.setItem(key,value)} catch {}
    upload?.update(value);
  }
  function picker(id,onSelect){
    const node=document.createElement('div');
    node.className='grade-picker glide-picker';
    node.innerHTML='<button type="button" class="ocr-model-trigger tray-trigger" aria-expanded="false"></button><div class="control-tray model-choices" hidden><div class="model-choices-label">批改學段</div></div>';
    const [trigger,list]=node.children;
    trigger.id=id+'-grade';
    list.id=trigger.id+'-options';
    // A non-modal chooser owns focus until a grade is chosen or dismissed.
    trigger.setAttribute('aria-haspopup','dialog');
    list.setAttribute('role','dialog');
    list.setAttribute('aria-label','批改學段');
    trigger.setAttribute('aria-controls',list.id);
    const buttons=choices.map(value=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.textContent=labels[value];
      btn.onclick=()=>{menu.close(true);onSelect(value)};
      list.append(btn);
      return btn;
    });
    const highlight=FolioControls.highlight(list,'button','button[aria-current=true]');
    const menu=FolioControls.menu(trigger,list,{inside:node,focusOnOpen(){
      highlight.place(undefined,false);
      return list.querySelector('[aria-current=true]')||buttons[0];
    }});
    list.onkeydown=e=>{
      const index=buttons.indexOf(document.activeElement);
      const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:buttons.length-1}[e.key];
      if(typeof next==='number'){
        e.preventDefault();
        buttons[Math.max(0,Math.min(next,buttons.length-1))].focus();
      }
    };
    function update(value){
      trigger.textContent=labels[value];
      trigger.setAttribute('aria-label','批改學段 '+labels[value]);
      buttons.forEach((b,i)=>b.setAttribute('aria-current',String(choices[i]===value)));
    }
    return {node,update};
  }
  let upload;
  function mountUpload(){
    upload=picker('upload',remember);
    upload.update(preferred());
    const reader=document.getElementById('upload-reader');
    if(reader) reader.append(upload.node);
    else document.querySelector('#select-work .entry-title').after(upload.node);
  }
  // A version belongs to the whole essay, including order and exact grid ownership.
  const books=new WeakMap();
  function signature(pages){
    return JSON.stringify(pages.map(page=>EssaySource.manuscript(page.result)));
  }
  function versions(pages){
    const book=books.get(pages[0]);
    if(!book || pages.length!==book.results.length ||
        pages.some((d,i)=>d.result!==book.results[i]) || signature(pages)!==book.signature) return new Map();
    return book.versions;
  }
  function activate(pages,version){
    pages.forEach((doc,i)=>{
      doc.result.essay_markup=version.reviews[i];
      doc.essayOptions={...version.options};
      doc.view='markup';
      doc.imported=false;
      doc.revisionStatus='';
      doc.revisionError=false;
      delete doc.reading;
    });
  }
  function sequence(first,multi){
    if(!multi)return [first];
    const primary=first==='primary34'?'primary34':'primary56';
    return [...new Set([first,primary,'middle','high'])];
  }
  async function collect(pages,options,levels,request){
    const start=signature(pages);
    const results=pages.map(d=>d.result);
    const variants=new Map();
    for(const level of levels){
      const config={...options,level};
      const response=await request(config,variants.size);
      const reviews=pages.length===1?[response]:response;
      if(start!==signature(pages) || pages.some((d,i)=>d.result!==results[i]) ||
          reviews.length!==pages.length || reviews.some((r,i)=>r.level!==level ||
          r.original_text!==EssaySource.manuscript(results[i]).text)) throw Error('稿件或學段已變更，未套用批註。');
      variants.set(level,{options:config,reviews:reviews.map(r=>AdvicePolicy.interpret(r))});
      books.set(pages[0],{results,signature:start,versions:variants});
    }
    return variants.get(options.level);
  }
  return {mountUpload,picker,preferred,target,remember,labels,legacy,sequence,versions,collect,activate};
})();
if(document.body.dataset.member){
  const logout=document.getElementById('logout');
  const channel=new BroadcastChannel('essay-account');
  channel.onmessage=()=>location.reload();
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  logout.onclick=async()=>{
    if(!confirm('登出會清除分頁中的稿件，請先儲存。確定登出？')) return;
    try{
      const response=await fetch('/api/account/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      if(!response.ok) throw Error();
      if((await response.json()).revoked===false)alert('本站已解除連接。遠端撤銷未確認，請在 ChatGPT 設定核對。');
      channel.postMessage('logout');
      location.replace('/account');
    } catch {alert('登出失敗，請再試一次。')}
  };
}
