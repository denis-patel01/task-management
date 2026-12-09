/* Task Desk — Notepad & Excel views (fast, keyboard-first editing).  Designed & built by Denis Patel. */
'use strict';

/* ---------------- shared parsing (typed or pasted words → task fields) ---------------- */
function parseStatusWord(s) {
  s = String(s ?? '').trim().toLowerCase();
  if (/^(p|pend|pending|todo|to do|to-do|open|new|not started)$/.test(s)) return 'pending';
  if (/^(~|\/|ip|wip|prog|progress|in progress|in-progress|inprogress|running|doing|started|active|ongoing)$/.test(s)) return 'progress';
  if (/^(x|d|done|complete|completed|finished|closed|✓|✔)$/.test(s)) return 'done';
  return null;
}
function parsePrioWord(s) {
  s = String(s ?? '').trim().toLowerCase().replace(/^!+/, '');
  if (/^(u|urgent|critical|asap|p1|1)$/.test(s)) return 'urgent';
  if (/^(h|high|important|p2|2)$/.test(s)) return 'high';
  if (/^(m|med|medium|normal|p3|3)$/.test(s)) return 'medium';
  if (/^(l|low|later|p4|4)$/.test(s)) return 'low';
  return null;
}
/** '' → '' · today / tomorrow · 2026-12-09 · 09/12/2026 (day first) · 9 Dec 2026 · null if not a date */
function parseDueWord(s) {
  s = String(s ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'today') return todayStr();
  if (s === 'tomorrow' || s === 'tmrw') return addDays(todayStr(), 1);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3], d = +m[1], mo = +m[2];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return null;
  }
  const t = Date.parse(s);
  return isNaN(t) ? null : dstr(new Date(t));
}

/** new task from the Notepad / Excel views; uses the current filters as defaults so it stays visible */
function sheetCreate(f, i = 0) {
  const t = quickCreate(f.text || '', {
    title: f.title || '',
    prio: f.prio || 'medium', module: f.module ?? state.module ?? '', who: f.who || '', assignee: f.assignee || defaultAssignee(),
    due: f.due || '', plan: state.status === 'today' ? todayStr() : '', createdAt: now() + i,
  });
  if (f.status && f.status !== 'pending') setStatus(t, f.status);
  return t;
}
function undoCreate(made) {
  const ids = new Set(made.map(t => t.id));
  tasks = tasks.filter(t => !ids.has(t.id));
  made.forEach(t => { DB.del(t.id); Sync.markDeleted(t.id); });
  render();
}
function editTask(t, k, v) {
  if (k === 'status') { setStatus(t, v); return; }
  if ((t[k] || '') === v) return;
  const lbl = { title: `Title: ${v || '—'}`, text: 'Description edited', prio: `Priority: ${PRIO_LABEL[t.prio]} → ${PRIO_LABEL[v]}`, module: `Module: ${v || '—'}`,
    who: `Asked by: ${v || '—'}`, assignee: `Assigned to: ${v || me()}`, due: `Due: ${v || 'none'}` }[k];
  log(t, lbl); t[k] = v; save(t);
}

/* =====================================================================
   NOTEPAD — every task is one line of plain text. Type, paste, Ctrl+S.
   [ ] #12 Fix the printer  !high
   ===================================================================== */
const NP = { base: '', dirty: false, list: [], timer: 0 };
const BOX = { pending: '[ ]', progress: '[~]', done: '[x]' };
const NP_HELP = '// [ ] pending   [~] in progress   [x] done   ·   add !urgent !high !low   ·   new line = new task   ·   Ctrl+S saves';

function npLine(t) {
  const [first, ...rest] = String(t.text).split('\n');
  return `${BOX[t.status]} #${t.no} ${first}${t.prio !== 'medium' ? '  !' + t.prio : ''}` + rest.map(l => '\n    ' + l).join('');
}
const npText = list => [NP_HELP, '', ...list.map(npLine), '', ''].join('\n');

function npParse(text) {
  const items = [];
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    if (/^(\s{2,}|\t)/.test(raw) && items.length && !/^\[/.test(trimmed)) { items[items.length - 1].more.push(trimmed); continue; } // indented = same task
    let line = trimmed, status = null, no = null, prio = null, m;
    if ((m = line.match(/^\[\s*([xX~\/✓✔-]?)\s*\]\s*/))) {
      status = !m[1] ? 'pending' : /[xX✓✔]/.test(m[1]) ? 'done' : 'progress';
      line = line.slice(m[0].length);
    } else line = line.replace(BULLET, '');
    if ((m = line.match(/^#(\d+)\b\s*/))) { no = +m[1]; line = line.slice(m[0].length); }
    line = line.replace(/(^|\s)!(urgent|high|medium|med|low)\b/i, (_, sp, p) => { prio = parsePrioWord(p); return sp; }).trim();
    items.push({ no, status, prio, text: line, more: [] });
  }
  return items.map(it => ({ ...it, text: [it.text, ...it.more].join('\n').trim() }));
}

function npDiff(text) {
  const byNo = new Map(tasks.map(t => [t.no, t])), seen = new Set(), changes = [], adds = [];
  for (const it of npParse(text)) {
    const t = it.no != null && !seen.has(it.no) ? byNo.get(it.no) : null;
    if (t) {
      seen.add(t.no);
      const ch = {};
      if (it.text && it.text !== t.text) ch.text = it.text;
      if (it.status && it.status !== t.status) ch.status = it.status;
      if ((it.prio || 'medium') !== t.prio) ch.prio = it.prio || 'medium';
      if (Object.keys(ch).length) changes.push([t, ch]);
    } else if (it.text) adds.push({ text: it.text, status: it.status || 'pending', prio: it.prio || 'medium' });
  }
  const removed = NP.list.filter(t => !seen.has(t.no)).length;
  return { changes, adds, removed };
}

function npSave(quiet) {
  const ta = $('#npText');
  if (!ta || !NP.dirty) { if (!quiet) toast('Nothing to save'); return; }
  const { changes, adds } = npDiff(ta.value);
  for (const [t, ch] of changes) for (const k of ['text', 'prio', 'status']) if (ch[k] != null) editTask(t, k, ch[k]);
  const made = adds.map((a, i) => sheetCreate(a, i));
  NP.dirty = false;
  if (state.view === 'notepad') render();
  const parts = [made.length && plural(made.length, 'task') + ' added', changes.length && plural(changes.length, 'task') + ' updated'].filter(Boolean);
  if (parts.length) toast('✅ ' + parts.join(' · '), made.length ? 'Undo' : null, made.length ? () => undoCreate(made) : null);
  else if (!quiet) toast('Saved — nothing changed');
}
/** called before leaving the Notepad view, so nothing typed is ever lost */
function npFlush() { if (NP.dirty) npSave(true); }
window.addEventListener('beforeunload', e => { if (NP.dirty) { e.preventDefault(); e.returnValue = ''; } });

function npStatus() {
  const ta = $('#npText'); if (!ta) return;
  const before = ta.value.slice(0, ta.selectionStart).split('\n');
  $('#npPos').textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
  let info = plural(NP.list.length, 'task');
  if (NP.dirty) {
    const { changes, adds, removed } = npDiff(ta.value);
    info += ` · <b>${adds.length} new · ${changes.length} changed</b>` + (removed ? ` · <span class="warn" data-tip="Removing a line here never deletes a task. Open the task to delete it.">${removed} line${removed > 1 ? 's' : ''} removed (not deleted)</span>` : '');
  }
  $('#npInfo').innerHTML = info;
  $('#npName').textContent = (NP.dirty ? '*' : '') + 'tasks.txt';
  $('#npSave').classList.toggle('hot', NP.dirty);
}

function renderNotepad(list) {
  const el = $('#notepad');
  if (!el.firstElementChild) {
    el.innerHTML = `
      <div class="np-bar">
        <span class="np-ic">${ic('file')}</span><b id="npName">tasks.txt</b><span class="muted hide-sm">— Notepad</span><span class="spacer"></span>
        <button class="np-btn" id="npHelpBtn" title="How to write">${ic('help')}<span class="hide-sm">How to write</span></button>
        <button class="np-btn" id="npCopy" title="Copy everything">${ic('copy')}<span class="hide-sm">Copy all</span></button>
        <button class="np-btn" id="npReset" title="Throw away unsaved edits">${ic('undo')}<span class="hide-sm">Discard</span></button>
        <button class="np-btn save" id="npSave">${ic('check')}Save <kbd class="kbd-light hide-sm">Ctrl S</kbd></button>
      </div>
      <div class="np-help" id="npHelp" hidden>
        <div><code>[ ]</code> pending · <code>[~]</code> in progress · <code>[x]</code> done — change the mark to change the status.</div>
        <div>Type a new line anywhere (with or without <code>[ ]</code>, numbers or bullets) — it becomes a new task when you save.</div>
        <div>Add <code>!urgent</code>, <code>!high</code> or <code>!low</code> at the end for priority. Indent a line to continue the task above.</div>
        <div>Keep the <code>#12</code> number — it tells Task Desk which task the line is. Removing a line never deletes a task.</div>
      </div>
      <textarea id="npText" class="np-text" spellcheck="false" autocomplete="off" aria-label="Tasks as plain text"></textarea>
      <div class="np-foot"><span id="npPos">Ln 1, Col 1</span><span id="npInfo"></span><span class="spacer"></span><span class="hide-sm">Plain text</span><span>UTF-8</span></div>`;
    const ta = $('#npText');
    ta.addEventListener('input', () => { NP.dirty = ta.value !== NP.base; clearTimeout(NP.timer); NP.timer = setTimeout(npStatus, 250); });
    ['keyup', 'click'].forEach(ev => ta.addEventListener(ev, () => { const b = ta.value.slice(0, ta.selectionStart).split('\n'); $('#npPos').textContent = `Ln ${b.length}, Col ${b[b.length - 1].length + 1}`; }));
    ta.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'Enter')) { e.preventDefault(); npSave(); }
      else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '    '); }
    });
    ta.addEventListener('blur', () => { clearTimeout(NP.timer); NP.timer = setTimeout(() => { if (state.view === 'notepad' && document.activeElement !== ta) npFlush(); }, 4000); });
    $('#npSave').onclick = () => npSave();
    $('#npReset').onclick = () => { if (!NP.dirty || confirm('Throw away the changes you typed?')) { NP.dirty = false; render(); } };
    $('#npCopy').onclick = () => copyOut(ta.value.split('\n').filter(l => !l.startsWith('//')).join('\n').trim(), '📋 Copied — paste it in Notepad, WhatsApp or email');
    $('#npHelpBtn').onclick = () => { $('#npHelp').hidden = !$('#npHelp').hidden; };
  }
  const ta = $('#npText');
  if (!NP.dirty) {                 // never overwrite what you are typing
    NP.list = list;
    NP.base = npText(list);
    if (ta.value !== NP.base) {
      const pos = ta.selectionStart;
      ta.value = NP.base;
      if (document.activeElement === ta) ta.selectionStart = ta.selectionEnd = Math.min(pos, ta.value.length);
    }
  }
  npStatus();
}

/* =====================================================================
   EXCEL — a real spreadsheet: click a cell and type, Tab / Enter to move,
   paste rows straight from Excel or Google Sheets.
   ===================================================================== */
const XL = { sort: null, pending: false };
const XL_COLS = [
  { k: 'no', label: 'No.', w: 64, pct: 5, ro: true },
  { k: 'title', label: 'Title', w: 200, pct: 17 },
  { k: 'text', label: 'Description', w: 360, pct: 33 },
  { k: 'status', label: 'Status', w: 118, pct: 8 },
  { k: 'prio', label: 'Priority', w: 98, pct: 7 },
  { k: 'module', label: 'Module', w: 140, pct: 12 },
  { k: 'who', label: 'Asked by', w: 120, pct: 7 },
  { k: 'assignee', label: 'Assigned to', w: 124, pct: 7 },
  { k: 'due', label: 'Due', w: 110, pct: 7 },
];
const XL_EDIT = XL_COLS.filter(c => !c.ro).map(c => c.k);
const XL_BLANK = 6;
const XL_ALIAS = { title: /^(title|subject|summary|name|short title)$/, text: /^(task|tasks|description|details|item|work|to ?do)$/, status: /^(status|state)$/, prio: /^(priority|prio)$/,
  module: /^(module|project|area)$/, who: /^(asked by|requested by|requester|who asked|from)$/, assignee: /^(assigned to|assignee|owner|developer|dev)$/, due: /^(due|due date|deadline)$/ };
const colLetter = i => String.fromCharCode(65 + i);

function xlShow(t, k) {
  if (!t) return '';
  if (k === 'status') return STATUS_LABEL[t.status];
  if (k === 'prio') return PRIO_LABEL[t.prio];
  return t[k] || '';
}
/** typed text → stored value; undefined means "not understood" */
function xlParse(k, raw) {
  const v = k === 'text' || k === 'title' ? String(raw).replace(/\r/g, '').trim() : String(raw).replace(/\s+/g, ' ').trim();
  if (k === 'status') return v ? parseStatusWord(v) ?? undefined : 'pending';
  if (k === 'prio') return v ? parsePrioWord(v) ?? undefined : 'medium';
  if (k === 'due') return parseDueWord(v) ?? undefined;
  return v;
}
const XL_HINT = { status: 'Status can be Pending, In progress or Done (or p / ip / d)', prio: 'Priority can be Urgent, High, Medium or Low (or u / h / m / l)', due: 'Use a date like 2026-12-09, 09/12/2026, today or tomorrow' };

function xlSorted(list) {
  const S = XL.sort; if (!S) return list;
  const val = {
    no: t => t.no, title: t => (t.title || '~').toLowerCase(), text: t => t.text.toLowerCase(), status: t => ({ pending: 0, progress: 1, done: 2 })[t.status], prio: t => PRIO_RANK[t.prio],
    module: t => (t.module || '~').toLowerCase(), who: t => (t.who || '~').toLowerCase(), assignee: t => (t.assignee || '~').toLowerCase(), due: t => t.due || '9999',
  }[S.k];
  return [...list].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * S.dir);
}

function xlRow(t, n) {
  const cells = XL_COLS.map(c => {
    if (c.k === 'no') return `<td class="xno">${t ? `<button class="xl-open" data-open="${t.id}" title="Open task">#${t.no}</button>` : ''}</td>`;
    const ov = t && c.k === 'due' && isOverdue(t) ? ' over' : '';
    return `<td><div class="xc${ov}" contenteditable="plaintext-only" data-k="${c.k}" spellcheck="false">${esc(xlShow(t, c.k))}</div></td>`;
  }).join('');
  return `<tr ${t ? `data-id="${t.id}" class="s-${t.status} p-${t.prio}"` : 'data-new="1"'}><th class="xrow">${n}</th>${cells}</tr>`;
}

function renderExcel(list) {
  const el = $('#excel');
  if (el.contains(document.activeElement) && document.activeElement.matches('.xc')) { XL.pending = true; return; } // don't rebuild under your cursor
  XL.pending = false;
  list = xlSorted(list);
  XL.list = list;
  const S = XL.sort;
  el.innerHTML = `
    <div class="xl-bar">
      <span class="xl-ic">${ic('table')}</span><b>tasks</b><span class="muted hide-sm">— Sheet</span><span class="spacer"></span>
      <button class="np-btn" id="xlCopy" title="Copy the whole sheet — paste straight into Excel">${ic('copy')}<span class="hide-sm">Copy all</span></button>
      <button class="np-btn" id="xlCsv" title="Download as CSV (opens in Excel)">${ic('download')}<span class="hide-sm">CSV</span></button>
    </div>
    <div class="xl-fx"><span class="xl-ref" id="xlRef">B2</span><span class="xl-fx-i">fx</span><span class="xl-fxv" id="xlFx"></span></div>
    <div class="xl-scroll"><table class="xl">
      <colgroup><col class="xl-rowno">${XL_COLS.map(c => `<col style="width:${c.pct}%">`).join('')}</colgroup>
      <thead><tr><th class="xcorner"></th>${XL_COLS.map((c, i) => `<th>${colLetter(i)}</th>`).join('')}</tr></thead>
      <tbody>
        <tr class="xhead"><th class="xrow">1</th>${XL_COLS.map(c => `<td data-sort="${c.k}" title="Click to sort">${c.label}${S?.k === c.k ? (S.dir > 0 ? ' ▲' : ' ▼') : ''}</td>`).join('')}</tr>
        ${list.map((t, i) => xlRow(t, i + 2)).join('')}
        ${Array.from({ length: XL_BLANK }, (_, i) => xlRow(null, list.length + i + 2)).join('')}
      </tbody>
    </table></div>
    <div class="xl-foot"><span class="xl-tab">Tasks</span><span class="muted hide-sm">Click a cell and type · Tab / Enter to move · paste rows from Excel · type in an empty row to add</span><span class="spacer"></span><span id="xlCount">Count: ${list.length}</span></div>`;
  $('#xlCopy').onclick = () => copyOut(xlTSV(list), `📋 ${plural(list.length, 'row')} copied — paste into Excel`);
  $('#xlCsv').onclick = () => downloadFile(`tasks-${todayStr()}.csv`, tasksCSV(list));
}
function xlTSV(list) {
  const cell = v => /[\t\n"]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v;
  return [XL_COLS.map(c => c.label), ...list.map(t => XL_COLS.map(c => c.k === 'no' ? t.no : xlShow(t, c.k)))].map(r => r.map(v => cell(String(v))).join('\t')).join('\n');
}

/* ---- cell navigation ---- */
const xlRows = () => $$('#excel tbody tr:not(.xhead)');
function xlPos(cell) { const tr = cell.closest('tr'); return { r: xlRows().indexOf(tr), c: XL_EDIT.indexOf(cell.dataset.k) }; }
function xlCell(r, c) { return xlRows()[r]?.querySelector(`.xc[data-k="${XL_EDIT[c]}"]`); }
function xlGo(r, c) {
  const cell = xlCell(Math.max(0, r), Math.max(0, Math.min(XL_EDIT.length - 1, c)));
  if (!cell) return;
  cell.focus();
  const rg = document.createRange(); rg.selectNodeContents(cell);      // Excel-style: typing replaces the cell
  const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
}

/** save one cell. Returns false when the value was not understood (cell is put back). */
function xlCommit(cell) {
  const k = cell.dataset.k, tr = cell.closest('tr'), raw = cell.innerText;
  if (raw === cell.dataset.orig) return true;
  const v = xlParse(k, raw);
  if (v === undefined) { toast(XL_HINT[k]); cell.textContent = cell.dataset.orig ?? ''; return false; }
  let t = tasks.find(x => x.id === tr.dataset.id);
  if (t) {
    const before = t[k];
    editTask(t, k, v);
    if ((k === 'title' || k === 'text') && isBlankTask(t)) {   // title and description both cleared → the task is deleted
      t[k] = before;                                           // so Undo (and History) bring it back with its words
      removeTask(t);
      setTimeout(() => { if ($('#excel').contains(document.activeElement)) document.activeElement.blur(); render(); }, 0);
      return true;
    }
  }
  else {
    const f = xlRowFields(tr);
    if (!f) return true;                 // no task text yet — wait for it
    t = sheetCreate(f);
    tr.dataset.id = t.id; delete tr.dataset.new;
    tr.querySelector('.xno').innerHTML = `<button class="xl-open" data-open="${t.id}" title="Open task">#${t.no}</button>`;
    const tb = tr.parentElement; tb.insertAdjacentHTML('beforeend', xlRow(null, tb.children.length + 1));
    toast(`✅ Task #${t.no} added`, 'Undo', () => undoCreate([t]));
    const cnt = $('#xlCount'); if (cnt) cnt.textContent = 'Count: ' + $$('#excel tr[data-id]').length;
  }
  tr.className = `s-${t.status} p-${t.prio}`;
  $$('.xc', tr).forEach(c => { if (c !== document.activeElement || c === cell) { c.textContent = xlShow(t, c.dataset.k); c.dataset.orig = c.textContent; } });
  renderStats();
  return true;
}
/** fields typed into a not-yet-saved row; null until the Task cell has text */
function xlRowFields(tr) {
  const f = {};
  for (const c of $$('.xc', tr)) { const v = xlParse(c.dataset.k, c.innerText); if (v !== undefined) f[c.dataset.k] = v; }
  return f.text || f.title ? f : null;
}

document.addEventListener('focusin', e => {
  const cell = e.target.closest?.('#excel .xc'); if (!cell) return;
  cell.dataset.orig = cell.innerText;
  const { r, c } = xlPos(cell);
  $('#xlRef').textContent = colLetter(c + 1) + (r + 2);
  $('#xlFx').textContent = cell.innerText;
});
document.addEventListener('input', e => { if (e.target.closest?.('#excel .xc')) $('#xlFx').textContent = e.target.innerText; });
document.addEventListener('focusout', e => {
  const cell = e.target.closest?.('#excel .xc'); if (!cell) return;
  xlCommit(cell);
  setTimeout(() => { if (XL.pending && !$('#excel').contains(document.activeElement)) render(); }, 0);
});
document.addEventListener('keydown', e => {
  const cell = e.target.closest?.('#excel .xc'); if (!cell) return;
  const { r, c } = xlPos(cell), multi = cell.innerText.includes('\n');
  if (e.key === 'Enter' && (e.altKey || e.shiftKey)) { e.preventDefault(); document.execCommand('insertLineBreak'); return; } // new line inside the cell
  if (e.key === 'Enter') { e.preventDefault(); xlGo(r + (e.ctrlKey ? 0 : 1), c); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    const n = c + (e.shiftKey ? -1 : 1);
    if (n >= XL_EDIT.length) xlGo(r + 1, 0); else if (n < 0) xlGo(r - 1, XL_EDIT.length - 1); else xlGo(r, n);
    return;
  }
  if (e.key === 'Escape') { cell.textContent = cell.dataset.orig ?? ''; cell.blur(); return; }
  if (!multi && e.key === 'ArrowDown') { e.preventDefault(); xlGo(r + 1, c); }
  if (!multi && e.key === 'ArrowUp') { e.preventDefault(); xlGo(r - 1, c); }
});
document.addEventListener('mousedown', e => {          // a click anywhere in a cell box edits that cell
  const td = e.target.closest?.('#excel td'); if (!td || e.target.closest('.xc, button')) return;
  const c = td.querySelector('.xc'); if (c) { e.preventDefault(); c.focus(); }
});
document.addEventListener('click', e => {
  const h = e.target.closest('#excel td[data-sort]'); if (!h) return;
  const k = h.dataset.sort;
  XL.sort = XL.sort?.k === k ? (XL.sort.dir > 0 ? { k, dir: -1 } : null) : { k, dir: 1 };
  render();
});

/* ---- paste: one value fills the cell, a block of rows/columns fills the sheet ---- */
function parseTSV(s) {
  const rows = []; let row = [], cell = '', q = false;
  s = s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '' && s.indexOf('"', i + 1) > 0) q = true;
    else if (ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell); rows.push(row);
  return rows.filter(r => r.some(x => x.trim()));
}
document.addEventListener('paste', e => {
  const cell = e.target.closest?.('#excel .xc'); if (!cell) return;
  const text = e.clipboardData?.getData('text/plain') ?? '';
  e.preventDefault();
  if (!/[\t\n]/.test(text.trim())) { document.execCommand('insertText', false, text.trim()); return; }
  let rows = parseTSV(text);
  // a header row (Task, Status, …) maps columns by name; otherwise fill from this cell rightwards
  const { r: r0, c: c0 } = xlPos(cell);
  let keys = null;
  const head = rows[0].map(h => Object.keys(XL_ALIAS).find(k => XL_ALIAS[k].test(h.trim().toLowerCase())));
  if (head.filter(Boolean).length >= 2) { keys = head; rows = rows.slice(1); }
  keys ||= rows[0].map((_, i) => XL_EDIT[c0 + i]);
  const trs = xlRows(), made = [], bad = new Set(), before = [];
  let updated = 0;
  rows.forEach((vals, i) => {
    const tr = trs[r0 + i], t = tr && tasks.find(x => x.id === tr.dataset.id);
    const f = {};
    vals.forEach((raw, j) => {
      const k = keys[j]; if (!k) return;
      const v = xlParse(k, k === 'text' ? raw.replace(BULLET, '') : raw);
      if (v === undefined) bad.add(k); else f[k] = v;
    });
    if (t) {
      let n = 0;
      before.push([t, Object.fromEntries(XL_EDIT.map(k => [k, t[k]]))]);
      for (const k of Object.keys(f)) if (f[k] !== (k === 'status' || k === 'prio' ? t[k] : t[k] || '')) { if (k !== 'text' || f[k]) { editTask(t, k, f[k]); n++; } }
      if (n) updated++;
    } else if (f.text || f.title) made.push(sheetCreate(f, made.length));
  });
  cell.blur();
  render();
  const parts = [made.length && plural(made.length, 'task') + ' added', updated && plural(updated, 'task') + ' updated'].filter(Boolean);
  const undo = () => {             // puts overwritten rows back exactly as they were, and removes added ones
    for (const [t, old] of before) {
      if (XL_EDIT.every(k => t[k] === old[k])) continue;
      if (t.status !== old.status) setStatus(t, old.status);
      Object.assign(t, old); log(t, 'Paste undone'); save(t);
    }
    undoCreate(made);
  };
  toast((parts.length ? '✅ ' + parts.join(' · ') : 'Nothing to paste') + (bad.size ? ' · some values skipped' : ''),
    parts.length ? 'Undo' : null, parts.length ? undo : null);
  setTimeout(() => xlGo(r0, c0), 0);
});
