/* The server supplies projected grid lines once it has fitted the paper. */
(() => {
  const preview = document.getElementById('progress-preview');
  const photo = document.getElementById('progress-image');
  const canvas = document.getElementById('progress-grid');
  const layer = document.getElementById('progress-read');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const steps = [...document.querySelectorAll('#scan-steps li')];
  let layout, paper, progress, transition;

  function readPaper() {
    if (!layout || !paper?.naturalWidth || !progress?.read_positions || preview.hidden || !photo.clientWidth) return;
    const {columns,rows} = layout;
    const [left,top,right,bottom] = progress.scan_paper.roi;
    const scale = Math.min(photo.clientWidth/paper.naturalWidth,photo.clientHeight/paper.naturalHeight);
    layer.style.width = paper.naturalWidth*scale+'px';
    layer.style.height = paper.naturalHeight*scale+'px';
    layer.width = paper.naturalWidth;
    layer.height = paper.naturalHeight;
    const ctx = layer.getContext('2d');
    ctx.drawImage(paper,0,0);
    const w = (right-left)*layer.width/columns, h = (bottom-top)*layer.height/rows;
    ctx.translate(left*layer.width,top*layer.height);
    const cells = progress.stage==='cells';
    const recent = progress.read_positions.slice(progress.cached_inputs || 0).slice(cells ? -16 : -1);
    for (const position of recent) {
      const [col,row] = cells ? position : [position,0];
      const height = cells ? h : rows*h;
      ctx.fillStyle = '#147b61';
      ctx.fillRect(col*w,row*h,Math.max(2,w*.1),height);
      ctx.fillRect(col*w,row*h,w*.3,2);
      ctx.fillRect(col*w,(row*h)+height-2,w*.3,2);
    }
    layer.dataset.stage = progress.stage;
    layer.dataset.read = progress.read_positions.length;
    layer.dataset.recent = JSON.stringify(recent);
    layer.hidden = false;
  }

  function cancel() {
    if (!transition) return;
    transition.cancel();
    transition = null;
  }

  function arrange() {
    cancel();
    if (reduce.matches) return;
    const edge = document.getElementById('paper-edge');
    transition = edge.animate([
      {transform:'scaleX(0)',opacity:1},
      {transform:'scaleX(1)',opacity:1,offset:.72},
      {transform:'scaleX(1)',opacity:0}
    ],{duration:380,easing:'ease-out'});
  }

  function paint() {
    if (!layout || !photo.complete || !photo.naturalWidth || preview.hidden) return;
    const width = photo.clientWidth;
    const height = photo.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    const context = canvas.getContext('2d');
    context.scale(pixelRatio, pixelRatio);
    context.lineCap = 'round';
    layout.lines.forEach(([x0,y0,x1,y1], index) => {
      const border = [0, layout.columns, layout.columns + 1, layout.lines.length - 1].includes(index);
      context.lineWidth = border ? 2 : .75;
      context.strokeStyle = border ? '#67f1dc' : '#45cbb3aa';
      context.beginPath();
      context.moveTo(x0 * width, y0 * height);
      context.lineTo(x1 * width, y1 * height);
      context.stroke();
    });
    canvas.hidden = false;
    readPaper();
  }

  function render(record, doc) {
    const inProgress = ['queued','running'].includes(record?.status);
    const source = doc?.preview || doc?.result?.original;
    preview.hidden = !inProgress || !source;
    if (inProgress) cancel();
    progress = !preview.hidden ? record : null;
    if (!progress?.read_positions || !progress.scan_paper) {
      layer.hidden = true;
      paper = null;
    } else if (paper?.getAttribute('src') !== record.scan_paper.image) {
      layer.hidden = true;
      paper = new Image();
      paper.onload = readPaper;
      paper.src = record.scan_paper.image;
    }
    if (source && source !== photo.getAttribute('src')) {
      canvas.hidden = true;
      photo.src = source;
    }
    const next = record?.scan_layout || (record?.stage === 'revision' ? doc?.scanLayout : null);
    const changed = next !== layout;
    layout = next;
    if (layout && (changed || canvas.hidden || preview.dataset.geometry !== 'verified')) paint();
    if (!layout) canvas.hidden = true;
    preview.dataset.geometry = layout ? 'verified' : 'locating';
    const stage = record?.stage;
    const current = stage === 'revision' ? 2 :
      (layout || ['vision', 'columns', 'cells', 'ai'].includes(stage) ? 1 : 0);
    for (const [index, step] of steps.entries()) {
      step.dataset.state = index < current ? 'done' : index === current ? 'active' : 'pending';
      if (index === current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
  }
  photo.addEventListener('load', paint);
  new ResizeObserver(paint).observe(photo);
  for (const type of ['pointerdown','keydown','wheel']) document.addEventListener(type,cancel,{passive:true,capture:true});
  window.addEventListener('resize',cancel);
  reduce.addEventListener('change',cancel);
  window.ScanProgress = {render,arrange,cancel};
})();
