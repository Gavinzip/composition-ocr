const {test} = require('node:test');
const assert = require('node:assert/strict');
const {matchesGridReview} = require('../static/fixtures.js');
const source = require('../static/essay-source.js');

test('saved review requires a full numbered grid and exact per-cell anchors across columns', () => {
  const cells=Array.from({length:400},(_,i)=>{
    const column=Math.floor(i/20),row=i%20;
    const cell_id='c'+String(column).padStart(2,'0')+'_r'+String(row).padStart(2,'0');
    const text=({c08_r09:'帶',c08_r10:'。',c07_r02:'第',c07_r03:'三',c07_r04:'天'})[cell_id]||'';
    return {column,row,cell_id,text};
  });
  const run={stage:'image_read',status:'completed',layout:'numbered_grid',squares:400};
  const mark={paragraph:2,start:0,end:2,quote:'第三',cell_ids:['c07_r02','c07_r03']};
  const page={cells,template:{columns:20},ai_runs:[run],essay_markup:{original_text:'帶。\n\n第三天',marks:[mark]}};
  assert(matchesGridReview(page,source));
  run.layout='upright_strips';
  assert(!matchesGridReview(page,source));
  run.layout='numbered_grid';
  run.squares=238;
  assert(!matchesGridReview(page,source));
  run.squares=400;
  mark.cell_ids=['c08_r17','c08_r18'];
  assert(!matchesGridReview(page,source));
  mark.cell_ids=['c07_r02','c07_r03'];
  page.essay_markup.original_text='帶中第三\n\n天';
  assert(!matchesGridReview(page,source));
});
