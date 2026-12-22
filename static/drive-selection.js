// Only collect the selection here. The upload form owns preparation and consent.
window.chooseDriveBatch = function(samples, confirmSelection) {
  const dialog=document.createElement('dialog');
  dialog.id='drive-batch';
  dialog.setAttribute('aria-labelledby','drive-batch-title');
  dialog.innerHTML=`
    <h2 id="drive-batch-title">整批選擇</h2>
    <div class="batch-summary">
      <label><input type="checkbox" autofocus>全選 ${samples.length} 篇</label>
      <span role="status"></span>
    </div>
    <div class="batch-list"></div>
    <p><span></span>確認後可檢查稿紙，按「開始批改」才會送出。</p>
    <div class="batch-actions">
      <button type="button">取消</button>
      <button type="button" disabled>確認選擇</button>
    </div>`;
  const all=dialog.querySelector('input');
  const summary=dialog.querySelector('[role=status]');
  const list=dialog.querySelector('.batch-list');
  const [cancel,accept]=dialog.querySelectorAll('button');
  const choices=samples.map(({file,title,pageCount})=>{
    const row=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';
    const name=document.createElement('strong');
    name.textContent=file.name;
    const text=document.createElement('span');
    text.textContent=title;
    const meta=document.createElement('small');
    meta.textContent=pageCount+' 頁';
    row.append(check,name,text,meta);
    list.append(row);
    return check;
  });
  const selected=()=>samples.filter((_,i)=>choices[i].checked);
  function update() {
    const items=selected();
    all.checked=items.length===samples.length;
    all.indeterminate=items.length>0 && !all.checked;
    accept.disabled=!items.length;
    const blank=items.reduce((n,s)=>n+s.blankCount,0);
    dialog.querySelector('p span').textContent=blank?'其中 '+blank+' 頁空白，將自動略過。':'';
    summary.textContent='已選 '+items.length+' 篇，共 '+items.reduce((n,s)=>n+s.pageCount,0)+' 頁';
  }
  all.onchange=()=>{
    for(const input of choices)input.checked=all.checked;
    update();
  };
  list.onchange=update;
  cancel.onclick=()=>dialog.close();
  accept.onclick=()=>{
    const items=selected();
    dialog.close();
    if(items.length)confirmSelection(items);
  };
  function leave(){dialog.close();}
  window.addEventListener('hashchange',leave);
  dialog.onclose=()=>{
    window.removeEventListener('hashchange',leave);
    dialog.remove();
  };
  update();
  document.body.append(dialog);
  dialog.showModal();
};
