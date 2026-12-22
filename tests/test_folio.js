const {test} = require('node:test');
const assert = require('node:assert/strict');
const {layout,idiomAt} = require('../static/folio.js');

test('notes stay inside a single side and conflicting lanes never cover a glyph',()=>{
  for(const [cols,rows] of [[20,20],[24,25]]) {
    const parts=[1,4,116].map(length=>({col:cols-1,row:rows-1,end:rows,length}));
    const paper = layout(cols,rows,[{parts}]);
    assert.equal(paper.widths.length,cols);
    assert.ok(paper.widths.every(x=>x>=1));
    let inset = -1;
    for(const note of paper.notes) {
      assert.ok(note.start >= 0 && note.extent+note.start<=rows);
      assert.ok(note.inset>inset);
      inset = note.inset;
    }
  }
});
test('zoomed explanations fit on a small phone without moving the correction',()=>{
  const original={col:19,row:14,end:15,length:1};
  const detail={...original,explanation:true,length:44};
  const {notes} = layout(20,20,[{parts:[original,detail]}],8);
  assert.equal(notes[0].start,14);
  assert.ok(notes[1].start<=14 && notes[1].extent<=8);
  assert.ok(notes[1].inset>notes[0].inset);
});

test('idiom references require a unique quote and a certain reading',()=>{
  const term = '大雨滂沱';
  const source={text:'雨好大',paragraphs:[{text:'雨好大'}],uncertain:[]};
  const anchor={paragraph:1,quote:source.text,start:0,end:3};
  const item={term,location:'第1段'};
  assert.equal(idiomAt({...item,...anchor},{},source).replacement, term);
  assert.equal(idiomAt(item,{},source), null);
  assert.equal(idiomAt(item,{improvements:[anchor,anchor]},source), null);
  assert.equal(idiomAt(item,{improvements:[anchor]},source).legacyPosition,true);
  source.uncertain.push({paragraph:1,start:1,end:2});
  assert.equal(idiomAt({...item,...anchor},{},source), null);
  assert.equal(idiomAt({...item,...anchor,needs_review:true},{},source), null);
});

test('offline export keeps the source, cross and full idiom range without an insertion',()=>{
  global.Folio = require('../static/folio.js');
  const print=require('../static/print.js');
  const result={template:{rows:20,columns:20},cells:[{column:19,row:1,cell_id:'id',text:'以'}]};
  const side={textContent:'傾盆大雨',dataset:{kind:'idiom',tone:'detail'},classList:{contains:c=>c==='range'}};
  const svg=print.annotated(result,[
    {ids:['id'],mark:true,type:'replace',parts:[]},
    {type:'idiom',parts:[{col:19,row:1,end:5,length:4,side}]}
  ],'<test&>');
  assert.equal(svg.match(/<svg /g).length,1);
  assert.equal(svg.match(/<path /g).length,2);
  assert.match(svg,/90v160" stroke="#d45332"/);
  assert.doesNotMatch(svg,/l-?7 6/);
  assert.ok(svg.includes('>以</text>') && svg.includes('>傾</text>') && svg.includes('&lt;test&amp;&gt;'));
});

test('all teacher notes coexist and ambiguous phrases stay off the original cells',()=>{
  const {notesFor}=require('../static/folio.js');
  const {markCells}=require('../static/essay-source.js');
  const text='我以經到家。雨一直下。';
  const source={text,uncertain:[],paragraphs:[{text,owners:Array.from(text,(_,i)=>'id'+i)}]};
  const review={marks:[{kind:'replace',paragraph:1,start:1,end:2,cell_ids:['id1'],quote:'以',replacement:'已',evidence:'luna_transcription'}],
    comments:[{paragraph:1,start:3,end:5,quote:'到家',note:'何時到家？',reason:'說清時間'}],
    idioms:[{term:'大雨滂沱',paragraph:1,start:6,end:10,quote:'雨一直下'}],
    focus:[{interpretation:'develop',paragraph:1,start:3,end:5,quote:'到家',suggestion:'補寫回家經過'}],
    suggestions:['何時到家？']};
  const all=notesFor(review,source,markCells);
  assert.deepEqual(all.map(x=>x.change),['已','大雨滂沱','何時到家？','補寫回家經過']);
  assert.deepEqual(all[2].ids,['id3','id4']);
  review.comments[0].quote='迷路';
  const unknown=notesFor(review,source,markCells).at(-1);
  assert.deepEqual(unknown.ids,[]);
  assert.match(unknown.change,/待核對/);
  delete review.comments;
  assert.match(notesFor(review,source,markCells).at(-1).change,/全篇.*何時到家/);
});

test('a confirmed Reducto correction is red and uncertain legacy advice stays off the cells',()=>{
  const {notesFor}=require('../static/folio.js');
  const cell_ids=['c19_r14'];
  function withMark(fields) {
    const mark={kind:'replace',quote:'以',replacement:'已',cell_ids,evidence:'reducto_transcription',...fields};
    return notesFor({marks:[mark],idioms:[],suggestions:[]},{},()=>cell_ids)[0];
  }
  assert.equal(withMark({}).change,'已');
  assert.equal(withMark({}).tone,'correction');
  for (const uncertainty of [{needs_review:true},{evidence:'unknown'},{kind:'verify'}]) {
    const note=withMark(uncertainty);
    assert.equal(note.type,'page');
    assert.deepEqual(note.ids,[]);
  }
  assert.equal(withMark({cell_ids:['c00_r00']}).type,'page');
});

test('grouped decimal stays in one original cell in the exported sheet',()=>{
  global.Folio=require('../static/folio.js');
  const print=require('../static/print.js');
  const cells=['99.9','%'].map((text,row)=>({text,row,column:16,cell_id:'id'+row}));
  const svg=print.annotated({template:{rows:20,columns:20},cells},[],'');
  assert.match(svg,/textLength="34"[^>]*>99\.9<\/text>/);
  assert.match(svg,/>%<\/text>/);
  assert.equal(print.groupStyle('%','32px'),'');
  assert.match(print.groupStyle('DIY','32px'),/monospace/);
  assert.equal(print.latinGroup('兩把'),false);
});

test('text-only review never turns awkward language into an OCR warning or paints an unplaced suggestion', () => {
  const {notesFor}=require('../static/folio.js');
  const review={
    mode:'luna_text', idioms:[], suggestions:[],
    marks:[{kind:'verify',quote:'全句',cell_ids:['c19_r01'],evidence:'needs_review'}],
    comments:[
      {quote:'這一段',note:'誰參加了活動？',reason:'補上主詞'},
      {quote:'原文沒有這句',note:'補上細節',needs_review:true}
    ],
  };
  const notes=notesFor(review,{},item=>item.quote==='原文沒有這句'?[]:['c19_r01']);
  assert.deepEqual(notes.map(n=>[n.type,n.change]),[['comment','誰參加了活動？']]);
});

test('strong fluency feedback and contextual detail use separate margin treatments',()=>{
  const {notesFor}=require('../static/folio.js');
  const notes=notesFor({
    mode:'luna_text', marks:[], idioms:[], suggestions:[],
    comments:[{quote:'那個畫面',note:'是什麼畫面呢？',reason:'補充具體景象。'}],
    improvements:[{quote:'讓學到滿載而歸',replacement:'讓我們滿載而歸',reason:'補出「我們」，句子讀起來較完整。',interpretation:'wording'}],
  },{},()=>['c19_r02']);
  assert.deepEqual(notes.map(({tone,change})=>[tone,change]),[['detail','補一個看到的細節'],['correction','可改「讓我們滿載而歸」']]);
  assert.match(notes[0].reason,/句型參考/);
  assert.match(notes[1].reason,/讓我們滿載而歸/);
  assert.equal(notes[1].mark,false);
});

test('local grammar is visible only on the verified original cell',()=>{
  const {notesFor}=require('../static/folio.js');
  const mark={kind:'replace',paragraph:1,start:1,end:2,quote:'的',replacement:'得',
    cell_ids:['c02_r03'],reason:'程度補語',evidence:'local_grammar'};
  const review={mode:'luna_text',marks:[mark],idioms:[],suggestions:[]};
  assert.equal(notesFor(review,{},()=>['c02_r03']).length,1);
  assert.equal(notesFor(review,{},()=>['c02_r04']).length,0);
});

test('right margin export separates deletion strokes from insertion at a grid boundary',()=>{
  global.Folio=require('../static/folio.js');
  const print=require('../static/print.js');
  const result={template:{rows:5,columns:1},cells:[{column:0,row:0,cell_id:'a',text:'的'}]};
  const side={textContent:'在',dataset:{kind:'insert'},classList:{contains:()=>false}};
  const entries=[{mark:true,type:'delete',ids:['a'],parts:[]},
    {type:'insert',parts:[{col:0,row:1,end:2,length:1,side}]}];
  const svg=print.annotated(result,entries,'');
  assert.match(svg,/v34m8 -34v34/);
  assert.doesNotMatch(svg,/刪|l32 -32/);
  assert.match(svg,/M56\.2 124l-7 6 7 6/);
  assert.ok(Number(svg.match(/<text x="([\d.]+)"[^>]*>在</)[1])>52);
});

test('old archives keep grouped Latin cells and distinguish legacy examples from rewrites',()=>{
  const {notesFor}=require('../static/folio.js');
  const {markCells}=require('../static/essay-source.js');
  const text='我們做了一個DIY名叫防蟲精油！';
  const owners=Array.from(text,(_,i)=>'id'+(i<6?i:Math.max(6,i-2)));
  const source={text,uncertain:[],paragraphs:[{text,owners}]};
  const item={paragraph:1,start:0,end:owners.length,quote:text,term:'躍躍欲試',example:'一聽說可以動手做，我就躍躍欲試。'};
  const review={mode:'luna_text',marks:[],idioms:[item]};
  const [note]=notesFor(review,source,markCells);
  assert.deepEqual(note.ids,Array.from(new Set(owners)));
  assert.equal(note.ids.length,14);
  assert.equal(note.type,'idiom');
  assert.equal(note.tone,'detail');
  assert.equal(note.mark,false);
  assert.ok(note.reason.includes('舊例句「'+item.example+'」'));
  assert.ok(!note.reason.includes('改寫'));
  source.uncertain.push({paragraph:1,start:11,end:12});
  assert.deepEqual(notesFor(review,source,markCells),[]);
});

test('only missing text gets an insertion, punctuation stays a correction in the margin',()=>{
  const {notesFor}=require('../static/folio.js');
  const mark={kind:'insert',quote:'之',cell_ids:['id'],evidence:'local_grammar'};
  const noteFor=replacement=>notesFor({mode:'luna_text',marks:[{...mark,replacement}],idioms:[]},{},()=>['id'])[0];
  for(const word of ['後','我們','A','２']) assert.equal(noteFor(word).type,'insert');
  for(const symbol of ['，','！','……','。』']){
    const note=noteFor(symbol);
    assert.equal(note.type,'punctuation');
    assert.equal(note.tone,'correction');
    assert.equal(note.change,'補「'+symbol+'」');
  }
  assert.equal(noteFor(''),undefined);
});
