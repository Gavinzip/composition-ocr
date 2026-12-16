// A reading guide on real occupied squares. Never infer a token or a completion percentage.
(function(root) {
  function scanPath({columns, ink_rows}) {
    const cells = [];
    for (let right = 1; right <= columns; right++) {
      const key = 'right' + String(right).padStart(2,'0');
      for (const row of ink_rows[key] || []) cells.push([columns-right+1, row]);
    }
    return cells;
  }

  function penPath(cells) {
    return cells.filter(c=>!c.excluded && c.text?.trim())
      .sort((a,b)=>b.column-a.column || a.row-b.row)
      .map(c=>({id:c.cell_id, end:/[。！？；]/u.test(c.text)}));
  }

  // This cursor is illustrative. It only follows ink that has been seen locally.
  // Keep a single clock and update the active character, even for 600-square papers.
  function follow(path,marker) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches || !path.length) { marker(null); return () => {}; }
    let index = 0, timer, stopped = false;
    const interval = Math.min(140, Math.max(15, 8200/path.length));
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      reduced.removeEventListener('change',stop);
      marker(null);
    }
    function tick() {
      if (index === path.length) {
        // Once the last glyph is visible, leave it in place until the reply.
        reduced.removeEventListener('change',stop);
        marker(undefined);
        return;
      }
      const current = path[index];
      marker(current);
      index++;
      timer = setTimeout(tick, interval+(current.end ? 155 : 0));
    }
    reduced.addEventListener('change',stop);
    tick();
    return stop;
  }

  function scan(paper, scope) {
    const layer = document.createElement('div');
    layer.className = 'scan-ink';
    layer.setAttribute('aria-hidden','true');
    layer.style.gridTemplateColumns = 'repeat('+scope.columns+',1fr)';
    layer.style.gridTemplateRows = 'repeat('+scope.rows+',1fr)';
    const marks = scanPath(scope).map(([column,row])=>{
      const spot = document.createElement('i');
      spot.style.gridArea = row+' / '+column;
      layer.append(spot);
      return spot;
    });
    paper.append(layer);
    let active;
    const stop = follow(marks, spot=>{
      active?.classList.remove('under-lens');
      if (spot) spot.classList.add('revealed','under-lens');
      else if (spot === null) layer.remove();
      active = spot;
    });
    return () => { stop(); layer.remove(); };
  }

  function turnPage(paper, previous, next) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;
    previous.removeAttribute('id');
    previous.setAttribute('aria-hidden','true');
    previous.classList.add('scan-page-outgoing');
    paper.prepend(previous);
    const timing = {duration:320,easing:'cubic-bezier(.2,.65,.3,1)'};
    const leave = previous.animate([
      {opacity:1,transform:'translateX(0)'},
      {opacity:0,transform:'translateX(-5%)'}
    ],timing);
    const enter = next.animate([
      {opacity:0,transform:'translateX(5%)'},
      {opacity:1,transform:'translateX(0)'}
    ],timing);
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      reduced.removeEventListener('change',stop);
      leave.cancel();
      enter.cancel();
      previous.remove();
    }
    reduced.addEventListener('change',stop);
    leave.finished.then(stop,stop);
    return stop;
  }

  function grade(grid, page) {
    const cells = new Map(Array.from(grid.querySelectorAll('.cell'),c=>[c.dataset.cellId,c]));
    const path = penPath(page.cells);
    const step = Math.min(22,420/Math.max(path.length,1));
    path.forEach(({id},index)=>cells.get(id)?.style.setProperty('--glyph-delay',index*step+'ms'));
    let active;
    return follow(path, position=>{
      active?.classList.remove('pen-tip');
      active = position && cells.get(position.id);
      if (active) active.classList.add('pen-tip','ink-trail');
      else if (position === null) for (const cell of cells.values()) {
        cell.classList.remove('ink-trail');
        cell.style.removeProperty('--glyph-delay');
      }
    });
  }

  // A long request can outlast the one-pass ink reveal. Measure wall time
  // without restarting the cursor or pretending to know server progress.
  function watchRequest(update) {
    const start = performance.now();
    const timer = setInterval(()=>{
      const seconds = Math.floor((performance.now()-start)/1000);
      if (seconds >= 8) update(seconds);
    },1000);
    return () => clearInterval(timer);
  }

  const api = {scanPath, penPath, follow, scan, turnPage, grade, watchRequest};
  if (typeof module!=='undefined') module.exports = api;
  else root.LunaProgress = api;
})(typeof window!=='undefined' ? window : this);
