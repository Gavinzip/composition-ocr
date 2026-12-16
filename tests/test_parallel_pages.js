const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function workbench({fail=false}={}) {
  let finishFirst, markSecond;
  const secondFinished=new Promise(resolve=>{markSecond=resolve});
  const requests=[], marks=[], node={classList:{add(){},remove(){}},querySelector(){return node}};
  const page=(number)=>({
    source:{filename:'test-essay.pdf',page:number,total_pages:3},file:String(number),
    button:{querySelector:()=>node},scope:{level:'middle',reader:'sol',created:performance.now(),model_image:'mock',ink_rows:{}}
  });
  const pages=[page(1),{source:{page:2}},page(3)], docs=[], group={pages,docs:[]};
  const imageData=()=>({model_image:'mock',ink_rows:{},reader:'sol',ticket:'test'});
  const markup=()=>({original_text:'文字',level:'middle',marks:[]});
  const scope={
    window:{},document:{getElementById:()=>node,querySelector:()=>node},
    performance,AbortSignal,setTimeout,requestAnimationFrame() {},
    FormData:class { append(k,v){this[k]=v} },
    docs,current(){return null},validateRecord(){},render(){},Image:class{
      decode(){return Promise.resolve()}
    },
    OCRLocal:{settings:async()=>({configured:true,revision:'test'}),request:async(url,{body,headers})=>{
      const path=url.split('/').at(-1);
      if(path==='prepare')return {ok:true,json:async()=>imageData()};
      if(path==='read'){
        requests.push(body.file);
        assert.equal(headers['X-Luna-Consent'],'read-image-paid');
        if(body.file==='1')await new Promise(resolve=>{finishFirst=resolve});
        if(body.file==='3')markSecond();
        if(fail && body.file==='3')return {ok:false,json:async()=>({detail:'test failure'})};
        return {ok:true,json:async()=>({
          recognition_source:'luna_image',template:{id:'test',columns:1,excluded_columns:[]},
          cells:[{cell_id:'c01_r01',text:body.file}], timing:{}
        })};
      }
      if(path==='prepare-text')return {ok:true,json:async()=>({ticket:'grade',local:[markup(),markup()]})};
      if(path==='annotate'){
        marks.push(JSON.parse(body));
        return {ok:true,json:async()=>({...markup(),continuations:[markup()]})};
      }
      throw Error(url);
    }},
    Submission:{state(g,key){g.state=key},activePage(){}},
    LunaProgress:{scan:()=>()=>{},watchRequest:()=>()=>{}},
    Grades:{collect:async(p,o,l,grade)=>grade(o),activate(){}},
    EssaySource:{manuscript:()=>({text:'文字'})}
  };
  node.querySelector=selector=>selector==='input:checked'?{value:'sol'}:node;
  vm.runInNewContext(fs.readFileSync(require.resolve('../static/luna.js'),'utf8'),scope);
  return {scan:()=>scope.window.Luna.scan([group],{level:'middle'},()=>{},2),
          secondFinished,releaseFirst:()=>finishFirst(),requests,marks,group};
}

test('two nonblank pages overlap, retain source order and submit the same full essay for both review parts', {timeout:3000},async()=>{
  const w=workbench();
  const run=w.scan();
  await w.secondFinished;
  assert.deepEqual(w.requests,['1','3']);
  assert.equal(w.marks.length,0);
  w.releaseFirst();
  await run;
  assert.deepEqual(w.group.docs.map(d=>d.source.page),[1,3]);
  assert.equal(w.group.state,'done');
  assert.deepEqual(w.marks.map(m=>m.part).sort(),['coaching','corrections']);
  assert.deepEqual(w.marks[0].continuations,w.marks[1].continuations);
  assert.deepEqual(w.marks[0].columns,w.marks[1].columns);
  assert.equal(w.marks[0].columns.c01.r01,'1');
  assert.equal(w.marks[0].continuations[0].columns.c01.r01,'3');
});

test('a failed page preserves the other transcript; no retry and no partial grading', {timeout:3000},async()=>{
  const w=workbench({fail:true});
  const run=w.scan();
  await w.secondFinished;
  w.releaseFirst();
  await run;
  assert.deepEqual(w.requests,['1','3']);
  assert.equal(w.marks.length,0);
  assert.equal(w.group.state,'error');
  assert.deepEqual(w.group.docs.map(d=>d.source.page),[1]);
  assert.equal(w.group.docs[0].revisionError,true);
});
