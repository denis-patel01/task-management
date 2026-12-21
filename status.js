/* Task Desk — Status report: a simple list for a manager, in two parts.
   Left:  "Work log" — day by day (newest first), every task worked on that day, done or not.
   Right: "Open work" — in progress first, then pending, in the order arranged on the Overview page.
   Designed & built by Denis Patel. */
'use strict';

const SR = {
  person: null,                                       // null = follow the person picked at the top-right
  module: '', prio: '', q: '',
  days: 14,                                           // how many work-log days are shown ("Show older days" adds more)
  open: {},                                           // folded sections the user opened/closed: key → true/false
};
/* "Pending" sounds late; on this page queued work is called "Up next" */
const SR_LABEL = { pending: 'Up next', progress: 'In progress', done: 'Completed' };
const OPEN_DAYS = 3;                                  // the newest days start open, older ones folded
const isOpen = (key, dflt) => (key in SR.open ? SR.open[key] : dflt);
/* one foldable section: <details> remembers its state across re-draws (filters, search…) */
const fold = (col, key, dflt, head, body, cls = '') =>
  `<details class="sr-acc ${cls}" data-col="${col}" data-key="${key}" ${isOpen(key, dflt) ? 'open' : ''}><summary>${ic('right')}${head}</summary>${body}</details>`;
const foldBtn = col => `<button class="soft-btn small sr-foldall no-print" data-foldall="${col}"></button>`;
function syncFoldBtns() {   // "Collapse all" while anything is open, else "Expand all"
  $$('[data-foldall]').forEach(b => {
    const anyOpen = $$(`.sr-acc[data-col="${b.dataset.foldall}"]`).some(d => d.open);
    b.innerHTML = anyOpen ? `${ic('left')}<span>Collapse all</span>` : `${ic('right')}<span>Expand all</span>`;
    b.dataset.state = anyOpen ? 'open' : 'closed';
    b.hidden = !$(`.sr-acc[data-col="${b.dataset.foldall}"]`);
  });
}

const fmtD = (s, o = { day: 'numeric', month: 'short' }) => new Date(s + 'T12:00:00').toLocaleDateString(undefined, o);
const tsDay = ts => ts ? dstr(ts) : '';
const dayHead = k => {   // "14-Dec-2026" + "Today · Monday"
  const [y, m, d] = k.split('-'), mon = new Date(k + 'T12:00:00').toLocaleDateString('en-GB', { month: 'short' });
  const n = niceDate(k), wd = fmtD(k, { weekday: 'long' });
  return { label: `${+d}-${mon}-${y}`, sub: ['Today', 'Yesterday'].includes(n) ? `${n} · ${wd}` : wd };
};

/* ---------- which tasks are in the report (person / module / priority / search) ---------- */
function srTasks() {
  const person = SR.person ?? state.person ?? '';
  const q = SR.q.trim().toLowerCase();
  return tasks.filter(t => {
    if (person && !peopleOf(t).includes(person)) return false;
    if (SR.module && (t.module || '') !== SR.module) return false;
    if (SR.prio && t.prio !== SR.prio) return false;
    if (q && ![t.no, t.title, t.text, t.module, t.who, t.assignee, ...stepsOf(t).map(s => s.text), ...(t.notes || []).map(n => n.text)].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });
}

/* ---------- "did I work on it that day?" ----------
   Task Desk writes a dated line in each task's History for every change. A task counts as worked on
   for a day only when that day has real progress: started, completed, a step started or done, or a
   note/update written. Creating or editing a task (title, description, dates, priority, screenshots,
   adding steps, colour…) is planning, not work, so it does not count. */
const WORK = {
  done: { order: 0, label: 'Completed', cls: 'w-done', icon: 'checkCircle' },
  step: { order: 1, label: 'Step done', cls: 'w-step', icon: 'check' },
  start: { order: 2, label: 'Started', cls: 'w-start', icon: 'play' },
  note: { order: 3, label: 'Note', cls: 'w-note', icon: 'msg' },
  drop: { order: 4, label: 'Dropped', cls: 'w-drop', icon: 'ban' },   // marked "Not needed": closed on purpose, not work done
};
function workKind(l) {
  const k = l.k || (/→ Completed/.test(l.text) ? 'done' : /→ In Progress/.test(l.text) ? 'start' : '');
  if (k === 'done') return 'done';
  if (k === 'start' || k === 'step-start') return 'start';
  if (k === 'step-done') return 'step';
  if (k === 'drop') return 'drop';
  return '';   // created, edited, rescheduled, steps added… = not work
}
function workLog(list) {
  const days = {};   // 'YYYY-MM-DD' → Map(task → { kinds: {kind: count}, last: ts, notes: [text] })
  const add = (ts, t, kind, note) => {
    if (!ts || !kind) return;
    const d = tsDay(ts), m = (days[d] ||= new Map());
    const e = m.get(t) || { kinds: {}, last: 0, steps: [], notes: [] };
    e.kinds[kind] = (e.kinds[kind] || 0) + 1; e.last = Math.max(e.last, ts);
    if (note) e.notes.push(note);   // the note itself, so it can be shown with its formatting
    m.set(t, e);
  };
  for (const t of list) {
    const stepLogged = new Set();
    for (const l of t.log || []) {
      const k = workKind(l);
      if (k === 'step') stepLogged.add(tsDay(l.at));
      add(l.at, t, k);
    }
    for (const n of t.notes || []) add(n.at, t, 'note', n);
    // older tasks may have a finished step without a History line
    for (const s of stepsOf(t)) if (s.doneAt && !stepLogged.has(tsDay(s.doneAt))) add(s.doneAt, t, 'step');
    if (t.completedAt && !(t.log || []).some(l => workKind(l) === 'done' && tsDay(l.at) === tsDay(t.completedAt))) add(t.completedAt, t, 'done');
  }
  return Object.keys(days).sort().reverse().map(d => ({
    d, items: [...days[d]].map(([t, e]) => ({ t, ...e }))
      .sort((a, b) => !!b.kinds.done - !!a.kinds.done || b.last - a.last),
  }));
}

/* ---------- rows ---------- */
function srWhen(t) {
  const parts = [];
  if (t.startedAt) parts.push(`Started ${fmtD(tsDay(t.startedAt))}`); else parts.push(`Added ${fmtD(tsDay(t.createdAt))}`);
  if (t.plan && t.status === 'pending') parts.push(`planned ${niceDate(t.plan)}`);
  if (t.due) parts.push(isOverdue(t) ? `<b class="sr-late">overdue · was due ${fmtD(t.due)}</b>` : `due ${niceDate(t.due)}`);
  return parts.join(' · ');
}
/* how long a task took, or how long it has been open — counted in calendar days */
const daysBetween = (a, b) => Math.round((dayStart(b) - dayStart(a)) / 864e5);
function ageInfo(t) {
  const added = tsDay(t.createdAt);
  if (t.status === 'done') {
    const n = Math.max(0, daysBetween(added, tsDay(t.completedAt || t.updatedAt || t.createdAt)));
    return { n, done: true, text: n ? `Took ${plural(n, 'day')}` : 'Done same day', short: n ? `took ${plural(n, 'day')}` : 'done same day',
      tip: `Added ${fmtD(added)} → completed ${fmtD(tsDay(t.completedAt || t.createdAt))}` };
  }
  const n = Math.max(0, daysBetween(added, todayStr()));
  return { n, done: false, text: n ? `Open ${plural(n, 'day')}` : 'Added today', short: n ? `open ${plural(n, 'day')}` : 'added today',
    tip: `Added ${fmtD(added)} — ${n ? plural(n, 'day') + ' ago' : 'today'}` };
}
const ageChip = t => { if (t.dropped) return `<span class="age" title="Marked not needed${t.droppedAt ? ' on ' + fmtD(tsDay(t.droppedAt)) : ''}">${ic('ban')}Not needed</span>`; const a = ageInfo(t);
  return `<span class="age ${a.done ? 'age-done' : a.n >= 14 ? 'age-old' : a.n >= 7 ? 'age-mid' : ''}" title="${a.tip}">${ic(a.done ? 'checkCircle' : 'clock')}${a.text}</span>`; };
const stepsInfo = t => { const st = stepsOf(t), sd = st.filter(x => x.status === 'done').length; return { n: st.length, sd, pct: st.length ? Math.round(sd / st.length * 100) : 0 }; };
const chips = t => `${t.module ? `<span class="chip mod">${ic('folder')}${esc(t.module)}</span>` : ''}
  <span class="chip prio p-${t.prio}"><span class="dot"></span>${PRIO_LABEL[t.prio]}</span>`;

/* a task in the work log, with what was done on that day */
function logRow({ t, kinds, notes }, sr) {
  const tags = Object.keys(kinds).sort((a, b) => WORK[a].order - WORK[b].order).map(k => {
    const n = kinds[k], w = WORK[k];
    const label = k === 'step' && n > 1 ? `${n} steps done` : k === 'note' && n > 1 ? `${n} notes` : w.label;
    return `<span class="wtag ${w.cls}">${ic(w.icon)}${label}</span>`;
  }).join('');
  const now = t.dropped ? 'Not needed' : SR_LABEL[t.status];
  const isCol = typeof collapsed !== 'undefined' && collapsed.has(t.id);
  return `<article class="sr-row compact s-${t.status}${isCol ? ' collapsed' : ''}" data-open="${t.id}" tabindex="0">
    <div class="sr-main">
      <div class="sr-title"><button class="sr-fold" data-act2 data-fold="${t.id}" aria-expanded="${!isCol}" title="${isCol ? 'Expand this task' : 'Collapse to just the title'}">${ic('chevron')}</button>${sr ? `<span class="task-sr" title="Serial number">${sr}</span>` : ''}<span class="sr-no">#${t.no}</span>${esc(taskLabel(t))}</div>
      <div class="sr-meta">${tags}<span class="sr-now s-${t.status}" title="Status today">now: ${now}</span>${ageChip(t)}${chips(t)}</div>
      ${notes.length ? `<div ${NoteFold.attrs(t, notes[notes.length - 1], 'sr-note')}>${ic('msg')}<div class="nfold-body">${RichNote.view(notes[notes.length - 1])}</div>${NoteFold.ind()}</div>` : ''}
    </div>
  </article>`;
}

/* an open task (right column) */
function openRow(t, sr) {
  const s = stepsInfo(t), devs = peopleOf(t), lastNote = (t.notes || []).slice(-1)[0];
  const isCol = typeof collapsed !== 'undefined' && collapsed.has(t.id);
  return `<article class="sr-row s-${t.status}${isCol ? ' collapsed' : ''}" data-open="${t.id}" tabindex="0">
    <span class="sr-ic">${ic(STATUS_ICON[t.status])}</span>
    <div class="sr-main">
      <div class="sr-title"><button class="sr-fold" data-act2 data-fold="${t.id}" aria-expanded="${!isCol}" title="${isCol ? 'Expand this task' : 'Collapse to just the title'}">${ic('chevron')}</button>${sr ? `<span class="task-sr" title="Serial number">${sr}</span>` : ''}<span class="sr-no">#${t.no}</span>${esc(taskLabel(t))}</div>
      <div class="sr-meta">
        <span class="sr-when">${ic('calendar')}<span>${srWhen(t)}</span></span>
        ${ageChip(t)}${chips(t)}
        ${t.verify ? `<span class="chip verify">${ic('rocket')}Deploy &amp; test pending</span>` : ''}
        ${t.who ? `<span class="sr-ask">asked by <b>${esc(t.who)}</b></span>` : ''}
      </div>
      ${lastNote ? `<div ${NoteFold.attrs(t, lastNote, 'sr-note')}>${ic('msg')}<div class="nfold-body">${RichNote.view(lastNote)}</div>${NoteFold.ind()}</div>` : ''}
    </div>
    <div class="sr-side">
      ${s.n ? `<div class="sr-steps" title="${s.sd} of ${s.n} steps done"><span class="sr-ring" style="--pct:${s.pct}"><b>${s.pct}%</b></span><span class="muted">${s.sd}/${s.n}</span></div>` : ''}
      <div class="sr-people" title="${esc(devs.join(', '))}">${devs.slice(0, 2).map(avatar).join('')}</div>
    </div>
  </article>`;
}
/* in progress first, then pending — each in "My order" from the Overview page */
function openWork(list) {
  const ord = (a, b) => posOf(a) - posOf(b) || a.createdAt - b.createdAt;
  const live = list.filter(t => !t.dropped);   // "Not needed" tasks are not open work
  return { prog: live.filter(t => t.status === 'progress').sort(ord), pend: live.filter(t => t.status === 'pending').sort(ord) };
}

/* ---------- page ---------- */
function renderStatus() {
  const allMods = [...new Set(tasks.map(t => t.module).filter(Boolean))].sort();
  const allDevs = [...new Set([me(), ...tasks.flatMap(peopleOf)])].sort();
  const person = SR.person ?? state.person ?? '';

  $('#pageManager').innerHTML = `
    <section class="sr-hero">
      <div class="sr-hero-who">
        ${person ? avatar(person) : `<span class="sr-team">${ic('users')}</span>`}
        <div>
          <div class="sr-kicker">Work status report</div>
          <h1>${person ? esc(person) : 'Whole team'}</h1>
          <p id="srSubtitle" class="muted"></p>
        </div>
      </div>
      <div class="sr-hero-actions no-print">
        <button class="soft-btn small" id="srCopy" title="Copy the report as text, ready to paste in WhatsApp / email">${ic('copy')}<span>Copy as text</span></button>
        <button class="soft-btn small" id="srPrint" title="Print, or save as PDF">${ic('file')}<span>PDF / Print</span></button>
        <button class="soft-btn small" id="srCsv" title="Download for Excel">${ic('download')}<span>Excel</span></button>
      </div>
      <div class="sr-bar" id="srBar"></div>
    </section>

    <section class="sr-filters no-print">
      <div class="sr-fline">
        <div class="search sr-search">${ic('search')}<input id="srQ" type="search" placeholder="Search tasks, steps, notes…" value="${esc(SR.q)}" autocomplete="off"></div>
        <select id="srPerson" class="select" title="Whose work"><option value="">Everyone</option>${allDevs.map(n => `<option ${n === person ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select id="srModule" class="select" title="Module / project"><option value="">All modules</option>${allMods.map(n => `<option ${n === SR.module ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        ${NoteFold.btn()}
        <button type="button" class="soft-btn small sr-foldall no-print" id="srFoldTasks" title="Collapse every task to a single title row, or open them all back up"></button>
        <select id="srPrio" class="select" title="Priority"><option value="">All priorities</option>${PRIO_ORDER.map(p => `<option value="${p}" ${p === SR.prio ? 'selected' : ''}>${PRIO_LABEL[p]}</option>`).join('')}</select>
      </div>
    </section>

    <div class="sr-cols" id="srBody"></div>`;
  fillStatus();
}

function fillStatus() {
  const list = srTasks();
  const { prog, pend } = openWork(list);
  const log = workLog(list);
  const done = list.filter(t => t.status === 'done').length;

  $('#srSubtitle').innerHTML = `${SR.module ? esc(SR.module) + ' · ' : ''}updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  const tot = Math.max(1, done + prog.length + pend.length);
  $('#srBar').innerHTML = list.length ? `
    <div class="sr-bar-track"><span class="s-done" style="flex:${done}"></span><span class="s-progress" style="flex:${prog.length}"></span><span class="s-pending" style="flex:${pend.length}"></span></div>
    <div class="sr-bar-legend"><span><i class="s-done"></i>${done} completed (${Math.round(done / tot * 100)}%)</span><span><i class="s-progress"></i>${prog.length} in progress</span><span><i class="s-pending"></i>${pend.length} up next</span></div>` : '';

  const shown = log.slice(0, SR.days);
  const left = `
    <section class="sr-col">
      <header class="sr-chead s-done"><span class="sr-gic">${ic('book')}</span><div><h2>Work log</h2><span class="muted">Tasks worked on each day · newest first</span></div>${foldBtn('log')}</header>
      ${shown.map(({ d, items }, i) => { const h = dayHead(d), c = items.filter(x => x.kinds.done).length; return fold('log', 'd:' + d, i < OPEN_DAYS,
        `<b>${esc(h.label)}</b>${h.sub ? `<span class="muted">${esc(h.sub)}</span>` : ''}<span class="sr-dline"></span>
         <span class="muted">${plural(items.length, 'task')}${c ? ` · <b class="sr-dc">${c} completed</b>` : ''}</span>`,
        `<div class="sr-list">${items.map((it, j) => logRow(it, j + 1)).join('')}</div>`, 'sr-day'); }).join('')
        || `<div class="sr-empty">${ic('sparkle')}<b>No work logged yet</b><span class="muted">Start or finish a task, finish a step, or write a note — it shows here on that day.</span></div>`}
      ${log.length > SR.days ? `<button class="soft-btn sr-more no-print" id="srMore">${ic('clock')}Show older days <span class="muted">(${log.length - SR.days} more)</span></button>` : ''}
    </section>`;

  const group = (s, key, title, list, none) => fold('open', key, true,
    `<span class="sr-subdot"></span><b>${title}</b><span class="sr-gcount">${list.length}</span><span class="sr-dline"></span>`,
    `<div class="sr-list">${list.map((t, i) => openRow(t, i + 1)).join('') || `<div class="sr-none muted">${none}</div>`}</div>`, `sr-sub-acc s-${s}`);
  const right = `
    <section class="sr-col">
      <header class="sr-chead s-progress"><span class="sr-gic">${ic('listChecks')}</span><div><h2>Open work</h2><span class="muted">In progress first, then up next · in my order</span></div>${foldBtn('open')}</header>
      ${group('progress', 'g:progress', 'In progress', prog, 'Nothing in progress right now.')}
      ${group('pending', 'g:next', 'Up next', pend, 'Nothing queued.')}
    </section>`;

  $('#srBody').innerHTML = left + right;
  syncFoldBtns();
  syncSrFoldBtn();
}

/* ---------- text / csv ---------- */
function srText() {
  const person = SR.person ?? state.person ?? '';
  const list = srTasks(), { prog, pend } = openWork(list);
  const line = t => { const s = stepsInfo(t); return `• #${t.no} ${taskLabel(t)} (${ageInfo(t).short})${t.module ? ` [${t.module}]` : ''}${s.n ? ` — ${s.sd}/${s.n} steps` : ''}${t.due && t.status !== 'done' ? ` — due ${fmtD(t.due)}${isOverdue(t) ? ' ⚠️' : ''}` : ''}`; };
  const out = [`📋 Work status — ${person || 'Team'}${SR.module ? ' — ' + SR.module : ''} — ${fmtD(todayStr(), { day: 'numeric', month: 'short', year: 'numeric' })}`];
  out.push('', `🔵 IN PROGRESS (${prog.length})`, ...prog.map(line));
  out.push('', `🟡 UP NEXT (${pend.length})`, ...pend.map(line));
  out.push('', '📅 WORK LOG');
  for (const { d, items } of workLog(list).slice(0, 7)) {
    out.push(`  ${fmtD(d, { weekday: 'short', day: 'numeric', month: 'short' })}`);
    for (const i of items) out.push(`  ${i.kinds.done ? '✅' : '•'} #${i.t.no} ${taskLabel(i.t)} (${ageInfo(i.t).short}) — ${Object.keys(i.kinds).sort((a, b) => WORK[a].order - WORK[b].order).map(k => WORK[k].label.toLowerCase()).join(', ')}`);
  }
  return out.join('\n');
}

/* ---------- Manager view: one click (or a #manager link) opens its own page ---------- */
function openManagerView() { if (state.page === 'manager') renderStatus(); else setPage('manager'); }
function markManagerBtn() {
  const on = state.page === 'manager';
  $('#btnManager')?.classList.toggle('sel', on);
  document.body.classList.toggle('on-manager', on);
}
document.addEventListener('click', e => { if (e.target.closest('#btnManager')) openManagerView(); });
new MutationObserver(markManagerBtn).observe(document.getElementById('pageManager'), { attributes: true, attributeFilter: ['hidden'] });

/* ---------- events ---------- */
/* fold one task row down to its title (shared with the Tasks view, remembered on this device) */
function srFoldAll(on) {
  srTasks().forEach(t => (on ? collapsed.add(t.id) : collapsed.delete(t.id)));
  saveCollapsed(); fillStatus();
}
function syncSrFoldBtn() {
  const b = $('#srFoldTasks'); if (!b) return;
  const open = srTasks().some(t => !collapsed.has(t.id));
  b.innerHTML = `${ic(open ? 'chevron' : 'right')}<span>${open ? 'Collapse tasks' : 'Expand tasks'}</span>`;
  b.dataset.state = open ? 'open' : 'closed';
}
document.addEventListener('click', e => {
  if (state.page !== 'manager') return;
  const ff = e.target.closest('[data-fold]');
  if (ff) { const id = ff.dataset.fold; if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); saveCollapsed(); return fillStatus(); }
  if (e.target.closest('#srFoldTasks')) return srFoldAll($('#srFoldTasks').dataset.state === 'open');
  if (e.target.closest('#srMore')) { SR.days += 14; return fillStatus(); }
  const fa = e.target.closest('[data-foldall]');
  if (fa) {
    const open = fa.dataset.state !== 'open';
    $$(`.sr-acc[data-col="${fa.dataset.foldall}"]`).forEach(d => { d.open = open; SR.open[d.dataset.key] = open; });
    return syncFoldBtns();
  }
  if (e.target.closest('#srCopy')) return copyOut(srText(), '📋 Status report copied — paste it anywhere');
  if (e.target.closest('#srPrint')) {
    const shut = $$('.sr-acc:not([open])'); shut.forEach(d => (d.open = true));   // print everything, then fold back
    document.body.classList.add('sr-printing'); window.print();
    return setTimeout(() => { document.body.classList.remove('sr-printing'); shut.forEach(d => (d.open = false)); }, 500);
  }
  if (e.target.closest('#srCsv')) return downloadFile(`status-report-${todayStr()}.csv`, tasksCSV(srTasks()));
});
document.addEventListener('change', e => {
  if (state.page !== 'manager') return;
  const id = e.target.id;
  if (id === 'srPerson') { SR.person = e.target.value; return renderStatus(); }
  if (id === 'srModule') SR.module = e.target.value;
  else if (id === 'srPrio') SR.prio = e.target.value;
  else return;
  fillStatus();
});
document.addEventListener('input', e => {
  if (e.target.id !== 'srQ') return;
  SR.q = e.target.value; fillStatus();
});
document.addEventListener('toggle', e => {   // remember each fold (toggle does not bubble, so listen while capturing)
  const d = e.target;
  if (!d.classList?.contains('sr-acc')) return;
  SR.open[d.dataset.key] = d.open; syncFoldBtns();
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList?.contains('sr-row')) e.target.click();
});
