/* Keep recovery available even when a workbench script does not run. */
(() => {
  const state = document.getElementById('startup-state');
  const message = document.getElementById('startup-message');
  const timer = setTimeout(() => fail('工作台尚未啟動。'), 8000);

  function fail(detail) {
    clearTimeout(timer);
    message.textContent = detail;
    state.hidden = false;
  }

  window.OCRStartup = {
    ready() {
      clearTimeout(timer);
      state.hidden = true;
    },
    fail
  };
})();
