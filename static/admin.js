const byId=id=>document.getElementById(id);let csrf='',busy=false;
function message(text,error=false){byId('admin-status').textContent=text;byId('admin-status').className=error?'error':'';}
function working(value){busy=value;document.querySelectorAll('form input,form button,form select,#logout').forEach(e=>e.disabled=value||e.dataset.idleDisabled==='true');}
function showLogin(){csrf='';byId('logout').hidden=true;byId('manage-panel').hidden=true;byId('login-panel').hidden=false;document.querySelectorAll('input[type=password]').forEach(e=>e.value='');}
async function api(path,method='GET',body){const response=await fetch('/api/admin/'+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store'});const data=await response.json();if(!response.ok){if(response.status===401)showLogin();const error=new Error(typeof data.detail==='string'?data.detail:'請檢查輸入內容');error.status=response.status;throw error;}return data;}
function displayCheck(name,check){const element=byId(name+'-state');element.textContent=check.message+(check.checked_at?' · '+new Date(check.checked_at*1000).toLocaleString('zh-TW'):'');element.dataset.status=check.status;}
const sampleSlots=[['mid-autumn','600 格單頁',false],['alishan','400 格單頁',false],['multipage-600','600 格多頁',true],['multipage-400','400 格多頁',true]];
async function sampleRequest(path,method,body){
  const response=await fetch('/api/admin/samples/'+path,{method,credentials:'same-origin',headers:{'X-CSRF-Token':csrf},body,cache:'no-store'});
  const data=await response.json();
  if(!response.ok){if(response.status===401)showLogin();throw Error(typeof data.detail==='string'?data.detail:'範例更新失敗');}
  return data;
}
function renderSamples(samples){
  const container=byId('sample-manager');container.replaceChildren();
  for(const [id,label,multi] of sampleSlots){
    const sample=samples.find(s=>s.id===id);if(!sample)continue;
    const form=document.createElement('form'),field=document.createElement('fieldset');field.className='sample-slot';form.append(field);
    const legend=document.createElement('legend');legend.textContent=label;field.append(legend);
    const details=document.createElement('p');details.textContent=`目前：${sample.filename} · ${sample.page_count} 頁 · ${sample.custom?'自訂範例':'內建範例'}`;field.append(details);
    if(sample.updated_at){const updated=document.createElement('small');updated.textContent='更新：'+new Date(sample.updated_at*1000).toLocaleString('zh-TW');field.append(updated);}
    const nameLabel=document.createElement('label');nameLabel.textContent='首頁範例名稱';const name=document.createElement('input');name.name='title';name.value=sample.short_name;name.required=true;name.maxLength=80;nameLabel.append(name);field.append(nameLabel);
    const columnLabel=document.createElement('label');columnLabel.textContent='格內標題欄';const column=document.createElement('select');column.name='title_column';
    for(const [value,text] of [['0','無標題欄（全部為正文）'],['1','右起第 1 欄為標題']]){const option=document.createElement('option');option.value=value;option.textContent=text;column.append(option);}column.value=String(sample.title_column);columnLabel.append(column);field.append(columnLabel);
    const fileLabel=document.createElement('label');fileLabel.textContent='新原稿';const file=document.createElement('input');file.type='file';file.name='file';file.required=true;file.accept=multi?'.pdf,.tif,.tiff':'.png';fileLabel.append(file);field.append(fileLabel);
    const actions=document.createElement('div');actions.className='sample-actions';
    const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.textContent='上傳並更新';actions.append(submit);
    const download=document.createElement('a');download.href='/api/samples/'+id+'/file';download.textContent='下載目前原稿';download.setAttribute('download',sample.filename);actions.append(download);
    const restore=document.createElement('button');restore.type='button';restore.textContent='恢復內建範例';restore.dataset.idleDisabled=String(!sample.custom);restore.disabled=!sample.custom;actions.append(restore);field.append(actions);
    const feedback=document.createElement('p');feedback.className='sample-feedback';feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');field.append(feedback);
    const report=(text,error=false)=>{feedback.textContent=text;feedback.className='sample-feedback'+(error?' error':'');};
    form.onsubmit=async event=>{
      event.preventDefault();if(busy)return;
      const selected=file.files[0];if(!selected)return;
      if(selected.size>(multi?50:15)*1024*1024){report('檔案超過大小上限。',true);return;}
      const body=new FormData(form);
      working(true);container.setAttribute('aria-busy','true');report('正在上傳及檢查原稿……');
      try{await sampleRequest(id,'PUT',body);await loadSamples();message(label+'已更新，首頁將使用新原稿。');}
      catch(e){report(e.message,true);message(e.message,true);}finally{working(false);container.setAttribute('aria-busy','false');}
    };
    restore.onclick=async()=>{if(busy)return;working(true);report('正在恢復內建範例……');try{await sampleRequest(id,'DELETE');await loadSamples();message(label+'已恢復內建範例。');}catch(e){report(e.message,true);}finally{working(false);}};
    container.append(form);
  }
}
async function loadSamples(){renderSamples(await api('samples'));}
const providerNames=['openai','openrouter','deepseek'];
async function loadSettings(){const data=await api('settings');for(const name of providerNames){if(!data[name])continue;byId(name+'-model').value=data[name].model;displayCheck(name,data[name].api_check);byId(name+'-key').value='';byId(name+'-remove').checked=false;}
  const test=byId('openai-test');
  test.dataset.idleDisabled=String(!data.openai?.key_configured);
  test.disabled=busy||test.dataset.idleDisabled==='true';
  return data;
}
async function checkProviders(settings){
  // OpenAI probes are billable and only run after an explicit click.
  const configured = providerNames.filter(name => name!=='openai' && settings[name]?.key_configured);
  if (!configured.length) return false;
  message('正在自動檢查 API 可用狀態……');
  await Promise.all(configured.map(async name=>{
    const provider=settings[name];
    // Reuse a recent result rather than repeat a paid call within the server cooldown.
    if(provider.api_check.checked_at&&Date.now()/1000-provider.api_check.checked_at<30)return;
    displayCheck(name,{status:'checking',message:'正在自動檢查 API……'});
    try{displayCheck(name,await api('providers/'+name+'/test','POST',{}));}
    catch(e){if(!csrf)return;const latest=e.status===429?await api('settings').catch(()=>null):null;if(!csrf)return;const check=latest?.[name]?.api_check;if(check&&check.status!=='untested')displayCheck(name,check);else displayCheck(name,{status:'connection_error',message:'自動檢查未完成：'+e.message,checked_at:null});}
  }));
  return true;
}
byId('openai-test').onclick=async()=>{
  if(busy||!csrf||byId('openai-test').disabled)return;
  working(true);
  message('');
  displayCheck('openai',{status:'checking',message:'正在測試 API……'});
  try{
    displayCheck('openai',await api('providers/openai/test','POST',{}));
  }catch(e){
    if(!csrf)return;
    const latest=e.status===429?await api('settings').catch(()=>null):null;
    if(!csrf)return;
    displayCheck('openai',latest?.openai?.api_check??{status:'connection_error',message:'連線測試未完成：'+e.message});
    if(latest)message(e.message,true);
  }finally{working(false);}
};
const profileNames={auto:'自動',standard:'標準',high:'高階'};
function renderPerformance(data){
  for(const profile of Object.keys(profileNames)){const input=byId('profile-'+profile);input.checked=profile===data.profile;input.dataset.idleDisabled=String(!data.supported);input.disabled=busy||!data.supported;}
  byId('performance-save').dataset.idleDisabled=String(!data.supported);
  byId('performance-save').disabled=busy||!data.supported;
  const current=data.current;
  byId('performance-state').textContent=!data.supported?'此設定僅適用 Windows 本機版。':current?`目前：${profileNames[current.effective_profile]} · ${current.selected.threads} 執行緒／${current.selected.workers} 程序／批次 ${current.selected.batch} · 同時 ${current.parallel_jobs||1} 篇。下次啟動：${profileNames[data.profile]}。`:`目前使用啟動時的 OCR 配置；下次啟動：${profileNames[data.profile]}。`;
}
async function loadPerformance(){renderPerformance(await api('performance'));}
byId('performance-form').onsubmit=async event=>{event.preventDefault();if(busy)return;working(true);try{const profile=Object.keys(profileNames).find(name=>byId('profile-'+name).checked);renderPerformance(await api('performance','PUT',{profile}));message('效能模式已儲存，請停止並重新啟動本機程式以套用。');}catch(e){message(e.message,true);}finally{working(false);}};
function passwordState(data){const pending=data.password_required===true;byId('password-reminder').hidden=!pending;byId('current-password').required=!pending;byId('password-heading').textContent=pending?'設定管理者密碼':'修改管理者密碼';}
async function openManagement(){const settings=await loadSettings();await loadSamples();await loadPerformance();byId('login-panel').hidden=true;byId('manage-panel').hidden=false;byId('logout').hidden=false;const checked=await checkProviders(settings);if(csrf)message(checked?'API 狀態已更新。':settings.openai?.key_configured?'OpenAI 已設定，可手動測試連線。':'AI 服務尚未設定金鑰。');}
byId('login-form').onsubmit=async event=>{event.preventDefault();if(busy)return;const form=new FormData(event.target);working(true);try{const data=await api('login','POST',{username:form.get('username'),password:form.get('password')});csrf=data.csrf_token;passwordState(data);event.target.elements.password.value='';await openManagement();}catch(e){message(e.message,true);}finally{working(false);}};
byId('settings-form').onsubmit=async event=>{event.preventDefault();if(busy)return;working(true);try{const body={};for(const name of providerNames){const model=byId(name+'-model').value.trim();if(!model&&name==='openai')continue;body[name]={model,api_key:byId(name+'-key').value.trim(),remove_key:byId(name+'-remove').checked};}await api('settings','PUT',body);const settings=await loadSettings();await checkProviders(settings);if(csrf)message(providerNames.some(name=>settings[name]?.key_configured)?'AI 設定已儲存。':'AI 設定已儲存，目前尚未設定金鑰。');}catch(e){message(e.message,true);}finally{working(false);}};
byId('password-form').onsubmit=async event=>{event.preventDefault();if(busy)return;const form=new FormData(event.target);if(form.get('new_password')!==form.get('confirmation')){message('兩次新密碼輸入不一致。',true);return;}working(true);try{await api('password','POST',{current_password:form.get('current_password'),new_password:form.get('new_password')});event.target.reset();showLogin();message('密碼已更新，請重新登入。');}catch(e){message(e.message,true);}finally{working(false);}};
byId('logout').onclick=async()=>{if(busy)return;working(true);try{await api('logout','POST');showLogin();message('已登出。');}catch(e){message(e.message,true);}finally{working(false);}};
(async()=>{working(true);try{const data=await api('session');csrf=data.csrf_token;passwordState(data);await openManagement();}catch(e){if(e.message!=='請先登入管理後台')message(e.message,true);}finally{working(false);}})();

byId('forgot-password').onclick=async()=>{
  const button=byId('forgot-password');button.disabled=true;message('正在寄送重設連結……');
  try{const response=await fetch('/api/admin/recovery/request',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const data=await response.json();if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'寄送失敗');message(data.message);}
  catch(error){message(error.message||'無法連線，請稍後再試',true);}finally{button.disabled=false;}
};
