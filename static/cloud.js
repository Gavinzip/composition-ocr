// Use the same scan and review client, with the site's HttpOnly member session.
(() => {
  const source=document.body.dataset.source;
  const usage = document.getElementById('cloud-usage');
  async function request(url, options={}) {
    if (new URL(url,location.href).origin!==location.origin) throw Error('僅可連接本站。');
    const headers=new Headers(options.headers);
    headers.set('X-Usage-Source',source);
    headers.set('X-Member-ID',document.body.dataset.member);
    const response=await fetch(url,{...options,headers,mode:'same-origin',credentials:'same-origin'});
    if(response.status===401) throw Error('登入已過期，請在新分頁重新登入。');
    if(['/api/luna/read','/api/luna/grid-read','/api/luna/annotate'].includes(url)) refresh();
    return response;
  }
  async function settings(){
    const response=await request('/api/usage',{cache:'no-store'});
    if(!response.ok) throw Error('暫時無法取得平台額度。');
    const data=await response.json();
    if(data.source!==source)throw Error('帳號已切換，請重新載入。');
    if(source==='subscription'){
      const models={luna:'gpt-6-luna',terra:'gpt-6.1-terra',sol:'gpt-6.2-sol'};
      document.querySelectorAll('#reader-choice input').forEach(input=>{
        input.disabled=!data.models.includes(models[input.value]);
      });
      document.querySelectorAll('#upload-grader-options [data-grader]').forEach(button=>{
        button.disabled=!data.models.includes(models[button.dataset.grader]);
      });
      if(!data.models.includes(models[Grades.grader]))throw Error('個人訂閱無法使用所選批改模型，未改用平台額度。');
      usage.textContent='個人 ChatGPT 訂閱 · 不扣平台額度';
      return {...data,revision:source};
    }
    usage.textContent='今日共用額度剩 '+data.remaining+' / '+data.limit+' 次 · 讀圖每頁 1 次，批改每篇每學段 2 次';
    if(!data.remaining) throw Error('今日平台額度已用完，台北時間午夜重設。');
    return {...data, revision:data.source};
  }
  function refresh(){settings().catch(error=>{usage.textContent=error.message;});}
  window.OCRLocal={request,settings,refresh,review:async()=>{
    const data=await settings();
    if(data.remaining<2)throw Error("批改需要 2 次額度。");
    return data.revision;
  }};
  if(source==='subscription')refresh();
})();
