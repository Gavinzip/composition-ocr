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
  function picker(id,onSelect,items=labels,caption='批改學段'){
    const model=items!==labels;
    const values=model?Object.keys(items):choices;
    const node=document.createElement('div');
    node.className='grade-picker glide-picker';
    node.innerHTML='<button type="button" class="ocr-model-trigger tray-trigger" aria-expanded="false"></button><div class="control-tray model-choices" hidden><div class="model-choices-label">批改學段</div></div>';
    const [trigger,list]=node.children;
    trigger.id=model?'upload-grader':id+'-grade';
    list.firstElementChild.textContent=caption;
    list.id=trigger.id+'-options';
    // A non-modal chooser owns focus until a grade is chosen or dismissed.
    trigger.setAttribute('aria-haspopup','dialog');
    list.setAttribute('role','dialog');
    list.setAttribute('aria-label',caption);
    trigger.setAttribute('aria-controls',list.id);
    const buttons=values.map(value=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.textContent=items[value];
      if(model) btn.dataset.grader=value;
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
      trigger.textContent=items[value];
      if(model || id==='upload'){
        const label=document.createElement('span');
        label.textContent=model?'批改模型':'學段';
        trigger.prepend(label);
      }
      trigger.setAttribute('aria-label',caption+' '+items[value]);
      buttons.forEach((b,i)=>b.setAttribute('aria-current',String(values[i]===value)));
    }
    return {node,update};
  }
  let upload, grader="luna";
  function mountUpload(){
    upload=picker('upload',remember);
    upload.update(preferred());
    const reader=document.getElementById('upload-reader');
    if(reader){
      const control=picker('upload',value=>{
        grader=value;
        control.update(value);
        reader.dispatchEvent(new Event('graderchange'));
      },{luna:'Luna',terra:'Terra',sol:'Sol'},'批改模型');
      control.update(grader);
      reader.append(control.node,upload.node);
    }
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
      doc.revisionStatus=version.reviews[i].missing_coaching?'此版本只有訂正，寫作建議尚未完成。':'';
      doc.revisionError=false;
      delete doc.reading;
    });
  }
  // The protected pack carries OCR glyphs and reviews only. Geometry and images
  // always come from the same verified manuscript as the original-file viewer.
  function prepare(originals,pack){
    const readers=new Set();
    const editions=pack.versions.map(({readings,levels})=>{
      if(readings.length!==originals.length)throw Error('範例頁數不符。');
      const pages=originals.map((base,i)=>{
        const {cells,audit,id,source}=readings[i];
        if(id!==base.id || Object.keys(cells).length!==base.cells.length)throw Error('範例格數不符。');
        const page={...base,recognition_source:source,ai_runs:[audit],timing:{ocr_seconds:audit.elapsed_seconds},
          cells:base.cells.map(c=>{
            const glyph=cells[c.cell_id];
            if(glyph!==null && typeof glyph!=='string')throw Error('範例缺少格位。');
            const text=glyph??'';
            return {...c,text,raw_text:text,ocr_text:text,blank:glyph==='',reference_text:null,
              needs_review:glyph===null,vision_uncertain:glyph===null,review_reason:glyph===null?'此格筆跡存疑，請對照原稿。':''};
          })};
        for(const level of choices){
          const review=levels[level]?.[i];
          if(review?.level!==level || levels[level].length!==originals.length ||
             !OCRFixtures.matchesGridReview({...page,essay_markup:review},EssaySource))
            throw Error('範例批註與格位不符。');
        }
        return page;
      });
      const reader=EssayBook.reader(pages[0]);
      if(!reader || readers.has(reader) || pages.some(p=>EssayBook.reader(p)!==reader))throw Error('範例辨識版本不符。');
      readers.add(reader);
      return {pages,levels};
    });
    if(editions.length!==4)throw Error('範例辨識版本不完整。');
    const [main,...versions]=editions;
    return {...main,versions};
  }
  function attach(pages,levels){
    const variants=new Map(choices.map(level=>{
      const reviews=levels[level].map(r=>AdvicePolicy.interpret(r));
      const {title,genre,instructions}=reviews[0];
      return [level,{reviews,options:{level,title,genre,instructions}}];
    }));
    books.set(pages[0],{results:pages.map(p=>p.result),signature:signature(pages),versions:variants});
    activate(pages,variants.get(preferred()));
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
  return {prepare,attach,get grader(){return grader},mountUpload,picker,preferred,target,remember,labels,legacy,sequence,versions,collect,activate};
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
