/* Task Desk · modern input controls (designed & built by Denis Patel)
 * Upgrades the browser's plain controls, everywhere in the app, without changing how the app reads them:
 *   - <input type="date">     → a styled date button + calendar popover (bottom sheet on phones)
 *   - <select>                → a styled button + option list popover (bottom sheet on phones)
 *   - <input list="…">        → a styled suggestion list instead of the browser's datalist dropdown
 * The original elements stay in the page (hidden) and keep their value / change events,
 * so app.js and views.js work exactly as before. New controls added later are upgraded automatically.
 */
(() => {
  const MOBILE = () => matchMedia('(max-width: 760px)').matches;
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(s + 'T12:00:00') : null);
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const todayD = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const I = {
    cal: svg('<rect x="3" y="4.5" width="18" height="17" rx="3"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/>'),
    down: svg('<path d="m6 9 6 6 6-6"/>'),
    left: svg('<path d="m15 18-6-6 6-6"/>'),
    right: svg('<path d="m9 18 6-6-6-6"/>'),
    x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  // what an empty date box says, per field
  const DATE_PH = { qDue: 'Due date', mDue: 'No due date', mPlan: 'Not planned', bDue: 'Keep as is', rFrom: 'From', rTo: 'To', jDatePick: 'Pick a day' };
  const DATE_REQUIRED = new Set(['jDatePick', 'rFrom', 'rTo']);
  // coloured dots for known option values (priority / status)
  const DOT = { urgent: 'var(--urgent)', high: 'var(--high)', medium: 'var(--medium)', low: 'var(--low)', pending: 'var(--pending)', progress: 'var(--progress)', done: 'var(--done)' };

  /* keeps a visual control in step whenever the app sets .value from code */
  function watchValue(el, proto, paint) {
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    Object.defineProperty(el, 'value', { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); paint(); } });
  }
  function fire(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* ---------------- one shared popover (anchored on desktop, bottom sheet on phones) ---------------- */
  const pop = document.createElement('div');
  pop.className = 'ui-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog');
  const shade = document.createElement('div');
  shade.className = 'ui-shade'; shade.hidden = true;
  let cur = null; // { anchor, kind, onKey, onClose, sheet }

  function openPop(anchor, kind, html, opts = {}) {
    closePop(true);
    if (!pop.isConnected) document.body.append(shade, pop);
    pop.className = `ui-pop pk-${kind}`;
    pop.innerHTML = html;
    const sheet = !!opts.sheet && MOBILE();
    pop.classList.toggle('sheet', sheet);
    shade.hidden = !sheet;
    pop.hidden = false;
    cur = { anchor, kind, ...opts, sheet };
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('ui-open');
    place();
    return pop;
  }
  function closePop(silent) {
    if (!cur) return;
    const c = cur; cur = null;
    pop.hidden = true; shade.hidden = true; pop.innerHTML = '';
    c.anchor.setAttribute('aria-expanded', 'false');
    c.anchor.classList.remove('ui-open');
    if (c.onClose) c.onClose();
    if (!silent && c.returnFocus !== false && c.anchor.isConnected && c.kind !== 'suggest') c.anchor.focus({ preventScroll: true });
  }
  function place() {
    if (!cur) return;
    if (!cur.anchor.isConnected) return closePop(true);
    if (cur.sheet) { pop.style.left = pop.style.top = pop.style.width = ''; return; }
    const r = cur.anchor.getBoundingClientRect();
    if (cur.kind === 'suggest' || cur.kind === 'select') pop.style.minWidth = Math.max(r.width, cur.kind === 'select' ? 190 : 160) + 'px';
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let top = r.bottom + 6;
    if (top + ph > innerHeight - 8 && r.top - ph - 6 > 8) top = r.top - ph - 6;
    const left = Math.min(Math.max(8, r.left), innerWidth - pw - 8);
    top = Math.max(8, Math.min(top, innerHeight - ph - 8)); // never past the screen edge
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  addEventListener('resize', () => { if (cur && cur.sheet !== MOBILE()) closePop(true); else place(); });
  addEventListener('scroll', e => { if (cur && !pop.contains(e.target)) place(); }, true);
  document.addEventListener('pointerdown', e => {
    if (!cur) return;
    if (pop.contains(e.target) || cur.anchor.contains(e.target)) return;
    closePop(true);
  }, true);
  shade.addEventListener('click', () => closePop());
  // while a popover is open, its keys never reach the app's shortcuts (N, /, ?, Esc closing the task window…)
  addEventListener('keydown', e => {
    if (!cur) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return closePop(); }
    if (e.key === 'Tab' && cur.kind !== 'suggest') { closePop(true); return; }
    if (cur.onKey && cur.onKey(e) === true) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (cur.kind !== 'suggest' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) e.stopImmediatePropagation();
  }, true);

  /* ---------------- date picker ---------------- */
  function niceDate(s, long) {
    const d = parse(s); if (!d) return '';
    const t = todayD(), diff = Math.round((d - t) / 864e5);
    const base = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(long || d.getFullYear() !== t.getFullYear() ? { year: 'numeric' } : {}) });
    if (long) return base;
    return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : base;
  }
  function enhanceDate(inp) {
    if (inp.dataset.ui) return;
    inp.dataset.ui = 'date';
    const id = inp.id || '';
    const required = DATE_REQUIRED.has(id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-date ' + (inp.className || '');
    btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
    if (inp.title) btn.title = inp.title;
    const ph = DATE_PH[id] || inp.placeholder || 'Pick a date';
    const insideIconBox = !!inp.closest('.due-input');
    const paint = () => {
      const v = inp.value;
      const overdue = v && v < iso(todayD()) && /Due/i.test(ph);
      btn.classList.toggle('has-value', !!v);
      btn.classList.toggle('is-overdue', !!overdue);
      btn.innerHTML = `${insideIconBox ? '' : `<span class="ui-ic">${I.cal}</span>`}<span class="ui-txt">${v ? escH(niceDate(v, id === 'jDatePick')) : `<span class="ui-ph">${escH(ph)}</span>`}</span>`
        + (v && !required ? `<span class="ui-clear" role="button" tabindex="-1" title="Clear date" aria-label="Clear date">${I.x}</span>` : '');
      btn.setAttribute('aria-label', `${ph}: ${v ? niceDate(v, true) : 'not set'}`);
    };
    watchValue(inp, HTMLInputElement.prototype, paint);
    const syncState = () => { btn.disabled = inp.disabled || inp.readOnly; };
    new MutationObserver(syncState).observe(inp, { attributes: true, attributeFilter: ['disabled', 'readonly'] });
    inp.type = 'hidden';
    inp.after(btn);
    paint(); syncState();
    btn.addEventListener('click', e => {
      e.preventDefault();
      if (e.target.closest('.ui-clear')) { inp.value = ''; fire(inp); return; }
      if (cur && cur.anchor === btn) return closePop();
      openDate(inp, btn, ph, required);
    });
  }

  function openDate(inp, btn, title, required) {
    const t = todayD();
    let sel = parse(inp.value);
    let view = new Date((sel || t).getFullYear(), (sel || t).getMonth(), 1, 12);
    let focus = sel || t;
    let mode = 'days';
    const dueDays = () => {
      try { return new Set((typeof tasks !== 'undefined' ? tasks : []).filter(x => x.due && x.status !== 'done').map(x => x.due)); } catch { return new Set(); }
    };
    const nextWd = w => { let d = addD(t, 1); while (d.getDay() !== w) d = addD(d, 1); return d; };
    const quick = [['Today', t], ['Tomorrow', addD(t, 1)], [t.getDay() === 5 ? 'Next Fri' : 'Friday', t.getDay() === 5 ? addD(t, 7) : nextWd(5)], ['Next Mon', nextWd(1)], ['In 1 week', addD(t, 7)]];
    const choose = d => { inp.value = d ? iso(d) : ''; fire(inp); closePop(); };

    const render = () => {
      const due = dueDays();
      let body;
      if (mode === 'months') {
        body = `<div class="dp-head"><button class="dp-nav" data-y="-1" aria-label="Previous year">${I.left}</button>
          <button class="dp-title" data-mode="days">${view.getFullYear()}</button>
          <button class="dp-nav" data-y="1" aria-label="Next year">${I.right}</button></div>
          <div class="dp-months">${MONTHS.map((m, i) => `<button class="dp-m${i === view.getMonth() ? ' on' : ''}${i === t.getMonth() && view.getFullYear() === t.getFullYear() ? ' now' : ''}" data-m="${i}">${m.slice(0, 3)}</button>`).join('')}</div>`;
      } else {
        const start = addD(view, -view.getDay());
        let cells = '';
        for (let i = 0; i < 42; i++) {
          const d = addD(start, i), s = iso(d);
          const cls = ['dp-d', d.getMonth() !== view.getMonth() && 'out', s === iso(t) && 'today', sel && s === iso(sel) && 'on', s === iso(focus) && 'focus', (d.getDay() === 0 || d.getDay() === 6) && 'we', due.has(s) && 'due'].filter(Boolean).join(' ');
          cells += `<button class="${cls}" data-d="${s}" tabindex="${s === iso(focus) ? 0 : -1}" aria-label="${d.toDateString()}"${sel && s === iso(sel) ? ' aria-pressed="true"' : ''}>${d.getDate()}</button>`;
        }
        body = `<div class="dp-head"><button class="dp-nav" data-mo="-1" aria-label="Previous month">${I.left}</button>
          <button class="dp-title" data-mode="months" title="Pick month / year">${MONTHS[view.getMonth()]} <span>${view.getFullYear()}</span>${I.down}</button>
          <button class="dp-nav" data-mo="1" aria-label="Next month">${I.right}</button></div>
          <div class="dp-wd">${WD.map(w => `<span>${w}</span>`).join('')}</div>
          <div class="dp-grid">${cells}</div>`;
      }
      pop.innerHTML = `${cur?.sheet ? '<div class="ui-handle"></div>' : ''}
        <div class="dp-top"><div><div class="dp-label">${escH(title)}</div><div class="dp-sel">${sel ? escH(niceDate(iso(sel), true)) : 'No date chosen'}</div></div>
          ${cur?.sheet ? `<button class="dp-close" data-close aria-label="Close">${I.x}</button>` : ''}</div>
        <div class="dp-quick">${quick.map(([l, d]) => `<button class="chip-q${sel && iso(d) === iso(sel) ? ' on' : ''}" data-d="${iso(d)}">${l}</button>`).join('')}</div>
        ${body}
        <div class="dp-foot">${required ? '' : '<button class="dp-link" data-clear>Clear</button>'}<span class="dp-legend"><i></i>tasks due</span><button class="dp-link strong" data-d="${iso(t)}">Today</button></div>`;
      place();
      if (!MOBILE()) pop.querySelector('.dp-d.focus, .dp-m.on')?.focus({ preventScroll: true }); // keyboard ready on desktop
    };

    openPop(btn, 'date', '', {
      sheet: true,
      onKey: e => {
        if (mode !== 'days') return false;
        const k = e.key, step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[k];
        if (step) { focus = addD(focus, step); }
        else if (k === 'PageUp' || k === 'PageDown') { focus = new Date(focus.getFullYear(), focus.getMonth() + (k === 'PageUp' ? -1 : 1), Math.min(focus.getDate(), 28), 12); }
        else if (k === 'Home') focus = addD(focus, -focus.getDay());
        else if (k === 'End') focus = addD(focus, 6 - focus.getDay());
        else if ((k === 'Enter' || k === ' ') && document.activeElement?.classList.contains('dp-d')) { choose(parse(document.activeElement.dataset.d)); return true; }
        else if (k === 't' || k === 'T') { choose(t); return true; }
        else return false;
        if (focus.getMonth() !== view.getMonth() || focus.getFullYear() !== view.getFullYear()) view = new Date(focus.getFullYear(), focus.getMonth(), 1, 12);
        render(); return true;
      },
    });
    pop.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.close !== undefined) return closePop();
      if (b.dataset.clear !== undefined) return choose(null);
      if (b.dataset.d) return choose(parse(b.dataset.d));
      if (b.dataset.mo) { view = new Date(view.getFullYear(), view.getMonth() + +b.dataset.mo, 1, 12); focus = new Date(view); }
      if (b.dataset.y) view = new Date(view.getFullYear() + +b.dataset.y, view.getMonth(), 1, 12);
      if (b.dataset.m) { view = new Date(view.getFullYear(), +b.dataset.m, 1, 12); focus = new Date(view); mode = 'days'; }
      if (b.dataset.mode) mode = b.dataset.mode;
      render();
    };
    render();
  }

  /* ---------------- select ---------------- */
  function enhanceSelect(sel) {
    if (sel.dataset.ui || sel.multiple || sel.size > 1) return;
    sel.dataset.ui = 'select';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-select ' + (sel.className || '');
    btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    if (sel.title) btn.title = sel.title;
    const paint = () => {
      const o = sel.options[sel.selectedIndex];
      const v = o ? o.value : '';
      btn.classList.toggle('is-default', !v);
      btn.innerHTML = `${DOT[v] ? `<span class="ui-dot" style="--c:${DOT[v]}"></span>` : ''}<span class="ui-txt">${escH(o ? o.textContent : '')}</span><span class="ui-chev">${I.down}</span>`;
      btn.setAttribute('aria-label', `${sel.title || sel.closest('label')?.firstChild?.textContent?.trim() || 'Choose'}: ${o ? o.textContent : ''}`);
      btn.disabled = sel.disabled;
    };
    watchValue(sel, HTMLSelectElement.prototype, paint);
    new MutationObserver(paint).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    sel.addEventListener('change', paint);
    sel.classList.add('ui-native');
    sel.tabIndex = -1;
    sel.after(btn);
    paint();
    const open = () => openSelect(sel, btn);
    btn.addEventListener('click', () => (cur && cur.anchor === btn ? closePop() : open()));
    btn.addEventListener('keydown', e => { if (!cur && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); open(); } });
  }

  function openSelect(sel, btn) {
    const opts = [...sel.options].map((o, i) => ({ i, v: o.value, t: o.textContent, dis: o.disabled }));
    let q = '', hi = Math.max(0, sel.selectedIndex);
    const searchable = opts.length > 7;
    const head = sel.title || sel.closest('label')?.firstChild?.textContent?.trim() || '';
    const shown = () => opts.filter(o => !q || o.t.toLowerCase().includes(q.toLowerCase()));
    const draw = () => {
      const list = shown();
      if (!list.some(o => o.i === hi)) hi = list[0]?.i ?? -1;
      pop.querySelector('.us-list').innerHTML = list.length ? list.map(o => `<button class="us-opt${o.i === sel.selectedIndex ? ' on' : ''}${o.i === hi ? ' hi' : ''}" role="option" data-i="${o.i}" aria-selected="${o.i === sel.selectedIndex}"${o.dis ? ' disabled' : ''}>
          ${DOT[o.v] ? `<span class="ui-dot" style="--c:${DOT[o.v]}"></span>` : ''}<span class="us-t">${escH(o.t)}</span><span class="us-ck">${I.check}</span></button>`).join('')
        : '<div class="us-empty">Nothing matches</div>';
      pop.querySelector('.us-opt.hi')?.scrollIntoView({ block: 'nearest' });
      place();
    };
    const pick = i => { if (i < 0) return; if (sel.selectedIndex !== i) { sel.selectedIndex = i; fire(sel); } closePop(); };
    openPop(btn, 'select', `${MOBILE() ? '<div class="ui-handle"></div>' : ''}
      ${head && MOBILE() ? `<div class="us-head">${escH(head)}</div>` : ''}
      ${searchable ? `<label class="us-search">${I.search}<input type="text" placeholder="Search…" autocomplete="off" spellcheck="false" aria-label="Search options"></label>` : ''}
      <div class="us-list" role="listbox"></div>`, {
      sheet: true,
      onKey: e => {
        const list = shown(), at = list.findIndex(o => o.i === hi);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = list[Math.min(list.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]; if (n) hi = n.i; draw(); return true; }
        if (e.key === 'Enter') { pick(hi); return true; }
        if (!searchable && e.key.length === 1 && /\S/.test(e.key)) { // type a letter to jump
          const n = list.find((o, k) => k > at && o.t.toLowerCase().startsWith(e.key.toLowerCase())) || list.find(o => o.t.toLowerCase().startsWith(e.key.toLowerCase()));
          if (n) { hi = n.i; draw(); } return true;
        }
        return false;
      },
    });
    pop.onclick = e => { const b = e.target.closest('.us-opt'); if (b) pick(+b.dataset.i); };
    const s = pop.querySelector('.us-search input');
    if (s) { s.oninput = () => { q = s.value; draw(); }; if (!MOBILE()) s.focus(); }
    draw();
    if (!s || MOBILE()) pop.querySelector('.us-list')?.focus?.();
  }

  /* ---------------- suggestion lists (replaces <datalist>) ---------------- */
  function enhanceSuggest(inp) {
    if (inp.dataset.uiList || !inp.getAttribute('list')) return;
    inp.dataset.uiList = inp.getAttribute('list');
    inp.removeAttribute('list');
    inp.setAttribute('autocomplete', 'off');
  }
  let hiS = -1;
  function suggest(inp, showAll) {
    const dl = document.getElementById(inp.dataset.uiList);
    if (!dl) return;
    const q = inp.value.trim().toLowerCase();
    const all = [...new Set([...dl.options].map(o => o.value).filter(Boolean))];
    const list = all.filter(v => (showAll || !q || v.toLowerCase().includes(q)) && v.toLowerCase() !== q).slice(0, 8);
    if (!list.length) { if (cur && cur.anchor === inp) closePop(true); return; }
    const mark = v => { if (!q) return escH(v); const i = v.toLowerCase().indexOf(q); return i < 0 ? escH(v) : `${escH(v.slice(0, i))}<b>${escH(v.slice(i, i + q.length))}</b>${escH(v.slice(i + q.length))}`; };
    const html = `<div class="sg-list" role="listbox">${list.map((v, k) => `<button type="button" class="sg-opt${k === hiS ? ' hi' : ''}" data-v="${escH(v)}" tabindex="-1"><span class="sg-av">${escH(v.trim()[0]?.toUpperCase() || '?')}</span><span>${mark(v)}</span></button>`).join('')}</div>`;
    if (cur && cur.anchor === inp) { pop.innerHTML = html; place(); }
    else {
      hiS = -1;
      openPop(inp, 'suggest', html, {
        returnFocus: false,
        onKey: e => {
          const n = pop.querySelectorAll('.sg-opt').length;
          if (e.key === 'ArrowDown') { hiS = hiS + 1 >= n ? 0 : hiS + 1; suggest(inp, !inp.value); return true; }
          if (e.key === 'ArrowUp') { hiS = hiS - 1 < 0 ? n - 1 : hiS - 1; suggest(inp, !inp.value); return true; }
          if ((e.key === 'Enter' || e.key === 'Tab') && hiS >= 0) { take(inp, pop.querySelectorAll('.sg-opt')[hiS].dataset.v); return e.key === 'Enter'; }
          return false;
        },
      });
      pop.onpointerdown = e => { const b = e.target.closest('.sg-opt'); if (b) { e.preventDefault(); take(inp, b.dataset.v); } };
    }
  }
  function take(inp, v) { inp.value = v; closePop(true); hiS = -1; fire(inp); }
  document.addEventListener('focusin', e => { const t = e.target; if (t.matches?.('input[data-ui-list]') && !t.readOnly) { hiS = -1; suggest(t, true); } });
  document.addEventListener('input', e => { const t = e.target; if (t.matches?.('input[data-ui-list]') && e.isTrusted) { hiS = -1; suggest(t, !t.value); } });
  document.addEventListener('focusout', e => { if (cur && cur.kind === 'suggest' && cur.anchor === e.target) setTimeout(() => { if (cur && cur.kind === 'suggest' && document.activeElement !== cur.anchor) closePop(true); }, 120); });

  /* ---------------- find and upgrade controls, now and whenever the page changes ---------------- */
  function upgrade(root) {
    if (!root.querySelectorAll) return;
    root.querySelectorAll('input[type="date"]:not([data-ui])').forEach(enhanceDate);
    root.querySelectorAll('select:not([data-ui])').forEach(enhanceSelect);
    root.querySelectorAll('input[list]').forEach(enhanceSuggest);
  }
  function start() {
    upgrade(document);
    new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1 && !pop.contains(n) && n !== pop) {
        if (n.matches('input[type="date"], select, input[list]')) upgrade(n.parentNode || document); else upgrade(n);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.UIControls = { upgrade, close: () => closePop(true) };
})();
