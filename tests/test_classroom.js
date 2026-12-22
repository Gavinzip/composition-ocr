const {test}=require('node:test');
const assert=require('node:assert/strict');
const {drain,capacity}=require('../static/classroom.js');

test('two shared slots free up on failure, without starting duplicate work',async()=>{
  const run=capacity();
  let active=0,peak=0;
  const starts=[];
  const results=await Promise.allSettled(Array.from({length:12},(_,i)=>run(async()=>{
    starts.push(i);
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    if(i===2)throw Error('failed');
  })));
  assert.equal(peak,2);
  assert.deepEqual(starts,Array.from({length:12},(_,i)=>i));
  assert.deepEqual(results.filter(r=>r.status==='rejected').length,1);
});

test('a fast essay is available before a slow peer, failure releases the next job',async()=>{
  const job=index=>({index,job:'test-'+index});
  let next=3,release;
  const slow=new Promise(r=>release=r);
  const receipts=[];
  const papers=[2,1,2,1];
  const call=async(action,data)=>{
    if(action==='start'){
      assert.deepEqual(data.pages,papers);
      return {jobs:[job(0)]};
    }
    receipts.push([data.job,data.state]);
    if(data.job==='test-3')release();
    if(data.job==='test-0')return {jobs:[job(1),job(2)]};
    return {jobs:next<papers.length?[job(next++)]:[]};
  };
  await drain(papers,call,async(i,dispatch)=>{
    await dispatch(0,async headers=>{
      assert.equal(headers['X-Classroom-Job'],job(i).job);
      assert.equal(headers['X-Classroom-Step'],'0');
    });
    if(i===1)await slow;
    return i===2?'failed':'done';
  });
  assert.deepEqual(receipts,[['test-0','done'],['test-2','failed'],['test-3','done'],['test-1','done']]);
});

test('lost acknowledgement or duplicate assignment never silently retries',async()=>{
  let started=0;
  await assert.rejects(drain([2,2],async action=>{
    if(action==='start')return {jobs:[{index:0,job:'a'},{index:0,job:'a'}]};
    throw Error('offline');
  },async()=>{started++;return 'done'}),/沒有自動重送/);
  assert.equal(started,1);
});

test('four concurrent slots prioritize reviews and keep the request cap', async()=>{
  const submit=capacity(4), started=[];
  let release;
  const block=new Promise(r=>release=r);
  const pending=[0,1,2,3,4,5].map(i=>submit(async()=>{started.push(i);await block},i===5));
  assert.deepEqual(started,[0,1,2,3]);
  release();
  await Promise.all(pending);
  assert.deepEqual(started,[0,1,2,3,5,4]);
});

test('server sets rate for each dispatch, invalid budgets stop before sending',async()=>{
  const call=async action=>action==='start'?{parallel:4,rpm:24,jobs:[{index:0,job:'a'}]}:{jobs:[]};
  await drain([1],call,async(i,dispatch)=>{
    await dispatch(0,async(h,rpm)=>assert.equal(rpm,24));
    return 'done';
  });
  await assert.rejects(drain([1],async()=>({parallel:17,rpm:24}),()=>{}),/限制不符/);
});

test('eight essays stay independent as request capacity increases',async()=>{
  for(const parallel of [8,16]){
    let active=0,peak=0;
    const jobs=Array.from({length:8},(_,index)=>({index,job:String(index+1)}));
    const call=async action=>action==='start'?{parallel,rpm:60,jobs}:{jobs:[]};
    await drain([2,2,2,2,1,2,1,2],call,async(i,dispatch)=>{
      const run=step=>dispatch(step,async (headers,rpm)=>{
        assert.equal(rpm,60);
        assert.equal(headers['X-Classroom-Job'],jobs[i].job);
        peak=Math.max(peak,++active);
        await new Promise(resolve=>setImmediate(resolve));
        --active;
      });
      await Promise.all(([4,6].includes(i)?[0]:[0,1]).map(run));
      await Promise.all(['coaching','corrections'].map(run));
      return 'done';
    });
    assert.ok(peak<=parallel && peak>=Math.min(14,parallel));
    assert.equal(active,0);
  }
});

const queue=require('../static/classroom.js');
const papers=n=>Array.from({length:n},(_,file)=>({file,controller:new AbortController()}));

test('preflight counts physical pages before dispatch, including approved blanks',async()=>{
  const g=papers(3), count=async file=>({total:2,body:file===1?1:2});
  assert.equal(await queue.plan(g,count,2),null);
  assert.equal(await queue.plan(papers(26),count,12),null);
  assert.equal(await queue.plan(g,async()=>{throw Error('PDF')},8),null);
  assert.deepEqual((await queue.plan(g,count,12)).sizes.map(s=>s.body),[2,1,2]);
});

test('two files at a time, no barrier before reading a completed file',async()=>{
  const groups=papers(4), started=[], finished=[];
  let unlock;
  const blocked=new Promise(resolve=>unlock=resolve);
  const layout=await queue.plan(groups,async()=>({total:2,body:2}),8);
  const prep=queue.prepare(groups,layout,async g=>{
    started.push(g.file);
    if(g.file===1)await blocked;
    finished.push(g.file);
  });
  await groups[0].prepared;
  assert.deepEqual(started.slice(0,2),[0,1]);
  assert.ok(!finished.includes(1));
  unlock();await prep;
  assert.deepEqual(started,[0,1,2,3]);
});

test('removing files stops queued preparation',async()=>{
  const groups=papers(3), seen=[];
  const layout=await queue.plan(groups,async()=>({total:1,body:1}),8);
  const done=queue.prepare(groups,layout,async g=>seen.push(g.file));
  groups[2].controller.abort();await done;
  assert.deepEqual(seen,[0,1]);
});

test('streamed essays start independently and a changed page count never reaches the model',async t=>{
  const groups=papers(3), calls=[], states={};
  let unblock;
  const slow=new Promise(resolve=>unblock=resolve);
  const layout=await queue.plan(groups,async()=>({total:2,body:2}),8);
  const preparing=queue.prepare(groups,layout,async g=>{
    if(g.file===0)await slow;
    g.pages=Array.from({length:g.file===2?1:2},()=>({scope:{}}));
    g.state=g.submitted?'queued':'ready';
  });
  t.after(()=>{delete global.OCRLocal;delete global.Submission;unblock()});
  global.Submission={state:(g,state)=>{g.state=state}};
  global.OCRLocal={request:async(path,{body})=>{
    const req=JSON.parse(body);
    if(path.endsWith('/start')){
      assert.deepEqual(req.pages,[2,2,2]);
      return {ok:true,json:async()=>({parallel:16,rpm:60,jobs:groups.map((g,index)=>({index,job:'g'+index}))})};
    }
    states[req.job]=req.state;
    return {ok:true,json:async()=>({jobs:[]})};
  }};
  const running=queue.run(groups,async g=>{calls.push(g.file);g.state='done'},()=>{},true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(groups.every(g=>g.submitted));
  assert.deepEqual(calls,[1]);
  assert.equal(states.g2,'failed');
  unblock();
  await Promise.all([preparing,running]);
  assert.deepEqual(calls,[1,0]);
  assert.deepEqual(states,{g0:'done',g1:'done',g2:'failed'});
});
