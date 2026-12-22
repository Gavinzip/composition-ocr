// The database owns assignment. This authenticated tab keeps the only copies
// of the manuscripts, and services the assigned leases until the batch is drained.
(() => {
  async function request(action, data) {
    const response = await OCRLocal.request('/api/classroom/' + action, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data), signal:AbortSignal.timeout(30000)
    });
    const result = await response.json();
    if (!response.ok) throw Error(typeof result.detail==='string' ? result.detail : '佇列無法確認工作。');
    return result;
  }

  // Limit requests across all essays. Finish pending reviews before more OCR.
  // The minute limiter runs INSIDE these slots, before each paid dispatch.
  function capacity(limit=2) {
    const pending=[],reviews=[];
    let available=limit;
    return async (run,review=false) => {
      if (available) available--;
      else await new Promise(ready=>(review ? reviews : pending).push(ready));
      try { return await run(); }
      finally {
        if (reviews.length) reviews.shift()();
        else if (pending.length) pending.shift()();
        else available++;
      }
    };
  }

  async function drain(pages, call, perform, started=()=>{}) {
    const batch=crypto.randomUUID();
    const {jobs,parallel=2,rpm=8}=await call('start',{batch,pages});
    if(!Number.isInteger(parallel)||parallel<2||parallel>16||!Number.isInteger(rpm)||rpm<8||rpm>60)
      throw Error('佇列送件限制不符，未送出。');
    const permit=capacity(parallel), seen=new Set();
    started();
    async function nextTasks(tasks) {
      const results=await Promise.allSettled(tasks.map(async task=>{
        const {index,job}=task;
        if(!Number.isInteger(index) || !(index>=0 && index<pages.length) || !job || seen.has(index))
          throw Error('工作順序不符，已停止領取。');
        seen.add(index);
        const dispatch=(step,send)=>permit(()=>send({
          'X-Classroom-Job':job,'X-Classroom-Step':String(step)
        },rpm),step==='corrections'||step==='coaching');
        const state=await perform(index,dispatch);
        // Display happens before this acknowledgement, without a batch barrier.
        const reply=await call('advance',{batch,job,state});
        if(reply.jobs.length) await nextTasks(reply.jobs);
      }));
      if(results.some(r=>r.status==='rejected')) throw Error('佇列紀錄未完整確認。已保留本頁結果，沒有自動重送。');
    }
    await nextTasks(jobs);
    if(seen.size!==pages.length) throw Error('佇列缺少工作，未自動重送。');
  }

  // Count pages up front so overlapping files cannot bypass the 50-page cap.
  // Each PDF can already use two raster workers. Limit total live documents.
  async function plan(groups, count, cores) {
    if(groups.length<2 || !(cores>=4))return null;
    const limit=cores>=8 ? 2 : 1;
    const slot=capacity(2);
    const sizes=await Promise.all(groups.map(g=>slot(async()=>{
      if(g.controller.signal.aborted)return null;
      try{return await count(g.file)}catch{return null}
    })));
    if(sizes.some(p=>!p || !Number.isInteger(p.body) || p.body<1 ||
        !Number.isInteger(p.total) || p.body>p.total))return null;
    if(sizes.reduce((total,p)=>total+p.total,0)>50)return null;
    return {limit,sizes};
  }

  function prepare(groups, layout, read) {
    const slot=capacity(layout.limit);
    return Promise.all(groups.map((g,index)=>{
      g.planned=layout.sizes[index].body;
      g.prepared=slot(async()=>{
        if(!g.controller.signal.aborted)await read(g,layout.sizes[index].total);
      });
      return g.prepared;
    }));
  }

  async function run(groups, processEssay, refresh, streaming=false) {
    const pages=groups.map(g=>streaming ? g.planned : g.pages.filter(p=>p.scope).length);
    const assigned=new Set();
    try {
      await drain(pages,request,async(index,dispatch)=>{
        assigned.add(index);
        const group=groups[index];
        if(streaming){
          await group.prepared;
          if(group.controller.signal.aborted || !['ready','queued'].includes(group.state))return 'failed';
          if(group.pages.filter(p=>p.scope).length!==pages[index]){
            Submission.state(group,'error','正文頁數有變，請核對後另行送件。這篇未送交模型。');
            refresh();
            return 'failed';
          }
        }
        await processEssay(group,dispatch);
        return group.state==='done'?'done':'failed';
      },()=>{
        for(const g of groups){
          g.submitted=true;
          if(!streaming || g.state==='ready') Submission.state(g,'queued','等待辨識');
        }
        refresh();
      });
    } catch(error) {
      for(const [i,g] of groups.entries()){
        if(assigned.has(i) || !g.submitted)continue;
        if(streaming)await g.prepared;
        if(g.state==='queued') Submission.state(g,'error','佇列中斷，這篇未送出。');
      }
      refresh();
      throw error;
    }
  }
  if(typeof module!=='undefined') module.exports={drain,capacity,plan,prepare,run};
  else window.ClassroomQueue={run,plan,prepare};
})();
