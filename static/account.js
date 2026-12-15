const form=document.querySelector('form');
const [submit,toggle]=form.querySelectorAll('button');
const error=form.querySelector('[role=alert]');
let register=false;
if(toggle) toggle.onclick=()=>{
  register=!register;
  form.elements.password.value='';
  form.elements.password.autocomplete=register?'new-password':'current-password';
  error.textContent='';
  document.querySelector('h1').textContent=register?'建立新帳號':'登入工作台';
  submit.textContent=register?'註冊並登入':'登入';
  toggle.textContent=register?'已有帳號，返回登入':'建立新帳號';
  form.elements.name.focus();
};
form.onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled) return;
  error.textContent='';
  submit.disabled=true; if(toggle) toggle.disabled=true;
  try {
    const response=await fetch('/api/account/'+(register?'register':'login'),{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    if(response.ok){location.replace('/');return}
    const {detail}=await response.json();
    error.textContent=typeof detail==='string'?detail:'請檢查帳號與密碼格式。';
  }catch{error.textContent='連線失敗，請稍後再試。'}
  finally{submit.disabled=false; if(toggle) toggle.disabled=false}
};
const planButton=document.getElementById('chatgpt-login');
if(new URLSearchParams(location.search).get('plan')==='failed'){
  error.textContent='未完成 ChatGPT 授權，請確認訂閱權限再試。';
  history.replaceState(null,'','/account');
}
if(planButton) planButton.onclick=async()=>{
  planButton.disabled=true;
  try{
    const res=await fetch('/auth/openai',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(!res.ok) throw Error();
    const next=new URL((await res.json()).url);
    if(next.origin!=='https://auth.openai.com')throw Error();
    location.assign(next.href);
  }catch{
    error.textContent='無法啟動授權，請稍後再試。';
    planButton.disabled=false;
  }
};
