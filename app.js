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
    const r = indexedDB.open('task-desk', 4);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('tasks')) d.createObjectStore('tasks', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('journal')) d.createObjectStore('journal', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('activity')) d.createObjectStore('activity', { keyPath: 'id' }); // History log
      if (!d.objectStoreNames.contains('mom')) d.createObjectStore('mom', { keyPath: 'id' });           // Meetings (MoM)
    };
    r.onsuccess = () => {
      db = r.result;
      db.onversionchange = () => { db.close(); location.reload(); }; // a newer version opened in another tab
      res();
    };
    r.onerror = () => rej(r.error);
    r.onblocked = () => {
      const el = $('#backupWarn');
      el.innerHTML = '⚠️ Task Desk was updated. Please <b>close other Task Desk tabs</b> (or refresh them) — this tab will load as soon as they are closed.';
      el.hidden = false;
    };
  });
  const tx = (store, mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && out.result);
    t.onerror = () => rej(t.error);
  });
  return {
    open,
    all: (store = 'tasks') => tx(store, 'readonly', s => s.getAll()),
    put: (item, store = 'tasks') => tx(store, 'readwrite', s => s.put(item)),
    del: (id, store = 'tasks') => tx(store, 'readwrite', s => s.delete(id)),
  };
})();

let tasks = [];
let journal = []; // one entry per day: { id: 'YYYY-MM-DD', learned, plan, notes }
const state = { page: 'tasks', status: 'open', prio: '', sort: 'prio', q: '', view: 'list', module: '', person: '', rearrange: false, group: true };
const me = () => window.VIEW_OWNER || localStorage.getItem('me') || 'Me';
let draft = { prio: 'medium', images: [], single: false, over: {} };
let openId = null;
let noteEdit = null; // index of the note being edited inline in the open task, or null

const now = () => Date.now();
const uid = () => now().toString(36) + Math.random().toString(36).slice(2, 7);
const nextNo = () => tasks.reduce((m, t) => Math.max(m, t.no || 0), 0) + 1;

/* when each field was last changed in Task Desk (task.ft) — lets "latest edit wins" against the Google Sheet */
const FT_KEYS = ['title', 'text', 'status', 'prio', 'module', 'who', 'assignee', 'due', 'plan'];
const ftSeen = new WeakMap();
const ftVals = t => FT_KEYS.map(k => t[k] || '');
function ftNote(t) { if (!ftSeen.has(t)) ftSeen.set(t, ftVals(t)); }
function ftStamp(t) {
  const before = ftSeen.get(t), cur = ftVals(t);
  if (before) FT_KEYS.forEach((k, i) => { if (before[i] !== cur[i]) (t.ft ||= {})[k] = now(); });
  ftSeen.set(t, cur);
}

function save(task) {
  if (window.VIEW_ONLY) return GSheet.blocked();
  ftStamp(task);
  task.updatedAt = now();
  History.check();                 // write the change into History
  DB.put(task).catch(err => toast('Could not save: ' + err.message));
  Sync.schedule();
  GSheet.changed();
}
function log(task, text, k) { (task.log ||= []).push(k ? { at: now(), text, k } : { at: now(), text }); }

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
function dstr(d = new Date()) { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); }
function todayStr() { return dstr(); }
function addDays(str, n) { const d = new Date(str + 'T12:00:00'); d.setDate(d.getDate() + n); return dstr(d); }
function dayStart(str) { return new Date(str + 'T00:00:00').getTime(); }
function niceDate(str) { const t = todayStr(); if (str === t) return 'Today'; if (str === addDays(t, 1)) return 'Tomorrow'; if (str === addDays(t, -1)) return 'Yesterday';
  return new Date(str + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); }
const isMyDay = t => !t.dropped && t.plan && t.plan <= todayStr() && (t.status !== 'done' || (t.completedAt || 0) >= dayStart(todayStr()));
// My Plan: which section an open task sits in, worked out from its planned date. So "Tomorrow" becomes
// "Today" by itself the next morning, and anything unfinished stays in Today until it is done.
const PLAN_GROUPS = [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['later', 'Next few days']];
const PLAN_LATER = 3;   // "Next few days" = this many days from today
const planBucket = t => (!t.plan || t.status === 'done' || t.dropped ? '' : t.plan <= todayStr() ? 'today' : t.plan === addDays(todayStr(), 1) ? 'tomorrow' : 'later');
const planDate = b => (b === 'today' ? todayStr() : b === 'tomorrow' ? addDays(todayStr(), 1) : b === 'later' ? addDays(todayStr(), PLAN_LATER) : '');
const stepsOf = t => t.steps || [];
const peopleOf = t => [...new Set([t.assignee || me(), ...stepsOf(t).map(s => s.who || me())])];
function isOverdue(t) { return t.due && t.status !== 'done' && !t.dropped && t.due < todayStr(); }
function isStale(t) { return t.status !== 'done' && !t.dropped && now() - t.createdAt > STALE_DAYS * 864e5; }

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
  if (draft.bulk) renderBulk();
}
async function addDraftImages(files) {
  const imgs = await filesToImages(files);
  if (!imgs.length) return;
  draft.images.push(...imgs);
  renderDraftThumbs();
  $('#qText').focus();
  toast(`📷 ${imgs.length} screenshot${imgs.length > 1 ? 's' : ''} attached`);
}
/* bulk paste: a numbered / bulleted list becomes one task per item */
const BULLET = /^\s*(?:\(?\d{1,3}\s*[.):\-]|[-*•▪●◦]|\[\s?\])\s*/;
function parseBulk(text) {
  const items = [], pre = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (BULLET.test(raw)) items.push(raw.replace(BULLET, '').trim());
    else if (items.length) items[items.length - 1] += '\n' + line; // wrapped line → same task
    else pre.push(line);
  }
  if (items.length < 2) return null;
  const head = pre.join(' ');
  if (head && !/:$/.test(head)) items.unshift(head); // "Tasks:" style heading is dropped, real text kept
  return items.filter(Boolean);
}
const PRIO_ORDER = ['urgent', 'high', 'medium', 'low'];
function renderBulk() {
  const el = $('#qBulk');
  const parsed = parseBulk($('#qText').value);
  draft.bulk = parsed && !draft.single ? parsed : null;
  const n = draft.bulk?.length || 0;
  $('#qAdd').innerHTML = ic('plus') + (n ? `Add ${n} tasks` : 'Add task');
  if (!parsed) { el.hidden = true; draft.single = false; draft.over = {}; return; }
  el.hidden = false;
  if (draft.single) {
    el.innerHTML = `<div class="bulk-head">${ic('list')}<b>Saving as one task</b><span class="spacer"></span><button class="soft-btn small" data-bulk="split">Split into ${parsed.length} tasks</button></div>`;
    return;
  }
  el.innerHTML = `<div class="bulk-head">${ic('list')}<b>${n} tasks detected</b><span class="muted hide-sm">· click a priority to change it</span><span class="spacer"></span><button class="soft-btn small" data-bulk="one">Keep as one task</button></div>
    ${draft.images.length ? `<div class="muted" style="margin-top:4px">Screenshot(s) will be attached to task 1</div>` : ''}
    <ol class="bulk-list">${parsed.map((t, i) => {
      const p = draft.over[i] || draft.prio;
      return `<li><button class="chip prio p-${p}" data-bi="${i}" title="Click to change priority"><span class="dot"></span>${PRIO_LABEL[p]}</button><span class="bulk-text">${esc(t)}</span></li>`;
    }).join('')}</ol>`;
}
/** also refit when code sets .value (e.g. after Add task clears the box) */
function watchFit(el, fit) {
  const base = Object.getOwnPropertyDescriptor(el, 'value') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  Object.defineProperty(el, 'value', { configurable: true, get() { return base.get.call(this); }, set(v) { base.set.call(this, v); fit(this); } });
}
function resetDraft() {
  $('#qText').value = ''; $('#qTitle').value = ''; $('#qWho').value = ''; $('#qDue').value = ''; $('#qModule').value = '';
  $('#qText').style.height = '';
  draft = { prio: 'medium', images: [], single: false, over: {} };
  setDraftPrio('medium'); renderDraftThumbs(); renderBulk();
}
/** short name of a task: its title, or the first line of its description */
const taskLabel = t => (t.title || '').trim() || String(t.text || '').split('\n')[0];

function newTask(text, prio, images, i = 0) {
  const t = {
    id: uid(), no: nextNo(), text,
    who: $('#qWho').value.trim(), prio, status: 'pending',
    module: $('#qModule').value.trim(), assignee: defaultAssignee(), steps: [],
    due: $('#qDue').value || '', plan: '',   // new tasks wait in Open until you plan them
    images, notes: [], log: [],
    createdAt: now() + i, // keeps list order
  };
  log(t, `Created · ${PRIO_LABEL[t.prio]} priority` + (t.who ? ` · asked by ${t.who}` : '') + (t.module ? ` · ${t.module}` : ''), 'create');
  tasks.push(t); save(t);
  return t;
}
function addTask() {
  const text = $('#qText').value.trim(), title = $('#qTitle').value.replace(/\s+/g, ' ').trim();
  if (!text && !title && !draft.images.length) { $('#qTitle').focus(); toast('Type a title or description, or paste a screenshot first'); return; }
  let msg, made;
  if (draft.bulk) {
    made = draft.bulk.map((item, i) => newTask(item, draft.over[i] || draft.prio, i === 0 ? draft.images : [], i));
    msg = `✅ ${made.length} tasks added (#${made[0].no}–#${made[made.length - 1].no})`;
  } else {
    made = [newTask(text || (title ? '' : '(screenshot only — see image)'), draft.prio, draft.images)];
    if (title) { made[0].title = title; save(made[0]); }
    msg = `✅ Task #${made[0].no} added`;
  }
  // Brand-new tasks jump to the TOP of "My order", keeping the order they were added in.
  const otherMin = tasks.filter(t => !made.includes(t)).reduce((m, t) => Math.min(m, posOf(t)), Infinity);
  const topBase = Number.isFinite(otherMin) ? otherMin : 0;
  made.forEach((t, k) => { t.pos = topBase - 1024 * (made.length - k); save(t); });
  resetDraft();
  if (state.status === 'today') msg += ' to Open (not planned yet)';
  if (state.status === 'done') setStatusTab('open');
  render();
  toast(msg, 'Undo', () => {
    const ids = new Set(made.map(t => t.id));
    tasks = tasks.filter(t => !ids.has(t.id));
    made.forEach(t => { DB.del(t.id); Sync.markDeleted(t.id); });
    render();
  });
  $('#qTitle').focus();
}

/* ---------------- actions ---------------- */
function setStatus(t, s) {
  if (t.status === s) return;
  const prev = t.status;
  t.status = s;
  if (s === 'progress' && !t.startedAt) t.startedAt = now();
  if (s === 'done') t.completedAt = now();
  if (s !== 'done') delete t.completedAt;
  log(t, `Status: ${STATUS_LABEL[prev]} → ${STATUS_LABEL[s]}`, s === 'done' ? 'done' : s === 'progress' ? 'start' : 'reopen');
  save(t);
}

/* ---------------- steps (sub-tasks, each with its own developer) ---------------- */
function addSteps(t, text, who) {
  const items = (parseBulk(text) || [text.trim()]).filter(Boolean);
  if (!items.length) return 0;
  for (const it of items) (t.steps ||= []).push({ id: uid(), text: it, status: 'pending', who: who || '', createdAt: now() });
  log(t, items.length === 1 ? `Step added: ${items[0]}` + (who ? ` (${who})` : '') : `${items.length} steps added` + (who ? ` for ${who}` : ''), 'step-add');
  save(t);
  return items.length;
}
function setStepStatus(t, st, s) {
  if (st.status === s) return;
  st.status = s;
  if (s === 'progress' && !st.startedAt) st.startedAt = now();
  if (s === 'done') st.doneAt = now(); else delete st.doneAt;
  const by = st.who || me();
  log(t, `Step ${s === 'done' ? 'done' : s === 'progress' ? 'started' : 'reopened'}: ${st.text} · ${by}`, s === 'done' ? 'step-done' : s === 'progress' ? 'step-start' : 'step');
  if (s !== 'pending' && t.status === 'pending') setStatus(t, 'progress');
  save(t);
  const steps = stepsOf(t);
  if (s === 'done' && t.status !== 'done' && steps.every(x => x.status === 'done'))
    toast(`All ${steps.length} steps of #${t.no} are done`, 'Complete task', () => { setStatus(t, 'done'); render(); });
}
/** a task with no title, no description, no screenshots and no steps is empty — it gets deleted (kept in History) */
const isBlankTask = t => !String(t.title || '').trim() && !String(t.text || '').trim() && !(t.images || []).length && !(t.steps || []).length;

function removeTask(t) {
  if (window.VIEW_ONLY) return GSheet.blocked();
  tasks = tasks.filter(x => x.id !== t.id);
  DB.del(t.id); Sync.markDeleted(t.id); GSheet.changed(); render();
  toast(`🗑 Task #${t.no} deleted`, 'Undo', () => {
    Sync.unmarkDeleted(t.id);
    t._sha = null; // re-upload as if new, in case the delete already reached GitHub
    tasks.push(t); save(t); render();
  });
}
/* ---------------- select many tasks → delete / edit together ---------------- */
const pick = { on: false, ids: new Set(), last: null };
const pickable = () => state.page === 'tasks' && (state.view === 'list' || state.view === 'board');
const pickVisible = () => (pickable() ? filtered() : []);
const pickedTasks = () => tasks.filter(t => pick.ids.has(t.id));
/* ---------------- collapse a task to a single title row ---------------- */
// Which tasks are folded shut is remembered on this device (set of task ids).
const collapsed = new Set();
try { JSON.parse(localStorage.getItem('collapsedTasks') || '[]').forEach(id => collapsed.add(id)); } catch {}
const saveCollapsed = () => { try { localStorage.setItem('collapsedTasks', JSON.stringify([...collapsed])); } catch {} };
function toggleCollapse(id) {
  if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
  saveCollapsed(); render();
}
function foldAll(on) {   // collapse / expand every task currently on screen
  const vis = pickable() ? filtered() : tasks;
  vis.forEach(t => (on ? collapsed.add(t.id) : collapsed.delete(t.id)));
  saveCollapsed(); render();
}

/* ---- List view: group into Pending / In Progress / Completed sections (like the board) ---- */
const STATUS_GROUPS = [['pending', 'Pending'], ['progress', 'In Progress'], ['done', 'Completed']];
// which section headers are folded shut (whole group hidden); remembered between visits
const groupShut = new Set();
try { JSON.parse(localStorage.getItem('groupShut') || '[]').forEach(s => groupShut.add(s)); } catch {}
const saveGroupShut = () => { try { localStorage.setItem('groupShut', JSON.stringify([...groupShut])); } catch {} };
// group only in the plain List view, and not while dragging to reorder (drag needs the flat list)
const listGrouped = () => state.group && state.view === 'list' && !state.rearrange;
function toggleGroupShut(s) { if (groupShut.has(s)) groupShut.delete(s); else groupShut.add(s); saveGroupShut(); render(); }
function setGroup(on) {
  state.group = on;
  try { localStorage.setItem('group', on ? '1' : '0'); } catch {}
  $('#btnGroup')?.classList.toggle('sel', on);
  render();
}
function groupedListHTML(list, sr = 0) {
    // running serial continues down the whole list, across the status sections
  return STATUS_GROUPS
    .map(([s, label]) => [s, label, list.filter(t => t.status === s)])
    .filter(([, , items]) => items.length)
    .map(([s, label, items]) => {
      const shut = groupShut.has(s);
      return `<div class="lgroup${shut ? ' shut' : ''}" data-group="${s}">
        <button type="button" class="lg-head s-${s}" data-gfold="${s}" aria-expanded="${!shut}" title="Hide or show this group">
          <span class="lg-caret">${ic('chevron')}</span><span class="dot"></span>
          <span class="lg-name">${label}</span><span class="lg-count">${items.length}</span>
        </button>
        <div class="lg-body">${items.map(t => cardHTML(t, ++sr)).join('')}</div>
      </div>`;
    }).join('');
}

// My Plan tab: Today / Tomorrow / Next few days. All three always show, so an empty one is easy to fill.
const planGrouped = () => state.status === 'today' && state.view === 'list';
const PLAN_EMPTY = { today: 'Nothing left for today.', tomorrow: 'Nothing planned for tomorrow.', later: 'Nothing planned for the next few days.' };
function planListHTML(list) {
  let sr = 0;
  return PLAN_GROUPS.map(([b, label]) => {
    const items = list.filter(t => planBucket(t) === b), key = 'plan-' + b, shut = groupShut.has(key);
    const sub = b === 'today' ? niceDay(todayStr()) : b === 'tomorrow' ? niceDay(planDate(b)) : 'moves up by itself as the day comes closer';
    return `<div class="lgroup plan-group${shut ? ' shut' : ''}" data-plan-group="${b}">
        <button type="button" class="lg-head pg-${b}" data-gfold="${key}" aria-expanded="${!shut}" title="Hide or show this section">
          <span class="lg-caret">${ic('chevron')}</span><span class="dot"></span>
          <span class="lg-name">${label}</span><span class="lg-sub">${sub}</span><span class="lg-count">${items.length}</span>
        </button>
        <div class="lg-body">${items.map(t => cardHTML(t, ++sr)).join('')
          || `<div class="plan-empty">${PLAN_EMPTY[b]}${window.VIEW_ONLY ? '' : ` <button type="button" class="linkish" data-goopen>Pick from Open tasks</button>`}</div>`}</div>
      </div>`;
  }).join('');
}
// Open tab: tasks already in My Plan sit in their own highlighted section at the very bottom,
// so the top of the list is only what you still have to decide about.
const planLast = () => state.status === 'open' && state.view === 'list';
function openListHTML(list) {
  const rest = list.filter(t => !planBucket(t)), plan = list.filter(planBucket);
  let sr = rest.length;
  const shut = groupShut.has('planned');
  return (listGrouped() ? groupedListHTML(rest) : rest.map((t, i) => cardHTML(t, i + 1)).join('')) + `<div class="lgroup planned-group${shut ? ' shut' : ''}">
        <button type="button" class="lg-head pg-today" data-gfold="planned" aria-expanded="${!shut}" title="Hide or show this section">
          <span class="lg-caret">${ic('chevron')}</span><span class="dot"></span>
          <span class="lg-name">Already in My Plan</span><span class="lg-sub">today, tomorrow and the next few days</span><span class="lg-count">${plan.length}</span>
        </button>
        <div class="lg-body">${plan.map(t => cardHTML(t, ++sr)).join('')}</div>
      </div>`;
}
const niceDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
function setPlan(t, b) {   // b: today / tomorrow / later, or '' = take it off the plan
  if (window.VIEW_ONLY) return GSheet.blocked();
  const old = t.plan || '', v = planDate(b);
  if (v === old) return;
  const put = (x, text) => { t.plan = x; log(t, text, 'edit'); save(t); render(); };
  put(v, v ? `Planned for: ${v}` : 'Removed from plan');
  toast(v ? `#${t.no} → ${PLAN_GROUPS.find(g => g[0] === b)[1]}` : `#${t.no} taken off your plan`, 'Undo', () => put(old, old ? `Planned for: ${old}` : 'Removed from plan'));
}

// Follow-up: set a task aside while you wait on someone (e.g. a stakeholder reply). It keeps
// its status but disappears from every tab except Follow-up, so it's not "done" yet still hidden.
function toggleFollow(t) {
  t.follow = !t.follow;
  if (!t.follow) delete t.follow;
  log(t, t.follow ? 'Set aside to Follow-up (waiting on someone)' : 'Brought back from Follow-up', 'edit');
  save(t); render();
  if (window.toast) toast(t.follow ? `#${t.no} moved to Follow-up` : `#${t.no} back in your lists`, 'Undo', () => toggleFollow(t));
}
// Not needed: a task that is no longer required. Not deleted and not "done" — it keeps its status, notes,
// steps and History, leaves every working tab for its own "Not needed" tab, and can be brought back any time.
function toggleDrop(t, reasonGiven) {
  if (window.VIEW_ONLY) return GSheet.blocked();
  if (!t.dropped) {
    const reason = reasonGiven ?? prompt(`#${t.no} is not needed any more?\n\nWhy (optional) — e.g. "Khushi Ma'am said it is no longer required".\nIt is kept, not deleted, and you can bring it back any time.`, '');
    if (reason === null) return;                                  // Cancel = keep it as it is
    const why = String(reason).trim();
    t.dropped = true; t.droppedAt = now();
    if (t.follow) delete t.follow;                                // not needed wins over "waiting on someone"
    log(t, `Marked Not needed${why ? ': ' + why : ''}`, 'drop');
    if (why) (t.notes ||= []).push({ at: now(), text: `Not needed: ${why}` });
    save(t); render();
    if (window.toast) toast(`#${t.no} moved to Not needed`, 'Undo', () => { delete t.dropped; delete t.droppedAt; log(t, 'Undo: needed again', 'undrop'); save(t); render(); });
  } else {
    delete t.dropped; delete t.droppedAt;
    log(t, 'Needed again — brought back from Not needed', 'undrop');
    save(t); render();
    if (window.toast) toast(`#${t.no} is back in your lists`);
  }
}
// true when at least one visible task is still open (so the button offers "Collapse all")
const anyExpanded = () => (pickable() ? filtered() : tasks).some(t => !collapsed.has(t.id));
function syncFoldAllBtn() {
  const b = $('#btnFoldAll'); if (!b) return;
  const open = anyExpanded();
  b.innerHTML = `${ic(open ? 'chevron' : 'right')}<span>${open ? 'Collapse all tasks' : 'Expand all tasks'}</span>`;
}
function setPickMode(on) {
  if (on && window.VIEW_ONLY) return GSheet.blocked();
  pick.on = on; pick.ids.clear(); pick.last = null;
  if (on && state.rearrange) setRearrange(false);   // the two modes don't mix
  document.body.classList.toggle('picking', on);
  $('#btnSelect').classList.toggle('sel', on);
  if (on && !pickable()) { if (state.page !== 'tasks') setPage('tasks'); if (!pickable()) return setView('list'); }
  render();
}
function setRearrange(on) {
  if (on && window.VIEW_ONLY) return GSheet.blocked();
  state.rearrange = on;
  if (on && pick.on) setPickMode(false);        // the two modes don't mix
  document.body.classList.toggle('rearranging', on);
  $('#btnRearrange')?.classList.toggle('sel', on);
  try { localStorage.setItem('rearrange', on ? '1' : ''); } catch {}
  if (on) toast('↕️ Rearrange on — drag cards to reorder. Turn it off to select & copy text.');
}
function togglePick(id, range) {
  const ids = pickVisible().map(t => t.id), a = ids.indexOf(pick.last), b = ids.indexOf(id);
  if (range && a >= 0 && b >= 0) { // Shift+click picks everything in between
    const add = !pick.ids.has(id);
    ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => (add ? pick.ids.add(x) : pick.ids.delete(x)));
  } else if (pick.ids.has(id)) pick.ids.delete(id); else pick.ids.add(id);
  pick.last = id; render();
}
function pickAll() {
  const vis = pickVisible();
  const all = vis.length && vis.every(t => pick.ids.has(t.id));
  vis.forEach(t => (all ? pick.ids.delete(t.id) : pick.ids.add(t.id)));
  render();
}
function renderPickBar() {
  const bar = $('#pickBar');
  if (!pick.on || !pickable()) { bar.hidden = true; return; }
  for (const id of pick.ids) if (!tasks.some(t => t.id === id)) pick.ids.delete(id);
  const vis = pickVisible(), n = pick.ids.size;
  const shown = vis.filter(t => pick.ids.has(t.id)).length;
  bar.hidden = false;
  $('#pkAll').checked = vis.length > 0 && shown === vis.length;
  $('#pkAll').indeterminate = shown > 0 && shown < vis.length;
  $('#pkAllLbl').textContent = `Select all (${vis.length})`;
  $('#pkCount').textContent = n ? `${n} selected` + (n > shown ? ` · ${n - shown} hidden by filter` : '') : 'Tap tasks to select';
  $$('#pickBar [data-need]').forEach(b => { b.disabled = !n; });
}
function removeMany(list) {
  if (!list.length) return;
  if (window.VIEW_ONLY) return GSheet.blocked();
  if (!confirm(`Delete ${list.length} task${list.length > 1 ? 's' : ''}? (You can press Undo right after.)`)) return;
  const gone = new Set(list.map(t => t.id));
  tasks = tasks.filter(t => !gone.has(t.id));
  list.forEach(t => { DB.del(t.id); Sync.markDeleted(t.id); });
  GSheet.changed();
  pick.ids.clear(); render();
  toast(`🗑 ${list.length} task${list.length > 1 ? 's' : ''} deleted`, 'Undo', () => {
    list.forEach(t => { Sync.unmarkDeleted(t.id); t._sha = null; tasks.push(t); save(t); });
    render();
  });
}
function doneMany(list) {
  const open = list.filter(t => t.status !== 'done');
  if (!open.length) return toast('All selected tasks are already completed');
  const prev = open.map(t => [t, t.status]);
  open.forEach(t => setStatus(t, 'done'));
  render();
  toast(`🎉 ${open.length} task${open.length > 1 ? 's' : ''} completed`, 'Undo', () => { prev.forEach(([t, s]) => setStatus(t, s)); render(); });
}
function openBulkEdit() {
  const n = pick.ids.size; if (!n) return;
  $('#bTitle').textContent = `Edit ${n} task${n > 1 ? 's' : ''}`;
  $$('#bulkModal select, #bulkModal input').forEach(el => { if (el.type === 'checkbox') el.checked = false; else el.value = ''; });
  $('#bDue').disabled = false;
  $('#bulkModal').hidden = false;
}
function applyBulkEdit() {
  const list = pickedTasks(); if (!list.length) return;
  const v = sel => $(sel).value.trim();
  const sets = [['prio', v('#bPrio')], ['module', v('#bModule')], ['who', v('#bWho')], ['assignee', v('#bAssignee')]].filter(([, x]) => x);
  if ($('#bDueClear').checked) sets.push(['due', '']); else if (v('#bDue')) sets.push(['due', v('#bDue')]);
  const plan = v('#bPlan');
  if (plan) sets.push(['plan', plan === 'clear' ? '' : planDate(plan)]);
  const status = v('#bStatus');
  if (!sets.length && !status) return toast('Choose at least one thing to change');
  const LBL = { prio: 'Priority', module: 'Module', who: 'Asked by', assignee: 'Assigned to', due: 'Due date', plan: 'Planned for' };
  const show = (k, x) => (k === 'prio' ? PRIO_LABEL[x] : x) || '—';
  let n = 0;
  for (const t of list) {
    let changed = false;
    for (const [k, x] of sets) if ((t[k] || '') !== x) { log(t, `${LBL[k]}: ${show(k, t[k])} → ${show(k, x)} (bulk edit)`); t[k] = x; changed = true; }
    if (status && t.status !== status) { setStatus(t, status); changed = true; } // setStatus also saves
    else if (changed) save(t);
    if (changed) n++;
  }
  $('#bulkModal').hidden = true;
  render();
  toast(n ? `✏️ ${n} task${n > 1 ? 's' : ''} updated` : 'Nothing to change — they already had these values');
}

async function copyText(t) {
  const txt = `#${t.no} [${PRIO_LABEL[t.prio]}] [${STATUS_LABEL[t.status]}]${t.who ? ' – ' + t.who : ''}\n${t.title ? t.title + '\n' : ''}${t.text}`;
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
    // Follow-up: a task you marked "follow" (waiting on someone) is hidden from the working tabs
    // (Open / My Plan / Urgent / Completed) but still appears in its own Follow-up tab AND in All.
    // Not needed: hidden from every tab except its own and All.
    if (state.status === 'dropped') { if (!t.dropped) return false; }
    else if (t.dropped && state.status !== 'all') return false;
    else if (state.status === 'follow') { if (!t.follow) return false; }
    else if (t.follow && state.status !== 'all') return false;
    // Stat tabs narrow BOTH list and board the same way, so the counts match. The only
    // difference: the plain "Open" tab hides done in the list, but the board keeps its
    // Completed column so finished work stays visible and draggable.
    if (state.status === 'today') {
      if (!planBucket(t)) return false;   // planned and still open; a finished task moves to Completed
    } else if (state.status === 'open') {
      if (state.view !== 'board' && t.status === 'done') return false;
    } else if (!['all', 'follow', 'dropped'].includes(state.status)) {   // "Completed", or a specific status
      if (t.status !== state.status) return false;
    }   // 'follow' and 'all' don't filter by status (follow tasks keep their own status)
    if (state.prio && t.prio !== state.prio) return false;
    if (state.module && (t.module || '') !== state.module) return false;
    if (state.person && !peopleOf(t).includes(state.person)) return false;
    if (q && !(`#${t.no} ${t.title || ''} ${t.text} ${t.who} ${t.module || ''} ${t.assignee || ''} ${stepsOf(t).map(x => x.text + ' ' + (x.who || '')).join(' ')} ${(t.notes || []).map(n => n.text).join(' ')}`.toLowerCase().includes(q))) return false;
    return true;
  });
  if (state.status === 'done' && state.sort === 'prio') return list.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const by = SORTS[state.sort] || SORTS.prio;
  if (state.status === 'today' || planLast()) {   // keep the plan sections together (after everything unplanned), each in the order you picked
    const rank = t => PLAN_GROUPS.findIndex(g => g[0] === planBucket(t));
    const busy = t => (planLast() && state.sort === 'prio' && t.status !== 'progress' ? 1 : 0);
    return list.sort((a, b) => rank(a) - rank(b) || busy(a) - busy(b) || by(a, b));
  }
  // "Smart" (prio) sort floats in-progress tasks to the top; but when you pick an explicit
  // order like Newest / Oldest / Due, honour it exactly — don't reshuffle by status.
  if (state.sort === 'prio') { const busy = t => (t.status === 'progress' ? 0 : 1); return list.sort((a, b) => busy(a) - busy(b) || by(a, b)); }
  return list.sort(by);
}
const posOf = t => (typeof t.pos === 'number' ? t.pos : t.createdAt); // "My order": where you dragged it
const SORTS = {
  manual: (a, b) => posOf(a) - posOf(b) || a.createdAt - b.createdAt,
  prio: (a, b) => (a.status === 'done') - (b.status === 'done') || PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || (a.status === 'progress' ? -1 : 0) - (b.status === 'progress' ? -1 : 0) || b.createdAt - a.createdAt,
  old: (a, b) => a.createdAt - b.createdAt,
  new: (a, b) => b.createdAt - a.createdAt,
  due: (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || PRIO_RANK[a.prio] - PRIO_RANK[b.prio],
};
/** switch to "My order", starting from the order you are looking at now (so nothing jumps) */
function useManualOrder() {
  if (state.sort === 'manual') return;
  [...tasks].sort(SORTS[state.sort] || SORTS.prio).forEach((t, i) => { if (t.pos !== i * 1024) { t.pos = i * 1024; save(t); } });
  setSort('manual');
  toast('↕️ Sort is now “My order” — your arrangement is saved');
}
/** whose tasks are shown (header “I am …” and the toolbar person filter); remembered on this device */
function setPerson(p) {
  state.person = p || '';
  const f = $('#fPerson'); if (f) f.value = state.person;
  try { localStorage.setItem(window.VIEW_ONLY ? 'iamView' : 'iam', state.person); } catch {}
}
/** a new task made while looking at a colleague's tasks goes to that colleague; otherwise it is mine */
const defaultAssignee = () => (state.person && state.person !== me() ? state.person : me());

function setSort(s) {
  state.sort = s; $('#fSort').value = s;
  try { localStorage.setItem('sort', s); } catch {}
}
/** drop task t between two neighbours (either may be missing) */
function placeBetween(t, prev, next) {
  const p = prev ? posOf(prev) : null, n = next ? posOf(next) : null;
  const pos = p !== null && n !== null ? (p + n) / 2 : p !== null ? p + 1024 : n !== null ? n - 1024 : posOf(t);
  if (pos !== t.pos) { t.pos = pos; save(t); }
}

/* ---------------- icons (inline SVG, lucide-style) ---------------- */
const ICONS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkSquare: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  play: '<polygon points="7 4 19 12 7 20 7 4"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  undo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  msg: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  cloudOk: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><path d="m9.5 14 2 2 3.5-3.5"/>',
  cloudOff: '<path d="m2 2 20 20"/><path d="M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2"/><path d="M21.53 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 9.5 5.06"/>',
  sync: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  board: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18M15 3v18"/>',
  trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3 0 1.1.5 2.2 1.5 3z"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>',
  checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  listChecks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  table: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M3 15h18"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  bulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6M10 22h4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  sparkle: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  trend: '<path d="M22 7 13.5 15.5 8.5 10.5 2 17"/><path d="M16 7h6v6"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  party: '<path d="M5.8 11.3 2 22l10.7-3.79"/><path d="M4 3h.01M22 8h.01M15 2h.01M22 20h.01"/><path d="m22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10"/><path d="m22 13-.82-.33c-.86-.34-1.82.2-1.98 1.11-.11.7-.72 1.22-1.43 1.22H17"/><path d="m11 2 .33.82c.34.86-.2 1.82-1.11 1.98-.7.1-1.22.72-1.22 1.43V7"/><path d="M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  move: '<path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
};
const ic = name => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
function paintIcons(root = document) { $$('i[data-ic]', root).forEach(el => { el.innerHTML = ic(el.dataset.ic); }); }
const STATUS_ICON = { pending: 'circle', progress: 'loader', done: 'checkCircle' };
function avatar(name) {
  const h = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return `<span class="avatar" style="--h:${h}">${esc(ini)}</span>`;
}
const seen = new Set(); // cards already shown once (so only new ones animate in)

function cardHTML(t, sr) {
  const fresh = !seen.has(t.id); seen.add(t.id);
  const days = Math.floor((now() - t.createdAt) / 864e5);
  const chips = [
    t.due ? `<span class="chip ${isOverdue(t) ? 'warn' : 'ghost'}">${ic('calendar')}${isOverdue(t) ? 'Overdue · ' : 'Due '}${esc(t.due)}</span>` : '',
    isStale(t) ? `<span class="chip warn" title="Open for more than ${STALE_DAYS} days">${ic('alert')}Waiting ${days}d</span>` : '',
    t.verify ? `<span class="chip verify" title="Work is built, but going live / online testing is still pending">${ic('rocket')}Deploy & test pending</span>` : '',
    t.follow ? `<span class="chip follow" title="Set aside in Follow-up — waiting on someone">${ic('bookmark')}Follow-up</span>` : '',
    t.dropped ? `<span class="chip dropped" title="Marked not needed ${t.droppedAt ? fmt(t.droppedAt) : ''} — kept, not deleted">${ic('ban')}Not needed</span>` : '',
    t.notes?.length ? `<span class="chip ghost">${ic('msg')}${t.notes.length}</span>` : '',
  ].join('');
  const module = t.module ? `<span class="chip mod">${ic('folder')}${esc(t.module)}</span>` : '';
  const plan = t.plan && t.status !== 'done' && !t.dropped ? `<span class="chip plan ${t.plan <= todayStr() ? 'now' : ''}" title="Planned to work on ${esc(t.plan)}">${ic('target')}${t.plan < todayStr() ? 'Carried over' : niceDate(t.plan)}</span>` : '';
  const steps = stepsOf(t), sDone = steps.filter(x => x.status === 'done').length;
  const progress = steps.length ? `<div class="card-steps" title="${sDone} of ${steps.length} steps done">
      <div class="progress"><span style="width:${Math.round(sDone / steps.length * 100)}%"></span></div>
      <span class="muted">${ic('listChecks')}${sDone}/${steps.length} steps</span></div>` : '';
  const devs = peopleOf(t);
  const lead = devs[0] || '';
  const extra = Math.max(0, devs.length - 1);
  const assignedRole = (steps.length || t.assignee) ? `<span class="prole prole-do" title="Working on this task: ${esc(devs.join(', '))}">
      <span class="prole-k">${ic('user')}<span>Assigned to</span></span>
      <span class="prole-v">${avatar(lead)}<span class="pname">${esc(lead)}</span>${extra ? `<span class="pmore" title="Also: ${esc(devs.slice(1).join(', '))}">+${extra}</span>` : ''}</span>
    </span>` : '';
  const askedRole = t.who ? `<span class="prole prole-ask" title="This person asked for the task">
      <span class="prole-k">${ic('inbox')}<span>Requested by</span></span>
      <span class="prole-v">${avatar(t.who)}<span class="pname">${esc(t.who)}</span></span>
    </span>` : '';
  const thumbs = (t.images || []).slice(0, 4).map((src, i) => `<div class="thumb" data-img="${i}"><img src="${src}" alt="" loading="lazy"></div>`).join('')
    + ((t.images || []).length > 4 ? `<span class="muted">+${t.images.length - 4} more</span>` : '');
  const notes = (t.notes || []).slice().reverse();
  const noteBlock = notes.length ? `<div class="card-notes" title="${notes.length} note${notes.length > 1 ? 's' : ''} on this task">
      <div class="card-notes-head">${ic('msg')}<b>${notes.length === 1 ? 'Note' : notes.length + ' notes & updates'}</b><span class="cnote-hint">· click a note to open it</span></div>
      ${notes.slice(0, 3).map(n => `<div ${NoteFold.attrs(t, n, 'cnote')}><span class="cnote-dot"></span><div class="cnote-txt nfold-body">${RichNote.view(n)}</div>${NoteFold.ind()}<span class="cnote-at">${ago(n.at)}</span></div>`).join('')}
      ${notes.length > 3 ? `<div class="cnote-more">+${notes.length - 3} more — open the task to see all</div>` : ''}
    </div>` : '';
  const tools = window.VIEW_ONLY ? '' :
    `<button class="act only drop-act${t.dropped ? ' on' : ''}" data-act="drop" title="${t.dropped ? 'Needed again — bring this task back to your lists' : 'Not needed: the task is no longer required. It is kept (not deleted), leaves your lists and can be brought back.'}">${ic('ban')}</button>` +
    `<button class="act only follow-act${t.follow ? ' on' : ''}" data-act="follow" title="${t.follow ? 'Remove from Follow-up — bring this task back to your normal lists' : 'Follow-up: set this aside while you wait on someone. It hides from every other tab until you bring it back.'}">${ic('bookmark')}</button>` +
    `<button class="act only${t.verify ? ' on' : ''}" data-act="flag" title="Mark: built & done, but going live / online testing still pending">${ic('rocket')}</button>` +
    `<button class="act only" data-act="color" title="Pick a colour theme for this card">${ic('palette')}</button>`;
  const btn = (act, cls, icon, label, title = '') => `<button class="act ${cls}" data-act="${act}" title="${title || label}">${ic(icon)}<span>${label}</span></button>`;
  const acts = t.dropped && !window.VIEW_ONLY
    ? btn('drop', 'start', 'undo', 'Needed again', 'Bring this task back to your lists')
    : t.status === 'pending'
    ? btn('progress', 'start', 'play', 'Start') + btn('done', 'finish', 'check', 'Done')
    : t.status === 'progress'
      ? btn('pending', '', 'pause', 'Pause') + btn('done', 'finish', 'check', 'Done')
      : btn('pending', '', 'undo', 'Reopen');
  const inPlan = planBucket(t);
  const planSeg = window.VIEW_ONLY || state.view !== 'list' || t.status === 'done' || t.dropped || t.follow ? '' :
    `<span class="plan-seg" role="group" aria-label="When will you do it?">${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['later', 'Few days']].map(([b, l]) =>
      `<button type="button" class="ps-${b}${inPlan === b ? ' on' : ''}" data-act="plan" data-b="${b}" aria-pressed="${inPlan === b}" title="${inPlan === b ? `Planned for ${niceDate(t.plan)} — click to take it off your plan` : `Move to ${l === 'Few days' ? 'Next few days' : l} in My Plan`}">${l}</button>`).join('')}${
      state.status === 'today' ? `<button type="button" class="ps-done" data-act="done" title="Mark this task completed">${ic('check')}Done</button>` : ''}</span>`;
  const when = t.status === 'done' && t.completedAt ? 'Done ' + ago(t.completedAt) : ago(t.createdAt);
  const picked = pick.on && pick.ids.has(t.id);
  const isCol = collapsed.has(t.id);
  return `<article class="card p-${t.prio} s-${t.status}${t.dropped ? ' is-dropped' : ''}${t.color ? ' tinted' : ''}${picked ? ' picked' : ''}${isCol ? ' collapsed' : ''}${window.VIEW_ONLY && GSheet.canAct(t) ? ' mine' : ''}" data-id="${t.id}" style="${t.color ? `--card-tint:${t.color};` : ''}${fresh ? '' : 'animation:none'}"${pick.on ? ` role="checkbox" aria-checked="${picked}"` : ''}>
    <span class="pick-box" aria-hidden="true">${ic('check')}</span>
    <div class="card-top" data-title="${esc(t.title || t.text || 'Task #' + t.no)}">
      <button class="card-fold" data-act="fold" aria-expanded="${!isCol}" title="${isCol ? 'Expand this task' : 'Collapse to just the title'}">${ic('chevron')}</button>
      ${sr ? `<span class="task-sr" title="Serial number in this list">${sr}</span>` : ''}
      <span class="no">#${t.no}</span>
      <span class="chip prio p-${t.prio}"><span class="dot"></span>${PRIO_LABEL[t.prio]}</span>
      <span class="chip stat s-${t.status}">${ic(STATUS_ICON[t.status])}${STATUS_LABEL[t.status]}</span>
      ${module}${plan}${chips}
      <span class="spacer"></span>
      ${planSeg}
      <span class="time" title="Created ${fmt(t.createdAt)}">${ic('clock')}${when}</span>
    </div>
    ${t.title ? `<div class="title">${esc(t.title)}</div>` : ''}
    ${t.text ? `<div class="text${t.title ? ' desc' : ''}">${esc(t.text)}</div>` : ''}
    ${progress}
    ${noteBlock}
    ${thumbs ? `<div class="thumbs">${thumbs}</div>` : ''}
    <div class="card-foot">
      <div class="roles">${askedRole}${assignedRole}</div>
      <div class="acts">${acts}${tools}<button class="act only" data-act="copy" title="Copy text">${ic('copy')}</button></div>
    </div>
  </article>`;
}

// Card colour themes — pick one to tell tasks apart at a glance. Colours mix with the
// surface so they look right in both light and dark mode.
const CARD_COLORS = [
  ['#ef4444', 'Red'], ['#f97316', 'Orange'], ['#f59e0b', 'Amber'], ['#22c55e', 'Green'],
  ['#14b8a6', 'Teal'], ['#3b82f6', 'Blue'], ['#6366f1', 'Indigo'], ['#a855f7', 'Purple'],
  ['#ec4899', 'Pink'], ['#64748b', 'Slate'],
];
let colorMenuEl = null;
function closeColorMenu() { colorMenuEl?.remove(); colorMenuEl = null; document.removeEventListener('mousedown', onColorOutside, true); }
function onColorOutside(e) { if (colorMenuEl && !colorMenuEl.contains(e.target)) closeColorMenu(); }
function setCardColor(t, color) {
  if ((t.color || '') === (color || '')) return;
  t.color = color || '';
  if (!t.color) delete t.color;
  log(t, color ? `Card colour set` : 'Card colour cleared', 'edit');
  save(t); render();
}
function openColorMenu(t, anchor) {
  if (colorMenuEl) { closeColorMenu(); return; }
  const m = document.createElement('div');
  m.className = 'color-menu';
  m.innerHTML =
    `<div class="cm-title">Card colour</div>
     <div class="cm-grid">
       ${CARD_COLORS.map(([c, name]) => `<button class="cm-sw${t.color === c ? ' on' : ''}" style="--sw:${c}" data-c="${c}" title="${name}" aria-label="${name}"></button>`).join('')}
     </div>
     <div class="cm-row">
       <label class="cm-custom" title="Pick any colour">${ic('palette')}<span>Custom…</span><input type="color" value="${t.color || '#6366f1'}"></label>
       <button class="cm-clear" data-c="">${ic('x')}<span>None</span></button>
     </div>`;
  document.body.appendChild(m);
  colorMenuEl = m;
  const r = anchor.getBoundingClientRect();
  const w = 232;
  let left = Math.min(r.left, window.innerWidth - w - 10);
  let top = r.bottom + 8;
  if (top + 150 > window.innerHeight) top = Math.max(10, r.top - 160);
  m.style.left = Math.max(10, left) + 'px';
  m.style.top = top + 'px';
  m.addEventListener('click', e => {
    const sw = e.target.closest('[data-c]'); if (!sw) return;
    setCardColor(t, sw.dataset.c); closeColorMenu();
  });
  m.querySelector('input[type=color]').addEventListener('input', e => { setCardColor(t, e.target.value); });
  m.querySelector('input[type=color]').addEventListener('change', closeColorMenu);
  setTimeout(() => document.addEventListener('mousedown', onColorOutside, true), 0);
}

function renderStats() {
  const all = state.person ? tasks.filter(t => peopleOf(t).includes(state.person)) : tasks;   // “I am …” picked → count only theirs
  const follow = all.filter(t => t.follow && !t.dropped).length;
  const dropped = all.filter(t => t.dropped).length;
  const mine = all.filter(t => !t.follow && !t.dropped);   // set-aside and not-needed tasks don't count toward the other tabs
  const open = mine.filter(t => t.status !== 'done');
  const urgent = open.filter(t => t.prio === 'urgent').length;
  const pending = mine.filter(t => t.status === 'pending').length;
  const prog = mine.filter(t => t.status === 'progress').length;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const doneToday = mine.filter(t => t.status === 'done' && t.completedAt >= start).length;
  const done = mine.length - open.length;
  const planned = mine.filter(planBucket).length, planToday = mine.filter(t => planBucket(t) === 'today').length;
  // the cards are also the list filter: the one you are looking at is highlighted
  const cur = state.status === 'open' && state.prio === 'urgent' ? 'urgent' : state.status;
  const kpi = (cls, go, icon, n, label, tip) =>
    `<button class="kpi ${cls}${cur === go ? ' on' : ''}" data-go="${go}" title="${tip}" aria-pressed="${cur === go}"><div class="kpi-ic">${ic(icon)}</div><div class="kpi-body"><div class="kpi-num">${n}</div><div class="kpi-lbl">${label}</div></div></button>`;
  $('#stats').innerHTML =
    kpi('k-open', 'open', 'listChecks', open.length, `Open${prog ? `<span class="sep"> · </span><b class="k-prog">${prog} in progress</b>` : ''}`, `Everything not done yet — ${prog} in progress, ${pending} not started`) +
    kpi('k-myday', 'today', 'target', planned, `My Plan${planned ? `<span class="sep"> · </span><b>${planToday} today</b>` : ''}`, 'Tasks you picked for today, tomorrow and the next few days') +
    kpi('k-urgent' + (urgent ? ' hot' : ''), 'urgent', 'flame', urgent, 'Urgent', 'Urgent tasks not done yet') +
    kpi('k-done', 'done', 'checkCircle', done, `Completed${doneToday ? `<span class="sep"> · </span><b>${doneToday} today</b>` : ''}`, `All completed tasks (${doneToday} today)`) +
    ((follow || state.status === 'follow')
      ? kpi('k-follow', 'follow', 'bookmark', follow, 'Follow-up', 'Tasks you set aside, waiting on someone — hidden from the other tabs') : '') +
    ((dropped || state.status === 'dropped')
      ? kpi('k-dropped', 'dropped', 'ban', dropped, 'Not needed', 'Tasks no longer required — kept, not deleted, and hidden from the other tabs') : '') +
    kpi('k-all', 'all', 'board', all.length, 'All', 'Every task — including Follow-up and Not needed');
  const h = new Date().getHours();
  $('#greet').textContent = `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'} · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}`;
  document.title = (urgent ? `(${urgent} urgent) ` : '') + 'My Task Desk';
  const uniq = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y));
  const opts = a => a.map(n => `<option value="${esc(n)}">`).join('');
  const names = uniq(tasks.map(t => t.who));
  const modules = uniq(tasks.map(t => t.module));
  const devs = uniq([...(me() !== 'Me' ? [me()] : []), ...tasks.flatMap(peopleOf)]);   // everyone named in “Assigned to” and in steps
  $('#whoList').innerHTML = opts(names);
  $('#moduleList').innerHTML = opts(modules);
  $('#devList').innerHTML = opts(devs.filter(n => n !== 'Me'));
  const fill = (sel, all, list, cur) => { $(sel).innerHTML = `<option value="">${all}</option>` + list.map(n => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join(''); };
  fill('#fModule', 'All modules', modules, state.module);
  fill('#fPerson', 'Everyone', devs, state.person);
  const iam = $('#whoAmI');
  if (iam) {
    const narrow = matchMedia('(max-width: 560px)').matches;   // phones: just the name, to fit the header
    const html = `<option value="">👥 ${narrow ? 'Everyone' : 'Everyone’s tasks'}</option>` + devs.map(n => `<option value="${esc(n)}">${n === 'Me' ? 'Not assigned yet' : `${narrow ? '' : 'I am '}${esc(n)}`}</option>`).join('');
    if (iam.dataset.html !== html) { iam.innerHTML = html; iam.dataset.html = html; }
    if (iam.value !== state.person) iam.value = state.person;
    document.body.classList.toggle('as-person', !!state.person);
  }
}

function render() {
  tasks.forEach(ftNote);
  History.check();                 // anything changed or removed without save() is recorded too
  renderStats();
  renderPickBar();
  syncFoldAllBtn();
  if (state.page !== 'tasks') { if (typeof renderPage === 'function') renderPage(); if (openId) renderModal(); return; }
  const list = filtered();
  if (state.view === 'excel') renderExcel(list);
  else if (state.view === 'notepad') renderNotepad(list);
  else if (state.view === 'list') {
    $('#list').classList.toggle('grouped', planGrouped() || (listGrouped() && list.length > 0));
    $('#list').innerHTML = planGrouped() ? planListHTML(list) : planLast() && list.some(planBucket) ? openListHTML(list) : list.length ? (listGrouped() ? groupedListHTML(list) : list.map((t, i) => cardHTML(t, i + 1)).join(''))
      : `<div class="empty"><div class="empty-ic">${ic(tasks.length ? 'party' : 'inbox')}</div>${tasks.length
        ? '<b>All clear here</b>Nothing matches this filter. Nice work!'
        : '<b>No tasks yet</b>Type above, or just press <kbd>Ctrl</kbd> <kbd>V</kbd> to paste a screenshot.'}</div>`;
  } else {
    $$('#board .col').forEach(col => {
      const items = list.filter(t => t.status === col.dataset.s);
      $('.col-body', col).innerHTML = items.map((t, i) => cardHTML(t, i + 1)).join('');
      $('.count', col).textContent = items.length;
    });
  }
  if (openId) renderModal();
}

/* ---------------- modal ---------------- */
function openModal(id) { openId = id; noteEdit = null; $('#modal').hidden = false; renderModal(true); }
function closeModal() { openId = null; noteEdit = null; $('#modal').hidden = true; render(); }
function current() { return tasks.find(t => t.id === openId); }
function renderModal(full) {
  const t = current(); if (!t) return closeModal();
  $('#mId').innerHTML = `Task <b>#${t.no}</b> · created ${fmt(t.createdAt)}`;
  const md = $('#mDrop'); if (md) { md.classList.toggle('on', !!t.dropped); md.title = t.dropped ? 'Not needed — click to bring it back (needed again)' : 'Not needed: keep the task but take it off your lists'; }
  const mf = $('#mFollow'); if (mf) { mf.classList.toggle('on', !!t.follow); mf.title = t.follow ? 'In Follow-up — click to bring it back to your normal lists' : 'Follow-up: set aside while you wait on someone (hides it from the other tabs)'; }
  if (full) {
    $('#mTitle').value = t.title || ''; $('#mText').value = t.text; $('#mStatus').value = t.status; $('#mPrio').value = t.prio;
    $('#mWho').value = t.who || ''; $('#mDue').value = t.due || '';
    $('#mModule').value = t.module || ''; $('#mAssignee').value = t.assignee || ''; $('#mPlan').value = t.plan || '';
    $('#mAssignee').placeholder = me();
  }
  const steps = stepsOf(t), sDone = steps.filter(x => x.status === 'done').length;
  $('#mStepCount').textContent = steps.length ? `· ${sDone} of ${steps.length} done` : '· split big work into smaller steps';
  $('#mProgress').hidden = !steps.length;
  $('#mProgress span').style.width = (steps.length ? Math.round(sDone / steps.length * 100) : 0) + '%';
  $('#mStepWho').placeholder = `Developer (blank = ${me()})`;
  const focusIdx = document.activeElement?.closest?.('.step')?.dataset.si;
  if (focusIdx === undefined) $('#mSteps').innerHTML = steps.map((st, i) => `
    <div class="step s-${st.status}" data-si="${i}">
      <button class="step-check" data-step="cycle" title="Click: Pending → In progress → Done">${ic(STATUS_ICON[st.status])}</button>
      <div class="step-body">
        <input class="step-text" value="${esc(st.text)}" aria-label="Step text">
        <div class="step-meta">
          <span class="step-dev">${avatar(st.who || me())}<input class="step-who-in" list="devList" value="${esc(st.who || '')}" placeholder="${esc(me())}" aria-label="Developer"></span>
          <span class="muted">${st.status === 'done' && st.doneAt ? 'Done ' + ago(st.doneAt) : st.status === 'progress' && st.startedAt ? 'Started ' + ago(st.startedAt) : 'Added ' + ago(st.createdAt)}</span>
        </div>
      </div>
      <button class="icon-btn sm" data-step="del" title="Remove step">${ic('x')}</button>
    </div>`).join('');
  $('#mThumbs').innerHTML = (t.images || []).map((src, i) =>
    `<div class="thumb" data-img="${i}"><img src="${src}" alt=""><button class="x" data-rm="${i}" title="Remove">✕</button></div>`).join('')
    || '<span class="muted">No screenshots</span>';
  $('#mNotes').innerHTML = (t.notes || []).map((n, i) => `<div class="note" data-ni="${i}">
      <div class="note-top"><span class="muted">${fmt(n.at)}${n.editedAt ? ' · edited' : ''}</span>
        <span class="note-acts">${noteEdit === i
          ? `<button class="icon-btn sm" data-note="save" title="Save note">${ic('check')}</button><button class="icon-btn sm" data-note="cancel" title="Cancel">${ic('x')}</button>`
          : `<button class="icon-btn sm" data-note="edit" title="Edit note">${ic('edit')}</button><button class="icon-btn sm" data-note="del" title="Delete note">${ic('trash')}</button>`}</span></div>
      ${noteEdit === i
        ? `<div class="rich-wrap">${RichNote.toolbar()}<div class="note-edit rich-input" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Edit note">${RichNote.editable(n)}</div></div>`
        : `<div class="note-text">${RichNote.view(n)}</div>`}
    </div>`).reverse().join('');
  // History = the auto-log plus every note (adding a note writes no log line, so notes are merged in here by their time)
  const hist = [...(t.log || []), ...(t.notes || []).map(n => ({ at: n.at, note: n }))].sort((a, b) => b.at - a.at);
  $('#mLog').innerHTML = hist.map(l => l.note
    ? `<div class="log-note"><span class="muted">${fmt(l.at)}</span>Note added:${RichNote.view(l.note)}</div>`
    : `<div><span class="muted">${fmt(l.at)}</span>${esc(l.text)}</div>`).join('');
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
  const blob = new Blob([JSON.stringify({ app: 'task-desk', exportedAt: now(), tasks, journal, moms })], { type: 'application/json' });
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
      delete t._sha; delete t._syncedAt; // let sync compare it fresh
      const i = tasks.findIndex(x => x.id === t.id);
      if (i < 0) { tasks.push(t); added++; }
      else if ((t.updatedAt || 0) > (tasks[i].updatedAt || 0)) { tasks[i] = t; updated++; } else continue;
      await DB.put(t);
    }
    for (const e of Array.isArray(data.journal) ? data.journal : []) {
      if (!e.id) continue;
      delete e._sha; delete e._syncedAt;
      const i = journal.findIndex(x => x.id === e.id);
      if (i < 0) journal.push(e); else if ((e.updatedAt || 0) > (journal[i].updatedAt || 0)) journal[i] = e; else continue;
      await DB.put(e, 'journal');
    }
    for (const e of Array.isArray(data.moms) ? data.moms : []) {
      if (!e.id) continue;
      delete e._sha; delete e._syncedAt;
      const i = moms.findIndex(x => x.id === e.id);
      if (i < 0) moms.push(e); else if ((e.updatedAt || 0) > (moms[i].updatedAt || 0)) moms[i] = e; else continue;
      await DB.put(e, 'mom');
    }
    History.check('Backup file restore'); render(); Sync.schedule();
    toast(`⬆ Restored: ${added} new, ${updated} updated`);
  } catch (e) { toast('Restore failed: ' + e.message); }
}
function checkBackup() {
  const last = +localStorage.getItem('lastBackup') || 0;
  const days = Math.floor((now() - last) / 864e5);
  const el = $('#backupWarn');
  if (tasks.length >= 5 && days >= 7 && !Sync.on) {
    el.innerHTML = `💾 ${last ? `Last backup was ${days} days ago.` : 'You have never taken a backup.'} Your tasks live only in this browser. <button class="soft-btn small" id="bwNow">Backup now</button>`;
    el.hidden = false;
    $('#bwNow').onclick = exportData;
  } else el.hidden = true;
}

/* ---------------- cloud sync (private GitHub repo) ----------------
   Repo layout:  tasks/<id>.json  (one small file per task)
                 images/<sha1>.<ext>  (screenshots, uploaded once, shared by reference)
   Each local task remembers the GitHub file version it last matched (_sha) and when (_syncedAt). */
const Sync = (() => {
  const API = 'https://api.github.com';
  let cfg = JSON.parse(localStorage.getItem('sync') || 'null'); // {repo, token, branch}
  let busy = false, again = false, timer = null, lastErr = '';
  let lastOk = +localStorage.getItem('syncLast') || 0;
  const pathOf = new Map(); // dataURL -> images/<hash>.<ext>

  const getPend = () => JSON.parse(localStorage.getItem('pendingDeletes') || '[]');
  const setPend = a => localStorage.setItem('pendingDeletes', JSON.stringify(a));
  const isDirty = t => !t._sha || (t.updatedAt || 0) > (t._syncedAt || 0);

  async function gh(path, opts = {}) {
    const r = await fetch(API + path, {
      cache: 'no-store', ...opts,
      headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', ...(opts.headers || {}) },
    });
    if (!r.ok) {
      const msg = (await r.json().catch(() => ({}))).message || r.statusText;
      const e = new Error(`${r.status} ${msg}`); e.status = r.status; throw e;
    }
    return r;
  }
  const cUrl = p => `/repos/${cfg.repo}/contents/${p.split('/').map(encodeURIComponent).join('/')}`;
  const bytesToB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const textToB64 = t => bytesToB64(new TextEncoder().encode(t));

  async function imgPath(dataURL) {
    if (pathOf.has(dataURL)) return pathOf.get(dataURL);
    const h = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(dataURL));
    const hex = [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
    const ext = dataURL.match(/^data:image\/([\w.+-]+);/)?.[1] || 'png';
    const p = `images/${hex}.${ext}`;
    pathOf.set(dataURL, p);
    return p;
  }

  const COLS = {
    tasks: { get: () => tasks, set: v => { tasks = v; }, label: t => `#${t.no} [${STATUS_LABEL[t.status]}] ${String(t.text).slice(0, 60)}` },
    journal: { get: () => journal, set: v => { journal = v; }, label: e => `journal ${e.id}` },
    mom: { get: () => moms, set: v => { moms = v; }, label: e => `meeting ${e.title || e.id}` },
  };

  async function remoteState() {
    const res = { tasks: new Map(), journal: new Map(), mom: new Map(), images: new Set() };
    let tree;
    try { tree = await (await gh(`/repos/${cfg.repo}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`)).json(); }
    catch (e) { if (e.status === 409 || e.status === 404) return res; throw e; } // empty repo
    for (const it of tree.tree || []) {
      if (it.type !== 'blob') continue;
      const m = it.path.match(/^(tasks|journal|mom)\/(.+)\.json$/);
      if (m) res[m[1]].set(m[2], it.sha);
      else if (it.path.startsWith('images/')) res.images.add(it.path);
    }
    return res;
  }

  async function put(path, b64, sha, message) {
    const body = { message, content: b64, branch: cfg.branch };
    if (sha) body.sha = sha;
    const r = await gh(cUrl(path), { method: 'PUT', body: JSON.stringify(body) });
    return (await r.json()).content.sha;
  }

  async function pushItem(col, t, remote, sha) {
    const startedAt = t.updatedAt || 0;
    const { _sha, _syncedAt, ...clean } = t;
    if (col === 'tasks') {
      const paths = [];
      for (const img of t.images || []) {
        const p = await imgPath(img);
        if (!remote.images.has(p)) {
          try { await put(p, img.split(',')[1], undefined, `screenshot for #${t.no}`); }
          catch (e) { if (e.status !== 422) throw e; } // 422 = already there
          remote.images.add(p);
        }
        paths.push(p);
      }
      clean.images = paths;
    }
    const newSha = await put(`${col}/${t.id}.json`, textToB64(JSON.stringify(clean, null, 1)), sha, COLS[col].label(t));
    t._sha = newSha; t._syncedAt = startedAt;
    if (COLS[col].get().includes(t)) await DB.put(t, col);
  }

  async function fetchItem(col, id) {
    const r = await gh(cUrl(`${col}/${id}.json`), { headers: { Accept: 'application/vnd.github.raw+json' } });
    return JSON.parse(await r.text());
  }

  async function resolveImages(paths) {
    const local = new Map();
    for (const t of tasks) for (const img of t.images || []) local.set(await imgPath(img), img);
    const out = [];
    for (const p of paths) {
      if (local.has(p)) { out.push(local.get(p)); continue; }
      const r = await gh(cUrl(p), { headers: { Accept: 'application/vnd.github.raw+json' } });
      const ext = p.split('.').pop();
      const url = `data:image/${ext};base64,` + bytesToB64(new Uint8Array(await r.arrayBuffer()));
      pathOf.set(url, p);
      out.push(url);
    }
    return out;
  }

  async function applyRemote(col, data, sha) {
    if (col === 'tasks') data.images = await resolveImages(data.images || []);
    data._sha = sha; data._syncedAt = data.updatedAt || 0;
    const list = COLS[col].get();
    const i = list.findIndex(x => x.id === data.id);
    if (i < 0) list.push(data); else list[i] = data;
    await DB.put(data, col);
  }

  async function run() {
    if (!cfg || window.VIEW_ONLY) return;
    if (busy) { again = true; return; }
    if (!navigator.onLine) { lastErr = 'Offline — will sync when back online'; return status(); }
    busy = true; status();
    let changed = false;
    try {
      const remote = await remoteState();

      // 1. task deletions made on this device
      for (const id of getPend()) {
        const sha = remote.tasks.get(id);
        if (sha) {
          await gh(cUrl(`tasks/${id}.json`), { method: 'DELETE', body: JSON.stringify({ message: 'delete task', sha, branch: cfg.branch }) });
          remote.tasks.delete(id);
        }
        setPend(getPend().filter(x => x !== id));
      }

      for (const col of ['tasks', 'journal', 'mom']) {
        const C = COLS[col], rmap = remote[col];
        // 2. items this device knows about
        for (const t of [...C.get()]) {
          const r = rmap.get(t.id);
          if (!r) {
            if (t._sha) { C.set(C.get().filter(x => x !== t)); await DB.del(t.id, col); changed = true; } // deleted on another device
            else await pushItem(col, t, remote);                                                          // new here
          } else if (r === t._sha) {
            if (isDirty(t)) await pushItem(col, t, remote, r);                                            // changed here only
          } else if (isDirty(t)) {                                                                        // changed on both: newer wins
            const theirs = await fetchItem(col, t.id);
            if ((theirs.updatedAt || 0) > (t.updatedAt || 0)) { await applyRemote(col, theirs, r); changed = true; }
            else await pushItem(col, t, remote, r);
          } else { await applyRemote(col, await fetchItem(col, t.id), r); changed = true; }               // changed elsewhere only
        }
        // 3. items created on other devices
        const have = new Set(C.get().map(t => t.id)), pend = col === 'tasks' ? getPend() : [];
        for (const [id, sha] of rmap) {
          if (!have.has(id) && !pend.includes(id)) { await applyRemote(col, await fetchItem(col, id), sha); changed = true; }
        }
      }

      lastOk = now(); lastErr = '';
      localStorage.setItem('syncLast', lastOk);
    } catch (e) {
      lastErr = e.status === 401 ? 'Token is wrong or expired — open ☁ Sync and paste a new one'
        : e.status === 403 || e.status === 404 ? 'Token has no access to the data repo (check step 3 & 4)'
          : e.status === 409 ? 'Busy, retrying…' : e.message;
      if (e.status === 409) schedule(3000);
    }
    busy = false;
    if (changed) { History.check('Another device (sync)'); render(); }
    status();
    if (again) { again = false; schedule(300); }
  }

  function schedule(ms = 1500) {
    if (!cfg || window.VIEW_ONLY) return;
    clearTimeout(timer); timer = setTimeout(run, ms);
  }

  function status() {
    const b = $('#btnSync');
    b.classList.remove('ok', 'err');
    const waiting = cfg ? [...tasks, ...journal, ...moms].filter(isDirty).length : 0;
    b.classList.toggle('busy', busy);
    const set = (icon, label) => { b.innerHTML = ic(icon) + `<span>${esc(label)}</span>`; };
    if (!cfg) { set('cloudOff', 'Sync off'); b.title = 'Click to sync tasks across your devices'; }
    else if (busy) { set('sync', 'Syncing…'); }
    else if (lastErr) { set('alert', 'Sync problem'); b.title = lastErr; b.classList.add('err'); }
    else { set('cloudOk', waiting ? `${waiting} to upload` : `Synced ${lastOk ? ago(lastOk) : ''}`); b.title = 'Last sync: ' + (lastOk ? fmt(lastOk) : 'never'); b.classList.add('ok'); }
    const info = $('#syncInfo');
    if (info) info.innerHTML = !cfg ? 'Not connected on this device.'
      : `Connected to <b>${esc(cfg.repo)}</b>. ${lastErr ? `<span class="warn">${esc(lastErr)}</span>` : 'Last sync: ' + (lastOk ? fmt(lastOk) : 'never')}`;
    $('#syncNow').hidden = $('#syncOff').hidden = !cfg;
    $('#syncConnect').textContent = cfg ? 'Save new token' : 'Connect & sync now';
  }

  async function connect(repo, token) {
    repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
    token = token.trim();
    if (!repo.includes('/') || !token) throw new Error('Fill in both the repository and the token');
    const prev = cfg;
    cfg = { repo, token };
    try {
      const info = await (await gh(`/repos/${repo}`)).json();
      if (!info.private && !confirm('Warning: this repository is PUBLIC, so anyone could read your tasks. Continue anyway?')) throw new Error('Cancelled');
      if (info.permissions && !info.permissions.push) throw new Error('Token can only read. Set "Contents: Read and write" on the token.');
      cfg.branch = info.default_branch || 'main';
      localStorage.setItem('sync', JSON.stringify(cfg));
      lastErr = '';
    } catch (e) {
      cfg = prev;
      if (e.status === 401) throw new Error('GitHub did not accept this token');
      if (e.status === 404) throw new Error('Repository not found, or the token was not given access to it');
      throw e;
    }
    await run();
  }

  function disconnect() {
    cfg = null; localStorage.removeItem('sync'); clearTimeout(timer); lastErr = ''; status();
  }

  function init() {
    $('#btnSync').onclick = () => { $('#syncModal').hidden = false; $('#syncToken').value = ''; if (cfg) $('#syncRepo').value = cfg.repo; status(); };
    $('#syncModal').addEventListener('click', e => { if (e.target.id === 'syncModal' || e.target.closest('[data-close]')) $('#syncModal').hidden = true; });
    $('#syncConnect').onclick = async () => {
      const btn = $('#syncConnect'); btn.disabled = true;
      $('#syncInfo').textContent = 'Connecting…';
      try {
        await connect($('#syncRepo').value, $('#syncToken').value);
        $('#syncToken').value = '';
        if (!lastErr) { $('#syncModal').hidden = true; toast('☁ Sync is on — this device is up to date'); }
      } catch (e) { $('#syncInfo').innerHTML = `<span class="warn">${esc(e.message)}</span>`; }
      btn.disabled = false;
    };
    $('#syncNow').onclick = () => run();
    $('#syncOff').onclick = () => { if (confirm('Stop syncing on this device? Tasks already here stay here.')) disconnect(); };
    setInterval(run, 60000);                      // pick up changes from other devices
    setInterval(status, 30000);                   // refresh "synced x min ago"
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
    window.addEventListener('online', () => run());
    status();
    run();
  }

  return {
    init, schedule,
    markDeleted: id => { if (!getPend().includes(id)) setPend([...getPend(), id]); schedule(); },
    unmarkDeleted: id => setPend(getPend().filter(x => x !== id)),
    get on() { return !!cfg; },
  };
})();

/* ---------------- events ---------------- */
function setStatusTab(s) {
  state.status = s;
  renderStats(); // highlights the card that matches the list
}
/* two modules: Tasks (its Overview, Calendar, Journal, Reports) and Meetings */
const MODULES = { tasks: ['tasks', 'calendar', 'journal', 'reports'], meetings: ['meetings'], manager: ['manager'] };
const moduleOf = p => Object.keys(MODULES).find(m => MODULES[m].includes(p)) || 'tasks';
function setModule(mod) {
  const last = localStorage.getItem('sub-' + mod);
  setPage(last && MODULES[mod].includes(last) ? last : MODULES[mod][0]);
}
function setPage(p) {
  if (p !== 'tasks') npFlush();
  state.page = p;
  $('#pageTasks').hidden = p !== 'tasks'; $('#pageCalendar').hidden = p !== 'calendar';
  $('#pageJournal').hidden = p !== 'journal'; $('#pageReports').hidden = p !== 'reports'; $('#pageMeetings').hidden = p !== 'meetings'; $('#pageManager').hidden = p !== 'manager';
  const mod = moduleOf(p);
  localStorage.setItem('sub-' + mod, p);
  $$('#modnav button').forEach(b => b.classList.toggle('sel', b.dataset.mod === mod));
  $$('#subnav button').forEach(b => b.classList.toggle('sel', b.dataset.page === p));
  $('#subnav').hidden = mod !== 'tasks';
  localStorage.setItem('page', p);
  window.scrollTo({ top: 0 });
  render();
}
function setView(v) {
  if (state.view === 'notepad' && v !== 'notepad') npFlush();
  state.view = v;
  if (pick.on && !pickable()) { pick.on = false; pick.ids.clear(); document.body.classList.remove('picking'); $('#btnSelect').classList.remove('sel'); }
  $$('.view-toggle button').forEach(x => x.classList.toggle('sel', x.dataset.v === v));
  $('#list').hidden = v !== 'list'; $('#board').hidden = v !== 'board'; $('#notepad').hidden = v !== 'notepad'; $('#excel').hidden = v !== 'excel';
  const gb = $('#btnGroup'); if (gb) gb.hidden = v !== 'list';   // grouping is a List-view option only
  localStorage.setItem('view', v);
  render();
}
/* ---------------- drag cards to rearrange ----------------
   Mouse: press on a card and move.  Phone: press and hold ~0.3 s, then move (a quick swipe still scrolls).
   List view: reorders.  Board view: reorders inside a row, or moves the task to another row (= status). */
function bindCardDrag() {
  let d = null;          // the drag in progress
  let swallowClick = false;
  const HOLD = 320, MOVE = 6;
  const containerOf = el => el?.closest('#list .plan-group .lg-body, #list .planned-group .lg-body, #list, #board .col-body');
  const startOk = e => state.rearrange && !pick.on && !window.VIEW_ONLY && state.page === 'tasks' && (state.view === 'list' || state.view === 'board')
    && (e.button === 0 || e.pointerType === 'touch') && !e.target.closest('button, a, input, textarea, select, [data-img], .thumb');

  function begin() {
    const r = d.card.getBoundingClientRect();
    d.dx = d.x0 - r.left; d.dy = d.y0 - r.top;
    d.float = d.card.cloneNode(true);
    d.float.classList.add('drag-float');
    Object.assign(d.float.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px', animation: 'none' });
    document.body.append(d.float);
    d.card.classList.add('drag-src');
    document.body.classList.add('dragging-card');
    d.on = true;
    if (navigator.vibrate && d.touch) navigator.vibrate(12);
  }
  function move(x, y) {
    d.float.style.left = x - d.dx + 'px'; d.float.style.top = y - d.dy + 'px';
    d.float.style.visibility = 'hidden';
    const under = document.elementFromPoint(x, y);
    d.float.style.visibility = '';
    let box = containerOf(under) || under?.closest('#board .col')?.querySelector('.col-body');
    if (!box || (box.id === 'list' && d.card.closest('.plan-group, .planned-group')) || (box.closest('.planned-group') && !d.card.closest('.planned-group'))) return;   // plan sections: cards stay inside them
    $$('#board .col').forEach(c => c.classList.toggle('over', c.contains(box) && state.view === 'board'));
    const target = under.closest('.card');
    if (target && target !== d.card && box.contains(target)) {
      const r = target.getBoundingClientRect();
      // list = one column, so up/down decides; board rows run left→right, so left/right decides
      const before = state.view === 'list' ? y < r.top + r.height / 2 : x < r.left + r.width / 2;
      if (before ? target.previousElementSibling !== d.card : target.nextElementSibling !== d.card) target[before ? 'before' : 'after'](d.card);
    } else if (!target && d.card.parentElement !== box) {
      box.append(d.card);
    }
    // scroll the page (and a phone's sideways row) when the card is near an edge
    const edge = 60;
    d.vy = y < edge ? -14 : y > innerHeight - edge ? 14 : 0;
    const br = box.getBoundingClientRect();
    d.hx = box.scrollWidth > box.clientWidth ? (x < br.left + 40 ? -12 : x > br.right - 40 ? 12 : 0) : 0;
    d.hbox = box;
  }
  function tick() {
    if (!d?.on) return;
    if (d.vy) scrollBy(0, d.vy);
    if (d.hx && d.hbox) d.hbox.scrollLeft += d.hx;
    d.raf = requestAnimationFrame(tick);
  }
  function finish(cancel) {
    clearTimeout(d.hold);
    if (d.on) {
      cancelAnimationFrame(d.raf);
      d.float.remove();
      d.card.classList.remove('drag-src');
      document.body.classList.remove('dragging-card');
      $$('#board .col').forEach(c => c.classList.remove('over'));
      swallowClick = true; setTimeout(() => (swallowClick = false), 50);
      const t = tasks.find(x => x.id === d.card.dataset.id);
      if (t && !cancel) {
        const box = d.card.parentElement;
        const near = el => el && el.classList.contains('card') ? tasks.find(x => x.id === el.dataset.id) : null;
        const prev = near(d.card.previousElementSibling), next = near(d.card.nextElementSibling);
        const lane = box.closest('.col')?.dataset.s, day = box.closest('.plan-group')?.dataset.planGroup;
        const moved = (day && day !== planBucket(t)) || prev?.id !== d.prevId || next?.id !== d.nextId || (lane && lane !== t.status);
        if (moved) {
          useManualOrder();
          placeBetween(t, prev, next);
          if (lane && lane !== t.status) setStatus(t, lane);
          if (day && day !== planBucket(t)) setPlan(t, day);
        }
      }
      render();
    }
    d = null;
  }

  document.addEventListener('pointerdown', e => {
    const card = e.target.closest('#list .card, #board .card');
    if (!card || d || !startOk(e)) return;
    d = { card, id: e.pointerId, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse', on: false,
      prevId: card.previousElementSibling?.dataset?.id, nextId: card.nextElementSibling?.dataset?.id };
    if (d.touch) d.hold = setTimeout(() => { if (d && !d.on) { begin(); move(d.x0, d.y0); tick(); } }, HOLD);
  });
  document.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      const far = Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > MOVE;
      if (d.touch) { if (far) { clearTimeout(d.hold); d = null; } return; } // a swipe = normal scrolling
      if (!far) return;
      begin(); tick();
    }
    e.preventDefault();
    move(e.clientX, e.clientY);
  });
  // once a phone drag has started, stop the page from scrolling under the finger
  document.addEventListener('touchmove', e => { if (d?.on) e.preventDefault(); }, { passive: false });
  document.addEventListener('pointerup', e => { if (d && e.pointerId === d.id) finish(false); });
  document.addEventListener('pointercancel', e => { if (d && e.pointerId === d.id) finish(!d.on); });
  document.addEventListener('keydown', e => { if (d?.on && e.key === 'Escape') { e.stopImmediatePropagation(); finish(true); } }, true);
  document.addEventListener('contextmenu', e => { if (d && e.target.closest('.card')) e.preventDefault(); });
  document.addEventListener('dragstart', e => { if (e.target.closest?.('#list .card, #board .card')) e.preventDefault(); });
  // a drag must not also open the task
  document.addEventListener('click', e => { if (swallowClick && e.target.closest('.card')) { e.stopPropagation(); e.preventDefault(); } }, true);
}

function bind() {
  $('#modnav').onclick = e => { const b = e.target.closest('[data-mod]'); if (b) setModule(b.dataset.mod); };
  $('#subnav').onclick = e => { const b = e.target.closest('[data-page]'); if (b) setPage(b.dataset.page); };
  $('#fModule').onchange = e => { state.module = e.target.value; render(); };
  $('#fPerson').onchange = e => { setPerson(e.target.value); render(); };
  $('#whoAmI').onchange = e => {
    if (e.target.value === '__name') {
      const n = (prompt('Your name (shown as “I am …” and in reports):', me() === 'Me' ? '' : me()) || '').trim();
      if (n) { const old = me(); localStorage.setItem('me', n); if (state.person === old) setPerson(n); }
      e.target.value = state.person; render(); return;
    }
    setPerson(e.target.value); render();
    toast(state.person ? `👤 Showing only ${state.person === me() ? 'your' : state.person + '’s'} tasks` : '👥 Showing everyone’s tasks');
  };
  try { const p = localStorage.getItem(window.VIEW_ONLY ? 'iamView' : 'iam'); if (p) setPerson(p); } catch {}
  matchMedia('(max-width: 560px)').addEventListener('change', () => renderStats());
  // quick add
  const q = $('#qText');
  q.addEventListener('focus', () => $('#quick').classList.add('focus'));
  q.addEventListener('blur', () => $('#quick').classList.remove('focus'));
  q.addEventListener('input', () => { renderBulk(); q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, draft.bulk ? 96 : 220) + 'px'; });
  $('#qBulk').onclick = e => {
    const b = e.target.closest('[data-bulk]');
    if (b) { draft.single = b.dataset.bulk === 'one'; renderBulk(); return; }
    const c = e.target.closest('[data-bi]');
    if (c) {
      const i = +c.dataset.bi, cur = draft.over[i] || draft.prio;
      draft.over[i] = PRIO_ORDER[(PRIO_ORDER.indexOf(cur) + 1) % 4];
      renderBulk();
    }
  };
  $('#qPrio').onclick = e => { const b = e.target.closest('button'); if (b) setDraftPrio(b.dataset.p); };
  $('#qAdd').onclick = addTask;
  $('#qAttach').onclick = () => $('#qFile').click();
  // chips grow with what you type (Who asked? / Module)
  const fit = el => { el.style.width = Math.min(Math.max((el.value || el.placeholder).length, 4) + 1, 26) + 'ch'; };
  $$('.q-chip input:not([type=hidden])').forEach(el => { fit(el); el.addEventListener('input', () => fit(el)); watchFit(el, fit); });
  $('#qFile').onchange = e => { addDraftImages([...e.target.files]); e.target.value = ''; };
  $('#qThumbs').onclick = e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { draft.images.splice(+rm.dataset.rm, 1); renderDraftThumbs(); return; }
    const th = e.target.closest('.thumb'); if (th) showImage(draft.images[+th.dataset.i]);
  };
  $('#quick').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addTask(); }
    else if (e.key === 'Enter' && e.target.id === 'qTitle') { e.preventDefault(); $('#qText').focus(); }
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
      if (!$('#bulkModal').hidden) return ($('#bulkModal').hidden = true);
      if (openId) return closeModal();
      if (pick.on) return setPickMode(false);
    }
    if (pick.on && pickable() && !openId && $('#bulkModal').hidden && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); return pickAll(); }
      if (e.key === 'Delete' && pick.ids.size) { e.preventDefault(); return removeMany(pickedTasks()); }
    }
    if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault(); setDraftPrio(['urgent', 'high', 'medium', 'low'][+e.key - 1]); return;
    }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey || openId) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); if (state.page !== 'tasks') setPage('tasks'); q.focus(); }
    if (e.key === '/') { e.preventDefault(); $('#fSearch').focus(); }
    if (e.key === '?') $('#help').hidden = false;
  });

  // toolbar
  $('#fPrio').onchange = e => { state.prio = e.target.value; render(); };
  $('#fSort').onchange = e => { setSort(e.target.value); render(); };
  try { const s = localStorage.getItem('sort'); if (s && SORTS[s]) setSort(s); } catch {}
  try { if (localStorage.getItem('rearrange')) { state.rearrange = true; document.body.classList.add('rearranging'); $('#btnRearrange')?.classList.add('sel'); } } catch {}
  $('#fSearch').oninput = e => { state.q = e.target.value; render(); };
  $('.view-toggle').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v); };
  $('#stats').onclick = e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    const go = b.dataset.go;
    if (go === 'urgent') { setStatusTab('open'); state.prio = 'urgent'; $('#fPrio').value = 'urgent'; }
    else { setStatusTab(go); if (state.prio === 'urgent') { state.prio = ''; $('#fPrio').value = ''; } }
    render();   // Board now honours every stat filter too, so stay in whichever view you're in
  };

  // cards (list + board share the same handler)
  const onCard = e => {
    const gh = e.target.closest('[data-gfold]'); if (gh) { e.stopPropagation(); return toggleGroupShut(gh.dataset.gfold); }
    if (e.target.closest('[data-goopen]')) { e.stopPropagation(); setStatusTab('open'); return render(); }
    const card = e.target.closest('.card'); if (!card) return;
    const t = tasks.find(x => x.id === card.dataset.id); if (!t) return;
    if (pick.on) { e.stopPropagation(); return togglePick(t.id, e.shiftKey); }
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      if (act.dataset.act === 'fold') return toggleCollapse(t.id);
      if (act.dataset.act === 'plan') return setPlan(t, act.classList.contains('on') ? '' : act.dataset.b);
      if (act.dataset.act === 'follow') return toggleFollow(t);
      if (act.dataset.act === 'drop') return toggleDrop(t);
      if (act.dataset.act === 'copy') return copyText(t);
      if (act.dataset.act === 'color') return openColorMenu(t, act);
      if (act.dataset.act === 'flag') { t.verify = !t.verify; if (!t.verify) delete t.verify; log(t, t.verify ? 'Flagged: deploy & online test pending' : 'Cleared deploy/test flag', 'edit'); save(t); render(); return; }
      if (window.VIEW_ONLY) return GSheet.markStatus(t, act.dataset.act);   // shared link: a colleague updates their own task
      setStatus(t, act.dataset.act); render();
      if (act.dataset.act === 'done') toast(`🎉 #${t.no} completed`, 'Undo', () => { setStatus(t, 'progress'); render(); });
      return;
    }
    const th = e.target.closest('[data-img]');
    if (th) { e.stopPropagation(); return showImage(t.images[+th.dataset.img]); }
    openModal(t.id);
  };
  $('#list').onclick = onCard; $('#board').onclick = onCard;

  // select many
  $('#btnSelect').onclick = () => setPickMode(!pick.on);
  $('#btnRearrange').onclick = () => setRearrange(!state.rearrange);
  $('#btnFoldAll').onclick = () => foldAll(anyExpanded());
  try { if (localStorage.getItem('group') === '0') state.group = false; } catch {}
  $('#btnGroup')?.classList.toggle('sel', state.group);
  $('#btnGroup') && ($('#btnGroup').onclick = () => setGroup(!state.group));
  $('#pkAll').onchange = pickAll;
  $('#pkDone').onclick = () => doneMany(pickedTasks());
  $('#pkEdit').onclick = openBulkEdit;
  $('#pkDelete').onclick = () => removeMany(pickedTasks());
  $('#pkClose').onclick = () => setPickMode(false);
  $('#bDueClear').onchange = e => { $('#bDue').disabled = e.target.checked; };
  $('#bApply').onclick = applyBulkEdit;
  $('#bulkModal').addEventListener('click', e => { if (e.target.id === 'bulkModal' || e.target.closest('[data-close]')) $('#bulkModal').hidden = true; });

  // drag cards to rearrange (List + Board; mouse, or long-press on a phone)
  bindCardDrag();

  // modal
  $('#mClose').onclick = closeModal;
  $('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
  $('#mText').onchange = e => { const t = current(); const v = e.target.value.trim(); if (t && (v || t.title) && v !== t.text) { t.text = v; log(t, 'Description edited'); save(t); render(); } };
  $('#mTitle').onchange = e => { const t = current(); const v = e.target.value.replace(/\s+/g, ' ').trim(); if (t && v !== (t.title || '') && (v || t.text)) { t.title = v; log(t, v ? `Title: ${v}` : 'Title removed'); save(t); render(); } else if (t) e.target.value = t.title || ''; };
  $('#mTitle').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#mText').focus(); } };
  $('#mStatus').onchange = e => { setStatus(current(), e.target.value); render(); };
  $('#mDrop') && ($('#mDrop').onclick = () => { const t = current(); if (t) { toggleDrop(t); renderModal(); } });
  $('#mFollow') && ($('#mFollow').onclick = () => { const t = current(); if (t) { toggleFollow(t); renderModal(); } });
  $('#mPrio').onchange = e => modalField('prio', e.target.value, 'Priority');
  $('#mWho').onchange = e => modalField('who', e.target.value.trim(), 'Asked by');
  $('#mDue').onchange = e => modalField('due', e.target.value, 'Due date');
  $('#mModule').onchange = e => modalField('module', e.target.value.trim(), 'Module');
  $('#mAssignee').onchange = e => modalField('assignee', e.target.value.trim(), 'Assigned to');
  $('#mPlan').onchange = e => modalField('plan', e.target.value, 'Planned for');
  $$('[data-plan]').forEach(b => b.onclick = () => {
    const v = planDate(b.dataset.plan);
    $('#mPlan').value = v; modalField('plan', v, 'Planned for');
  });
  // steps
  const stepAdd = () => {
    const t = current(); const n = addSteps(t, $('#mStepText').value, $('#mStepWho').value.trim());
    if (!n) return $('#mStepText').focus();
    $('#mStepText').value = ''; $('#mStepText').style.height = ''; render(); $('#mStepText').focus();
    if (n > 1) toast(`➕ ${n} steps added`);
  };
  $('#mStepAdd').onclick = stepAdd;
  $('#mStepText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); stepAdd(); } });
  $('#mStepText').addEventListener('input', e => { const x = e.target; x.style.height = 'auto'; x.style.height = Math.min(x.scrollHeight, 160) + 'px'; });
  $('#mSteps').addEventListener('click', e => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const t = current(), i = +b.closest('.step').dataset.si, st = t.steps[i];
    if (b.dataset.step === 'cycle') {
      setStepStatus(t, st, { pending: 'progress', progress: 'done', done: 'pending' }[st.status]);
    } else if (confirm('Remove this step?')) {
      t.steps.splice(i, 1); log(t, `Step removed: ${st.text}`, 'step'); save(t);
    }
    document.activeElement?.blur?.(); render();
  });
  $('#mSteps').addEventListener('change', e => {
    const row = e.target.closest('.step'); if (!row) return;
    const t = current(), st = t.steps[+row.dataset.si];
    if (e.target.classList.contains('step-text')) { const v = e.target.value.trim(); if (v && v !== st.text) { st.text = v; save(t); } }
    if (e.target.classList.contains('step-who-in')) { const v = e.target.value.trim(); if (v !== (st.who || '')) { log(t, `Step "${st.text}" assigned to ${v || me()}`, 'step'); st.who = v; save(t); } }
    e.target.blur(); render();
  });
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
  // notes keep their formatting (bold, italic, underline, lists, links, emoji, line breaks) — see richnote.js
  $('#mNoteTools').outerHTML = RichNote.toolbar();
  const addNote = () => {
    const box = $('#mNote'), v = RichNote.read(box); if (!v) return;
    const t = current(); (t.notes ||= []).push({ at: now(), text: v.text, html: v.html }); save(t);
    box.innerHTML = ''; render();
  };
  $('#mNote').addEventListener('input', e => { if (!e.target.textContent.trim() && !e.target.querySelector('li')) e.target.innerHTML = ''; });   // shows the hint again
  $('#mNoteAdd').onclick = addNote;
  $('#mNote').addEventListener('keydown', e => { if (RichNote.enterSaves(e)) { e.preventDefault(); addNote(); } });
  $('#mNotes').addEventListener('click', e => {
    const b = e.target.closest('[data-note]'); if (!b) return;
    const row = b.closest('.note'); const i = +row.dataset.ni;
    const t = current(); const n = t.notes?.[i]; if (!n) return;
    const act = b.dataset.note;
    if (act === 'edit') {
      noteEdit = i; render();
      const ta = $('#mNotes').querySelector('.note-edit');
      if (ta) { ta.focus(); const r = document.createRange(); r.selectNodeContents(ta); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    } else if (act === 'cancel') {
      noteEdit = null; render();
    } else if (act === 'save') {
      const v = RichNote.read(row.querySelector('.note-edit'));
      if (!v) { if (confirm('Note is empty — delete it?')) { t.notes.splice(i, 1); log(t, `Note deleted: ${n.text}`); save(t); } noteEdit = null; render(); return; }
      if (v.html !== RichNote.clean(RichNote.editable(n)) || v.text !== n.text) { log(t, v.text === n.text ? 'Note formatting changed' : `Note edited: ${n.text} → ${v.text}`); n.text = v.text; n.html = v.html; n.editedAt = now(); save(t); }
      noteEdit = null; render();
    } else if (act === 'del') {
      if (confirm('Delete this note?')) { t.notes.splice(i, 1); log(t, `Note deleted: ${n.text}`); save(t); noteEdit = null; render(); }
    }
  });
  $('#mNotes').addEventListener('keydown', e => {
    if (!e.target.classList.contains('note-edit')) return;
    if (RichNote.enterSaves(e)) { e.preventDefault(); e.target.closest('.note').querySelector('[data-note="save"]').click(); }
    else if (e.key === 'Escape') { e.preventDefault(); noteEdit = null; render(); }
  });

  // lightbox
  $('#lbClose').onclick = () => ($('#lightbox').hidden = true);
  $('#lightbox').onclick = e => { if (e.target.id === 'lightbox') $('#lightbox').hidden = true; };
  $('#lbCopy').onclick = () => copyImage($('#lbImg').src);

  // header
  $('#btnExport').onclick = exportData;
  $('#btnImport').onclick = () => $('#importFile').click();
  $('#importFile').onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; };
  $('#btnHelp').onclick = () => ($('#help').hidden = false);
  $('#btnHistory').onclick = () => History.open();
  const applyTheme = () => { $('#btnTheme').innerHTML = ic(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'); };
  $('#btnTheme').onclick = () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); applyTheme();
  };
  applyTheme();
  $('#fab').onclick = () => { if (state.page !== 'tasks') setPage('tasks'); window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => q.focus(), 300); };
  $('#help').addEventListener('click', e => { if (e.target.id === 'help' || e.target.closest('[data-close]')) $('#help').hidden = true; });

  // refresh "x min ago" labels every minute
  setInterval(() => { if (!openId && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) render(); }, 60000);
}

/* ---------------- start ---------------- */
(async function start() {
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r)); // all scripts loaded first
  if (!GSheet.viewer) try {
    await DB.open();
    tasks = (await DB.all()) || [];
    journal = (await DB.all('journal')) || [];
    moms = (await DB.all('mom')) || [];
    if (navigator.storage?.persist) navigator.storage.persist(); // ask browser not to auto-clear our data
  } catch (e) {
    toast('Storage not available: ' + e.message);
  }
  paintIcons();
  $('#year').textContent = new Date().getFullYear();
  bind();
  bindMeetings();
  const v = localStorage.getItem('view'); if (['board', 'notepad', 'excel'].includes(v)) setView(v); else if (v === 'grid') setView('excel');
  const pg = localStorage.getItem('page'); if (pg && pg !== 'tasks' && $('#page' + pg[0].toUpperCase() + pg.slice(1))) setPage(pg);
  if (/(^#|&)(manager|view=manager)\b/.test(location.hash) && typeof openManagerView === 'function') openManagerView();   // …#manager opens the Manager view
  if (GSheet.viewer) { await GSheet.startViewer(); return; }   // manager link: view-only, data comes from the Google Sheet
  History.baseline();              // from here on every change is written to History
  const empty = tasks.filter(isBlankTask);   // tidy up empty tasks left behind earlier (each one stays restorable in History)
  if (empty.length) {
    tasks = tasks.filter(t => !isBlankTask(t));
    empty.forEach(t => { DB.del(t.id); Sync.markDeleted(t.id); });
    History.check('Task Desk (empty task removed)');
    setTimeout(() => toast(`🧹 ${plural(empty.length, 'empty task')} removed (#${empty.map(t => t.no).join(', #')}) — it is in History if you need it`), 1500);
  }
  GSheet.bindOwner();
  if (tasks.some(t => planBucket(t) && !t.follow && (!state.person || peopleOf(t).includes(state.person)))) state.status = 'today';   // start on your plan, not the full list
  render();
  let day = todayStr();   // tab left open overnight: Tomorrow becomes Today when you come back to it
  document.addEventListener('visibilitychange', () => { if (!document.hidden && day !== todayStr()) { day = todayStr(); if (!openId) render(); } });
  checkBackup();
  Sync.init();
  if (state.page === 'tasks') $('#qText').focus();
})();
