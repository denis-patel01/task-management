/* My Task Desk — all data lives in this browser (IndexedDB). No server needed. */
'use strict';

const PRIO_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const PRIO_LABEL = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
const STATUS_LABEL = { pending: 'Pending', progress: 'In Progress', done: 'Completed' };
const STALE_DAYS = 3; // open tasks older than this get a warning

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------------- storage (IndexedDB) ---------------- */
const DB = (() => {
  let db;
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('task-desk', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('tasks', { keyPath: 'id' });
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
  const tx = (mode, fn) => new Promise((res, rej) => {
    const t = db.transaction('tasks', mode);
    const out = fn(t.objectStore('tasks'));
    t.oncomplete = () => res(out && out.result);
    t.onerror = () => rej(t.error);
  });
  return {
    open,
    all: () => tx('readonly', s => s.getAll()),
    put: task => tx('readwrite', s => s.put(task)),
    del: id => tx('readwrite', s => s.delete(id)),
  };
})();

let tasks = [];
const state = { status: 'open', prio: '', sort: 'prio', q: '', view: 'list' };
let draft = { prio: 'medium', images: [] };
let openId = null;

const now = () => Date.now();
const uid = () => now().toString(36) + Math.random().toString(36).slice(2, 7);
const nextNo = () => tasks.reduce((m, t) => Math.max(m, t.no || 0), 0) + 1;

function save(task) {
  task.updatedAt = now();
  DB.put(task).catch(err => toast('Could not save: ' + err.message));
}
function log(task, text) { (task.log ||= []).push({ at: now(), text }); }

/* ---------------- helpers ---------------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmt(ts) {
  return new Date(ts).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function ago(ts) {
  const m = Math.round((now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' h ago';
  const d = Math.round(h / 24);
  return d + (d === 1 ? ' day ago' : ' days ago');
}
function todayStr() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
function isOverdue(t) { return t.due && t.status !== 'done' && t.due < todayStr(); }
function isStale(t) { return t.status !== 'done' && now() - t.createdAt > STALE_DAYS * 864e5; }

function toast(msg, action, fn) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action)}</button>` : '');
  el.hidden = false;
  if (action) $('button', el).onclick = () => { fn(); el.hidden = true; };
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), action ? 6000 : 2500);
}

/* shrink big screenshots so the browser storage does not fill up */
function fileToDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}
async function compress(file) {
  const src = await fileToDataURL(file);
  if (file.size < 300 * 1024) return src; // small enough, keep exact
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const MAX = 2000;
  const scale = Math.min(1, MAX / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const out = c.toDataURL('image/webp', 0.88);
  return out.startsWith('data:image/webp') && out.length < src.length ? out : src;
}
async function filesToImages(files) {
  const imgs = [];
  for (const f of files) if (f.type.startsWith('image/')) imgs.push(await compress(f));
  return imgs;
}
function imagesFromClipboard(e) {
  return [...(e.clipboardData?.items || [])].filter(i => i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
}

/* ---------------- quick add ---------------- */
function renderDraftThumbs() {
  $('#qThumbs').innerHTML = draft.images.map((src, i) =>
    `<div class="thumb" data-i="${i}"><img src="${src}" alt=""><button class="x" data-rm="${i}" title="Remove">✕</button></div>`).join('');
}
function setDraftPrio(p) {
  draft.prio = p;
  $$('#qPrio button').forEach(b => b.classList.toggle('sel', b.dataset.p === p));
}
async function addDraftImages(files) {
  const imgs = await filesToImages(files);
  if (!imgs.length) return;
  draft.images.push(...imgs);
  renderDraftThumbs();
  $('#qText').focus();
  toast(`📷 ${imgs.length} screenshot${imgs.length > 1 ? 's' : ''} attached`);
}
function addTask() {
  const text = $('#qText').value.trim();
  if (!text && !draft.images.length) { $('#qText').focus(); toast('Type something or paste a screenshot first'); return; }
  const t = {
    id: uid(), no: nextNo(),
    text: text || '(screenshot only — see image)',
    who: $('#qWho').value.trim(),
    prio: draft.prio, status: 'pending',
    due: $('#qDue').value || '',
    images: draft.images, notes: [], log: [],
    createdAt: now(),
  };
  log(t, `Created · ${PRIO_LABEL[t.prio]} priority` + (t.who ? ` · asked by ${t.who}` : ''));
  tasks.push(t); save(t);
  $('#qText').value = ''; $('#qWho').value = ''; $('#qDue').value = '';
  draft = { prio: 'medium', images: [] };
  setDraftPrio('medium'); renderDraftThumbs();
  if (state.status === 'done') setStatusTab('open');
  render();
  toast(`✅ Task #${t.no} added`);
  $('#qText').focus();
}

/* ---------------- actions ---------------- */
function setStatus(t, s) {
  if (t.status === s) return;
  const prev = t.status;
  t.status = s;
  if (s === 'progress' && !t.startedAt) t.startedAt = now();
  if (s === 'done') t.completedAt = now();
  if (s !== 'done') delete t.completedAt;
  log(t, `Status: ${STATUS_LABEL[prev]} → ${STATUS_LABEL[s]}`);
  save(t);
}
function removeTask(t) {
  tasks = tasks.filter(x => x.id !== t.id);
  DB.del(t.id); render();
  toast(`🗑 Task #${t.no} deleted`, 'Undo', () => { tasks.push(t); DB.put(t); render(); });
}
async function copyText(t) {
  const txt = `#${t.no} [${PRIO_LABEL[t.prio]}] [${STATUS_LABEL[t.status]}]${t.who ? ' – ' + t.who : ''}\n${t.text}`;
  await navigator.clipboard.writeText(txt);
  toast('📋 Copied');
}
async function copyImage(src) {
  try {
    const blob = await (await fetch(src)).blob();
    let png = blob;
    if (blob.type !== 'image/png') { // clipboard only accepts PNG
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      png = await new Promise(r => c.toBlob(r, 'image/png'));
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toast('📋 Image copied — paste it in chat/email');
  } catch (e) { toast('Copy failed: ' + e.message); }
}

/* ---------------- rendering ---------------- */
function filtered() {
  const q = state.q.toLowerCase();
  let list = tasks.filter(t => {
    if (state.view === 'list') {
      if (state.status === 'open' && t.status === 'done') return false;
      if (!['open', 'all'].includes(state.status) && t.status !== state.status) return false;
    }
    if (state.prio && t.prio !== state.prio) return false;
    if (q && !(`#${t.no} ${t.text} ${t.who} ${(t.notes || []).map(n => n.text).join(' ')}`.toLowerCase().includes(q))) return false;
    return true;
  });
  const by = {
    prio: (a, b) => (a.status === 'done') - (b.status === 'done') || PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || (a.status === 'progress' ? -1 : 0) - (b.status === 'progress' ? -1 : 0) || a.createdAt - b.createdAt,
    old: (a, b) => a.createdAt - b.createdAt,
    new: (a, b) => b.createdAt - a.createdAt,
    due: (a, b) => (a.due || '9999') .localeCompare(b.due || '9999') || PRIO_RANK[a.prio] - PRIO_RANK[b.prio],
  }[state.sort];
  if (state.status === 'done' && state.sort === 'prio') return list.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  return list.sort(by);
}

function cardHTML(t) {
  const meta = [
    `<b>#${t.no}</b>`,
    `<span class="pill p-${t.prio}">${PRIO_LABEL[t.prio]}</span>`,
    `<span class="pill s-${t.status}">${STATUS_LABEL[t.status]}</span>`,
    t.who ? `<span class="who">👤 ${esc(t.who)}</span>` : '',
    `<span title="${fmt(t.createdAt)}">🕒 ${t.status === 'done' && t.completedAt ? 'done ' + ago(t.completedAt) : ago(t.createdAt)}</span>`,
    t.due ? `<span class="${isOverdue(t) ? 'warn' : ''}">📅 ${isOverdue(t) ? 'Overdue · ' : 'Due '}${esc(t.due)}</span>` : '',
    isStale(t) ? `<span class="warn" title="Open for more than ${STALE_DAYS} days">⏳ waiting ${Math.floor((now() - t.createdAt) / 864e5)}d</span>` : '',
    t.notes?.length ? `<span>💬 ${t.notes.length}</span>` : '',
  ].filter(Boolean).join(' ');
  const thumbs = (t.images || []).slice(0, 4).map((src, i) => `<div class="thumb" data-img="${i}"><img src="${src}" alt="" loading="lazy"></div>`).join('')
    + ((t.images || []).length > 4 ? `<span class="muted">+${t.images.length - 4} more</span>` : '');
  const acts = t.status === 'pending'
    ? `<button class="ghost btn-start" data-act="progress">▶ Start</button><button class="ghost btn-done" data-act="done">✔ Done</button>`
    : t.status === 'progress'
      ? `<button class="ghost btn-done" data-act="done">✔ Done</button><button class="ghost" data-act="pending">⏸ Pause</button>`
      : `<button class="ghost" data-act="pending">↺ Reopen</button>`;
  return `<div class="card p-${t.prio} s-${t.status}" data-id="${t.id}" draggable="true">
    <div class="body"><div class="meta">${meta}</div><div class="text">${esc(t.text)}</div><div class="thumbs">${thumbs}</div></div>
    <div class="acts">${acts}<button class="ghost" data-act="copy" title="Copy text">📋</button></div></div>`;
}

function renderStats() {
  const open = tasks.filter(t => t.status !== 'done');
  const urgent = open.filter(t => t.prio === 'urgent').length;
  const pending = tasks.filter(t => t.status === 'pending').length;
  const prog = tasks.filter(t => t.status === 'progress').length;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const doneToday = tasks.filter(t => t.status === 'done' && t.completedAt >= start).length;
  $('#stats').innerHTML = `
    <button class="stat urgent ${urgent ? '' : 'zero'}" data-go="urgent"><b>${urgent}</b>Urgent open</button>
    <button class="stat pending" data-go="pending"><b>${pending}</b>Pending</button>
    <button class="stat progress" data-go="progress"><b>${prog}</b>In progress</button>
    <button class="stat done" data-go="done"><b>${doneToday}</b>Done today</button>`;
  document.title = (urgent ? `(${urgent} urgent) ` : '') + 'My Task Desk';
  const names = [...new Set(tasks.map(t => t.who).filter(Boolean))].sort();
  $('#whoList').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
}

function render() {
  renderStats();
  const list = filtered();
  if (state.view === 'list') {
    $('#list').innerHTML = list.length ? list.map(cardHTML).join('')
      : `<div class="empty">${tasks.length ? 'Nothing here 🎉' : 'No tasks yet. Type above or just press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste a screenshot.'}</div>`;
  } else {
    $$('#board .col').forEach(col => {
      const items = list.filter(t => t.status === col.dataset.s);
      $('.col-body', col).innerHTML = items.map(cardHTML).join('');
      $('h3 span', col).textContent = items.length;
    });
  }
  if (openId) renderModal();
}

/* ---------------- modal ---------------- */
function openModal(id) { openId = id; $('#modal').hidden = false; renderModal(true); }
function closeModal() { openId = null; $('#modal').hidden = true; render(); }
function current() { return tasks.find(t => t.id === openId); }
function renderModal(full) {
  const t = current(); if (!t) return closeModal();
  $('#mId').innerHTML = `Task <b>#${t.no}</b> · created ${fmt(t.createdAt)}`;
  if (full) {
    $('#mText').value = t.text; $('#mStatus').value = t.status; $('#mPrio').value = t.prio;
    $('#mWho').value = t.who || ''; $('#mDue').value = t.due || '';
  }
  $('#mThumbs').innerHTML = (t.images || []).map((src, i) =>
    `<div class="thumb" data-img="${i}"><img src="${src}" alt=""><button class="x" data-rm="${i}" title="Remove">✕</button></div>`).join('')
    || '<span class="muted">No screenshots</span>';
  $('#mNotes').innerHTML = (t.notes || []).slice().reverse().map(n => `<div class="note"><span class="muted">${fmt(n.at)}</span>${esc(n.text)}</div>`).join('');
  $('#mLog').innerHTML = (t.log || []).slice().reverse().map(l => `<div>${fmt(l.at)} — ${esc(l.text)}</div>`).join('');
}
function modalField(key, val, label) {
  const t = current(); if (!t || t[key] === val) return;
  const old = t[key];
  t[key] = val;
  if (label) log(t, `${label}: ${old || '—'} → ${val || '—'}`);
  save(t); render();
}

/* ---------------- lightbox ---------------- */
function showImage(src) {
  $('#lbImg').src = src; $('#lbDownload').href = src;
  $('#lbDownload').download = 'screenshot.' + (src.match(/^data:image\/(\w+)/)?.[1] || 'png');
  $('#lightbox').hidden = false;
}

/* ---------------- backup ---------------- */
function exportData() {
  const blob = new Blob([JSON.stringify({ app: 'task-desk', exportedAt: now(), tasks })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `task-desk-backup-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  localStorage.setItem('lastBackup', now());
  checkBackup();
  toast('⬇ Backup downloaded');
}
async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.tasks;
    if (!Array.isArray(list)) throw new Error('Not a backup file');
    let added = 0, updated = 0;
    for (const t of list) {
      if (!t.id || !t.text) continue;
      const i = tasks.findIndex(x => x.id === t.id);
      if (i < 0) { tasks.push(t); added++; }
      else if ((t.updatedAt || 0) > (tasks[i].updatedAt || 0)) { tasks[i] = t; updated++; } else continue;
      await DB.put(t);
    }
    render();
    toast(`⬆ Restored: ${added} new, ${updated} updated`);
  } catch (e) { toast('Restore failed: ' + e.message); }
}
function checkBackup() {
  const last = +localStorage.getItem('lastBackup') || 0;
  const days = Math.floor((now() - last) / 864e5);
  const el = $('#backupWarn');
  if (tasks.length >= 5 && days >= 7) {
    el.innerHTML = `💾 ${last ? `Last backup was ${days} days ago.` : 'You have never taken a backup.'} Your tasks live only in this browser. <button class="ghost small" id="bwNow">Backup now</button>`;
    el.hidden = false;
    $('#bwNow').onclick = exportData;
  } else el.hidden = true;
}

/* ---------------- events ---------------- */
function setStatusTab(s) {
  state.status = s;
  $$('#statusTabs button').forEach(b => b.classList.toggle('sel', b.dataset.s === s));
}
function bind() {
  // quick add
  const q = $('#qText');
  q.addEventListener('focus', () => $('#quick').classList.add('focus'));
  q.addEventListener('blur', () => $('#quick').classList.remove('focus'));
  q.addEventListener('input', () => { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 300) + 'px'; });
  $('#qPrio').onclick = e => { const b = e.target.closest('button'); if (b) setDraftPrio(b.dataset.p); };
  $('#qAdd').onclick = addTask;
  $('#qAttach').onclick = () => $('#qFile').click();
  $('#qFile').onchange = e => { addDraftImages([...e.target.files]); e.target.value = ''; };
  $('#qThumbs').onclick = e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { draft.images.splice(+rm.dataset.rm, 1); renderDraftThumbs(); return; }
    const th = e.target.closest('.thumb'); if (th) showImage(draft.images[+th.dataset.i]);
  };
  $('#quick').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addTask(); }
  });

  // drag & drop images onto the quick box
  const qb = $('#quick');
  ['dragenter', 'dragover'].forEach(ev => qb.addEventListener(ev, e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); qb.classList.add('drag'); } }));
  ['dragleave', 'drop'].forEach(ev => qb.addEventListener(ev, () => qb.classList.remove('drag')));
  qb.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); addDraftImages([...e.dataTransfer.files]); } });

  // global paste: screenshots go to the open task (modal) or the new-task box
  document.addEventListener('paste', async e => {
    const files = imagesFromClipboard(e);
    if (!files.length) return;
    e.preventDefault();
    if (!$('#lightbox').hidden) return;
    if (openId) {
      const t = current(); const imgs = await filesToImages(files);
      (t.images ||= []).push(...imgs); log(t, `Added ${imgs.length} screenshot(s)`); save(t); renderModal();
      toast('📷 Screenshot added to task');
    } else addDraftImages(files);
  });

  // keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!$('#lightbox').hidden) return ($('#lightbox').hidden = true);
      if (!$('#help').hidden) return ($('#help').hidden = true);
      if (openId) return closeModal();
    }
    if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault(); setDraftPrio(['urgent', 'high', 'medium', 'low'][+e.key - 1]); return;
    }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (typing || e.ctrlKey || e.metaKey || e.altKey || openId) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); q.focus(); }
    if (e.key === '/') { e.preventDefault(); $('#fSearch').focus(); }
    if (e.key === '?') $('#help').hidden = false;
  });

  // toolbar
  $('#statusTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; setStatusTab(b.dataset.s); render(); };
  $('#fPrio').onchange = e => { state.prio = e.target.value; render(); };
  $('#fSort').onchange = e => { state.sort = e.target.value; render(); };
  $('#fSearch').oninput = e => { state.q = e.target.value; render(); };
  $('.view-toggle').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state.view = b.dataset.v;
    $$('.view-toggle button').forEach(x => x.classList.toggle('sel', x === b));
    $('#list').hidden = state.view !== 'list'; $('#board').hidden = state.view !== 'board';
    $('#statusTabs').style.visibility = state.view === 'list' ? '' : 'hidden';
    localStorage.setItem('view', state.view);
    render();
  };
  $('#stats').onclick = e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    const go = b.dataset.go;
    if (go === 'urgent') { setStatusTab('open'); state.prio = 'urgent'; $('#fPrio').value = 'urgent'; }
    else { setStatusTab(go); state.prio = ''; $('#fPrio').value = ''; }
    if (state.view !== 'list') $('.view-toggle [data-v=list]').click(); else render();
  };

  // cards (list + board share the same handler)
  const onCard = e => {
    const card = e.target.closest('.card'); if (!card) return;
    const t = tasks.find(x => x.id === card.dataset.id); if (!t) return;
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      if (act.dataset.act === 'copy') return copyText(t);
      setStatus(t, act.dataset.act); render();
      if (act.dataset.act === 'done') toast(`🎉 #${t.no} completed`, 'Undo', () => { setStatus(t, 'progress'); render(); });
      return;
    }
    const th = e.target.closest('[data-img]');
    if (th) { e.stopPropagation(); return showImage(t.images[+th.dataset.img]); }
    openModal(t.id);
  };
  $('#list').onclick = onCard; $('#board').onclick = onCard;

  // board drag & drop
  let dragId = null;
  $('#board').addEventListener('dragstart', e => { const c = e.target.closest('.card'); if (c) { dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; } });
  $$('#board .col').forEach(col => {
    col.addEventListener('dragover', e => { if (dragId) { e.preventDefault(); col.classList.add('over'); } });
    col.addEventListener('dragleave', () => col.classList.remove('over'));
    col.addEventListener('drop', e => {
      e.preventDefault(); col.classList.remove('over');
      const t = tasks.find(x => x.id === dragId); dragId = null;
      if (t) { setStatus(t, col.dataset.s); render(); }
    });
  });

  // modal
  $('#mClose').onclick = closeModal;
  $('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
  $('#mText').onchange = e => { const t = current(); const v = e.target.value.trim(); if (t && v && v !== t.text) { t.text = v; log(t, 'Description edited'); save(t); render(); } };
  $('#mStatus').onchange = e => { setStatus(current(), e.target.value); render(); };
  $('#mPrio').onchange = e => modalField('prio', e.target.value, 'Priority');
  $('#mWho').onchange = e => modalField('who', e.target.value.trim(), 'Asked by');
  $('#mDue').onchange = e => modalField('due', e.target.value, 'Due date');
  $('#mCopy').onclick = () => copyText(current());
  $('#mDelete').onclick = () => { const t = current(); if (confirm(`Delete task #${t.no}?`)) { openId = null; $('#modal').hidden = true; removeTask(t); } };
  $('#mAttach').onclick = () => $('#mFile').click();
  $('#mFile').onchange = async e => {
    const t = current(); const imgs = await filesToImages([...e.target.files]); e.target.value = '';
    if (!imgs.length) return;
    (t.images ||= []).push(...imgs); log(t, `Added ${imgs.length} screenshot(s)`); save(t); render();
  };
  $('#mThumbs').onclick = e => {
    const t = current();
    const rm = e.target.closest('[data-rm]');
    if (rm) { if (confirm('Remove this screenshot?')) { t.images.splice(+rm.dataset.rm, 1); log(t, 'Removed a screenshot'); save(t); render(); } return; }
    const th = e.target.closest('[data-img]'); if (th) showImage(t.images[+th.dataset.img]);
  };
  const addNote = () => {
    const v = $('#mNote').value.trim(); if (!v) return;
    const t = current(); (t.notes ||= []).push({ at: now(), text: v }); save(t);
    $('#mNote').value = ''; render();
  };
  $('#mNoteAdd').onclick = addNote;
  $('#mNote').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addNote(); } });

  // lightbox
  $('#lbClose').onclick = () => ($('#lightbox').hidden = true);
  $('#lightbox').onclick = e => { if (e.target.id === 'lightbox') $('#lightbox').hidden = true; };
  $('#lbCopy').onclick = () => copyImage($('#lbImg').src);

  // header
  $('#btnExport').onclick = exportData;
  $('#btnImport').onclick = () => $('#importFile').click();
  $('#importFile').onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; };
  $('#btnHelp').onclick = () => ($('#help').hidden = false);
  $('#help').addEventListener('click', e => { if (e.target.id === 'help' || e.target.closest('[data-close]')) $('#help').hidden = true; });

  // refresh "x min ago" labels every minute
  setInterval(() => { if (!openId) render(); }, 60000);
}

/* ---------------- start ---------------- */
(async function start() {
  try {
    await DB.open();
    tasks = (await DB.all()) || [];
    if (navigator.storage?.persist) navigator.storage.persist(); // ask browser not to auto-clear our data
  } catch (e) {
    toast('Storage not available: ' + e.message);
  }
  bind();
  if (localStorage.getItem('view') === 'board') $('.view-toggle [data-v=board]').click();
  render();
  checkBackup();
  $('#qText').focus();
})();
