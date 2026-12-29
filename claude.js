/* Claude section: what was done in Claude chats, day by day.
   The /taskdesk command in Claude writes one small file per day (claude/YYYY-MM-DD.json) to the private data repository.
   This page only reads those files. It has its own storage and its own download, so nothing here can change
   Tasks, Journal or Meetings, and a problem here can never stop the normal sync. */
const ClaudeLog = (() => {
  const API = 'https://api.github.com', FILE = /^(\d{4}-\d{2}-\d{2})\.json$/, STEP = 14, OPEN_FIRST = 3, WAIT = 30000;   // WAIT: a stuck download gives up after 30 seconds
  const STATUS = { done: ['Done', 'done', 'checkCircle'], progress: ['In progress', 'progress', 'play'], waiting: ['Waiting', 'pending', 'clock'] };
  const F = { q: '', project: '', status: '', shown: STEP };
  let view = 'cards'; try { if (localStorage.getItem('claudeView') === 'compact') view = 'compact'; } catch { /* storage blocked: cards */ }
  const fold = new Map();                 // day → open or shut, once you clicked it
  let foldAll = null;                      // Expand all = true, Collapse all = false, null = the usual way
  let days = [], loaded = false, busy = false, err = '', lastOk = 0;

  /* ---- own small storage, apart from the tasks ---- */
  let dbp = null;
  const db = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('task-desk-claude', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('days', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => { const t = d.transaction('days', mode), o = fn(t.objectStore('days')); t.oncomplete = () => res(o?.result); t.onerror = () => rej(t.error); });
  };

  /* ---- download from the same private repository the sync uses ---- */
  const cfg = () => { try { return JSON.parse(localStorage.getItem('sync') || 'null'); } catch { return null; } };
  async function gh(path, opts = {}) {
    const c = cfg();
    const r = await fetch(`${API}/repos/${c.repo}/contents/${path}${opts.method ? '' : `?ref=${encodeURIComponent(c.branch || 'main')}`}`, {
      cache: 'no-store', signal: AbortSignal.timeout(WAIT), ...opts, headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', ...(opts.headers || {}) },
    });
    if (!r.ok) { const e = new Error(r.status === 401 ? 'The sync token is wrong or expired' : `Could not reach the storage (${r.status})`); e.status = r.status; throw e; }
    return r;
  }
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const list = (v, max) => (Array.isArray(v) ? v : []).map(x => str(x, 400)).filter(Boolean).slice(0, max);
  /** keep only what this page understands, so a badly written file can never break it */
  function tidy(id, raw, sha) {
    const items = (Array.isArray(raw?.items) ? raw.items : []).filter(i => i && typeof i === 'object' && str(i.title, 1)).map((i, n) => ({
      id: str(i.id, 80) || `${id}-${n}`, title: str(i.title, 200), project: str(i.project, 60),
      status: STATUS[i.status] ? i.status : 'progress', points: list(i.points, 12), next: str(i.next, 400), time: str(i.time, 20), chat: str(i.chat, 120),
    }));
    return { id, items, removed: list(raw?.removed, 500), updatedAt: +raw?.updatedAt || 0, sha };
  }
  /** every day file in one request (the normal way needs one request per day): day → { sha, text } */
  async function allAtOnce() {
    const c = cfg(), [owner, name] = c.repo.split('/');
    const query = 'query($owner:String!,$name:String!,$at:String!){repository(owner:$owner,name:$name){object(expression:$at){... on Tree{entries{name oid object{... on Blob{text isTruncated}}}}}}}';
    const r = await fetch(`${API}/graphql`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(WAIT), headers: { Authorization: 'Bearer ' + c.token },
      body: JSON.stringify({ query, variables: { owner, name, at: `${c.branch || 'main'}:claude` } }),
    });
    const entries = r.ok ? (await r.json()).data?.repository?.object?.entries || [] : [];
    return new Map(entries.filter(e => FILE.test(e.name) && e.object?.text && !e.object.isTruncated).map(e => [e.name.match(FILE)[1], { sha: e.oid, text: e.object.text }]));
  }
  const parse = text => { try { return JSON.parse(text); } catch { return null; } };   // unreadable file: show the day as empty, carry on
  async function keep(got) {
    const ids = new Set(got.map(d => d.id));
    days = [...days.filter(d => !ids.has(d.id)), ...got];
    await tx('readwrite', s => { got.forEach(d => s.put(d)); });
    paintBody();
  }
  async function pull() {
    if (busy || window.VIEW_ONLY || !cfg() || !navigator.onLine) return;
    busy = true; paintTop();
    let changed = false;
    try {
      let files = [];
      try { files = await (await gh('claude')).json(); } catch (e) { if (e.status !== 404) throw e; }   // 404 = nothing saved yet
      const remote = new Map(files.filter(f => FILE.test(f.name)).map(f => [f.name.match(FILE)[1], f.sha]));
      const have = new Map(days.map(d => [d.id, d.sha]));
      let want = [...remote].filter(([id, sha]) => have.get(id) !== sha).sort((a, b) => b[0].localeCompare(a[0]));   // newest day first
      if (want.length > 3) {
        const all = await allAtOnce().catch(() => new Map());     // not possible: the day-by-day way below does it
        const got = want.filter(([id]) => all.has(id)).map(([id]) => tidy(id, parse(all.get(id).text), all.get(id).sha));
        if (got.length) await keep(got);
        want = want.filter(([id]) => !all.has(id));
      }
      for (let i = 0; i < want.length; i += 6) {
        await keep(await Promise.all(want.slice(i, i + 6).map(async ([id, sha]) =>
          tidy(id, parse(await (await gh(`claude/${id}.json`, { headers: { Accept: 'application/vnd.github.raw+json' } })).text()), sha))));
      }
      for (const d of [...days]) if (!remote.has(d.id)) { days = days.filter(x => x !== d); await tx('readwrite', s => s.delete(d.id)); changed = true; }
      err = ''; lastOk = Date.now();
    } catch (e) { err = e.name === 'TimeoutError' ? 'The storage is slow to answer. Press Refresh to try again' : e.message; }
    busy = false;
    paintTop(); if (changed) paintBody();
  }
  /** take one entry off the list (it is remembered, so /taskdesk does not bring it back) */
  async function remove(dayId, itemId, undo) {
    const day = days.find(d => d.id === dayId); if (!day) return;
    const before = { items: day.items, removed: day.removed };
    const it = undo || day.items.find(i => i.id === itemId); if (!it) return;
    day.items = undo ? [...day.items, undo] : day.items.filter(i => i !== it);
    day.removed = undo ? day.removed.filter(x => x !== undo.id) : [...day.removed, it.id];
    paintBody();
    try {
      const { sha, ...clean } = { ...day, updatedAt: Date.now() };
      const bytes = new TextEncoder().encode(JSON.stringify(clean, null, 1));
      const r = await gh(`claude/${day.id}.json`, { method: 'PUT', body: JSON.stringify({ message: `claude ${day.id}: ${undo ? 'restore' : 'remove'} an entry`, content: btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')), sha: day.sha, branch: cfg().branch || 'main' }) });
      day.sha = (await r.json()).content.sha; day.updatedAt = clean.updatedAt;
      await tx('readwrite', s => s.put(day));
      if (!undo) toast('Removed from the Claude list', 'Undo', () => remove(dayId, itemId, it));
    } catch (e) {
      Object.assign(day, before); paintBody();
      toast(e.status === 409 ? 'This day was just updated. Refreshing; please try again.' : 'Not removed: ' + e.message); pull();
    }
  }

  /* ---- page ---- */
  const root = () => $('#pageClaude');
  const niceDay = d => { const x = new Date(d + 'T12:00:00'); return `${String(x.getDate()).padStart(2, '0')}-${x.toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3)}-${x.getFullYear()}`; };
  const weekday = d => (d === todayStr() ? 'Today · ' : d === addDays(todayStr(), -1) ? 'Yesterday · ' : '') + new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });
  function shownDays() {
    const q = F.q.toLowerCase();
    return days.map(d => ({ id: d.id, items: d.items.filter(i => (!F.project || i.project === F.project) && (!F.status || i.status === F.status)
      && (!q || [i.title, i.project, i.next, i.chat, niceDay(d.id), ...i.points].join(' ').toLowerCase().includes(q))) }))
      .filter(d => d.items.length).sort((a, b) => (a.id < b.id ? 1 : -1));
  }
  const itemHTML = (day, i) => {
    const [label, cls, icon] = STATUS[i.status];
    return `<article class="cl-item s-${cls}">
      <div class="cl-top"><span class="chip stat s-${cls}">${ic(icon)}${label}</span>${i.project ? `<span class="chip mod">${ic('folder')}${esc(i.project)}</span>` : ''}
        <span class="spacer"></span>${i.time ? `<span class="muted cl-time">${esc(i.time)}</span>` : ''}
        <button type="button" class="icon-btn sm" data-cl-del="${esc(i.id)}" data-day="${day}" title="Remove from this list">${ic('x')}</button></div>
      <h3>${esc(i.title)}</h3>
      ${i.points.length ? `<ul>${i.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${i.next ? `<p class="cl-next"><b>Still to do:</b> ${esc(i.next)}</p>` : ''}
    </article>`;
  };
  /** compact view: one line per task; a click opens the rest */
  const lineHTML = (day, i) => {
    const [label, cls, icon] = STATUS[i.status];
    return `<details class="cl-line s-${cls}">
      <summary title="${esc(i.title)}"><span class="cl-dot" role="img" aria-label="${label}" title="${label}">${ic(icon)}</span><span class="cl-name">${esc(i.title)}</span>${i.project ? `<span class="muted cl-proj">${esc(i.project)}</span>` : ''}</summary>
      <div class="cl-more-info">${i.points.map(p => `<p>${esc(p)}</p>`).join('')}${i.next ? `<p class="cl-next"><b>Still to do:</b> ${esc(i.next)}</p>` : ''}
        <button type="button" class="soft-btn" data-cl-del="${esc(i.id)}" data-day="${day}">${ic('x')}<span>Remove from this list</span></button></div>
    </details>`;
  };
  const setView = v => {
    view = v; try { localStorage.setItem('claudeView', v); } catch { /* not remembered, still works */ }
    document.querySelectorAll('#clView button').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on); });
  };
  function paintTop() {
    const el = $('#clState'); if (!el) return;
    el.textContent = !cfg() ? 'Sync is off on this device' : busy ? 'Checking for new work…' : err ? err : lastOk ? `Checked ${new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
    el.classList.toggle('err', !!err);
  }
  function paintBody() {
    const el = $('#clBody'); if (!el) return;
    const pr = $('#clProject'), names = [...new Set(days.flatMap(d => d.items.map(i => i.project)).filter(Boolean))].sort();
    const opts = '<option value="">All projects</option>' + names.map(n => `<option${n === F.project ? ' selected' : ''}>${esc(n)}</option>`).join('');
    if (pr && pr.dataset.o !== opts) { pr.dataset.o = opts; pr.innerHTML = opts; }
    const compact = view === 'compact', all = shownDays(), vis = all.slice(0, F.shown);
    el.innerHTML = vis.map((d, n) => `<details class="sr-acc cl-day" data-day="${d.id}"${(fold.has(d.id) ? fold.get(d.id) : foldAll ?? (compact || n < OPEN_FIRST)) ? ' open' : ''}>
        <summary>${ic('right')}<b>${niceDay(d.id)}</b><span class="muted">${weekday(d.id)}</span><span class="sr-dline"></span><span class="muted">${plural(d.items.length, 'item')}</span></summary>
        <div class="${compact ? 'cl-lines' : 'cl-list'}">${d.items.map(i => (compact ? lineHTML : itemHTML)(d.id, i)).join('')}</div>
      </details>`).join('')
      + (all.length > vis.length ? `<button type="button" class="soft-btn cl-more" id="clMore">Show older days (${all.length - vis.length} more)</button>` : '')
      || `<div class="empty"><div class="empty-ic">${ic('sparkle')}</div>${!cfg() ? '<b>Sync is off on this device</b>Turn on Sync at the top, then your Claude work shows here.'
        : days.some(d => d.items.length) ? '<b>Nothing matches</b>Try another word or filter.'
          : '<b>No Claude work saved yet</b>In any Claude chat type <kbd>/taskdesk</kbd>, or <kbd>/taskdesk 22-Dec-2026</kbd> for another day.'}</div>`;
  }
  async function render() {
    if (!root().firstElementChild) {
      root().innerHTML = `<header class="cl-head">
          <div class="cl-logo">${ic('sparkle')}</div>
          <div class="cl-ttl"><h1>Claude work</h1><p class="muted">What you did with Claude, day by day. Your Tasks are never changed from here.</p></div>
          <span class="muted" id="clState" role="status"></span>
          <button type="button" class="soft-btn" id="clRefresh">${ic('sync')}<span>Refresh</span></button>
        </header>
        <div class="sr-fline cl-filters">
          <label class="sr-search">${ic('search')}<input id="clQ" type="search" placeholder="Search Claude work…" autocomplete="off"></label>
          <select id="clProject" class="select" title="Project"></select>
          <select id="clStatus" class="select" title="Status"><option value="">Any status</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
          <div class="cl-folds" role="group" aria-label="Open or close all dates">
            <button type="button" class="soft-btn" data-cl-fold="1" title="Open every date">${ic('chevron')}Expand all</button>
            <button type="button" class="soft-btn" data-cl-fold="" title="Close every date">${ic('right')}Collapse all</button>
          </div>
          <div class="seg" id="clView" role="group" aria-label="View">
            <button type="button" data-v="cards" title="Full cards">${ic('board')}<span>Cards</span></button>
            <button type="button" data-v="compact" title="One line per task">${ic('list')}<span>Compact</span></button>
          </div>
        </div>
        <div id="clBody"></div>`;
      bind(); setView(view);
    }
    if (!loaded) { loaded = true; try { days = (await tx('readonly', s => s.getAll())) || []; } catch (e) { err = 'Storage not available in this browser'; } paintTop(); paintBody(); pull(); return; }
    paintTop(); if (!$('#clBody').firstElementChild) paintBody();
  }
  function bind() {
    root().addEventListener('click', e => {
      const x = e.target.closest('[data-cl-del]');
      if (x) return remove(x.dataset.day, x.dataset.clDel);
      if (e.target.closest('#clRefresh')) return pull();
      if (e.target.closest('#clMore')) { F.shown += STEP; return paintBody(); }
      const f = e.target.closest('[data-cl-fold]');
      if (f) { foldAll = !!f.dataset.clFold; fold.clear(); return paintBody(); }
      const v = e.target.closest('#clView button');
      if (v) { if (v.dataset.v !== view) { setView(v.dataset.v); paintBody(); } return; }
      const s = e.target.closest('.cl-day > summary');
      if (s) fold.set(s.parentElement.dataset.day, !s.parentElement.open);
    });
    $('#clQ').oninput = e => { F.q = e.target.value.trim(); F.shown = STEP; paintBody(); };
    $('#clProject').onchange = e => { F.project = e.target.value; F.shown = STEP; paintBody(); };
    $('#clStatus').onchange = e => { F.status = e.target.value; F.shown = STEP; paintBody(); };
  }
  const active = () => state.page === 'claude' && !document.hidden;
  setInterval(() => { if (active()) pull(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (active()) pull(); });
  if (window.VIEW_ONLY) $('[data-mod="claude"]')?.remove();      // the shared manager link never shows this section
  return { render, pull };
})();
