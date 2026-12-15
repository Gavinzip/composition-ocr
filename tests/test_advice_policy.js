const assert = require('node:assert/strict');
const policy = require('../static/advice-policy.js');

function inspect(title, original_text, focus, instructions = '') {
  return policy.interpret({title, original_text, instructions, focus: [{
    kind: 'issue', category: 'off_topic', quote: '走進了侏羅紀', basis: '題目要求真實遊記',
    reason: '穿越地質年代不可能發生，與親身經歷相矛盾。', suggestion: '核實這個情節。', ...focus
  }]}).focus[0];
}

const trueTrip = inspect('我的真實遊記', '出發不久，我走進了侏羅紀。', {});
assert.equal(trueTrip.interpretation, 'issue');
assert(policy.showRange(trueTrip));
for (const item of [
  inspect('自由幻想的旅程', '出發不久，我走進了侏羅紀。', {}),
  inspect('我的真實遊記', '當晚我夢到自己走進了侏羅紀。', {}),
  inspect('我的真實遊記', '出發不久，我走進了侏羅紀。', {}, '允許插入想像片段。'),
  inspect('我的真實遊記', '出發不久，我走進了侏羅紀。', {basis: ''}),
  inspect('', '出發不久，我走進了侏羅紀。', {}),
  inspect('我的真實遊記', '出發不久，我走進了侏羅紀。', {needs_review: true}),
  inspect('我的真實遊記', '我走進了侏羅紀。', {quote: '我走進了侏羅紀。'})
]) {
  assert.equal(item.interpretation, 'verify');
  assert(!policy.showRange(item));
}
const incomplete = inspect('登台的那一天', '先聽見熟悉的音樂。', {
  quote: '先聽見熟悉的音樂。', basis: '舞台上的感受尚未展開。',
  reason: '仍在鋪陳，不能判定離題。', suggestion: '補寫上台時的心情。'
});
assert.equal(incomplete.interpretation, 'develop');
assert(!policy.showRange(incomplete));
const advice = {improvements: [
  {quote: '我很快地跑過去。', replacement: '我飛奔過去。', reason: '保留原意，改用動詞。'},
  {quote: '我飛奔過去。', replacement: '我飛奔過去，抱住了外婆。', reason: '若真有這段經歷，可補上動作。'},
  {quote: '一片安靜。', replacement: '鳥叫了。', reason: '加入感官細節。', kind: 'expansion'}
]};
const compared = policy.interpret(advice);
assert.deepEqual(compared.improvements.map(i => i.interpretation), ['wording', 'expansion', 'expansion']);
assert.deepEqual(policy.interpret(JSON.parse(JSON.stringify(compared))), compared);
assert(!advice.improvements[0].interpretation);
console.log('Advice: local contradiction, uncertainty, incomplete narrative, wording, conditional expansion and reimport passed.');
