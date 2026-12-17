const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), zlib=require('node:zlib');
const path=require('node:path');
const source=require('../static/essay-source');
const fixtures=require('../static/fixtures');
const folder=path.join(__dirname,'../app/drive_grids');
const load=name=>JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(folder,name+'.json.gz'))));
test('all protected sample editions match their own full manuscript, page and cell IDs',()=>{
  const files=JSON.parse(fs.readFileSync(path.join(folder,'index.json'))).files;
  assert.equal(files.length,8);
  for(const file of files){
    const key=file.filename.slice(0,2), book=load(key),pack=load(key+'-levels');
    assert.equal(pack.filename,book.filename);
    assert.equal(pack.versions.length,4);
    assert.equal(new Set(pack.versions.map(v=>v.readings[0].audit.model)).size,4);
    for(const {readings,levels} of pack.versions){
      assert.deepEqual(Object.keys(levels).sort(),['high','middle','primary34','primary56']);
      assert.deepEqual(readings.map(r=>r.id),book.pages.map(p=>p.id));
      for(const [level,reviews] of Object.entries(levels)){
        assert.equal(reviews.length,readings.length);
        reviews.forEach((review,i)=>{
          const raw=book.pages[i],r=readings[i];
          const cells=raw.cells.map(c=>({...c,text:r.cells[c.cell_id]??''}));
          assert.equal(Object.keys(r.cells).length,cells.length);
          assert.equal(review.level,level);
          assert(!review.missing_coaching, key+' '+r.audit.model+' '+level);
          assert(Array.isArray(review.comments) && Array.isArray(review.marks));
          assert(fixtures.matchesGridReview({...raw,cells,ai_runs:[r.audit],essay_markup:review},source));
        });
      }
    }
  }
});
