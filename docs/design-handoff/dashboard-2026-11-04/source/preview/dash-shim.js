/*
 * Minimal stand-in for the Claude Dashboard runtime, so src/ runs as a plain web page.
 * It implements only what cave.js uses: dash.data, dash.draw, dash.onData, dash.setLink.
 * The real runtime also loads datasets lazily, stamps load states on marks, and checks marks
 * against data. None of that is reproduced here.
 */
(function () {
  const DATA = window.CAVE_DATA || {};
  const draws = new Map();
  const onData = [];
  let ready = false;
  let queued = false;

  const visible = (el) => !el.closest('[hidden]');
  const runOne = (name) => {
    const fn = draws.get(name);
    if (!fn) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
      if (!visible(el)) return;
      try { fn(el); } catch (e) { console.error('[dash-shim] drawing "' + name + '" threw', e); }
    });
  };
  const runAll = () => {
    onData.forEach((fn) => { try { fn(); } catch (e) { console.error('[dash-shim] onData threw', e); } });
    draws.forEach((_, name) => runOne(name));
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; runAll(); });
  };

  window.dash = {
    data(id) {
      const rows = DATA[id];
      if (!rows) return { status: 'missing', data: [], columns: [], message: 'No dataset "' + id + '"', refreshing: false, meta: [] };
      return { status: 'ok', data: rows, rows, columns: Object.keys(rows[0] || {}), refreshing: false, meta: [] };
    },
    draw(name, fn) {
      if (typeof fn === 'function') { draws.set(name, fn); if (ready) runOne(name); return; }
      if (ready) runOne(name);
    },
    onData(fn) { onData.push(fn); if (ready) fn(); },
    calc() {}, loader() {}, refresh() {},
    params() { return {}; }, setParams() {}, resetParams() {},
    setLink(name) { try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// may refuse */ } },
    colors: ['#B3AAEB', '#7FB3D5', '#F5B971', '#8FD19E', '#E88A8A', '#C9A7EB', '#9AD0C2', '#D4C38A'],
  };

  const start = () => {
    ready = true;
    runAll();
    // The real runtime runs a drawing when its hidden ancestor is revealed. Mirror that.
    new MutationObserver((muts) => {
      if (muts.some((m) => m.attributeName === 'hidden' && !m.target.hidden)) schedule();
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else setTimeout(start, 0);
})();
