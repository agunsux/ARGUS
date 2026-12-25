(function () {
  'use strict';
  const tabs = Array.from(document.querySelectorAll('[data-ck-tab]'));
  if (!tabs.length) return;

  function activate(targetTab) {
    const targetId = targetTab.getAttribute('aria-controls');
    tabs.forEach(function (tab) {
      const selected = tab === targetTab;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      const panelId = tab.getAttribute('aria-controls');
      const panel = panelId ? document.getElementById(panelId) : null;
      if (panel) panel.hidden = !selected;
    });
    const activePanel = targetId ? document.getElementById(targetId) : null;
    if (activePanel) activePanel.hidden = false;
  }

  tabs.forEach(function (tab, idx) {
    tab.addEventListener('click', function () {
      activate(tab);
    });
    tab.addEventListener('keydown', function (ev) {
      let nextIdx = null;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx !== null) {
        ev.preventDefault();
        tabs[nextIdx].focus();
        activate(tabs[nextIdx]);
      }
    });
  });

  // Initial progressive-enhancement state: activate the first selected tab.
  const initial = tabs.find(function (t) { return t.getAttribute('aria-selected') === 'true'; }) || tabs[0];
  activate(initial);
})();
