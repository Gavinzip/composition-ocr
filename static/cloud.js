// Use the same scan and review client, with the site's HttpOnly member session.
(() => {
  const usage = document.getElementById('cloud-usage');
  async function request(url, options={}) {
    if (new URL(url,location.href).origin!==location.origin) throw Error('僅可連接本站。');
    const response=await fetch(url,{...options,mode:'same-origin',credentials:'same-origin'});
    if(response.status===401) throw Error('登入已過期，請在新分頁重新登入。');
    if(['/api/luna/read','/api/luna/annotate'].includes(url)) refresh();
    return response;
  }
  async function settings(){
    const response=await request('/api/usage',{cache:'no-store'});
    if(!response.ok) throw Error('暫時無法取得平台額度。');
    const data=await response.json();
    usage.textContent='今日共用額度剩 '+data.remaining+' / '+data.limit+' 次 · 讀圖、批改分開計次';
    if(!data.remaining) throw Error('今日平台額度已用完，台北時間午夜重設。');
    return {...data, revision:data.source};
  }
  function refresh(){settings().catch(error=>{usage.textContent=error.message;});}
  window.OCRLocal={request,settings,review:async()=>{
    const data=await settings();
    return confirm('要使用平台額度重新批改這篇作文嗎？') ? data.revision : null;
  }};
  refresh();
})();
