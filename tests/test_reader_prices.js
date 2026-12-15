const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const scope = {window:{}};
vm.runInNewContext(readFileSync(require.resolve('../static/submission.js'),'utf8'),scope);
const {estimate} = scope.window.Submission;

test('thousand single-page essays include one review each and Reducto coordinates',()=>{
  for (const [tier,price] of Object.entries({luna:'1.83',terra:'9.22',sol:'17.81',reducto:'2.63'})) {
    assert.equal(estimate(tier,1,1).perThousand,price);
  }
  assert.throws(()=>estimate('unknown',1,1));
});

test('grade once per essay, never once per page, and round only the total',()=>{
  assert.equal(estimate('reducto',2,1).total,'0.00463');
  assert.equal(estimate('reducto',2,2).total,'0.00526');
  assert.equal(estimate('terra',16,8).total,'0.14244');
  assert.equal(estimate('luna',0,0).total,'0.00000');
});
