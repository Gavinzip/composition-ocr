const resetForm=document.getElementById('reset-form'),resetStatus=document.getElementById('reset-status');
const resetToken=location.hash.slice(1);
const resetGuidance=document.getElementById('reset-guidance');

function showResetStatus(text, error = false) {
  resetStatus.textContent = text;
  resetStatus.classList.toggle('error', error);
}
history.replaceState(null,'',location.pathname);
if(!/^[A-Za-z0-9_-]{43}$/.test(resetToken)){
  resetForm.hidden=true;resetGuidance.hidden=true;showResetStatus('重設連結不完整，請返回登入頁重新申請。',true);
}
resetForm.addEventListener('submit',async event=>{
  event.preventDefault();const fields=new FormData(resetForm),button=resetForm.querySelector('button');
  if(fields.get('new_password')!==fields.get('confirmation')){showResetStatus('兩次輸入的密碼不同。',true);return;}
  button.disabled=true;showResetStatus('正在儲存……');
  try{
    const response=await fetch('/api/admin/recovery/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:resetToken,new_password:fields.get('new_password')})});
    const data=await response.json();if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'請檢查密碼格式');
    resetForm.reset();resetForm.hidden=true;resetGuidance.hidden=true;showResetStatus('密碼已更新，請返回登入頁使用新密碼登入。');
  }catch(error){showResetStatus(error.message||'無法連線，請稍後再試',true);button.disabled=false;}
});
