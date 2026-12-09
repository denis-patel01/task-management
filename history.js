/* Task Desk — Activity history: every change, delete and sync is written down, so nothing can silently vanish.
   Kept only in this browser (IndexedDB "activity"); never sent to the Google Sheet or the manager link.
   Designed & built by Denis Patel. */
'use strict';

const History = (() => {
  const FIELDS = ['title', 'text', 'status', 'prio', 'module', 'who', 'assignee', 'due', 'plan', 'steps', 'notes', 'images'];
  const LABEL = { title: 'Title', text: 'Description', status: 'Status', prio: 'Priority', module: 'Module', who: 'Asked by',
    assignee: 'Assigned to', due: 'Due', plan: 'Planned for', steps: 'Steps', notes: 'Notes', images: 'Screenshots' };
  const seen = new Map();          // task id → { v: field fingerprints, t: the task object as last seen }
  let ready = false, list = null, seq = 0;  // list = entries loaded for the window (null until opened)
  const H = { ctx: null };

  const fp = (t, k) => k === 'images' ? String((t.images || []).length)
    : k === 'steps' || k === 'notes' ? JSON.stringify(t[k] || []) : String(t[k] ?? '');
  const finger = t => Object.fromEntries(FIELDS.map(k => [k, fp(t, k)]));
  const copy = v => v === undefined ? v : JSON.parse(JSON.stringify(v));
  const valueOf = (t, k) => k === 'images' ? (t.images || []).length : copy(t[k] ?? (k === 'steps' || k === 'notes' ? [] : ''));

  function add(e) {
    if (window.VIEW_ONLY) return;
    e = { id: uid(), at: now(), seq: ++seq, src: H.ctx || 'Task Desk', ...e };
    DB.put(e, 'activity').catch(() => {});
    if (list) list.unshift(e);
    if (!$('#histModal')?.hidden) paint();
  }

  /** remember how every task looks right now (called once after loading) */
  function baseline() {
    seen.clear();
    tasks.forEach(t => seen.set(t.id, { v: finger(t), t }));
    ready = true;
  }

  /** compare every task with how it looked last time; log what was created, changed or removed */
  function check(src) {
    if (!ready || window.VIEW_ONLY) return;
    const prevCtx = H.ctx; if (src) H.ctx = src;
    const ids = new Set();
    for (const t of tasks) {
      ids.add(t.id);
      const before = seen.get(t.id), now_ = finger(t);
      if (!before) {
        add({ kind: 'create', taskId: t.id, no: t.no, title: taskLabel(t), snap: copy(t) });
      } else {
        for (const k of FIELDS) {
          if (before.v[k] === now_[k]) continue;
          const from = k === 'images' ? +before.v[k] : k === 'steps' || k === 'notes' ? JSON.parse(before.v[k]) : before.v[k];
          add({ kind: 'edit', taskId: t.id, no: t.no, title: taskLabel(t), field: k, from, to: valueOf(t, k) });
        }
      }
      seen.set(t.id, { v: now_, t });
    }
    for (const [id, s] of [...seen]) {
      if (ids.has(id)) continue;
      add({ kind: 'delete', taskId: id, no: s.t.no, title: taskLabel(s.t), snap: copy(s.t) });  // full copy → can be restored
      seen.delete(id);
    }
    H.ctx = prevCtx;
  }

  /* ---------------- show values in plain words ---------------- */
  function show(k, v) {
    if (k === 'status') return STATUS_LABEL[v] || v || '—';
    if (k === 'prio') return PRIO_LABEL[v] || v || '—';
    if (k === 'steps') { const a = v || []; return a.length ? `${a.length} step${a.length > 1 ? 's' : ''} (${a.filter(x => x.status === 'done').length} done)` : 'no steps'; }
    if (k === 'notes') { const a = v || []; return a.length ? `${a.length} note${a.length > 1 ? 's' : ''}` + (a[a.length - 1]?.text ? ` · latest: “${a[a.length - 1].text}”` : '') : 'no notes'; }
    if (k === 'images') return `${v || 0} screenshot${v == 1 ? '' : 's'}`;
    return v === '' || v == null ? '(empty)' : String(v);
  }
  const SRC_CLS = s => /sheet/i.test(s) ? 'src-sheet' : /device|sync/i.test(s) ? 'src-device' : /restore|backup|history/i.test(s) ? 'src-restore' : 'src-me';
  const KIND = { create: ['plus', 'Created'], edit: ['edit', 'Changed'], delete: ['trash', 'Deleted'], sheet: ['table', 'Google Sheet'],
    kept: ['alert', 'Sheet value not used'], skip: ['alert', 'Sheet value skipped'], error: ['alert', 'Problem'], restore: ['undo', 'Restored'] };

  function row(e) {
    const [icon, word] = KIND[e.kind] || ['clock', e.kind];
    const task = e.no != null ? `<b>#${e.no}</b> ${esc(e.title || '')}` : '';
    let what = '';
    if (e.kind === 'edit') what = `<span class="h-field">${LABEL[e.field] || e.field}</span> <span class="h-from">${esc(show(e.field, e.from))}</span> <span class="h-arrow">→</span> <span class="h-to">${esc(show(e.field, e.to))}</span>`;
    else if (e.note) what = esc(e.note);
    let act = '';
    if (e.kind === 'delete' && e.snap) act = `<button class="soft-btn small" data-h-restore="${e.id}">${ic('undo')}Restore</button>`;
    else if (e.kind === 'edit' && e.field !== 'images') act = `<button class="soft-btn small ghost" data-h-undo="${e.id}" title="Put the old value back">${ic('undo')}Put back old</button>`;
    else if ((e.kind === 'kept' || e.kind === 'skip') && e.value != null) act = `<button class="soft-btn small ghost" data-h-copy="${e.id}" title="Copy the value typed in the Sheet">${ic('copy')}Copy value</button>`;
    return `<div class="h-row k-${e.kind}">
      <div class="h-ic">${ic(icon)}</div>
      <div class="h-main"><div class="h-top"><span class="h-kind">${word}</span>${task ? `<span class="h-task">${task}</span>` : ''}</div>${what ? `<div class="h-what">${what}</div>` : ''}</div>
      <div class="h-side"><span class="h-src ${SRC_CLS(e.src)}">${esc(e.src)}</span><span class="h-time" title="${fmt(e.at)}">${new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>${act}</div>
    </div>`;
  }

  /* ---------------- the History window ---------------- */
  let shown = 200;
  function filtered() {
    const f = $('#histKind').value, q = $('#histQ').value.trim().toLowerCase();
    return (list || []).filter(e => {
      if (f === 'delete' && e.kind !== 'delete') return false;
      if (f === 'edit' && e.kind !== 'edit') return false;
      if (f === 'create' && e.kind !== 'create') return false;
      if (f === 'sheet' && !/sheet/i.test(e.src) && e.kind !== 'sheet') return false;
      if (f === 'device' && !/device/i.test(e.src)) return false;
      if (f === 'problem' && !['kept', 'skip', 'error'].includes(e.kind)) return false;
      if (q && !`#${e.no} ${e.title} ${e.note || ''} ${LABEL[e.field] || ''} ${show(e.field, e.from)} ${show(e.field, e.to)} ${e.src}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }
  function paint() {
    const el = $('#histList'); if (!el || !list) return;
    const all = filtered(), part = all.slice(0, shown);
    let day = '', html = '';
    for (const e of part) {
      const d = new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      if (d !== day) { day = d; html += `<div class="h-day">${d}</div>`; }
      html += row(e);
    }
    el.innerHTML = html || `<div class="h-empty">${list.length ? 'Nothing matches.' : 'No history yet — every change from now on is recorded here.'}</div>`;
    if (all.length > shown) el.insertAdjacentHTML('beforeend', `<button class="soft-btn h-more" id="histMore">Show ${Math.min(200, all.length - shown)} more (${all.length - shown} older)</button>`);
    $('#histCount').textContent = `${all.length} record${all.length === 1 ? '' : 's'}${all.length !== list.length ? ` of ${list.length}` : ''}`;
  }
  async function open() {
    ensureUI();
    $('#histModal').hidden = false;
    $('#histList').innerHTML = '<div class="h-empty">Loading…</div>';
    list = ((await DB.all('activity').catch(() => [])) || []).sort((a, b) => b.at - a.at || (b.seq || 0) - (a.seq || 0));
    shown = 200; paint();
  }

  function restore(e) {
    if (e.mom) return MoM.restore(e);
    if (tasks.some(t => t.id === e.taskId)) { toast(`#${e.no} is already back in your list`); return; }
    const t = copy(e.snap);
    t._sha = null; Sync.unmarkDeleted?.(t.id);
    if (tasks.some(x => x.no === t.no)) t.no = nextNo();
    log(t, 'Restored from History');
    tasks.push(t);
    H.ctx = 'Restored from History'; save(t); H.ctx = null;
    render(); toast(`↩ Task #${t.no} restored`);
  }
  function undo(e) {
    const t = tasks.find(x => x.id === e.taskId);
    if (!t) { toast('That task was deleted — restore it first (filter: Deleted)'); return; }
    const cur = valueOf(t, e.field);
    if (JSON.stringify(cur) === JSON.stringify(e.from)) { toast('It already has that value'); return; }
    if (!confirm(`Put back the old ${LABEL[e.field]} of #${t.no}?\n\nNow: ${show(e.field, cur)}\nOld: ${show(e.field, e.from)}`)) return;
    if (e.field === 'status') setStatus(t, e.from || 'pending'); else t[e.field] = copy(e.from);
    log(t, `${LABEL[e.field]} put back from History`);
    H.ctx = 'Restored from History'; save(t); H.ctx = null;
    render(); toast(`↩ ${LABEL[e.field]} of #${t.no} put back`);
  }
  function exportCsv() {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['When', 'What', 'Source', 'Task No.', 'Task', 'Field', 'Old value', 'New value', 'Note']]
      .concat((list || []).map(e => [fmt(e.at), (KIND[e.kind] || [, e.kind])[1], e.src, e.no ?? '', e.title || '', LABEL[e.field] || '',
        e.kind === 'edit' ? show(e.field, e.from) : '', e.kind === 'edit' ? show(e.field, e.to) : '', e.note || '']));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = `task-desk-history-${todayStr()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function ensureUI() {
    if ($('#histModal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal" id="histModal" hidden>
        <div class="modal-box hist-box">
          <div class="sheet-handle"></div>
          <div class="modal-head"><b>${ic('clock')} History</b><span class="muted small-note">&nbsp;· only you can see this</span><div class="spacer"></div>
            <button class="soft-btn small" id="histCsv" title="Download the whole history (opens in Excel)">${ic('download')}<span class="hide-sm">CSV</span></button>
            <button class="icon-btn" data-close>${ic('x')}</button></div>
          <p class="muted small-note" style="margin:0 0 10px">Every change, delete and sync is recorded here — from Task Desk, your Google Sheet and your other devices. Deleted tasks can be restored and old values put back.</p>
          <div class="hist-tools">
            <div class="search"><i data-ic="search">${ic('search')}</i><input id="histQ" placeholder="Search history — task, value, person…" autocomplete="off"></div>
            <select id="histKind">
              <option value="">Everything</option><option value="edit">Changes</option><option value="create">Created</option>
              <option value="delete">Deleted</option><option value="sheet">Google Sheet</option><option value="device">Other devices</option>
              <option value="problem">Skipped / not used</option>
            </select>
            <span class="muted small-note" id="histCount"></span>
          </div>
          <div class="hist-list" id="histList"></div>
        </div>
      </div>`);
    const m = $('#histModal');
    m.addEventListener('click', e => {
      if (e.target === m || e.target.closest('[data-close]')) { m.hidden = true; return; }
      const r = e.target.closest('[data-h-restore]'), u = e.target.closest('[data-h-undo]'), c = e.target.closest('[data-h-copy]');
      const find = id => list.find(x => x.id === id);
      if (r) restore(find(r.dataset.hRestore));
      else if (u) undo(find(u.dataset.hUndo));
      else if (c) copyOut(String(find(c.dataset.hCopy).value), '📋 Copied');
      else if (e.target.id === 'histMore') { shown += 200; paint(); }
    });
    $('#histQ').addEventListener('input', () => { shown = 200; paint(); });
    $('#histKind').addEventListener('change', () => { shown = 200; paint(); });
    $('#histCsv').onclick = exportCsv;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !m.hidden) { m.hidden = true; e.stopPropagation(); } }, true);
  }

  return Object.assign(H, { baseline, check, add, open });
})();
