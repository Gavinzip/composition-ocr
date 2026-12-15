const assert = require('node:assert/strict');
const source = require('../static/essay-source.js');

const result = {
  template: {columns: 2},
  cells: [
    {cell_id: 'a', column: 1, row: 0, text: '𠮷', needs_review: false},
    {cell_id: 'b', column: 1, row: 1, text: '野', needs_review: false},
    {cell_id: 'c', column: 0, row: 0, text: '看', needs_review: false},
    {cell_id: 'd', column: 0, row: 1, text: '見', needs_review: false},
  ],
};
const manuscript = source.manuscript(result);
assert.equal(manuscript.text, '𠮷野看見');
assert.deepEqual(source.markCells({paragraph: 1, start: 1, end: 3, quote: '野看'}, manuscript), ['b', 'c']);
assert.deepEqual(source.markCells({paragraph: 1, start: 1, end: 3, quote: '野見'}, manuscript), []);
console.log('Unicode and cross-column source anchors passed');
