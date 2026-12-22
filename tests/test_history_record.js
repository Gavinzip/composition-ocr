const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
global.EssaySource = require('../static/essay-source');
global.OCRReview = require('../static/review');
global.AdvicePolicy = require('../static/advice-policy');
const {snapshot,restore} = require('../static/history-record');
const {notesFor} = require('../static/folio');
const folder=path.join(__dirname,'../app/drive_grids');

test('all editions retain displayed text and anchored notes, excluding original bytes and metadata',()=>{
  let count=0;
  for(const {filename} of JSON.parse(fs.readFileSync(path.join(folder,'index.json'))).files){
    const book=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(folder,filename.slice(0,2)+'-read.json.gz'))));
    for (const {readings,levels} of book.levelsPack.versions){
      for(const reviews of Object.values(levels)){
        const pages=book.pages.map((page,i)=>{
          const cells=page.cells.map(c=>{
            const glyph=readings[i].cells[c.cell_id];
            return {...c,text:glyph??'',vision_uncertain:glyph===null,needs_review:glyph===null};
          });
          return {source:page.source,result:{...page,cells,essay_markup:AdvicePolicy.interpret(reviews[i])}};
        });
        const saved=snapshot(pages,book.title);
        assert.doesNotMatch(JSON.stringify(saved),/"(original|normalized|ai_runs|pdfGrid|filename|seat_number|instructions)"\s*:|base64,/);
        const copy=restore(saved,book.pages.map(p=>p.template),'history');
        const notes=({result})=>notesFor(result.essay_markup,EssaySource.manuscript(result),EssaySource.markCells)
          .map(n=>[n.type,n.ids,n.change,n.reason]);
        assert.deepEqual(copy.map(notes),pages.map(notes));
        assert(reviews.some(r=>r.idioms.length),filename);
        for(const [i,p] of pages.entries()){
          const idioms=reviews[i].idioms;
          const visible=notes(copy[i]).filter(([kind])=>kind==='idiom');
          assert.equal(visible.length,idioms.length,filename+' '+readings[i].audit.model+' page '+i);
          for(const {quote,term,rewrite,meaning,location} of idioms){
            assert(quote && meaning && location && /[。！]$/.test(rewrite));
            assert.equal(rewrite.split(term).length,2);
            assert(!reviews.some(r=>r.original_text.includes(term)));
            assert(visible.some(([,ids,change,reason])=>ids.length && change===term && reason.includes(rewrite)));
          }
          for(const kind of ['focus','improvements']){
            const labels=d=>(d.result.essay_markup[kind] || []).map(m=>m.interpretation);
            assert.deepEqual(labels(copy[i]),labels(p));
          }
        }
        assert.equal(copy.at(-1).archive,copy[0].archive);
        saved.pages[0].review.original_text+='變動';
        assert.throws(()=>restore(saved,[book.pages[0].template],'history'),/不符/);
        count++;
      }
    }
  }
  assert.equal(count,128);
});
