/* Poll short requests; a server-side OCR task survives a temporary connection loss. */
(function(root){
  async function readJSON(response){
    let data;try{data=await response.json();}catch(error){throw Error(`伺服器回應異常（HTTP ${response.status}），請稍後重試。`);}
    if(!response.ok){
      const message = typeof data.detail==='string' ? data.detail : data.detail?.message;
      throw Object.assign(Error(message || `處理失敗（HTTP ${response.status}）`),
        {httpStatus:response.status,code:data.detail?.code});
    }
    return data;
  }
  async function wait(jobId,{request=url=>send(url,{cache:'no-store',signal:AbortSignal.timeout(20000)}),delay=ms=>new Promise(r=>setTimeout(r,ms)),progress=()=>{},reconnecting=()=>{}}={}){
    let retries=0;
    for(;;){
      let record;
      try{record=await readJSON(await request('/api/ocr-jobs/'+encodeURIComponent(jobId)));retries=0;}
      catch(error){if(error.httpStatus===404||++retries>3)throw error;reconnecting(retries);await delay(1500);continue;}
      progress(record);
      if(record.status==='failed')throw Object.assign(Error(record.error||'辨識失敗，請重新辨識。'),
        {jobFailed:true,httpStatus:record.http_status,code:record.error_code});
      if(record.status==='completed'){if(!record.result?.ocr_completed)throw Error('辨識結果不完整，請重新辨識。');return record.result;}
      await delay(1500);
    }
  }
  function percent(record){
    if(record.status==='completed'&&record.result?.ocr_completed)return 100;
    const n=record.overall_completed,total=record.overall_total;
    if(!Number.isFinite(n)||!Number.isFinite(total)||total<=0)return null;
    // The server still has to align and return the result after its last input.
    return Math.min(99,Math.max(0,Math.floor(n/total*100)));
  }
  function remaining(record){
    if(record.status!=='running'||record.stage!=='cells'||record.connectionLost||record.completed>=record.total)return null;
    const seconds=record.estimated_remaining_seconds;
    return Number.isFinite(seconds)&&seconds>=1?seconds:null;
  }
  function countdown(record,secondsSinceUpdate=0){
    if(record.status==='completed')return '辨識完成';
    if(record.status==='failed')return '辨識失敗，無法估算';
    if(record.status==='interrupted'||record.connectionLost)return '連線中斷，暫停估算';
    if(record.stage==='cells'&&record.total>0&&record.completed>=record.total)return '正在整理辨識結果';
    const estimate=remaining(record);
    const seconds=estimate===null?null:estimate-Math.max(0,secondsSinceUpdate);
    if(seconds===null||seconds<1)return record.stage==='cells'&&record.completed>0?'仍在辨識文字':'剩餘時間估算中';
    return '辨識約剩 '+(seconds>=120?`${Math.round(seconds/60)} 分鐘`:`${Math.ceil(seconds)} 秒`);
  }
  const send = (url, options) => root.OCRLocal ? root.OCRLocal.request(url, options) : fetch(url, options);
  const api={request:send,readJSON,wait,percent,remaining,countdown};if(typeof module!=='undefined')module.exports=api;else root.OCRJob=api;
})(typeof window==='undefined'?globalThis:window);
