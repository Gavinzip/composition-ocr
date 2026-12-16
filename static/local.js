(() => {
  const get = id => document.getElementById(id);
  const dialog = get('local-settings');
  const form = get('local-form');
  const input = get('local-key');
  const cancel = get('local-cancel');
  const save = get('local-save');
  const link = document.querySelector('a[href="/admin"]');
  const feedback = get('local-feedback');
  let session, creating, expires = 0;
  let active, saving = false, loading = 0, hideFeedback;

  async function start() {
    const response = await fetch('/api/local/session', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Local-Intent': 'workbench'},
      body: '{}', cache: 'no-store', redirect: 'error'
    });
    if (response.status === 429) {
      throw Object.assign(Error('本機工作階段過多，請稍後再試。等待一段時間後再重新載入，不必連續重整。'),
        {code:'local-session-limit'});
    }
    if (!response.ok) throw Error('無法建立本機工作階段。');
    session = await response.json();
    expires = Date.now() + (session.seconds - 30) * 1000;
  }

  async function request(path, options = {}) {
    if (!path.startsWith('/api/')) throw Error('僅接受本機工作台請求。');
    if (Date.now() + (path.startsWith('/api/luna/prepare') ? 300000 : 0) >= expires) {
      creating ??= start().finally(() => { creating = null; });
      await creating;
    }
    const headers = new Headers(options.headers);
    headers.set('X-Local-Session', session.session);
    if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token', session.csrf);
    const response = await fetch(path, {...options, headers, cache: 'no-store', redirect: 'error'});
    if (response.status === 403) expires = 0;
    return response;
  }

  if (document.body.dataset.instance === 'preview') {
    link.onclick = event => { event.preventDefault(); dialog.showModal(); };
    dialog.onclose = () => {
      if (location.pathname === '/admin') history.replaceState(null, '', '/');
    };
    window.OCRLocal = {request, preview:true, review:async doc => {
      doc.revisionStatus = '此預覽不送出批改。已保留本稿與批改要求。';
      return null;
    }};
    if (location.pathname === '/admin') dialog.showModal();
    return;
  }

  async function settings(options) {
    const response = await request('/api/local/settings', {...options, signal: AbortSignal.timeout(8000)});
    const data = await response.json();
    if (!response.ok || !['local', '1password'].includes(data.source) ||
        typeof data.configured !== 'boolean' || !data.revision) {
      throw Error(response.status === 409 ? data.detail : '無法確認本機設定。請檢查服務或資料目錄。');
    }
    return data;
  }

  function update() {
    save.disabled = saving || input.disabled || !input.value.trim();
  }

  function close() {
    if (saving) return;
    loading++;
    input.value = '';
    active = null;
    dialog.close();
    if (location.pathname === '/admin') history.replaceState(null, '', '/');
  }

  async function open() {
    const version = ++loading;
    const back = get('results').hidden ? '首頁' : '原稿';
    get('local-error').textContent = '';
    get('local-source').textContent = '正在讀取本機設定…';
    input.disabled = true;
    get('local-field').hidden = true;
    save.hidden = false;
    save.textContent = '儲存並回' + back;
    cancel.textContent = '取消';
    update();
    dialog.showModal();
    try {
      const data = await settings();
      if (loading !== version) return;
      active = data;
      const managed = data.source === '1password';
      get('local-source').textContent = managed ? '本次由 1Password 提供，未驗證連線。不會寫入或替換本機金鑰。' :
        data.configured ? '已儲存在本機，尚未驗證連線。' : '尚未設定 OpenAI。可先辨識，暫不能批改。';
      get('local-field').hidden = input.disabled = save.hidden = managed;
      if (managed) cancel.textContent = '返回' + back;
      input.placeholder = data.configured ? '留空保留原金鑰' : '輸入專案金鑰';
      if (!managed) input.focus({preventScroll: true});
      update();
    } catch {
      if (version !== loading) return;
      get('local-source').textContent = '';
      get('local-error').textContent = '無法讀取本機設定。請檢查本機服務，原設定不會被覆寫。';
    }
  }

  link.setAttribute('aria-haspopup', 'dialog');
  link.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  };
  cancel.onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  input.oninput = () => { get('local-error').textContent = ''; update(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled || !active) return;
    const key = input.value.trim();
    if (!/^sk-[a-zA-Z0-9_-]{20,4093}$/.test(key)) {
      get('local-error').textContent = '請輸入完整的 OpenAI API 金鑰。';
      input.focus();
      return;
    }
    const label = save.textContent;
    saving = cancel.disabled = input.disabled = true;
    save.textContent = '正在儲存…';
    update();
    try {
      const saved = await settings({
        method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({api_key: key, revision: active.revision})
      });
      if (!saved.configured || saved.source !== 'local') throw Error('未能確認儲存結果。');
      saving = false;
      close();
      const workspace = !get('results').hidden;
      (workspace ? get('status') : get('upload-error')).before(feedback);
      feedback.textContent = '已儲存本機金鑰，尚未驗證連線。';
      feedback.hidden = false;
      clearTimeout(hideFeedback);
      hideFeedback = setTimeout(() => { feedback.hidden = true; }, 4000);
    } catch (error) {
      get('local-error').textContent = error.message.startsWith('設定已在') ? error.message :
        '未能確認儲存結果。請檢查本機服務，重新開啟設定確認。';
    } finally {
      saving = input.disabled = cancel.disabled = false;
      save.textContent = label;
      update();
      if (dialog.open) input.focus();
    }
  };

  const defaultScope = get('local-scope').textContent;
  async function review(doc) {
    const data = await settings();
    if (!data.configured) {
      doc.revisionStatus = 'OpenAI 尚未設定，批改尚未就緒。原稿已保留，可從「本機設定」完成設定。';
      return null;
    }
    const consent = get('local-consent');
    get('local-scope').textContent = window.Luna?.textOnly(doc.result)
      ? '只把目前謄文、題目與批改條件交給 OpenAI Luna，不重傳影像。訂正與寫作建議共兩次文字請求，按用量計費。'
      : defaultScope;
    const options = doc.essayOptions;
    const level = Grades.labels[options.level];
    get('local-purpose').textContent = Array.from(new Set([options.title || metadata(doc).title || '未提供題目',
      doc.name, level, data.source === '1password' ? '使用 1Password 設定' : '使用本機設定'])).join(' · ');
    consent.returnValue = '';
    const choice = new Promise(resolve => consent.addEventListener('close', () => resolve(consent.returnValue), {once: true}));
    consent.showModal();
    if (await choice !== 'send') {
      doc.revisionStatus = '已保留原稿，未送出批改。';
      return null;
    }
    return data.revision;
  }

  window.OCRLocal = {request, review, settings};
  if (location.pathname === '/admin') open();
})();
