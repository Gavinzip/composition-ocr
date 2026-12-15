/* Build the model text and a Unicode-character-to-cell map together. */
(function (root) {
  function manuscript(result) {
    const columns = Array.from({length: result.template.columns}, () => []);
    for (const cell of result.cells) {
      if (!cell.excluded && cell.role !== 'title') columns[cell.column].push(cell);
    }
    const paragraphs = [];
    const uncertain = [];
    let characters = [];
    let owners = [];
    function paragraphBreak() {
      if (!characters.length) return;
      paragraphs.push({text: characters.join(''), owners});
      characters = [];
      owners = [];
    }
    for (const column of columns.reverse()) {
      const written = column.sort((a, b) => a.row - b.row).filter(cell => cell.text.trim());
      if (!written.length || written[0].row > 0) paragraphBreak();
      for (const cell of written) {
        const glyphs = Array.from(cell.text.replace(/\s+/gu, ''));
        const start = characters.length;
        characters.push(...glyphs);
        owners.push(...glyphs.map(() => cell.cell_id));
        if (cell.needs_review && typeof cell.reference_text !== 'string') {
          uncertain.push({paragraph: paragraphs.length + 1, start, end: characters.length});
        }
      }
    }
    paragraphBreak();
    return {paragraphs, uncertain, text: paragraphs.map(paragraph => paragraph.text).join('\n\n')};
  }

  function markCells(mark, source) {
    if (!Number.isInteger(mark.paragraph) || !Number.isInteger(mark.start) || !Number.isInteger(mark.end) ||
        mark.start < 0 || mark.end <= mark.start) return [];
    const paragraph = source.paragraphs[mark.paragraph - 1];
    if (!paragraph || mark.end > paragraph.owners.length ||
        Array.from(paragraph.text).slice(mark.start, mark.end).join('') !== mark.quote) return [];
    return [...new Set(paragraph.owners.slice(mark.start, mark.end))];
  }

  // A short, indented, isolated heading on the first sheet. Never consume
  // this column or infer a heading from continuation pages.
  function heading(page) {
    if(page.source?.page!==1)return '';
    const col=page.cells.filter(c=>c.column===page.template.columns-1).sort((a,b)=>a.row-b.row);
    const start=col.findIndex(c=>c.text.trim());
    if(start<2 || start>8)return '';
    const end=col.findIndex((c,i)=>i>start && !c.text.trim());
    if(end<0 || end-start<2 || end-start>12 || col.slice(end).filter(c=>c.text.trim()).length>1)return '';
    return col.slice(start,end).map(c=>c.text).join('');
  }
  const api = {manuscript, markCells,heading};
  if (typeof module !== 'undefined') module.exports = api;
  else root.EssaySource = api;
})(typeof window === 'undefined' ? globalThis : window);
