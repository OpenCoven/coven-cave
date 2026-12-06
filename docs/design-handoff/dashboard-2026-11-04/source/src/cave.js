(function () {
  /* One state object. The story, the palette, the menus and the replay all write here. */
  const C = (window.cave = {
    fam: 'Astra', ws: 'wand-onboarding', filter: 'all', down: false, t: null,
    surface: 'overview', open: new Set(), inspect: null, raw: false,
    decided: null, revoke: null, peek: null,
  });
  const NS = 'http://www.w3.org/2000/svg';
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wide = () => window.matchMedia('(min-width: 1040px)').matches;
  const all = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const one = (sel, root) => (root || document).querySelector(sel);

  const parse = d3.timeParse('%Y-%m-%dT%H:%M:%S');
  const tfmt = d3.timeFormat('%-I:%M %p'), tsec = d3.timeFormat('%-I:%M:%S %p'), dfmt = d3.timeFormat('%b %-d');
  const T = (s) => { const d = parse(s); return d ? tfmt(d) : ''; };
  const TS = (s) => { const d = parse(s); return d ? tsec(d) : ''; };
  const D = (s) => { const d = parse(s); return d ? dfmt(d) : ''; };

  const STATES = {
    running: { l: 'Running', c: 'run' }, awaiting_approval: { l: 'Needs your decision', c: 'ask' },
    blocked: { l: 'Blocked', c: 'block' }, reconnecting: { l: 'Reconnecting', c: 'stale' },
    reconciling: { l: 'Reconciling', c: 'stale' }, rejected: { l: 'Declined', c: 'muted' },
    interrupted: { l: 'Interrupted', c: 'warn' }, outcome_unknown: { l: 'Outcome unknown', c: 'warn' },
    committed: { l: 'Committed', c: 'ok' },
  };
  const EXC = new Set(['awaiting_approval', 'blocked', 'interrupted', 'outcome_unknown']);
  const MOVING = new Set(['running', 'reconnecting', 'reconciling']);
  const FILTERS = { all: () => true, attention: (d) => EXC.has(d.state), running: (d) => MOVING.has(d.state), committed: (d) => d.state === 'committed' };
  const KIND = { step: 'Step', tool: 'Tool', blocker: 'Blocker', outcome: 'Outcome', receipt: 'Receipt' };
  const SURFACES = ['overview', 'activity', 'approvals', 'continuity', 'connections', 'reliability'];
  const inView = (d) => d.familiar === C.fam && d.workspace === C.ws;
  const ALL_DRAWS = ['filter-opts', 'status', 'n-approvals', 'outside', 'outside-n', 'ov-state', 'ov-needs', 'ov-running', 'ov-committed', 'ov-lastknown', 'ov-ready', 'activity', 'inspector', 'approval', 'continuity', 'timeline', 'peek', 'palette-runs'];

  /* ---------- DOM helpers (inside drawings) ---------- */
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const icon = (id, cls) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'ic ' + (cls || '')); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#' + id); s.append(u);
    return s;
  };
  const btn = (cls, text, fn, ic) => {
    const b = h('button', cls); b.type = 'button';
    if (ic) b.append(icon(ic, 'ic-sm'));
    if (text) b.append(document.createTextNode(text));
    if (fn) b.addEventListener('click', fn);
    return b;
  };
  const chip = (state) => {
    const s = STATES[state] || { l: state, c: 'muted' };
    const el = h('span', 'chip chip-i st-' + s.c);
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', s.l);
    el.title = s.l;
    const i = h('span', 'si si-' + state); i.setAttribute('aria-hidden', 'true');
    el.append(i);
    return el;
  };
  const rowsOf = (id) => { const r = dash.data(id); return r.status === 'ok' && Array.isArray(r.data) ? r.data : null; };
  const dashOut = (el) => { el.replaceChildren(document.createTextNode('—')); };
  const ok = (el) => el.classList.remove('dash-skeleton');
  const redraw = (...names) => names.forEach((n) => dash.draw(n));

  /* ---------- Rows: live (runs) or replayed (journey) share one shape ---------- */
  const liveRows = (runs) => runs.filter(inView).map((d) => ({ id: d.run_id, title: d.title, sub: d.summary, time: d.updated, state: d.state, receipt: d.receipt, run: d }));
  const replayRows = (j) => {
    const latest = new Map();
    j.filter((b) => b.beat <= C.t).sort((a, b) => a.beat - b.beat).forEach((b) => latest.set(b.row, b));
    return Array.from(latest.values()).reverse().map((b) => {
      let state = b.state, sub = b.detail;
      if (C.t >= 8 && b.beat === 7) { state = 'running'; sub = 'Resumed after restart as attempt 2'; }
      return { id: 'b' + b.beat, title: b.row, sub, time: b.time, state, receipt: b.receipt, run: null };
    });
  };
  const rowsNow = () => {
    if (C.t != null) { const j = rowsOf('journey'); return j ? replayRows(j) : null; }
    const r = rowsOf('runs'); return r ? liveRows(r) : null;
  };

  /* ---------- Component: dropdown / popover ---------- */
  const setPop = (dd, open) => {
    const trig = one('[data-dd-trigger]', dd), pop = one('[data-dd-pop]', dd);
    if (!trig || !pop) return;
    pop.hidden = !open;
    trig.setAttribute('aria-expanded', String(open));
    if (open) {
      const f = one('input', pop) || one('[role=option][aria-selected=true]', pop) || one('[role=option], button', pop);
      if (f) requestAnimationFrame(() => f.focus());
      if (dd.dataset.dd === 'palette') openPalette();
    }
  };
  const closeAll = (except) => all('[data-dd]').forEach((dd) => { if (dd !== except) setPop(dd, false); });
  const anyPopOpen = () => all('[data-dd-pop]').some((p) => !p.hidden);
  const setDD = (name, value) => all('[data-dd="' + name + '"]').forEach((dd) => {
    all('[role=option]', dd).forEach((o) => o.setAttribute('aria-selected', String(o.dataset.value === value)));
    all('[data-dd-label]', dd).forEach((s) => { s.hidden = s.dataset.ddLabel !== value; });
  });
  all('[data-dd]').forEach((dd) => {
    const trig = one('[data-dd-trigger]', dd), pop = one('[data-dd-pop]', dd);
    if (!trig || !pop) return;
    const opts = () => all('[role=option]:not([aria-disabled=true])', pop).filter((o) => !o.hidden);
    trig.addEventListener('click', () => { const o = pop.hidden; closeAll(dd); setPop(dd, o); });
    trig.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); closeAll(dd); setPop(dd, true); } });
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPop(dd, false); trig.focus(); return; }
      if (e.target.matches('input')) return;
      const o = opts(), i = o.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' && o.length) { e.preventDefault(); o[(i + 1) % o.length].focus(); }
      if (e.key === 'ArrowUp' && o.length) { e.preventDefault(); o[(i - 1 + o.length) % o.length].focus(); }
      if (e.key === 'Tab') setPop(dd, false);
    });
    if (dd.dataset.dd === 'palette') return;
    pop.addEventListener('click', (e) => {
      const o = e.target.closest('[role=option]');
      if (!o || o.getAttribute('aria-disabled') === 'true') return;
      setPop(dd, false); trig.focus();
      onPick(dd.dataset.dd, o.dataset.value);
    });
  });
  document.addEventListener('pointerdown', (e) => all('[data-dd]').forEach((dd) => { if (!dd.contains(e.target)) setPop(dd, false); }));

  const onPick = (which, v) => {
    if (which === 'fam') apply({ fam: v, ws: C.ws, t: null, surface: C.surface, filter: C.filter });
    if (which === 'ws') apply({ fam: C.fam, ws: v, t: null, surface: C.surface, filter: C.filter });
    if (which === 'filter') { C.filter = v; setDD('filter', v); redraw('activity'); }
    link();
  };

  /* ---------- Component: segmented tabs ---------- */
  all('[data-segtabs]').forEach((box) => {
    const tabs = all('[data-seg]', box).filter((b) => b.closest('[data-segtabs]') === box);
    const panels = all('[data-seg-panel]', box).filter((p) => p.closest('[data-segtabs]') === box);
    const show = (v) => { tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.seg === v))); panels.forEach((p) => { p.hidden = p.dataset.segPanel !== v; }); };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => show(t.dataset.seg));
      t.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault(); const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); show(n.dataset.seg);
      });
    });
    const first = tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
    if (first) show(first.dataset.seg);
  });

  /* ---------- Surfaces, sync, apply ---------- */
  const go = (surface) => {
    C.surface = surface;
    all('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== surface; });
    all('[data-surface]').forEach((b) => { if (b.dataset.surface === surface) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  };
  const syncDrawers = () => all('[data-dhost]').forEach((host) => {
    const open = !!C.inspect;
    host.classList.toggle('is-open', open);
    all('.drawer', host).forEach((d) => d.setAttribute('aria-hidden', String(!open)));
  });
  const sync = () => {
    setDD('fam', C.fam); setDD('ws', C.ws); setDD('filter', C.filter);
    all('[data-down-switch]').forEach((s) => s.setAttribute('aria-checked', String(C.down)));
    all('[data-replay-toggle]').forEach((b) => b.setAttribute('aria-pressed', String(C.t != null)));
    all('.replay').forEach((r) => { r.hidden = C.t == null; });
    syncDrawers();
    go(C.surface);
  };
  const DEFAULTS = { fam: 'Astra', ws: 'wand-onboarding', down: false, t: null, surface: 'overview', filter: 'all', open: [], inspect: null, peek: null };
  const apply = (s) => {
    const n = Object.assign({}, DEFAULTS, s);
    C.fam = n.fam; C.ws = n.ws; C.down = !!n.down; C.t = n.t; C.filter = n.filter;
    C.surface = n.surface; C.open = new Set(n.open); C.inspect = n.inspect;
    C.peek = n.peek ? { kind: n.peek } : null;
    C.decided = null; C.revoke = null;
    sync();
    redraw(...ALL_DRAWS);
  };
  const setT = (t) => {
    if (t == null) { C.t = null; } else {
      C.t = Math.max(1, Math.min(8, t));
      C.fam = 'Astra'; C.ws = 'wand-onboarding'; C.down = false; C.inspect = null;
    }
    C.decided = null;
    sync(); redraw(...ALL_DRAWS); link();
  };

  /* ---------- Shareable state in the link ---------- */
  const link = () => dash.setLink(['cave', C.surface, C.fam, C.ws, C.inspect || '-', C.t || 'live', C.down ? 'down' : 'up'].join('~'));
  const fromLink = () => {
    const raw = decodeURIComponent((location.hash || '').slice(1));
    if (!raw) return;
    if (raw.startsWith('cave~')) {
      const [, surface, fam, ws, insp, t, down] = raw.split('~');
      apply({ surface: SURFACES.includes(surface) ? surface : 'overview', fam: fam || 'Astra', ws: ws || 'wand-onboarding', inspect: insp && insp !== '-' ? insp : null, open: insp && insp !== '-' ? [insp] : [], t: t && t !== 'live' ? Number(t) : null, down: down === 'down' });
      const st = one('#stage'); if (st) st.scrollIntoView();
      return;
    }
    const el = document.getElementById(raw);
    if (el) el.scrollIntoView();
  };

  /* ---------- Side panel with a shared-element transition ---------- */
  const drawerIn = () => one('[data-dhost] .drawer');
  const openInspector = (id, fromEl) => {
    const doOpen = () => {
      C.inspect = id; C.open.add(id);
      syncDrawers(); redraw('activity', 'inspector');
    };
    const host = one('[data-dhost]'), drawer = drawerIn();
    if (document.startViewTransition && !reduced() && fromEl && host && drawer) {
      fromEl.style.viewTransitionName = 'cave-evidence';
      host.classList.add('no-anim');
      const vt = document.startViewTransition(() => {
        fromEl.style.viewTransitionName = '';
        drawer.style.viewTransitionName = 'cave-evidence';
        doOpen();
      });
      vt.finished.finally(() => { drawer.style.viewTransitionName = ''; host.classList.remove('no-anim'); });
    } else doOpen();
    requestAnimationFrame(() => { const x = one('[data-dhost] .drawer [data-close]'); if (x) x.focus(); });
    link();
  };
  const closeInspector = () => {
    const id = C.inspect;
    C.inspect = null; syncDrawers(); redraw('activity');
    requestAnimationFrame(() => { const f = one('[data-dhost] [data-run="' + id + '"]'); if (f) f.focus(); });
    link();
  };
  all('[data-dhost] .scrim').forEach((s) => s.addEventListener('click', closeInspector));
  all('[data-dhost] .drawer').forEach((d) => d.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = all('button:not([disabled]), [href], input, summary', d).filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }));

  /* ---------- Static controls ---------- */
  all('[data-surface]').forEach((b) => b.addEventListener('click', () => { go(b.dataset.surface); link(); }));
  all('[data-down-switch]').forEach((s) => s.addEventListener('click', () => { C.down = !C.down; if (C.down) C.t = null; C.decided = null; sync(); redraw(...ALL_DRAWS); link(); }));
  all('[data-replay-toggle]').forEach((b) => b.addEventListener('click', () => setT(C.t == null ? 1 : null)));
  all('[data-replay-prev]').forEach((b) => b.addEventListener('click', () => setT((C.t || 1) - 1)));
  all('[data-replay-next]').forEach((b) => b.addEventListener('click', () => setT((C.t || 0) + 1)));
  all('[data-replay-live]').forEach((b) => b.addEventListener('click', () => setT(null)));
  all('[data-peek]').forEach((b) => b.addEventListener('click', () => { C.peek = { kind: b.dataset.peek }; redraw('peek'); }));

  /* ---------- Story: each step sets the stage ---------- */
  const steps = all('.sstep[data-stage]');
  const marks = all('[data-progress]');
  let activeStep = null;
  const stageOf = (el) => { try { return JSON.parse(el.dataset.stage || '{}'); } catch (e) { return {}; } };
  const progress = (el) => {
    const i = marks.indexOf(el);
    if (i < 0) return;
    all('.topbar .progress').forEach((p) => { p.style.width = ((i + 1) / marks.length * 100).toFixed(1) + '%'; });
  };
  const activate = (el) => {
    if (el === activeStep) return;
    activeStep = el;
    steps.forEach((s) => s.classList.toggle('is-active', s === el));
    apply(stageOf(el));
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        progress(en.target);
        if (en.target.matches('.sstep[data-stage]') && wide()) activate(en.target);
      });
    }, { root: document, rootMargin: '-45% 0px -50% 0px' });
    marks.forEach((m) => io.observe(m));
  }
  all('[data-show-in]').forEach((b) => b.addEventListener('click', () => {
    const s = b.closest('.sstep');
    if (s) { activeStep = null; activate(s); }
    const st = one('#stage'); if (st) st.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }));

  /* ---------- Command palette ---------- */
  const palDD = one('[data-dd="palette"]');
  const palInput = palDD && one('input', palDD);
  let palActive = 0;
  const palVisible = () => all('.cmd', palDD).filter((c) => !c.hidden);
  const palMark = () => {
    const v = palVisible();
    if (palActive >= v.length) palActive = Math.max(0, v.length - 1);
    v.forEach((c, i) => c.classList.toggle('is-active', i === palActive));
    all('.cmd', palDD).forEach((c) => { if (c.hidden) c.classList.remove('is-active'); });
    if (palInput) { if (v[palActive]) palInput.setAttribute('aria-activedescendant', v[palActive].id); else palInput.removeAttribute('aria-activedescendant'); }
    if (v[palActive]) v[palActive].scrollIntoView({ block: 'nearest' });
  };
  const palFilter = () => {
    if (!palDD) return;
    const q = (palInput ? palInput.value : '').trim().toLowerCase();
    all('.cmd', palDD).forEach((c) => { c.hidden = !!q && !(c.textContent + ' ' + (c.dataset.k || '')).toLowerCase().includes(q); });
    all('.pal-group', palDD).forEach((g) => { g.hidden = !all('.cmd[data-g="' + g.dataset.group + '"]', palDD).some((c) => !c.hidden); });
    all('.pal-empty', palDD).forEach((e) => { e.hidden = palVisible().length > 0; });
    palActive = 0; palMark();
  };
  window.cave.palFilter = palFilter;
  function openPalette() { if (palInput) palInput.value = ''; palFilter(); }
  const runCmd = (cmd) => {
    if (!cmd) return;
    setPop(palDD, false);
    const [k, v] = cmd.split(':');
    const toStage = () => { const st = one('#stage'); if (st) st.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); };
    if (k === 'chap') { const el = document.getElementById(v); if (el) { el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); dash.setLink(v); } }
    if (k === 'surface') { go(v); toStage(); link(); }
    if (k === 'fam') { onPick('fam', v); toStage(); }
    if (k === 'ws') { onPick('ws', v); toStage(); }
    if (k === 'act' && v === 'replay') { setT(1); toStage(); }
    if (k === 'act' && v === 'live') { setT(null); toStage(); }
    if (k === 'act' && v === 'outage') { C.down = !C.down; if (C.down) C.t = null; sync(); redraw(...ALL_DRAWS); toStage(); link(); }
    if (k === 'act' && v === 'legend') { toStage(); flashLegend(); }
    if (k === 'run') {
      const r = rowsOf('runs'); const d = r && r.find((x) => x.run_id === v);
      if (d) { apply({ fam: d.familiar, ws: d.workspace, surface: 'activity', open: [d.run_id], inspect: d.run_id }); toStage(); link(); }
    }
  };
  if (palDD && palInput) {
    palInput.addEventListener('input', palFilter);
    palInput.addEventListener('keydown', (e) => {
      const v = palVisible();
      if (e.key === 'ArrowDown') { e.preventDefault(); palActive = (palActive + 1) % Math.max(1, v.length); palMark(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); palActive = (palActive - 1 + v.length) % Math.max(1, v.length); palMark(); }
      if (e.key === 'Enter') { e.preventDefault(); if (v[palActive]) runCmd(v[palActive].dataset.cmd); }
    });
    one('[data-dd-pop]', palDD).addEventListener('click', (e) => { const c = e.target.closest('.cmd'); if (c) runCmd(c.dataset.cmd); });
    one('[data-dd-pop]', palDD).addEventListener('pointermove', (e) => {
      const c = e.target.closest('.cmd'); if (!c) return;
      const i = palVisible().indexOf(c); if (i >= 0 && i !== palActive) { palActive = i; palMark(); }
    });
  }

  /* The legend is always on screen; "?" just draws the eye to it. */
  function flashLegend() {
    all('.legend-bar').forEach((b) => {
      b.classList.remove('is-flash');
      void b.offsetWidth;
      b.classList.add('is-flash');
      setTimeout(() => b.classList.remove('is-flash'), 1500);
    });
  }

  /* ---------- Global keys ---------- */
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, [contenteditable]');
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (palDD) { closeAll(palDD); setPop(palDD, true); } return; }
    if (typing) return;
    if (e.key === '/' && palDD) { e.preventDefault(); closeAll(palDD); setPop(palDD, true); return; }
    if (e.key === '?') { flashLegend(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-6]$/.test(e.key)) { go(SURFACES[Number(e.key) - 1]); link(); return; }
    if (e.key === 'i' || e.key === 'I') { const r = e.target.closest('[data-run]'); if (r) openInspector(r.dataset.run, r); return; }
    if (C.t != null && e.target.closest('.replay') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); setT(C.t + (e.key === 'ArrowRight' ? 1 : -1)); return; }
    if (e.key === 'Escape' && anyPopOpen()) { closeAll(); return; }
    if (e.key === 'Escape') {
      if (C.inspect) closeInspector();
      else if (C.peek) { C.peek = null; redraw('peek'); }
    }
  });

  sync();

  /* ================= drawings ================= */
  dash.draw('status', (el) => {
    const r = rowsOf('runs'), j = rowsOf('journey');
    if (!r || !j) return dashOut(el);
    ok(el);
    const s = h('span', 'status');
    const dot = h('span', 'dot'); dot.setAttribute('aria-hidden', 'true');
    if (C.t != null) {
      const b = j.find((x) => x.beat === C.t);
      const live = b && b.freshness === 'Live';
      if (!live) s.classList.add('status-stale');
      s.append(dot, h('span', 'tnum', live ? 'studio-mac · as of ' + T(b.time) : (b ? b.freshness : '')));
    } else if (C.down) {
      s.classList.add('status-bad');
      s.append(dot, h('span', 'tnum', 'studio-mac unreachable · last contact ' + tsec(d3.max(r, (d) => parse(d.updated)))));
    } else {
      s.append(dot, h('span', 'tnum', 'studio-mac · as of ' + tsec(d3.max(r, (d) => parse(d.updated)))));
    }
    el.replaceChildren(s);
  });

  const approvalsInView = (a, r) => a.filter((p) => { const run = r.find((x) => x.run_id === p.run_id); return run && inView(run); });
  dash.draw('n-approvals', (el) => {
    const a = rowsOf('approvals'), r = rowsOf('runs');
    if (!a || !r) return dashOut(el);
    ok(el);
    const n = C.t != null ? (C.t === 3 ? 1 : 0) : approvalsInView(a, r).length;
    el.textContent = n ? d3.format(',')(n) : '';
  });

  const outsideItems = (r, c) => {
    const items = [];
    r.filter((d) => !inView(d) && EXC.has(d.state)).forEach((d) => items.push({ sig: d.familiar[0], cls: 'sigil sigil-sm sigil-' + d.familiar.toLowerCase(), who: d.familiar + ' · ' + d.workspace, text: d.title, state: d.state }));
    c.filter((d) => /^Expires/.test(d.status)).forEach((d) => items.push({ sig: '◎', cls: 'sigil sigil-sm sigil-sys', who: 'System', text: d.name + ' access ' + d.status.toLowerCase(), state: null }));
    return items;
  };
  dash.draw('outside-n', (el) => {
    const r = rowsOf('runs'), c = rowsOf('connections');
    if (!r || !c) return dashOut(el);
    ok(el);
    const n = C.t != null ? 0 : outsideItems(r, c).length;
    el.textContent = n ? n + ' elsewhere' : 'None elsewhere';
  });
  dash.draw('outside', (el) => {
    const r = rowsOf('runs'), c = rowsOf('connections');
    if (!r || !c) return dashOut(el);
    ok(el);
    const items = C.t != null ? [] : outsideItems(r, c);
    const ul = h('ul', 'pop-list');
    if (!items.length) ul.append(h('li', 'muted', C.t != null ? 'Replay shows Astra’s day only.' : 'Nothing elsewhere needs you.'));
    items.forEach((it) => {
      const li = h('li', '');
      const s = h('span', it.cls, it.sig); s.setAttribute('aria-hidden', 'true');
      const t = h('span', ''); t.style.flex = '1';
      t.append(h('div', '', it.text), h('div', 'muted', it.who));
      li.append(s, t);
      if (it.state) li.append(chip(it.state));
      ul.append(li);
    });
    el.replaceChildren(ul);
  });

  dash.draw('ov-state', (el) => {
    el.textContent = '';
    const rows = rowsNow();
    if (!rows) return;
    const show = new Set(), stale = C.t === 6;
    const groups = () => {
      show.add(rows.some((d) => EXC.has(d.state)) ? 'needs' : 'quiet');
      if (rows.some((d) => MOVING.has(d.state))) show.add('running');
      if (rows.some((d) => d.state === 'committed')) show.add('committed');
    };
    if (C.t != null) { if (C.t === 6) show.add('down'); if (C.t === 7) show.add('reconcile'); groups(); }
    else if (C.down) { show.add('down'); show.add('lastknown'); }
    else if (!rows.length) show.add('empty');
    else { groups(); show.add('ready'); }
    all('[data-ov]').forEach((b) => {
      b.hidden = !show.has(b.dataset.ov);
      if (['needs', 'quiet', 'running', 'committed'].includes(b.dataset.ov)) b.classList.toggle('is-stale', stale);
    });
  });

  const actionFor = (d) => {
    if (d.state === 'awaiting_approval') return { hint: 'Review', fn: () => { go('approvals'); link(); } };
    if (!d.run) return null;
    if (EXC.has(d.state)) return { hint: 'Inspect', fn: (e) => { go('activity'); openInspector(d.id, e.currentTarget); } };
    if (d.state === 'committed') return { hint: 'Receipt', fn: (e) => { go('activity'); openInspector(d.id, e.currentTarget); } };
    return { hint: 'Details', fn: () => { go('activity'); C.open.add(d.id); redraw('activity'); link(); } };
  };
  const itemEl = (d) => {
    const a = actionFor(d);
    const li = h('li', '');
    const box = a ? btn('item item-btn', null, a.fn) : h('div', 'item');
    box.append(chip(d.state));
    const t = h('span', 'item-t');
    t.append(h('span', 'item-title', d.title), h('span', 'item-sub', d.sub + ' · ' + T(d.time)));
    box.append(t);
    if (d.receipt) box.append(h('span', 'mono muted', d.receipt));
    if (a) { box.append(h('span', 'hint', a.hint), icon('i-chev-right', 'go')); }
    li.append(box);
    return li;
  };
  const list = (name, filter) => dash.draw(name, (el) => {
    const rows = rowsNow();
    if (!rows) return dashOut(el);
    ok(el);
    const ul = h('ul', 'attn');
    rows.filter(filter).forEach((d) => ul.append(itemEl(d)));
    el.replaceChildren(ul);
  });
  list('ov-needs', (d) => EXC.has(d.state));
  list('ov-running', (d) => MOVING.has(d.state));
  list('ov-committed', (d) => d.state === 'committed');
  dash.draw('ov-lastknown', (el) => {
    const r = rowsOf('runs');
    if (!r) return dashOut(el);
    ok(el);
    const ul = h('ul', 'attn');
    liveRows(r).filter((d) => d.state !== 'committed' && d.state !== 'rejected').forEach((d) => {
      const li = h('li', ''); const box = h('div', 'item');
      const t = h('span', 'item-t'); t.append(h('span', 'item-title', d.title), h('span', 'item-sub', 'Last known · ' + T(d.time)));
      box.append(chip(d.state), t); li.append(box); ul.append(li);
    });
    el.replaceChildren(ul);
  });
  dash.draw('ov-ready', (el) => {
    const r = rowsOf('reliability');
    if (!r) return dashOut(el);
    ok(el);
    const rec = r.find((d) => d.kind === 'Recovery'), bak = r.find((d) => d.kind === 'Backup'), core = r.find((d) => d.kind === 'Core' && /started/i.test(d.event));
    el.replaceChildren();
    if (core) el.append(h('span', '', /compatible/.test(core.detail) ? 'Client and core compatible' : core.detail));
    if (bak) el.append(h('span', '', 'Backup verified ' + T(bak.at)));
    if (rec) el.append(h('span', '', 'Last recovery ' + T(rec.at)));
  });

  dash.draw('timeline', (el) => {
    const j = rowsOf('journey');
    if (!j) return dashOut(el);
    ok(el);
    const beats = j.slice().sort((a, b) => a.beat - b.beat);
    const wrap = h('div', 'tl');
    wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', 'Moments in the day');
    const fill = h('span', 'tl-fill');
    const idx = Math.max(0, (C.t || 1) - 1);
    fill.style.width = (idx / Math.max(1, beats.length - 1) * 87.5).toFixed(3) + '%';
    wrap.append(fill);
    beats.forEach((b) => {
      const s = btn('tl-stop' + (b.beat < C.t ? ' is-past' : ''), null, () => setT(b.beat));
      if (b.beat === C.t) s.setAttribute('aria-current', 'step');
      s.setAttribute('aria-label', T(b.time) + ', ' + (STATES[b.state] ? STATES[b.state].l : b.state));
      const dot = h('span', 'dot'); dot.setAttribute('aria-hidden', 'true');
      s.append(dot, h('span', '', T(b.time)));
      wrap.append(s);
    });
    el.replaceChildren(wrap);
  });

  /* Filter menu offers only states that exist in this view; "All runs" always stays. */
  dash.draw('filter-opts', (el) => {
    el.textContent = '';
    const r = rowsOf('runs');
    if (!r) return;
    const rows = r.filter(inView);
    const has = (k) => k === 'all' || rows.some(FILTERS[k]);
    all('[data-dd="filter"]').forEach((dd) => {
      dd.hidden = C.t != null || !rows.length;
      all('[role=option]', dd).forEach((o) => { o.hidden = !has(o.dataset.value); });
    });
    if (!has(C.filter)) { C.filter = 'all'; setDD('filter', 'all'); redraw('activity'); }
  });

  dash.draw('activity', (el) => {
    const r = rowsOf('runs'), s = rowsOf('steps'), j = rowsOf('journey');
    if (!r || !s || !j) return dashOut(el);
    ok(el);
    if (C.t != null) {
      const ul = h('ul', 'act');
      replayRows(j).forEach((d) => {
        const li = h('li', 'act-row is-static');
        const head = h('div', 'act-head');
        const main = h('span', 'act-main'); main.append(h('span', 'act-title', d.title), h('span', 'act-sub', d.sub));
        const meta = h('span', 'act-meta'); meta.append(h('span', 'tnum', T(d.time)));
        head.append(chip(d.state), main, meta); li.append(head); ul.append(li);
      });
      el.replaceChildren(h('p', 'replay-note', 'Replaying run states. Step detail comes back when you return to live.'), ul);
      return;
    }
    const rows = r.filter((d) => inView(d) && FILTERS[C.filter](d));
    if (!rows.length) { el.replaceChildren(h('p', 'act-empty', 'No runs match this view. Change the filter, familiar or workspace.')); return; }
    const ul = h('ul', 'act');
    rows.forEach((d) => {
      const open = C.open.has(d.run_id);
      const li = h('li', 'act-row' + (open ? ' is-open' : '') + (C.inspect === d.run_id ? ' is-inspected' : ''));
      const head = btn('act-head', null, () => {
        if (C.open.has(d.run_id)) C.open.delete(d.run_id); else C.open.add(d.run_id);
        redraw('activity');
        requestAnimationFrame(() => { const f = el.querySelector('[data-run="' + d.run_id + '"]'); if (f) f.focus(); });
      });
      head.dataset.run = d.run_id;
      head.setAttribute('aria-expanded', String(open));
      const main = h('span', 'act-main'); main.append(h('span', 'act-title', d.title), h('span', 'act-sub', d.summary));
      const meta = h('span', 'act-meta'); meta.append(h('span', '', 'from ' + d.origin), h('span', 'tnum', T(d.updated)));
      head.append(chip(d.state), main, meta, icon('i-chev-right', 'ic-chev'));
      li.append(head);
      if (open) {
        const body = h('div', 'act-body');
        const ol = h('ol', 'steps');
        s.filter((x) => x.run_id === d.run_id).sort((a, b) => a.seq - b.seq).forEach((x) => {
          const st = h('li', 'step step-' + x.kind);
          st.append(h('span', 'step-k', KIND[x.kind] || x.kind), h('span', 'step-l', x.label), h('span', 'step-t', T(x.at)), h('span', 'step-d', x.detail));
          ol.append(st);
        });
        const foot = h('div', 'act-foot');
        foot.append(h('span', '', 'Attempt ' + d.attempt + ' · ' + d.host + ' · ' + (d.receipt ? 'receipt ' + d.receipt : 'no receipt')));
        const ev = btn('btn btn-sm btn-quiet', 'Evidence', () => openInspector(d.run_id, li), 'i-panel');
        const kb = h('kbd', '', 'I'); kb.setAttribute('aria-hidden', 'true'); ev.append(kb);
        foot.append(ev);
        body.append(ol, foot);
        li.append(body);
      }
      ul.append(li);
    });
    el.replaceChildren(ul);
  });

  /* Evidence panel: title with state icon, one colored verdict, three facts, the rest folded. */
  const VERDICT = {
    committed: () => 'Done. Coven wrote a receipt.',
    running: (d, last) => 'In progress' + (last ? ': ' + last.label.toLowerCase() : ''),
    awaiting_approval: () => 'Waiting on your decision.',
    blocked: (d, last, blk) => 'Blocked' + (blk ? ': ' + blk.detail.replace(/\.$/, '') : '') + '.',
    outcome_unknown: () => 'Not confirmed. No receipt after recovery.',
    interrupted: () => 'Stopped early. Coven knows where.',
    rejected: () => 'Declined. Nothing ran.',
    reconnecting: () => 'Last known state. Reconnecting.',
    reconciling: () => 'Checking against receipts.',
  };
  if (!C.insOpen) C.insOpen = new Set();
  const fold = (key, label, count, body) => {
    const det = h('details', 'ins-fold');
    if (C.insOpen.has(key)) det.open = true;
    det.addEventListener('toggle', () => { if (det.open) C.insOpen.add(key); else C.insOpen.delete(key); });
    const sm = h('summary', '');
    sm.append(icon('i-chev-right', 'ic-chev ic-sm'), h('span', '', label));
    if (count != null) sm.append(h('span', 'ins-count', String(count)));
    det.append(sm, body);
    return det;
  };
  dash.draw('inspector', (el) => {
    const r = rowsOf('runs'), s = rowsOf('steps');
    if (!r || !s) return dashOut(el);
    ok(el);
    const d = r.find((x) => x.run_id === C.inspect);
    const wrap = h('div', 'ins');
    if (!d) { el.replaceChildren(wrap); return; }
    const steps = s.filter((x) => x.run_id === d.run_id).sort((a, b) => a.seq - b.seq);
    const last = steps[steps.length - 1];
    const blk = steps.filter((x) => x.kind === 'blocker').pop();
    const st = STATES[d.state] || { l: d.state, c: 'muted' };

    // Title row: state icon inline, title, close.
    const head = h('div', 'ins-head');
    const tt = h('div', 'ins-title');
    const nm = h('strong', '', d.title);
    tt.append(nm, h('span', 'ins-meta', d.familiar + ' · ' + d.host + ' · ' + T(d.updated)));
    const x = btn('btn btn-quiet btn-icon btn-sm', null, closeInspector, 'i-x');
    x.dataset.close = ''; x.setAttribute('aria-label', 'Close evidence panel');
    head.append(chip(d.state), tt, x);
    wrap.append(head);

    // Verdict: the one sentence that matters, tinted by state.
    const v = h('div', 'ins-verdict st-' + st.c);
    v.append(h('span', '', (VERDICT[d.state] || (() => st.l))(d, last, blk)));
    if (d.state === 'awaiting_approval') v.append(btn('btn btn-sm btn-primary', 'Review', () => { go('approvals'); link(); }));
    wrap.append(v);

    // Three facts, scannable at a glance.
    const facts = h('div', 'ins-facts');
    const fact = (ic, label, value, cls) => {
      const f = h('div', 'ins-fact ' + (cls || ''));
      const lb = h('span', 'lbl'); lb.append(icon(ic, 'ic-sm'), document.createTextNode(label));
      f.append(lb, h('span', 'val', value));
      return f;
    };
    facts.append(
      fact('i-replay', 'Attempt', String(d.attempt), d.attempt > 1 ? 'is-note' : ''),
      fact('i-external', 'From', d.origin),
      d.receipt ? fact('i-check', 'Receipt', d.receipt, 'is-ok mono-val') : fact('i-minus', 'Receipt', 'None', d.state === 'committed' ? '' : 'is-warn')
    );
    wrap.append(facts);

    // Progressive disclosure.
    const tl = h('ol', 'ins-tl');
    steps.forEach((y) => {
      const li = h('li', 'k-' + y.kind);
      const tx = h('span', 'tx'); tx.append(h('span', '', y.label), h('span', 'sub', y.detail));
      li.append(h('span', 'dot'), tx, h('span', 'tm', T(y.at)));
      tl.append(li);
    });
    const det = h('dl', 'ins-dl');
    const add = (k, val, cls) => det.append(h('dt', '', k), h('dd', cls || '', val));
    add('Run', d.run_id, 'mono'); add('Workspace', d.workspace);
    add('Started', TS(d.started)); add('Updated', TS(d.updated));
    add('Sources', [...new Set(steps.map((y) => y.source))].join(' · '));
    const raw = h('div', 'raw mono');
    steps.forEach((y) => raw.append(h('div', '', TS(y.at) + '  ' + y.kind.toUpperCase() + '  ' + y.label)));
    const folds = h('div', 'ins-folds');
    folds.append(fold('tl', 'Timeline', steps.length, tl), fold('det', 'Run details', null, det), fold('raw', 'Raw events', null, raw));
    wrap.append(folds);

    // One quiet action.
    const foot = h('div', 'ins-foot');
    foot.append(btn('btn btn-sm btn-quiet', 'Open in ' + d.origin, () => { C.peek = { kind: 'run', id: d.run_id }; redraw('peek'); }, 'i-external'));
    wrap.append(foot);
    el.replaceChildren(wrap);
  });

  const quietBox = (text) => { const e = h('div', 'quiet'); const i = h('span', 'si si-committed'); i.setAttribute('aria-hidden', 'true'); e.append(i, h('span', '', text)); return e; };
  /* Approval card: one header line, hairline rows, the consequence as the one emphasized row. */
  dash.draw('approval', (el) => {
    const a = rowsOf('approvals'), r = rowsOf('runs');
    if (!a || !r) return dashOut(el);
    ok(el);
    const replay = C.t != null;
    const p = replay ? (C.t === 3 || C.t === 4 ? a[0] : null) : approvalsInView(a, r)[0];
    if (!p) { el.replaceChildren(quietBox(replay ? 'No decisions waiting at this moment.' : 'No decisions are waiting for ' + C.fam + ' in ' + C.ws + '.')); return; }
    const decided = replay ? (C.t === 4 ? 'approved' : C.decided) : C.decided;

    const card = h('article', 'ap');
    card.setAttribute('aria-label', 'Approval: ' + p.action);
    const head = h('div', 'ap-head');
    const tt = h('div', 'pk-tt');
    tt.append(h('strong', '', p.action), h('span', 'pk-dest', p.familiar + ' · asked ' + T(p.requested) + ' · expires ' + T(p.expires)));
    head.append(chip(decided ? 'running' : 'awaiting_approval'), tt);

    const dl = h('dl', 'pk-rows ap-rows');
    const row = (ic, tone, k, v, cls) => {
      const dt = h('dt', 'tone-' + tone + (cls ? ' ' + cls : '')); dt.append(icon(ic, 'ic-sm'), document.createTextNode(k));
      dl.append(dt, h('dd', cls || '', v));
    };
    row('i-target', 'muted', 'Target', p.target);
    row('i-host', 'muted', 'Runs on', p.host);
    row('i-key', 'acc', 'Scope', p.scope);
    row('i-bolt', 'warn', 'If approved', p.consequence, 'is-key');
    row('i-undo', 'ok', 'Undo', p.reversible);
    row('i-shield', 'muted', 'Why', p.rule);
    card.append(head, dl);

    if (!decided) {
      const act = h('div', 'ap-actions');
      const yes = btn('btn btn-sm btn-primary', 'Approve once', () => { if (replay) setT(4); else { C.decided = 'approved'; redraw('approval'); } });
      const no = btn('btn btn-sm', 'Decline', () => { C.decided = 'declined'; redraw('approval'); });
      const why = btn('btn btn-sm btn-quiet', 'Ask ' + p.familiar, () => { C.peek = { kind: 'why' }; redraw('peek'); }, 'i-link');
      if (C.down) { yes.disabled = true; no.disabled = true; }
      act.append(yes, no, h('span', 'grow'), why);
      if (C.down) act.append(h('span', 'hint', 'Paused: core unreachable'));
      card.append(act);
    } else {
      const sent = h('div', 'ap-sent' + (decided === 'approved' ? '' : ' is-declined'));
      const tx = h('div', 'pk-tt');
      if (decided === 'approved') tx.append(h('strong', '', 'Decision sent'), h('span', 'pk-dest', 'Waiting for Coven. Not the outcome yet.'));
      else tx.append(h('strong', '', 'Decline sent'), h('span', 'pk-dest', 'Nothing will be written to the target.'));
      const next = replay && C.t === 4
        ? btn('btn btn-sm', 'See outcome', () => setT(5), 'i-chev-right')
        : btn('btn btn-sm btn-quiet', 'Reset', () => { C.decided = null; redraw('approval'); });
      sent.append(icon(decided === 'approved' ? 'i-check' : 'i-minus', 'ap-sent-ic'), tx, next);
      card.append(sent);
    }
    el.replaceChildren(card);
  });

  dash.draw('continuity', (el) => {
    const c = rowsOf('continuity');
    if (!c) return dashOut(el);
    ok(el);
    if (C.fam !== 'Astra') { el.replaceChildren(h('p', 'act-empty', 'The sample ledger covers Astra only.')); return; }
    const ul = h('ul', 'ledger');
    c.forEach((d) => {
      const li = h('li', '');
      li.append(h('span', 'when', D(d.at)));
      const w = h('div', 'what'); w.append(h('span', 'src', d.kind), h('b', '', d.change), h('span', 'src', d.provenance));
      li.append(w, h('span', 'cert' + (/unconfirmed|may differ/i.test(d.certainty) ? ' cert-unsure' : ''), d.certainty));
      ul.append(li);
    });
    el.replaceChildren(ul);
  });

  dash.draw('connections', (el) => {
    const c = rowsOf('connections');
    if (!c) return dashOut(el);
    ok(el);
    const ul = h('ul', 'ledger');
    c.forEach((d) => {
      const li = h('li', '');
      li.append(h('span', 'when', d.kind));
      const w = h('div', 'what'); w.append(h('b', '', d.name), h('span', '', d.scope), h('span', 'src', 'Last seen ' + T(d.last_seen) + ' · ' + d.status));
      li.append(w);
      const self = /this Mac/.test(d.name);
      const rb = btn('btn btn-sm btn-quiet', self ? 'This session' : 'Revoke', () => { C.revoke = { name: d.name, phase: 'confirm' }; redraw('connections'); });
      if (self) rb.disabled = true;
      li.append(rb);
      if (C.revoke && C.revoke.name === d.name) {
        const box = h('div', 'confirm');
        if (C.revoke.phase === 'confirm') {
          box.append(h('span', '', 'End ' + d.name + '’s access? Runs it already started keep going; new requests are refused.'));
          box.append(btn('btn btn-sm', 'Cancel', () => { C.revoke = null; redraw('connections'); }));
          box.append(btn('btn btn-sm btn-primary', 'Revoke access', () => { C.revoke.phase = 'sent'; redraw('connections'); }));
        } else {
          box.append(h('span', '', 'Revoking. Pending until Coven confirms; nothing is revoked until then.'));
          box.append(btn('btn btn-sm btn-quiet', 'Reset demo', () => { C.revoke = null; redraw('connections'); }));
        }
        li.append(box);
      }
      ul.append(li);
    });
    el.replaceChildren(ul);
  });

  dash.draw('reliability', (el) => {
    const r = rowsOf('reliability');
    if (!r) return dashOut(el);
    ok(el);
    const ul = h('ul', 'ledger');
    r.forEach((d) => {
      const li = h('li', '');
      li.append(h('span', 'when', T(d.at)));
      const w = h('div', 'what'); w.append(h('span', 'src', d.kind), h('b', '', d.event), h('span', 'src', d.detail));
      li.append(w, h('span', 'cert' + (d.outcome === 'Needs a look' ? ' cert-unsure' : ''), d.outcome));
      ul.append(li);
    });
    el.replaceChildren(ul);
  });

  /* Link preview: where it opens, then a few hairline rows — what travels, what never does, how access works. */
  const NEVER = 'Tokens, approvals';
  const ACCESS = { ic: 'i-shield', tone: 'acc', k: 'Access', v: 'Re-checked on arrival' };
  const shortName = (summary) => (summary.split(': ')[1] || summary).replace(/\s*\(.*\)\s*$/, '');
  const peekSpec = (k, r, a) => {
    const yes = (v, mono) => ({ ic: 'i-check', tone: 'ok', k: 'Carries', v, mono });
    const no = (v) => ({ ic: 'i-minus', tone: 'bad', k: 'Never', v });
    if (k === 'chat-start') return { title: 'Start in Chat', app: 'Chat', dest: 'New conversation', rows: [yes(C.ws + ' · ' + C.fam), no(NEVER), ACCESS] };
    if (k === 'why') { const p = a[0]; return { title: 'Ask ' + p.familiar + ' why', app: 'Chat', dest: 'Message to ' + p.familiar, rows: [yes('This request'), no('Approval rights, tokens'), ACCESS] }; }
    if (k === 'artifact') { const d = r.find((x) => x.run_id === 'r1'); return d && { title: 'Open in Research', app: 'Research', dest: shortName(d.summary), rows: [yes(d.run_id + ' · ' + d.receipt, true), no(NEVER), ACCESS] }; }
    if (k === 'modex') return { title: 'Hand off to Modex', app: 'Modex', dest: 'Onboarding checklist for Wand', rows: [yes('Task, brief, draft PR link'), no('Approvals, Chat thread, tokens'), { ic: 'i-approvals', tone: 'acc', k: 'Approvals', v: 'Modex asks for its own' }] };
    if (k === 'run') { const d = r.find((x) => x.run_id === C.peek.id); return d && { title: 'Open in ' + d.origin, app: d.origin, dest: d.title, rows: [yes(d.run_id + (d.receipt ? ' · ' + d.receipt : ''), true), no(NEVER), ACCESS] }; }
    return null;
  };
  dash.draw('peek', (el) => {
    const r = rowsOf('runs'), a = rowsOf('approvals');
    if (!r || !a) return dashOut(el);
    ok(el);
    const p = C.peek && peekSpec(C.peek.kind, r, a);
    if (!p) { el.replaceChildren(); return; }
    const card = h('div', 'pk');
    card.setAttribute('role', 'status');
    card.setAttribute('aria-label', 'Link preview: ' + p.title);

    const head = h('div', 'pk-head');
    const lk = icon('i-link', 'pk-ic');
    const tt = h('div', 'pk-tt');
    const dest = h('span', 'pk-dest'); dest.append(document.createTextNode(p.app), icon('i-chev-right', 'pk-sep'), document.createTextNode(p.dest));
    tt.append(h('strong', '', p.title), dest);
    const x = btn('btn btn-quiet btn-icon btn-sm', null, () => { C.peek = null; redraw('peek'); }, 'i-x');
    x.setAttribute('aria-label', 'Close link preview');
    head.append(lk, tt, x);

    const dl = h('dl', 'pk-rows');
    p.rows.forEach((row) => {
      const dt = h('dt', 'tone-' + row.tone); dt.append(icon(row.ic, 'ic-sm'), document.createTextNode(row.k));
      dl.append(dt, h('dd', row.mono ? 'mono' : '', row.v));
    });
    card.append(head, dl);
    el.replaceChildren(card);
  });

  /* Runs in the palette, jumpable by title. */
  dash.draw('palette-runs', (el) => {
    const r = rowsOf('runs');
    if (!r) return dashOut(el);
    ok(el);
    el.replaceChildren(...r.map((d) => {
      const b = h('button', 'cmd'); b.type = 'button';
      b.setAttribute('role', 'option'); b.id = 'cmd-run-' + d.run_id;
      b.dataset.cmd = 'run:' + d.run_id; b.dataset.g = 'runs';
      b.dataset.k = d.familiar + ' ' + d.workspace + ' ' + (STATES[d.state] ? STATES[d.state].l : '');
      const i = h('span', 'si si-' + d.state + ' st-' + (STATES[d.state] ? STATES[d.state].c : 'muted')); i.setAttribute('aria-hidden', 'true'); i.style.justifySelf = 'center';
      const t = h('span', ''); t.append(document.createTextNode(d.title + ' '), h('small', '', d.familiar + ' · ' + d.workspace));
      b.append(i, t, h('small', '', ''));
      return b;
    }));
    if (window.cave.palFilter) window.cave.palFilter();
  });

  apply({});
  fromLink();
})();
