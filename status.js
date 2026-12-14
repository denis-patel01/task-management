/* Task Desk — Status report: a simple, date-wise list for a manager.
   What is being worked on now, what is queued next, and what is done.  Designed & built by Denis Patel. */
'use strict';

const SR = {
  mode: localStorage.getItem('rMode') || 'status',   // 'status' (this view) | 'analytics' (the detailed Reports)
  status: 'all',                                      // all | progress | pending | done | overdue
  range: 'week', from: '', to: '',
  person: null,                                       // null = follow the person picked at the top-right
  module: '', prio: '', q: '',
  layout: localStorage.getItem('srLayout') || 'timeline',   // timeline | table
};

/* Tabs shown on top of both report pages */
function reportTabs() {
  return `<div class="sr-tabs seg" role="tablist" aria-label="Report type">
    <button data-rmode="status" class="${SR.mode === 'status' ? 'sel' : ''}">${ic('listChecks')}<span>Status report</span></button>
    <button data-rmode="analytics" class="${SR.mode === 'analytics' ? 'sel' : ''}">${ic('chart')}<span>Analytics</span></button>
  </div>`;
}

/* ---------- date range ---------- */
function srRange() {
  const t = todayStr(), d = new Date(t + 'T12:00:00');
  const mon = addDays(t, -((d.getDay() + 6) % 7));
  const monthStart = t.slice(0, 8) + '01';
  return {
    all: ['', '', 'All dates'],
    today: [t, addDays(t, 1), 'Today'],
    week: [mon, addDays(mon, 7), 'This week'],
    lastweek: [addDays(mon, -7), mon, 'Last week'],
    next7: [t, addDays(t, 7), 'Next 7 days'],
    month: [monthStart, dstr(new Date(d.getFullYear(), d.getMonth() + 1, 1)), 'This month'],
    custom: [SR.from || addDays(t, -6), addDays(SR.to || t, 1), 'Custom'],
  }[SR.range];
}
const fmtD = (s, o = { day: 'numeric', month: 'short' }) => new Date(s + 'T12:00:00').toLocaleDateString(undefined, o);
const tsDay = ts => ts ? dstr(ts) : '';
const dayHead = k => {   // "Today" + "Monday, 14 December"  ·  or just "Friday, 18 Dec"
  const n = niceDate(k), full = fmtD(k, { weekday: 'long', day: 'numeric', month: 'long' });
  return ['Today', 'Tomorrow', 'Yesterday'].includes(n) ? { label: n, sub: full } : { label: full, sub: '' };
};

/* The one date that places a task on the report:
   done → the day it was finished · in progress → today (being worked on now)
   pending → the planned day, else the due day; past dates are "carried over"; none → "not scheduled". */
function srDate(t) {
  if (t.status === 'done') return tsDay(t.completedAt || t.updatedAt || t.createdAt);
  if (t.status === 'progress') return todayStr();
  return t.plan || t.due || '';
}
function srWhen(t) {   // the little date line under each task
  const parts = [];
  if (t.status === 'done') {
    parts.push(`Finished ${fmtD(tsDay(t.completedAt || t.createdAt))}`);
    if (t.completedAt && t.createdAt) parts.push(`took ${duration(t.completedAt - t.createdAt)}`);
  } else {
    if (t.startedAt) parts.push(`Started ${fmtD(tsDay(t.startedAt))}`);
    else parts.push(`Added ${fmtD(tsDay(t.createdAt))}`);
    if (t.plan && t.status === 'pending') parts.push(`planned ${niceDate(t.plan)}`);
    if (t.due) parts.push(isOverdue(t) ? `<b class="sr-late">overdue · was due ${fmtD(t.due)}</b>` : `due ${niceDate(t.due)}`);
  }
  return parts.join(' · ');
}

/* ---------- which tasks are in the report ---------- */
function srTasks() {
  const [fromS, toS] = srRange();
  const t0 = todayStr();
  const person = SR.person ?? state.person ?? '';
  const q = SR.q.trim().toLowerCase();
  return tasks.filter(t => {
    if (person && !peopleOf(t).includes(person)) return false;
    if (SR.module && (t.module || '') !== SR.module) return false;
    if (SR.prio && t.prio !== SR.prio) return false;
    if (q && ![t.no, t.title, t.text, t.module, t.who, t.assignee, ...stepsOf(t).map(s => s.text)].join(' ').toLowerCase().includes(q)) return false;
    if (!fromS) return true;
    if (t.status === 'done') { const d = srDate(t); return d >= fromS && d < toS; }
    // open work: shown when the period reaches today or later, up to the end of the period
    if (toS <= t0) return false;
    const d = srDate(t);
    return !d || d < toS;
  });
}
const srMatch = (t, s) => s === 'all' || (s === 'overdue' ? isOverdue(t) : t.status === s);
const byPrio = (a, b) => PRIO_ORDER.indexOf(a.prio) - PRIO_ORDER.indexOf(b.prio) || a.no - b.no;

/* ---------- groups: Now → Up next (by date) → Done (newest first) ---------- */
function srGroups(list) {
  const t0 = todayStr();
  const now = list.filter(t => t.status === 'progress').sort(byPrio);
  const pend = list.filter(t => t.status === 'pending');
  const done = list.filter(t => t.status === 'done');

  const nextDays = {};
  for (const t of pend) {
    const d = srDate(t);
    const k = !d ? 'none' : d < t0 ? 'late' : d;
    (nextDays[k] ||= []).push(t);
  }
  const nextKeys = Object.keys(nextDays).sort((a, b) => (a === 'late' ? -1 : b === 'late' ? 1 : a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b)));
  const nextSub = nextKeys.map(k => ({
    key: k,
    ...(k === 'late' ? { label: 'Carried over / overdue', sub: '' } : k === 'none' ? { label: 'In the queue · no date yet', sub: '' } : dayHead(k)),
    tasks: nextDays[k].sort(byPrio), tone: k === 'late' ? 'late' : '',
  }));

  const doneDays = {};
  for (const t of done) (doneDays[srDate(t)] ||= []).push(t);
  const doneSub = Object.keys(doneDays).sort().reverse().map(k => ({
    key: k, ...dayHead(k),
    tasks: doneDays[k].sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)),
  }));

  return [
    { s: 'progress', title: 'Working on now', hint: 'Tasks in progress today', icon: 'loader', subs: now.length ? [{ key: 'now', tasks: now }] : [], n: now.length },
    { s: 'pending', title: 'Up next', hint: 'Queued work, in the order of its date', icon: 'clock', subs: nextSub, n: pend.length },
    { s: 'done', title: 'Completed', hint: 'Finished work, newest first', icon: 'checkCircle', subs: doneSub, n: done.length },
  ];
}

/* ---------- one task row ---------- */
function srRow(t) {
  const st = stepsOf(t), sd = st.filter(x => x.status === 'done').length;
  const pct = st.length ? Math.round(sd / st.length * 100) : (t.status === 'done' ? 100 : 0);
  const devs = peopleOf(t);
  const lastNote = (t.notes || []).slice(-1)[0];
  return `<article class="sr-row s-${t.status} p-${t.prio}" data-open="${t.id}" tabindex="0">
    <span class="sr-ic">${ic(STATUS_ICON[t.status])}</span>
    <div class="sr-main">
      <div class="sr-title"><span class="sr-no">#${t.no}</span>${esc(taskLabel(t))}</div>
      <div class="sr-meta">
        <span class="sr-when">${ic('calendar')}<span>${srWhen(t)}</span></span>
        ${t.module ? `<span class="chip mod">${ic('folder')}${esc(t.module)}</span>` : ''}
        <span class="chip prio p-${t.prio}"><span class="dot"></span>${PRIO_LABEL[t.prio]}</span>
        ${t.verify && t.status !== 'done' ? `<span class="chip verify">${ic('rocket')}Deploy &amp; test pending</span>` : ''}
        ${t.who ? `<span class="sr-ask">asked by <b>${esc(t.who)}</b></span>` : ''}
      </div>
      ${lastNote && t.status !== 'done' ? `<div class="sr-note">${ic('msg')}<span>${esc(lastNote.text)}</span></div>` : ''}
    </div>
    <div class="sr-side">
      ${st.length ? `<div class="sr-steps" title="${sd} of ${st.length} steps done"><span class="sr-ring" style="--pct:${pct}"><b>${pct}%</b></span><span class="muted">${sd}/${st.length} steps</span></div>` : ''}
      <div class="sr-people" title="${esc(devs.join(', '))}">${devs.slice(0, 3).map(avatar).join('')}</div>
    </div>
  </article>`;
}

/* ---------- page ---------- */
function renderStatus() {
  const allMods = [...new Set(tasks.map(t => t.module).filter(Boolean))].sort();
  const allDevs = [...new Set([me(), ...tasks.flatMap(peopleOf)])].sort();
  const person = SR.person ?? state.person ?? '';
  const rb = (k, l) => `<button data-srange="${k}" class="${SR.range === k ? 'sel' : ''}">${l}</button>`;
  const [fromS, toS] = srRange();

  $('#pageReports').innerHTML = `
    ${reportTabs()}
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
        <button class="soft-btn small" id="srCopy" title="Copy the list as text, ready to paste in WhatsApp / email">${ic('copy')}<span>Copy as text</span></button>
        <button class="soft-btn small" id="srPrint" title="Print, or save as PDF">${ic('file')}<span>PDF / Print</span></button>
        <button class="soft-btn small" id="srCsv" title="Download for Excel">${ic('download')}<span>Excel</span></button>
      </div>
      <div class="sr-bar" id="srBar"></div>
    </section>

    <section class="sr-filters no-print">
      <div class="sr-fline">
        <div class="seg scroll-x sr-range">${rb('today', 'Today')}${rb('week', 'This week')}${rb('lastweek', 'Last week')}${rb('next7', 'Next 7 days')}${rb('month', 'This month')}${rb('all', 'All')}${rb('custom', 'Custom')}</div>
        ${SR.range === 'custom' ? `<div class="r-custom"><input type="date" id="srFrom" value="${fromS}"><span class="muted">to</span><input type="date" id="srTo" value="${addDays(toS, -1)}"></div>` : ''}
      </div>
      <div class="sr-fline">
        <div class="search sr-search">${ic('search')}<input id="srQ" type="search" placeholder="Search tasks…" value="${esc(SR.q)}" autocomplete="off"></div>
        <select id="srPerson" class="select" title="Whose work"><option value="">Everyone</option>${allDevs.map(n => `<option ${n === person ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select id="srModule" class="select" title="Module / project"><option value="">All modules</option>${allMods.map(n => `<option ${n === SR.module ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select id="srPrio" class="select" title="Priority"><option value="">All priorities</option>${PRIO_ORDER.map(p => `<option value="${p}" ${p === SR.prio ? 'selected' : ''}>${PRIO_LABEL[p]}</option>`).join('')}</select>
        <div class="seg sr-layout">
          <button data-srlayout="timeline" class="${SR.layout === 'timeline' ? 'sel' : ''}" title="Grouped by date">${ic('list')}<span class="hide-sm">Timeline</span></button>
          <button data-srlayout="table" class="${SR.layout === 'table' ? 'sel' : ''}" title="One compact table">${ic('table')}<span class="hide-sm">Table</span></button>
        </div>
      </div>
    </section>

    <div class="sr-stats" id="srStats"></div>
    <div id="srBody"></div>`;
  fillStatus();
}

function fillStatus() {
  const [fromS, toS, label] = srRange();
  const base = srTasks();
  const cnt = s => base.filter(t => srMatch(t, s)).length;
  const c = { all: base.length, progress: cnt('progress'), pending: cnt('pending'), done: cnt('done'), overdue: cnt('overdue') };
  const list = base.filter(t => srMatch(t, SR.status));

  $('#srSubtitle').innerHTML = `${label}${fromS ? ` · ${fmtD(fromS, { day: 'numeric', month: 'short', year: 'numeric' })} → ${fmtD(addDays(toS, -1), { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}${SR.module ? ` · ${esc(SR.module)}` : ''} · updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;

  // proportion bar: done / in progress / pending
  const tot = Math.max(1, c.done + c.progress + c.pending);
  $('#srBar').innerHTML = c.all ? `
    <div class="sr-bar-track">
      <span class="s-done" style="flex:${c.done}"></span><span class="s-progress" style="flex:${c.progress}"></span><span class="s-pending" style="flex:${c.pending}"></span>
    </div>
    <div class="sr-bar-legend"><span><i class="s-done"></i>${Math.round(c.done / tot * 100)}% completed</span><span><i class="s-progress"></i>${Math.round(c.progress / tot * 100)}% in progress</span><span><i class="s-pending"></i>${Math.round(c.pending / tot * 100)}% in queue</span></div>` : '';

  const stat = (s, icon, n, l, sub) => `<button class="sr-stat s-${s} ${SR.status === s ? 'sel' : ''}" data-sstatus="${s}" aria-pressed="${SR.status === s}">
      <span class="sr-stat-ic">${ic(icon)}</span><span class="sr-stat-n">${n}</span><span class="sr-stat-l">${l}</span><span class="sr-stat-sub">${sub}</span></button>`;
  $('#srStats').innerHTML =
    stat('all', 'inbox', c.all, 'All tasks', 'in this report') +
    stat('progress', 'loader', c.progress, 'In progress', 'working on now') +
    stat('pending', 'clock', c.pending, 'Pending', 'in the queue') +
    stat('done', 'checkCircle', c.done, 'Completed', fromS ? 'in this period' : 'all time') +
    stat('overdue', 'alert', c.overdue, 'Overdue', c.overdue ? 'needs attention' : 'nothing late');

  const body = $('#srBody');
  if (!list.length) {
    body.innerHTML = `<div class="sr-empty">${ic('sparkle')}<b>Nothing to show</b><span class="muted">No tasks match these filters. Try a wider date range or “All”.</span></div>`;
    return;
  }
  const groups = srGroups(list).filter(g => g.n);
  if (SR.layout === 'table') {
    body.innerHTML = `<div class="panel sr-table-wrap"><div class="table-scroll"><table class="mtable sr-table">
      <thead><tr><th>Status</th><th>Task</th><th>Module</th><th>Priority</th><th>Date</th><th>Steps</th><th>Assigned</th></tr></thead>
      <tbody>${groups.flatMap(g => g.subs.flatMap(s => s.tasks)).map(t => {
        const st = stepsOf(t), sd = st.filter(x => x.status === 'done').length;
        return `<tr class="s-${t.status}" data-open="${t.id}"><td><span class="chip stat s-${t.status}">${ic(STATUS_ICON[t.status])}${STATUS_LABEL[t.status]}</span></td>
          <td><span class="sr-no">#${t.no}</span> <b>${esc(taskLabel(t))}</b></td><td>${esc(t.module || '—')}</td>
          <td><span class="chip prio p-${t.prio}"><span class="dot"></span>${PRIO_LABEL[t.prio]}</span></td>
          <td class="nowrap">${srWhen(t)}</td><td>${st.length ? `${sd}/${st.length}` : '—'}</td><td class="nowrap">${esc(peopleOf(t).join(', '))}</td></tr>`;
      }).join('')}</tbody></table></div></div>`;
    return;
  }
  body.innerHTML = groups.map(g => `
    <section class="sr-group s-${g.s}">
      <header class="sr-ghead"><span class="sr-gic">${ic(g.icon)}</span><h2>${g.title}</h2><span class="sr-gcount">${g.n}</span><span class="muted hide-sm">${g.hint}</span></header>
      ${g.subs.map(s => `<div class="sr-day ${s.tone ? 'tone-' + s.tone : ''}">
        ${s.label ? `<div class="sr-dhead"><b>${esc(s.label)}</b>${s.sub ? `<span class="muted">${esc(s.sub)}</span>` : ''}<span class="sr-dline"></span><span class="muted">${plural(s.tasks.length, 'task')}</span></div>` : ''}
        <div class="sr-list">${s.tasks.map(srRow).join('')}</div>
      </div>`).join('')}
    </section>`).join('');
}

/* ---------- text / csv ---------- */
function srText() {
  const [fromS, toS, label] = srRange();
  const person = SR.person ?? state.person ?? '';
  const list = srTasks().filter(t => srMatch(t, SR.status));
  const out = [`📋 Work status — ${person || 'Team'} — ${label}${fromS ? ` (${fmtD(fromS)} → ${fmtD(addDays(toS, -1))})` : ''}${SR.module ? ' — ' + SR.module : ''}`];
  const line = t => {
    const st = stepsOf(t), sd = st.filter(x => x.status === 'done').length;
    return `• #${t.no} ${taskLabel(t)}${t.module ? ` [${t.module}]` : ''}${st.length ? ` — ${sd}/${st.length} steps` : ''}${t.due && t.status !== 'done' ? ` — due ${fmtD(t.due)}${isOverdue(t) ? ' ⚠️' : ''}` : ''}`;
  };
  const emoji = { progress: '🔵', pending: '🟡', done: '✅' };
  for (const g of srGroups(list).filter(g => g.n)) {
    out.push('', `${emoji[g.s]} ${g.title.toUpperCase()} (${g.n})`);
    for (const s of g.subs) {
      if (s.label) out.push(`  ${s.label}${s.sub ? ' — ' + s.sub : ''}`);
      out.push(...s.tasks.map(t => (s.label ? '  ' : '') + line(t)));
    }
  }
  return out.join('\n');
}

/* ---------- Manager view: one click (or a #manager link) from anywhere ---------- */
function openManagerView() {
  SR.mode = 'status'; localStorage.setItem('rMode', 'status');
  if (state.page === 'reports') renderReports(); else setPage('reports');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function markManagerBtn() { $('#btnManager')?.classList.toggle('sel', state.page === 'reports' && SR.mode === 'status'); }
document.addEventListener('click', e => { if (e.target.closest('#btnManager')) openManagerView(); });
new MutationObserver(markManagerBtn).observe(document.getElementById('pageReports'), { childList: true, attributes: true, attributeFilter: ['hidden'] });

/* ---------- events ---------- */
document.addEventListener('click', e => {
  if (state.page !== 'reports') return;
  const m = e.target.closest('[data-rmode]');
  if (m) { SR.mode = m.dataset.rmode; localStorage.setItem('rMode', SR.mode); return renderReports(); }
  if (SR.mode !== 'status') return;
  const r = e.target.closest('[data-srange]');
  if (r) { SR.range = r.dataset.srange; return renderStatus(); }
  const s = e.target.closest('[data-sstatus]');
  if (s) { SR.status = SR.status === s.dataset.sstatus ? 'all' : s.dataset.sstatus; return fillStatus(); }
  const l = e.target.closest('[data-srlayout]');
  if (l) { SR.layout = l.dataset.srlayout; localStorage.setItem('srLayout', SR.layout); $$('[data-srlayout]').forEach(b => b.classList.toggle('sel', b === l)); return fillStatus(); }
  if (e.target.closest('#srCopy')) return copyOut(srText(), '📋 Status report copied — paste it anywhere');
  if (e.target.closest('#srPrint')) { document.body.classList.add('sr-printing'); window.print(); return setTimeout(() => document.body.classList.remove('sr-printing'), 500); }
  if (e.target.closest('#srCsv')) return downloadFile(`status-report-${todayStr()}.csv`, tasksCSV(srTasks().filter(t => srMatch(t, SR.status))));
});
document.addEventListener('change', e => {
  if (state.page !== 'reports' || SR.mode !== 'status') return;
  const id = e.target.id;
  if (id === 'srPerson') { SR.person = e.target.value; return renderStatus(); }
  if (id === 'srModule') SR.module = e.target.value;
  else if (id === 'srPrio') SR.prio = e.target.value;
  else if (id === 'srFrom') { SR.from = e.target.value; return renderStatus(); }
  else if (id === 'srTo') { SR.to = e.target.value; return renderStatus(); }
  else return;
  fillStatus();
});
document.addEventListener('input', e => {
  if (e.target.id !== 'srQ') return;
  SR.q = e.target.value; fillStatus();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList?.contains('sr-row')) e.target.click();
});
