const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const scope = {window:{}};
vm.runInNewContext(readFileSync(require.resolve('../static/submission.js'),'utf8'),scope);
const {estimate} = scope.window.Submission;

test('thousand single-page essays include one review each and Reducto coordinates',()=>{
  for (const [tier,price] of Object.entries({luna:'12.90',terra:'20.29',sol:'28.88',reducto:'13.70'})) {
    assert.equal(estimate(tier,1,1).perThousand,price);
  }
  assert.throws(()=>estimate('unknown',1,1));
});

test('grade once per essay, never once per page, and round only the total',()=>{
  assert.equal(estimate('reducto',2,1).total,'0.01570');
  assert.equal(estimate('reducto',2,2).total,'0.02741');
  assert.equal(estimate('terra',16,8).total,'0.23100');
  assert.equal(estimate('luna',0,0).total,'0.00000');
});
