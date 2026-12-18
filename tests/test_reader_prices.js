const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const scope = {window:{}};
vm.runInNewContext(readFileSync(require.resolve('../static/submission.js'),'utf8'),scope);
const {estimate} = scope.window.Submission;

test('thousand single-page essays include one split review each and Reducto coordinates',()=>{
  for (const [tier,price] of Object.entries({luna:'2.38',terra:'9.77',sol:'18.36',reducto:'3.18'})) {
    assert.equal(estimate(tier,1,1).perThousand,price);
  }
  assert.throws(()=>estimate('unknown',1,1));
});

test('grade once per essay, never once per page, and round only the total',()=>{
  assert.equal(estimate('reducto',2,1).total,'0.00518');
  assert.equal(estimate('reducto',2,2).total,'0.00637');
  assert.equal(estimate('terra',16,8).total,'0.14685');
  assert.equal(estimate('luna',0,0).total,'0.00000');
});

test('grading cost follows the chosen text model independently of OCR',()=>{
  assert.equal(estimate('reducto',1,1,'terra').perThousand,'13.84');
  assert.equal(estimate('reducto',1,1,'sol').perThousand,'25.68');
  assert.throws(()=>estimate('terra',1,1,'reducto'));
});
