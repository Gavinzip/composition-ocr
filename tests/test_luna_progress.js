const {test} = require('node:test');
const assert = require('node:assert/strict');
const {scanPath, penPath, follow} = require('../static/luna-progress.js');
const {tokenUsage} = require('../static/review.js');
// A 400-cell grid with indentation, a noisy column tail and an indented next paragraph.
const cells = Array.from({length:400}, (_,i)=>{
  const column=Math.floor(i/20),row=i%20;
  const text=column===8 && row>10 || column===7 && row<2 ? '' : '字';
  return {column,row,text,cell_id:'c'+String(column).padStart(2,'0')+'_r'+String(row).padStart(2,'0')};
});
const sample={ocr_completed:true,cells,ai_runs:[{stage:'text_review',usage:{total_tokens:42}}]};

test('preview visits exactly the marked squares of a 400-cell page in vertical order',()=>{
  const ink_rows = {};
  for(const cell of sample.cells) {
    if (!cell.text) continue;
    (ink_rows['right'+String(20-cell.column).padStart(2,'0')]??=[]).push(cell.row+1);
  }
  const scan = scanPath({columns:20,ink_rows});
  assert.equal(scan.length,389);
  assert.deepEqual(scan[0],[20,1]);
  assert.deepEqual(scan[230],[9,11]);
  assert.deepEqual(scan[231],[8,3]);
  assert.deepEqual(scan.map(([col,row])=>'c'+String(col-1).padStart(2,'0')+'_r'+String(row-1).padStart(2,'0')),
    penPath(sample.cells).map(c=>c.id));
});

test('600-cell manuscript omits its title and leaves empty columns and gaps in place',()=>{
  assert.deepEqual(scanPath({columns:23,ink_rows:{right03:[1,3],right01:[12]}}),[[23,12],[21,1],[21,3]]);
  const path = penPath([{column:23,text:'題',excluded:true},{column:18,text:' '},{column:22,row:1,text:'。',cell_id:'end'},
    {column:22,row:0,text:'花',cell_id:'flower'}]);
  assert.deepEqual(path,[{id:'flower',end:false},{id:'end',end:true}]);
});

test('time to manuscript is recorded separately from time to annotations and API duration',()=>{
  const saved={...sample,timing:{submission_to_transcript_seconds:2.51,submission_to_display_seconds:6.22}};
  const usage = tokenUsage(saved);
  assert.match(usage.detail,/辨識稿 2.51 秒/);
  assert.match(usage.detail,/顯示結果 6.22 秒/);
  assert.equal(usage.count,String(sample.ai_runs[0].usage.total_tokens));
  assert.doesNotMatch(tokenUsage(sample).detail,/送出至看到/);
});

test('reduced motion immediately shows the whole original and never starts a cursor', t=>{
  globalThis.matchMedia=()=>({matches:true});
  t.after(()=>delete globalThis.matchMedia);
  const seen=[];
  follow(['甲','乙'],value=>seen.push(value))();
  assert.deepEqual(seen,[null]);
});

test('changing the motion preference ends the current cursor and cleans up once', t=>{
  const media = new EventTarget();
  globalThis.matchMedia=()=>media;
  t.after(()=>delete globalThis.matchMedia);
  const seen=[];
  const stop=follow(['甲','乙'],value=>seen.push(value));
  media.dispatchEvent(new Event('change'));
  stop();
  assert.deepEqual(seen,['甲',null]);
});

test('a delayed reply leaves the full manuscript visible and never starts over', t=>{
  const media = new EventTarget(), queue = [], seen = [];
  globalThis.matchMedia=()=>media;
  t.after(()=>delete globalThis.matchMedia);
  t.mock.method(globalThis,'setTimeout',fn=>{queue.push(fn);return queue.length;});
  const stop=follow(['甲','乙'],value=>seen.push(value));
  queue.shift()();
  queue.shift()();
  assert.equal(queue.length,0);
  assert.deepEqual(seen,['甲','乙',undefined]);
  stop(); stop();
  assert.deepEqual(seen,['甲','乙',undefined,null]);
});

test('Reducto pages do not mask the separate OpenAI usage',()=>{
  const mixed=tokenUsage({ocr_completed:true,ai_runs:[
    {provider:'reducto',stage:'image_read',model:'r-1-mini-latest',usage:{pages:1},api_calls:2,status:'completed'},
    {provider:'openai',stage:'text_review',model:'gpt-6-luna',usage:{total_tokens:3076},status:'completed'}
  ]});
  assert.equal(mixed.count,'3076（僅 OpenAI）');
  assert.match(mixed.detail,/1 頁/);
  assert.match(mixed.detail,/3 次 API 呼叫/);
});
