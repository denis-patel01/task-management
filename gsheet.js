/* Task Desk — "Sync to Sheet" (two-way Google Sheet copy) + read-only manager link.  Designed & built by Denis Patel.

   Owner:   Sync to Sheet → first brings back any cells edited in the sheet (and new rows typed there),
            then POSTs every task (no screenshots) to the user's own Apps Script web app,
            which fills the first sheet, a Journal sheet and hidden full-data / last-sent sheets.
   Manager: opens  …/task-management/#sheet=<script id>&key=<secret>  → the app loads that data from the
            sheet and shows everything view-only. Nothing is saved in the manager's browser.            */
'use strict';

const GSheet = (() => {
  const LS = 'sheetSync';
  let cfg = JSON.parse(localStorage.getItem(LS) || 'null');      // { id, key, auto, last, rows, sheetUrl, err }
  let busy = false, again = false, timer = 0;
  const execUrl = id => `https://script.google.com/macros/s/${id}/exec`;
  const persist = () => localStorage.setItem(LS, JSON.stringify(cfg));
  const newKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
  const linkOf = c => `${location.origin}${location.pathname}#sheet=${c.id}&key=${c.key}&view=manager`;   // opens on the Manager view

  const m = location.hash.match(/sheet=([\w-]{20,})&key=([\w-]{16,})/);
  const viewer = m ? { id: m[1], key: m[2] } : null;
  if (viewer) window.VIEW_ONLY = true;

  /** accepts the Web app URL, or a manager link (to connect a second device of your own) */
  function parseInput(s) {
    s = s.trim();
    const link = s.match(/sheet=([\w-]{20,})&key=([\w-]{16,})/);
    if (link) return { id: link[1], key: link[2] };
    const u = s.match(/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/([\w-]{20,})\/(?:exec|dev)/);
    if (u) return { id: u[1] };
    if (/docs\.google\.com\/spreadsheets/.test(s)) throw new Error('That is the Sheet’s own address. Paste the “Web app URL” from Apps Script → Deploy instead (it starts with https://script.google.com/macros/s/…)');
    throw new Error('Paste the Web app URL — it looks like https://script.google.com/macros/s/…/exec');
  }

  async function call(id, body) {
    let r;
    try { r = await fetch(execUrl(id), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }); }
    catch { throw new Error('Could not reach Google — check the internet connection and the Web app URL'); }
    const txt = await r.text();
    let res;
    try { res = JSON.parse(txt); } catch { throw new Error('The sheet script did not answer properly. In Apps Script check: Deploy → Web app, “Who has access: Anyone”'); }
    if (!res.ok) {
      if (res.error === 'wrong key') throw new Error('This sheet belongs to a different key. Paste your manager link into Sheet settings, or run resetKey() in Apps Script');
      if (res.error === 'nothing synced yet') throw new Error('Nothing has been sent to this sheet yet — press “Sync to Sheet” first');
      throw new Error(res.error || 'Unknown error from the sheet script');
    }
    return res;
  }

  /* ---------------- what goes to the sheet ---------------- */
  const when = ts => ts ? new Date(ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  function payload() {
    const list = [...tasks].sort((a, b) => a.no - b.no);
    const mark = { done: '✓', progress: '▶', pending: '○' };
    const rows = list.map(t => {
      const st = stepsOf(t), d = st.filter(x => x.status === 'done').length;
      return [String(t.no), t.title || '', t.text, STATUS_LABEL[t.status], PRIO_LABEL[t.prio], t.module || '', t.who || '', t.assignee || me(),
        st.length ? `${d} of ${st.length}` : '', st.map(x => `${mark[x.status] || '○'} ${x.text}${x.who ? ` (${x.who})` : ''}`).join('\n'),
        t.due || '', t.plan || '', when(t.createdAt), when(t.startedAt), when(t.completedAt),
        (t.notes || []).length ? t.notes[t.notes.length - 1].text : '', (t.images || []).length ? String(t.images.length) : '', when(t.updatedAt)];
    });
    const header = ['No.', 'Title', 'Description', 'Status', 'Priority', 'Module', 'Asked by', 'Assigned to', 'Steps done', 'Steps', 'Due', 'Planned for',
      'Created', 'Started', 'Completed', 'Latest note', 'Screenshots', 'Last updated'];
    const jr = [...journal].filter(e => e.learned || e.plan || e.notes).sort((a, b) => (a.id < b.id ? 1 : -1)).map(e => [e.id, e.learned || '', e.plan || '', e.notes || '']);
    return {
      sheet: { header, rows },
      journalSheet: { header: ['Date', 'Learned', 'Plan for tomorrow', 'Notes'], rows: jr },
      data: {
        owner: me(), at: now(), v: 1,
        tasks: list.map(({ images, _sha, _syncedAt, ...t }) => ({ ...t, images: [], imgCount: (images || []).length })),
        journal: journal.map(({ _sha, _syncedAt, ...e }) => e),
      },
    };
  }

  /* ---------------- owner: bring back edits made in the sheet ---------------- */
  const COLS = { 'Title': 'title', 'Description': 'text', 'Status': 'status', 'Priority': 'prio', 'Module': 'module',
    'Asked by': 'who', 'Assigned to': 'assignee', 'Due': 'due', 'Planned for': 'plan' };
  /** sheet text → task value; undefined = not understood (skipped) */
  function fromCell(k, v) {
    v = String(v ?? '').replace(/\r/g, '');
    if (k === 'text') return v.trim();
    v = v.replace(/\s+/g, ' ').trim();
    if (k === 'status') return parseStatusWord(v) ?? undefined;
    if (k === 'prio') return parsePrioWord(v) ?? undefined;
    if (k === 'due' || k === 'plan') return parseDueWord(v) ?? undefined;
    if (k === 'assignee' && v.toLowerCase() === String(me()).toLowerCase()) return '';
    return v;
  }
  let skipped = '', kept = 0;
  const oldScript = e => /reading 'header'|undefined/.test(e.message);
  /** asks the sheet what was edited there and applies it. Returns how many tasks changed / were added. */
  async function pullApply() {
    const res = await call(cfg.id, { action: 'pull', key: cfg.key });
    const prevCtx = History.ctx; History.ctx = 'Google Sheet';
    try { return applyPulled(res); } finally { History.ctx = prevCtx; }
  }
  function applyPulled(res) {
    if (res.v !== 2) throw new Error("reading 'header'");
    if (cfg.oldScript) { cfg.oldScript = false; persist(); }
    let n = 0, bad = 0;
    kept = 0;
    for (const c of res.changes || []) {
      const t = tasks.find(x => x.no === c.no); if (!t) continue;
      let hit = false;
      for (const [h, raw] of Object.entries(c.f)) {
        const k = COLS[h]; if (!k) continue;
        // changed in Task Desk too since the last sync? then the newer change wins
        const was = c.was ? fromCell(k, c.was[h]) : undefined;
        if (was !== undefined && (t[k] || '') !== was) {
          const sheetAt = c.at?.[h] || 0, deskAt = t.ft?.[k] || t.updatedAt || 0;
          if (sheetAt && deskAt > sheetAt) {
            kept++;
            History.add({ kind: 'kept', taskId: t.id, no: t.no, title: taskLabel(t), field: k, value: raw,
              note: `${h}: the Sheet had “${raw}” but your change in Task Desk was newer, so Task Desk kept “${t[k] || '(empty)'}”` });
            continue;
          }
        }
        const v = fromCell(k, raw);
        const by = c.by?.[h]; if (by) History.ctx = `${by} · shared link`;
        if (v === undefined || (k === 'text' && !v && !t.title) || (k === 'title' && !v && !t.text)) {
          bad++;
          History.add({ kind: 'skip', taskId: t.id, no: t.no, title: taskLabel(t), field: k, value: raw,
            note: `${h}: “${raw || '(empty)'}” typed in the Sheet was not understood, so it was not used (the Sheet gets the Task Desk value back)` });
          continue;
        }
        if (k === 'plan') { if ((t.plan || '') !== v) { t.plan = v; log(t, `Planned for: ${v || 'none'}`); save(t); hit = true; } continue; }
        if (k === 'status' ? t.status !== v : (t[k] || '') !== v) { editTask(t, k, v); hit = true; }
        History.ctx = 'Google Sheet';
      }
      if (hit) { log(t, '↩ Edited in Google Sheet'); save(t); n++; }
    }
    for (const a of res.adds || []) {
      const f = {};
      for (const [h, raw] of Object.entries(a)) {
        const k = COLS[h]; if (!k) continue; const v = fromCell(k, raw);
        if (v === undefined) { bad++; History.add({ kind: 'skip', value: raw, note: `New Sheet row “${a.Title || a.Description || ''}”: ${h} “${raw}” not understood — left out` }); }
        else f[k] = v;
      }
      if (!f.text && !f.title) continue;
      const t = sheetCreate(f, n);
      if (f.plan) { t.plan = f.plan; save(t); }
      log(t, '↩ Added in Google Sheet'); n++;
    }
    for (const g of res.ignored || [])                 // typed in columns Task Desk does not take from the Sheet
      History.add({ kind: 'skip', no: g.no || null, title: g.no ? taskLabel(tasks.find(x => x.no === g.no) || {}) : '', value: g.v,
        note: `${g.h}: “${g.v}” was typed in the Sheet, but ${g.no ? 'this column only changes in Task Desk' : 'the row had no Title or Description'} — saved here so it is not lost` });
    if (n) render();
    skipped = (kept ? ` · ${plural(kept, 'newer Task Desk change')} kept over the Sheet` : '')
      + (bad ? ` · ⚠️ ${plural(bad, 'Sheet cell')} skipped (unknown status, priority or date — put back as it was)` : '');
    return n;
  }
  /** quiet check (on open / when you come back to the tab); sends back right away if something came in */
  async function refresh() {
    if (!cfg?.id || busy || window.VIEW_ONLY || cfg.oldScript) return;
    busy = true; paint();
    let n = 0;
    try { n = await pullApply(); }
    catch (e) { if (oldScript(e)) { cfg.oldScript = true; persist(); } }
    busy = false; paint();
    if (n) toast(`↩ ${plural(n, 'task')} updated from your Google Sheet${skipped}`);
    if (n || kept) push(true);           // also puts the newer Task Desk value back into the sheet
  }

  /* ---------------- owner: Sync to Sheet ---------------- */
  async function push(quiet) {
    if (!cfg?.id) { openSettings(); return; }
    if (busy) { again = true; return; }
    busy = true; paint();
    try {
      let got = 0;
      try { got = await pullApply(); }                     // never overwrite what was typed in the sheet
      catch (e) { if (!oldScript(e)) throw e; cfg.oldScript = true; }
      const res = await call(cfg.id, { action: 'write', key: cfg.key, ...payload() });
      Object.assign(cfg, { last: now(), rows: res.rows, err: '' });
      History.add({ kind: 'sheet', src: 'Google Sheet', note: `Synced: ${got ? `${plural(got, 'task')} brought in from the Sheet, then ` : ''}${plural(res.rows, 'task')} sent to the Sheet` });
      if (res.sheetUrl) cfg.sheetUrl = res.sheetUrl;
      persist();
      if (got) toast(`↩ ${plural(got, 'task')} updated from the Sheet · ✅ ${plural(res.rows, 'task')} sent${skipped}`, cfg.sheetUrl ? 'Open sheet' : null, () => window.open(cfg.sheetUrl, '_blank', 'noopener'));
      else if (!quiet || skipped) toast(`✅ ${plural(res.rows, 'task')} sent to Google Sheet${skipped}`, cfg.sheetUrl ? 'Open sheet' : null, () => window.open(cfg.sheetUrl, '_blank', 'noopener'));
    } catch (e) {
      cfg.err = e.message; persist();
      History.add({ kind: 'error', src: 'Google Sheet', note: 'Sync to Sheet failed — nothing was changed in Task Desk. ' + e.message });
      if (!quiet) toast('Sheet sync failed — ' + e.message);
    }
    busy = false; paint();
    if (again) { again = false; push(true); }
  }
  /** called after every save; only sends when "send automatically" is ticked */
  function changed() {
    if (!cfg?.id || !cfg.auto || window.VIEW_ONLY) return;
    clearTimeout(timer); timer = setTimeout(() => push(true), 20000);
  }

  function paint() {
    const b = $('#btnSheet'); if (!b) return;
    const label = busy ? 'Sending…' : !cfg?.id ? 'Sync to Sheet' : cfg.err ? 'Sheet problem' : 'Sync to Sheet';
    b.innerHTML = ic(busy ? 'sync' : cfg?.err ? 'alert' : 'table') + `<span>${label}</span>`;
    b.classList.toggle('busy', busy);
    b.classList.toggle('err', !!cfg?.err && !busy);
    b.classList.toggle('ok', !!cfg?.id && !cfg.err && !busy);
    b.title = !cfg?.id ? 'Set up a Google Sheet copy of your tasks' : cfg.err ? cfg.err
      : `Send all tasks to your Google Sheet now · last sent ${cfg.last ? ago(cfg.last) : 'never'}`;
    const info = $('#sheetInfo');
    if (info) {
      info.innerHTML = !cfg?.id ? 'Not connected yet.'
        : `Connected. ${cfg.err ? `<span class="warn">${esc(cfg.err)}</span>` : `Last sent: <b>${cfg.last ? fmt(cfg.last) : 'never'}</b>${cfg.rows != null ? ` · ${plural(cfg.rows, 'task')}` : ''}`}`
          + (cfg.oldScript ? `<div class="warn" style="margin-top:6px">Edits made in the Sheet are not brought back yet — copy the script again (step 2), paste it in Apps Script, then <b>Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy</b>.</div>` : '');
      $('#sheetConnect').textContent = cfg?.id ? 'Save' : 'Connect & send now';
      $('#sheetPush').hidden = $('#sheetLinkBox').hidden = $('#sheetOff').hidden = !cfg?.id;
      $('#sheetOpen').hidden = !cfg?.sheetUrl;
      if (cfg?.id) $('#sheetLink').value = linkOf(cfg);
      $('#sheetAuto').checked = !!cfg?.auto;
    }
  }

  function openSettings() {
    $('#sheetModal').hidden = false;
    $('#sheetUrl').value = cfg?.id ? execUrl(cfg.id) : '';
    paint();
  }

  function bindOwner() {
    $('#btnSheet').onclick = () => cfg?.id ? push() : openSettings();
    $('#btnSheetMore').onclick = openSettings;
    $('#syncToSheet').onclick = () => { $('#syncModal').hidden = true; openSettings(); };
    $('#sheetModal').addEventListener('click', e => { if (e.target.id === 'sheetModal' || e.target.closest('[data-close]')) $('#sheetModal').hidden = true; });
    $('#sheetCopyScript').onclick = async () => {
      try { copyOut(await (await fetch('google-sheet-script.js', { cache: 'no-cache' })).text(), '📋 Script copied — paste it in Apps Script'); }
      catch { toast('Could not load the script — open it with the “view” link and copy it'); }
    };
    $('#sheetConnect').onclick = async () => {
      let p;
      try { p = parseInput($('#sheetUrl').value); } catch (e) { $('#sheetInfo').innerHTML = `<span class="warn">${esc(e.message)}</span>`; return; }
      const sameSheet = cfg?.id === p.id;
      cfg = { ...(sameSheet ? cfg : {}), id: p.id, key: p.key || (sameSheet ? cfg.key : null) || cfg?.key || newKey(), auto: $('#sheetAuto').checked, err: '' };
      persist(); paint();
      await push();
    };
    $('#sheetPush').onclick = () => push();
    $('#sheetAuto').onchange = e => { if (cfg?.id) { cfg.auto = e.target.checked; persist(); if (cfg.auto) changed(); } };
    $('#sheetCopyLink').onclick = () => copyOut(linkOf(cfg), '🔗 Manager link copied — send it to your manager');
    $('#sheetOpen').onclick = () => cfg?.sheetUrl && window.open(cfg.sheetUrl, '_blank', 'noopener');
    $('#sheetOff').onclick = () => {
      if (!confirm('Stop sending to this Google Sheet on this device? The sheet and the manager link keep the data already sent.')) return;
      cfg = null; localStorage.removeItem(LS); paint();
    };
    paint();
    setInterval(paint, 60000);
    // bring back Sheet edits when Task Desk opens, when you return to the tab, and every 5 minutes while open
    setTimeout(refresh, 4000);
    let lastCheck = 0;
    const check = () => { if (document.visibilityState === 'visible' && now() - lastCheck > 60000) { lastCheck = now(); refresh(); } };
    document.addEventListener('visibilitychange', check);
    setInterval(check, 300000);
  }

  /* ---------------- manager: view-only link ---------------- */
  let raw = null, restoreT = 0;
  const clone = o => JSON.parse(JSON.stringify(o));
  function applyData(data) {
    raw = data;
    window.VIEW_OWNER = data.owner || 'Owner';
    tasks = clone(data.tasks || []);
    journal = clone(data.journal || []);
  }
  /** shared link: the person picked in “I am …” may Start / Pause / Done the tasks assigned to them */
  function canAct(t) {
    return !!(window.VIEW_ONLY && state.person && (t.assignee || window.VIEW_OWNER) === state.person);
  }
  async function markStatus(t, s) {
    if (!canAct(t)) { toast(state.person ? `👀 #${t.no} is not assigned to ${state.person}` : '👤 Pick your name at the top-right first, then you can update your own tasks'); return; }
    const prev = { status: t.status, completedAt: t.completedAt };
    t.status = s; if (s === 'done') t.completedAt = now(); else delete t.completedAt;
    render();
    try {
      await call(viewer.id, { action: 'status', key: viewer.key, no: t.no, status: STATUS_LABEL[s], by: state.person });
      toast(s === 'done' ? `🎉 #${t.no} marked done — it is saved in the Google Sheet` : `✅ #${t.no} is now ${STATUS_LABEL[s]}`);
      reload(false);
    } catch (e) {
      Object.assign(t, prev); if (!prev.completedAt) delete t.completedAt; render();
      toast(/reading 'header'|undefined/.test(e.message) ? `Could not save — ask ${window.VIEW_OWNER} to update the Google Sheet script` : 'Could not save — ' + e.message);
    }
  }
  function bar(html) { const el = $('#viewerBar'); el.innerHTML = html; el.hidden = false; }
  function barInfo() {
    bar(`<span class="vb-eye">${ic('eye')}</span><span><b>${state.person ? `Hi ${esc(state.person)}` : 'View only'}</b> · ${window.VIEW_OWNER && window.VIEW_OWNER !== 'Me' ? esc(window.VIEW_OWNER) + '’s tasks' : 'Team tasks'}, shared from Google Sheet · updated ${raw?.at ? ago(raw.at) : '—'}${state.person ? ' · you can Start / Done your own tasks' : ' · <b>pick your name at the top-right</b> to update your own tasks'}</span>
      <span class="spacer"></span><button class="soft-btn small" id="vbRefresh">${ic('sync')}<span>Refresh</span></button>`);
    $('#vbRefresh').onclick = () => reload(true);
  }
  async function reload(manual) {
    try {
      const res = await call(viewer.id, { action: 'read', key: viewer.key });
      applyData(res.data);
      barInfo();
      document.title = `${window.VIEW_OWNER}’s tasks · Task Desk`;
      render();
      if (manual) toast('✅ Up to date');
    } catch (e) {
      const msg = /different key|Nothing has been sent/.test(e.message) ? 'This link is old or incomplete — please ask for a fresh link.' : e.message;
      bar(`<span class="vb-eye err">${ic('alert')}</span><span><b>Could not load the shared tasks.</b> ${esc(msg)}</span><span class="spacer"></span><button class="soft-btn small" id="vbRefresh">Try again</button>`);
      $('#vbRefresh').onclick = () => reload(true);
    }
  }
  /** makes every editing control read-only; runs after each render */
  function lock() {
    $$('#npText, #pageJournal textarea, #modal textarea, #modal input').forEach(el => { el.readOnly = true; });
    $$('#modal select').forEach(el => { el.disabled = true; });
    $$('#excel .xc').forEach(el => { el.contentEditable = 'false'; });
    $$('.card[draggable]').forEach(el => { el.draggable = false; });
  }
  /** any edit that slips through is undone and explained */
  function blocked() {
    toast(`👀 View only — ask ${window.VIEW_OWNER || 'the owner'} to change this`);
    clearTimeout(restoreT);
    restoreT = setTimeout(() => { if (raw) { applyData(raw); render(); } }, 400);
  }
  async function startViewer() {
    document.body.classList.add('viewer');
    DB.put = DB.del = async () => {};                       // never write into the manager's own storage
    const r0 = render, m0 = renderModal;
    window.render = function () { r0.apply(this, arguments); lock(); };
    window.renderModal = function () { m0.apply(this, arguments); lock(); };
    bar(`<span class="vb-eye">${ic('sync')}</span><span>Loading shared tasks from Google Sheet…</span>`);
    await reload(false);
    setInterval(() => { if (!openId) reload(false); }, 120000);
  }

  document.addEventListener('change', e => { if (e.target.id === 'whoAmI' && viewer && raw) barInfo(); });
  return { viewer, push, changed, blocked, startViewer, bindOwner, canAct, markStatus, get on() { return !!cfg?.id; } };
})();
