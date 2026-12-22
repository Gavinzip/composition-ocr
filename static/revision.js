(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('revision-dialog');
  const form = byId('revision-form');
  let editing, opener;
  const levels = Grades.labels;
  const levelName = doc => levels[doc?.essayOptions?.level || doc?.result?.essay_markup?.level] || '';
  const kindLabels = {replace: '建議改字', delete: '建議刪除', insert: '建議補字', verify: '請核對原字'};

  function optionsFor(form) {
    return {level: form.elements.level.value, instructions: form.elements.instructions.value.trim(),
      title: form.elements.title.value.trim(), genre: form.elements.genre.value};
  }
  for (const inputForm of [form]) {
    const title = inputForm.elements.title;
    title.addEventListener('input', () => {
      inputForm.querySelector('.missing-title').hidden = !!title.value.trim();
    });
  }

  function validReview(review) {
    return review && Object.hasOwn(levels, review.level) &&
      Array.isArray(review.marks) && Array.isArray(review.suggestions) &&
      Array.isArray(review.idioms) && review.idioms.every(item => item && typeof item.term === 'string');
  }

  function showing(doc) {
    const review = doc?.result?.essay_markup;
    return !!validReview(review) && doc.view !== 'manuscript' &&
      review.original_text === EssaySource.manuscript(doc.result).text;
  }

  const narrow = matchMedia('(max-width: 899px)');
  function positionActions() {
    const review=byId('review-options');
    const inline=byId('folio-review-actions');
    const toolbar=document.querySelector('.result-actions');
    const parent=showing(current()) ? byId('extra-options') : (narrow.matches ? inline : toolbar);
    if(review.parentElement!==parent)parent.prepend(review);
    const revision=byId('view-revision');
    const destination=narrow.matches ? inline : toolbar;
    if(revision.parentElement!==destination)destination.prepend(revision);
  }
  narrow.addEventListener('change', () => {
    const toggle = byId('mobile-menu');
    const focus = document.activeElement;
    const wasOpen = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded','false');
    positionActions();
    if (byId('results').hidden) return;
    if (focus === toggle || (wasOpen && focus === document.body)) {
      byId('new-essay').focus({preventScroll:true});
    } else if (byId('document-actions').contains(focus) || focus.closest('.result-actions')) {
      (focus.getClientRects().length ? focus : toggle).focus({preventScroll:true});
    }
  });
  function renderReview(doc) {
    const review = doc?.result?.essay_markup;
    const valid = !!validReview(review);
    const show = showing(doc);
    const ready = !!doc?.result?.ocr_completed;
    const stale = valid && review.original_text !== EssaySource.manuscript(doc.result).text;
    const pending = !!doc?.revisionRunning;
    if (!ready) byId('result-name').textContent=doc && (metadata(doc).title || '未命名作文') || '';
    if (!batchRunning) tabs(doc);

    byId('print').textContent = show ? '列印批改稿' : '列印辨識稿';
    OriginalFile.sync(doc);
    byId('view-manuscript').hidden = !show || !!doc?.historyKey;
    byId('view-revision').hidden = show || !valid || stale;
    byId('view-revision').disabled = byId('view-manuscript').disabled = pending;
    byId('manuscript-view').hidden = byId('proof-bar').hidden = !ready;
    byId('revision-view').hidden = !show;
    byId('revision-view').textContent = '點批註看說明';
    byId('revision-band').hidden = !ready;
    byId('revision-pen').hidden = !pending;
    byId('review-options').disabled = busy || !ready;
    byId('review-options').classList.toggle('primary', !show);
    byId('review-options').textContent = show ? '批改要求' : '準備批改';
    byId('paper-end').hidden = !ready || show;
    byId('continue-review').textContent = window.OCRLocal?.preview ? '查看批改要求' : '準備批改';
    byId('open-tools').hidden = !!doc?.historyKey || (!ready && !!doc?.retry);
    byId('review-options').hidden = !ready || !!doc?.historyKey;

    byId('sentence-ai').hidden = !!window.OCRLocal?.preview;
    if (window.OCRLocal?.preview) byId('ai-status').textContent = '此預覽不送出批改。';
    positionActions();
    byId('download-revision').disabled = !valid || stale;
    const status = byId('revision-status');
    const noText = ready && !EssaySource.manuscript(doc.result).text;
    const waiting = !batchRunning && latestBatch.includes(doc) && latestBatch.some(canResume);
    status.textContent = doc?.revisionStatus || (stale ? '原文已變更，舊批註不再對應。確認原稿後可重新批改。' :
      noText ? '沒有辨識出正文。可逐格回填，或重新選擇格數及定位。' :
      waiting ? '已停止後續辨識。請選待辨識稿繼續。' :
      show ? '' : suspects ? '淡黃底為辨識待核，請對照原稿。' : typeset ? '自編排版稿，點格子可核對原字。' :
      doc?.result?.essay_revision && !valid ? '已載入早期紀錄，沒有逐句批註。' : '點選格位對照原稿。');
    status.classList.toggle('error', Boolean(doc?.revisionError));
    if (ready) Notebook.paint(doc, show);
    else Notebook.clearPages();
    if (ready && !show && window.OCRLocal?.preview) status.textContent = '隔離預覽，不能送批。' + status.textContent;
  }

  async function generate(doc, options) {
    if (doc.historyKey || doc.revisionRunning) return;
    const original = doc.result;
    const source = EssaySource.manuscript(original);
    const title = options.title;
    const owners = JSON.stringify(source.paragraphs.map(p => p.owners));
    const page = doc.source?.page;
    const requirements = JSON.stringify(options);
    const version = activationRequest;
    function matches() {
      if (current() !== doc || activationRequest !== version || doc.result !== original ||
          doc.source?.page !== page || JSON.stringify(doc.essayOptions) !== requirements) return false;
      const latest = EssaySource.manuscript(original);
      return latest.text === source.text && JSON.stringify(latest.paragraphs.map(p => p.owners)) === owners;
    }
    const localHeaders = {};
    doc.essayOptions = {...options};
    doc.revisionError = false;
    if (window.OCRLocal) {
      let revision;
      try {
        revision = await window.OCRLocal.review(doc);
      } catch (error) {
        doc.revisionStatus = document.body.dataset.member ? error.message : '無法核對本機設定，未送出批改。辨識稿已保留。';
        doc.revisionError = true;
      }
      if (!revision) {
        if (doc === current()) renderReview(doc);
        return;
      }
      localHeaders['X-Local-Revision'] = revision;
    }
    if (!matches()) {
      doc.revisionStatus = '稿件或批改要求已變更，未送出批改。';
      if (doc === current()) renderReview(doc);
      return;
    }
    const textReview = window.Luna?.textOnly(original);
    const pages=textReview ? OriginalFile.siblings(doc) : [doc];
    const originals=pages.map(d=>d.result);
    const previousView = doc.view;
    if (textReview) doc.view = 'manuscript';
    doc.revisionRunning = true;
    doc.revisionStatus = textReview ? Luna.readerName(Grades.grader)+' 正在逐句批改' : '正在批改這篇作文，原稿保留中。';
    doc.progressRecord = {status: 'running', stage: 'revision'};
    showRecognitionProgress(doc.progressRecord, doc);
    if (doc === current()) textReview ? render() : renderReview(doc);
    try {
      let review;
      if (textReview) {
        const version=await Luna.reviewBook(pages,options,localHeaders['X-Local-Revision'],
          [options.level],true,null,()=>matches() && pages.every((d,i)=>d.result===originals[i]));
        Grades.activate(pages,version);
        window.EssayHistory?.completed(pages);
        Grades.remember(options.level);
        doc.freshInk=true;
        delete doc.reading;
        return;
      } else {
        const response = await OCRJob.request('/api/essay-review', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...localHeaders},
          body: JSON.stringify({
            ...options, title, text: source.text, uncertain: source.uncertain,
            evidence: {
              image: original.normalized,
              owners: source.paragraphs.map(paragraph => paragraph.owners),
              cells: original.cells.filter(cell => !cell.excluded && cell.text.trim()).map(cell => ({
                id: cell.cell_id, bbox: cell.bbox,
                confirmed: typeof cell.reference_text === 'string' && cell.reference_text === cell.text,
              })),
            },
          }),
          signal: AbortSignal.timeout(175000),
        });
        review = await OCRJob.readJSON(response);
      }
      if (matches()) {
        const marks = review.marks.map(mark => ({...mark, cell_ids: EssaySource.markCells(mark, source)}))
          .filter(mark => mark.cell_ids.length);
        doc.result.essay_markup = AdvicePolicy.interpret({...review, marks, original_text: source.text});
        window.EssayHistory?.completed([doc]);
        Grades.remember(options.level);
        doc.imported = false;
        doc.view = 'markup';
        doc.revisionStatus = '';
        doc.freshInk = doc === current();
        delete doc.reading;
        if (doc === current()) {
          if (original.recognition_source === 'codex_chat_fixture') {
            status('範例使用已保存的辨識資料。本次紅筆批註已即時產生。');
          }
        }
      } else {
        doc.revisionStatus = '原稿已變更，未套用舊批改結果。';
      }
    } catch (error) {
      doc.revisionError = true;
      if (textReview) doc.view = previousView;
      doc.revisionStatus = error.name === 'TimeoutError' ? '批改逾時，可打開「批改要求」再試。' : error.message;
    } finally {
      delete doc.progressRecord;
      doc.revisionRunning = false;
      if (doc === current()) {
        showRecognitionProgress(null);
        render();
      }
    }
  }

  function view(mode) {
    const doc = current();
    if (!doc) return;
    Notebook.setView(mode);
    render();
  }
  byId('view-manuscript').onclick = async () => {
    await Notebook.activateVisible();
    view('manuscript');
    if (selected) Notebook.locate(selected);
  };
  byId('view-revision').onclick = () => {
    view('markup');
    if (selected) Notebook.locate(selected);
  };
  byId('open-tools').onclick = async () => {
    await Notebook.activateVisible();
    const tools = byId('review-tools');
    current().returnY = scrollY;
    tools.open = true;
    tools.querySelector('summary').focus();
    tools.scrollIntoView({block:'start'});
  };
  byId('return-paper').onclick = () => {
    byId('review-tools').open = false;
    window.scrollTo({top:current().returnY || 0,behavior:'instant'});
    if (selected) Notebook.locate(selected);
    else byId('results-title').focus({preventScroll:true});
  };
  function describeOptions() {
    const options = optionsFor(form);
    const brief = byId('revision-brief');
    brief.children[0].textContent = options.title || '未指定題目';
    brief.children[1].textContent = [levels[options.level] || '請選學段',options.genre==='other'?'':form.elements.genre.selectedOptions[0]?.text].filter(Boolean).join(' · ');
    brief.children[2].textContent = options.instructions;
    brief.children[2].hidden = !options.instructions;
    const details=byId('edit-options');
    brief.hidden = details.open;
    for(const field of details.querySelectorAll('input,select,textarea')) field.inert=!details.open;
  }
  byId('edit-options').ontoggle = describeOptions;
  byId('continue-review').onclick = () => byId('review-options').click();
  byId('review-options').onclick = () => {
    const doc = current();
    if (busy || !doc?.result?.ocr_completed || byId('workspace').inert) return;
    opener=byId('review-options');
    editing = doc;
    const options = doc?.essayOptions || doc?.result?.essay_markup || doc?.result?.essay_revision || {};
    form.reset();
    byId('revision-error').textContent = '';
    form.elements.level.value = Grades.target(doc);
    for(const input of form.querySelectorAll('[name=level]')) input.parentElement.hidden=Grades.legacy(input.value);
    form.elements.instructions.value = options.instructions || '';
    form.elements.title.value = options.title || metadata(doc).title || '';
    form.elements.genre.value = options.genre || 'narrative';
    form.querySelector('.missing-title').hidden = !!form.elements.title.value.trim();
    byId('edit-options').open = !form.elements.level.value;
    const preview=window.OCRLocal?.preview;
    const source=document.body.dataset.source;
    const textOnly=window.Luna?.textOnly(doc.result);
    const scope=textOnly?'沿用辨識文字，不重新掃描。':'送出原文與批改要求，必要時附上字格裁圖。';
    const usage=source==='platform'?'使用 2 次平台額度。':source==='subscription'?'使用個人訂閱。':
      textOnly?'送至 OpenAI 批改，共 2 次文字請求，按用量計費。':'模型服務按用量計費。';
    byId('revision-title').textContent=preview?'批改要求':doc.result.essay_markup?'重新批改':'批改作文';
    form.querySelector('button[type=submit]').textContent=preview?'返回核對':'確認批改';
    byId('revision-boundary').textContent=preview?'隔離預覽，不能送批。':
      (Grades.legacy(doc.result.essay_markup?.level)?'舊批註未指定年級。':'')+scope+usage;
    describeOptions();
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  form.oninput = describeOptions;
  const cancel=document.createElement('button');
  cancel.type='button';
  cancel.textContent='取消';
  cancel.onclick=()=>dialog.close();
  const footer=document.createElement('div');
  footer.className='revision-footer';
  footer.append(cancel,form.querySelector('button[type=submit]'));
  form.append(footer);
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (!busy && editing && current() === editing) {
      renderReview(editing);
      if (dialog.contains(document.activeElement) || document.activeElement === document.body) {
        const trigger = opener;
        (trigger.getClientRects().length ? trigger : byId('mobile-menu')).focus({preventScroll:true});
      }
    }
    editing = null;
  });
  form.onsubmit = async event => {
    event.preventDefault();
    const doc = editing;
    if (busy || !dialog.open || doc !== current() || !doc?.result?.ocr_completed) return;
    const options = optionsFor(form);
    if (window.OCRLocal?.preview) {
      dialog.close();
      return;
    }
    if (!Object.hasOwn(levels, options.level)) {
      byId('revision-error').textContent = '請先選擇學段。';
      return;
    }
    const source = EssaySource.manuscript(doc.result);
    if (Array.from(source.text.replace(/\s/gu, '')).length < 5 ||
        Array.from(source.text).length > 8000 || source.paragraphs.length > 80) {
      byId('revision-error').textContent = '正文需要至少 5 字，最多 8000 字、80 段。請先核對原稿，尚未送出。';
      return;
    }
    dialog.close();
    setBusy(true);
    try {
      await generate(doc, options);
    } finally {
      setBusy(false);
    }
  };
  byId('download-revision').onclick = () => {
    const doc = current();
    const review = doc?.result?.essay_markup;
    if (!review) return;
    const title = metadata(doc).title || review.title || '作文';
    const marks = review.marks.map(mark =>
      `第 ${mark.paragraph} 段「${mark.quote}」｜${kindLabels[mark.kind]}${mark.replacement ? `「${mark.replacement}」` : ''}\n${mark.reason}`);
    const idioms = review.idioms.map(item => `${item.term}｜${item.meaning}\n${item.location}\n${item.rewrite
      ? `原句｜${item.quote}\n改寫｜${item.rewrite}` : '舊例句｜'+(item.example || '')}`);
    const advice = [...(review.focus || []), ...(review.improvements || [])].map(item =>
      `${AdvicePolicy.labels[item.interpretation]}：${item.quote}\n${item.reason}\n${AdvicePolicy.suggestion(item)}`);
    const comments = review.comments?.length ? review.comments.map(c =>
      (c.needs_review ? '待核對　' : '') + '第' + c.paragraph + '段「' + c.quote + '」　' + c.note + '\n' + c.reason) : review.suggestions;
    const text = [title, '辨識格位批註', ...marks, ...advice, ...comments, ...idioms].join('\n\n');
    download(title.replace(/[\\/:*?"<>|]/g, '_') + '_紅筆批註.txt', text, 'text/plain;charset=utf-8');
  };

  function chooseLevel(level){
    const doc=current();
    if(!doc || busy || doc.revisionRunning)return;
    const pages=OriginalFile.siblings(doc);
    const saved=Grades.versions(pages).get(level);
    if(saved && doc.savedExample){
      Grades.activate(pages,saved);
      Grades.remember(level);
      render();
      byId('result-grade').focus({preventScroll:true});
      return;
    }
    byId('review-options').click();
    if(!dialog.open) return;
    opener=byId('result-grade');
    form.elements.level.value=level;
    describeOptions();
    cancel.focus({preventScroll:true});
  }
  window.OCRRevision = {chooseLevel,optionsFor, render: renderReview, showing, view, levelName, positionActions};
})();
