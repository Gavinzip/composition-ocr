/* Home controls use the existing upload, sample and review flows. */
(function(){
  const dialog=document.getElementById('upload-dialog');
  if(!dialog)return;
  const get=id=>document.getElementById(id);
  let working=false;
  function choice(){
    const selected=document.querySelector('[name="upload-template"]:checked');
    get('upload-hint').classList.remove('error');
    get('upload-hint').textContent=selected?.value==='auto'?'上傳後自動判斷格數、辨識與核對，修改及疑點以紅字顯示。':selected?'本批使用 '+(selected.value==='composition_400'?'400':'600')+' 格，上傳後自動開始辨識。':'請選擇 AI 全自動或稿紙格數';
  }
  function showResults(){
    if(dialog.open)dialog.close();
    get('results').scrollIntoView({block:'start'});
  }
  window.OCRHome={showResults,setBusy(value){working=value;get('start-restore').disabled=value;get('open-import').disabled=value;choice();}};
  get('start-restore').onclick=()=>{if(working)return;choice();dialog.showModal();};
  get('close-upload').onclick=()=>dialog.close();
  dialog.addEventListener('click',event=>{if(event.target===dialog){const bounds=dialog.getBoundingClientRect();if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)dialog.close();}});
  get('open-import').onclick=()=>{if(!working)get('import').click();};
  get('import').addEventListener('change',showResults);
  document.querySelectorAll('[name="upload-template"]').forEach(r=>r.addEventListener('change',choice));
  for(const id of ['sample-autumn','sample-alishan','sample-multipage','sample-multipage-400'])get(id).addEventListener('click',showResults);
  const zone=get('upload-dropzone');
  zone.addEventListener('dragover',event=>{event.preventDefault();if(!working)zone.classList.add('drag-over');});
  zone.addEventListener('dragleave',()=>zone.classList.remove('drag-over'));
  zone.addEventListener('drop',event=>{
    event.preventDefault();zone.classList.remove('drag-over');if(working)return;
    if(!document.querySelector('[name="upload-template"]:checked')){get('upload-hint').textContent='請先選擇 400 或 600 格，再加入檔案。';get('upload-hint').classList.add('error');return;}
    const files=Array.from(event.dataTransfer.files);if(files.length)processFiles(files);
  });
  choice();
})();
