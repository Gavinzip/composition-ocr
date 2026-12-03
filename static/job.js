/* Poll short requests; a server-side OCR task survives a temporary connection loss. */
(function(root){
  async function readJSON(response){
    let data;try{data=await response.json();}catch(error){throw Error(`伺服器回應異常（HTTP ${response.status}），請稍後重試。`);}
    if(!response.ok)throw Object.assign(Error(typeof data.detail==='string'?data.detail:`處理失敗（HTTP ${response.status}）`),{httpStatus:response.status});
    return data;
  }
  async function wait(jobId,{request=url=>fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000)}),delay=ms=>new Promise(r=>setTimeout(r,ms)),progress=()=>{},reconnecting=()=>{}}={}){
    let retries=0;
    for(;;){
      let record;
      try{record=await readJSON(await request('/api/ocr-jobs/'+encodeURIComponent(jobId)));retries=0;}
      catch(error){if(error.httpStatus===404||++retries>3)throw error;reconnecting(retries);await delay(1500);continue;}
      progress(record);
      if(record.status==='failed')throw Object.assign(Error(record.error||'辨識失敗，請重新辨識。'),{jobFailed:true});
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
    if(record.status==='running'&&Number.isFinite(record.estimated_remaining_seconds)&&record.estimated_remaining_seconds>=0)return record.estimated_remaining_seconds;
    // Column strips and single cells have different costs. Estimate only within
    // the final cell stage; queue/model startup and AI have no fixed duration.
    if(record.status!=='running'||record.stage!=='cells')return null;
    const n=record.completed,total=record.total,elapsed=record.stage_elapsed_seconds;
    if(!Number.isFinite(n)||!Number.isFinite(total)||!Number.isFinite(elapsed)||n<=0||total<=n||elapsed<=0)return null;
    return elapsed/n*(total-n);
  }
  function countdown(record,secondsSinceUpdate=0){
    if(record.status==='completed')return '辨識完成';
    if(record.status==='failed')return '辨識失敗，無法估算';
    if(record.status==='interrupted'||record.connectionLost)return '連線中斷，暫停估算';
    if(record.stage==='queued')return '排隊中，估算中';
    if(Number.isFinite(record.estimated_remaining_seconds)&&record.status==='running'){
      const remaining=record.estimated_remaining_seconds-Math.max(0,secondsSinceUpdate);
      if(remaining<=0)return '超過預估，仍在處理';
      const seconds=Math.ceil(remaining);
      return (seconds>=60?`${Math.floor(seconds/60)} 分 `:'')+`${seconds%60} 秒（依近期 ${record.estimate_samples} 篇估算）`;
    }
    if(record.stage==='ai')return 'AI 整句修正中，估算中';
    if(record.stage==='cells'&&record.total>0&&record.completed>=record.total)return '正在整理辨識結果';
    const estimate=remaining(record);
    if(estimate===null)return '估算中';
    const seconds=Math.max(1,Math.ceil(estimate-Math.max(0,secondsSinceUpdate)));
    return (seconds>=60?`${Math.floor(seconds/60)} 分 `:'')+`${seconds%60} 秒（依速度更新）`;
  }
  const api={readJSON,wait,percent,remaining,countdown};if(typeof module!=='undefined')module.exports=api;else root.OCRJob=api;
})(typeof window==='undefined'?globalThis:window);
