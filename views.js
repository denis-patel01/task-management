/* Task Desk — Grid, Calendar, Journal & Reports views.  Designed & built by Denis Patel. */
'use strict';

const V = {
  calMonth: null, calSel: null,          // calendar: 'YYYY-MM', selected 'YYYY-MM-DD'
  jDate: null, jBuilt: null,             // journal: shown day, which day the editors were built for
  range: 'week', from: '', to: '',       // reports
  rPerson: '', rModule: '',
  gridSort: null,                        // { k, dir }
};
const KIND = {
  create: { icon: 'plus', label: 'New task', cls: 'k-new' },
  start: { icon: 'play', label: 'Started', cls: 'k-start' },
  done: { icon: 'checkCircle', label: 'Completed', cls: 'k-done' },
  'step-done': { icon: 'check', label: 'Step done', cls: 'k-step' },
  note: { icon: 'msg', label: 'Note', cls: 'k-note' },
};
const shortDate = ts => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const longDate = str => new Date(str + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = ts => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function duration(ms) {
  const h = ms / 36e5;
  if (h < 1) return Math.max(1, Math.round(ms / 6e4)) + ' min';
  if (h < 24) return h.toFixed(h < 10 ? 1 : 0) + ' h';
  const d = h / 24; return d.toFixed(d < 10 ? 1 : 0) + ' days';
}

/* ---------------- activity: everything that happened, with timestamps ---------------- */
function activity(from, to) {
  const ev = [];
  const push = (at, kind, t, text, who) => { if (at >= from && at < to) ev.push({ at, kind, t, text, who }); };
  for (const t of tasks) {
    const owner = t.assignee || me();
    push(t.createdAt, 'create', t, t.text, owner);
    for (const l of t.log || []) {
      const k = l.k || (/→ Completed/.test(l.text) ? 'done' : /→ In Progress/.test(l.text) ? 'start' : '');
      if (k === 'done' || k === 'start') push(l.at, k, t, t.text, owner);
    }
    for (const st of stepsOf(t)) if (st.doneAt) push(st.doneAt, 'step-done', t, st.text, st.who || me());
    for (const n of t.notes || []) push(n.at, 'note', t, n.text, me());
  }
  return ev.sort((a, b) => a.at - b.at);
}
const evFilter = (ev, person, module) => ev.filter(e => (!person || e.who === person) && (!module || (e.t.module || '') === module));

/* ---------------- journal store ---------------- */
const jGet = d => journal.find(e => e.id === d);
function jSave(d, field, val) {
  let e = jGet(d);
  if (!e) { if (!val) return; e = { id: d, date: d, learned: '', plan: '', notes: '', createdAt: now() }; journal.push(e); }
  if (e[field] === val) return;
  e[field] = val; e.updatedAt = now();
  DB.put(e, 'journal'); Sync.schedule();
}
function quickCreate(text, extra = {}) {
  const t = { id: uid(), no: nextNo(), text, who: '', prio: 'medium', status: 'pending', module: '', assignee: '', steps: [], due: '', plan: '',
    images: [], notes: [], log: [], createdAt: now(), ...extra };
  log(t, `Created · ${PRIO_LABEL[t.prio]} priority`, 'create');
  tasks.push(t); save(t);
  return t;
}

/* ---------------- shared bits ---------------- */
const tip = (() => {
  let el;
  document.addEventListener('mouseover', e => {
    const h = e.target.closest?.('[data-tip]');
    if (!h) { if (el) el.hidden = true; return; }
    el ||= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'tip' });
    el.innerHTML = h.dataset.tip; el.hidden = false;
    const r = h.getBoundingClientRect(), w = el.offsetWidth;
    el.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)) + 'px';
    el.style.top = (r.top + window.scrollY - el.offsetHeight - 8) + 'px';
  });
  return {};
})();
function taskLine(t, extra = '') {
  return `<div class="mini-task s-${t.status} p-${t.prio}" data-open="${t.id}">
    <span class="dot"></span><span class="mt-no">#${t.no}</span><span class="mt-text">${esc(t.text.split('\n')[0])}</span>${extra}</div>`;
}
function downloadFile(name, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function tasksCSV(list) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const d = ts => ts ? new Date(ts).toLocaleString() : '';
  const head = ['No', 'Task', 'Module', 'Priority', 'Status', 'Steps done', 'Steps total', 'Assigned to', 'People', 'Asked by', 'Created', 'Started', 'Completed', 'Due', 'Planned for'];
  const rows = list.map(t => { const st = stepsOf(t); return [t.no, t.text, t.module, PRIO_LABEL[t.prio], STATUS_LABEL[t.status], st.filter(x => x.status === 'done').length, st.length,
    t.assignee || me(), peopleOf(t).join(', '), t.who, d(t.createdAt), d(t.startedAt), d(t.completedAt), t.due, t.plan]; });
  return '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
}
async function copyOut(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { downloadFile('report.txt', text, 'text/plain'); toast('Clipboard blocked — downloaded as a file'); }
}

/* ================= GRID ================= */
function renderGrid(list) {
  const S = V.gridSort;
  if (S) {
    const val = {
      no: t => t.no, text: t => t.text.toLowerCase(), module: t => (t.module || '~').toLowerCase(), prio: t => PRIO_RANK[t.prio],
      status: t => ({ pending: 0, progress: 1, done: 2 })[t.status], steps: t => { const s = stepsOf(t); return s.length ? s.filter(x => x.status === 'done').length / s.length : -1; },
      who: t => (t.who || '~').toLowerCase(), created: t => t.createdAt, due: t => t.due || '9999', plan: t => t.plan || '9999',
    }[S.k];
    list = [...list].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * S.dir);
  }
  const th = (k, label, cls = '') => `<th class="${cls}" data-sort="${k}">${label}${S?.k === k ? (S.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const sel = (f, cur, opts, cls) => `<select data-f="${f}" class="g-sel ${cls}">${Object.entries(opts).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  $('#grid').innerHTML = `
    <div class="grid-bar"><b>${plural(list.length, 'task')}</b><span class="muted hide-sm">· click a column to sort · click a row to open</span><span class="spacer"></span>
      <button class="soft-btn small" id="gridCsv">${ic('download')}<span>Excel / CSV</span></button></div>
    <div class="table-scroll"><table class="gtable">
      <thead><tr>${th('no', '#', 'num')}${th('text', 'Task')}${th('module', 'Module')}${th('prio', 'Priority')}${th('status', 'Status')}${th('steps', 'Steps')}<th>People</th>${th('who', 'Asked by')}${th('created', 'Created')}${th('due', 'Due')}${th('plan', 'Plan')}</tr></thead>
      <tbody>${list.map(t => {
        const st = stepsOf(t), d = st.filter(x => x.status === 'done').length;
        return `<tr data-id="${t.id}" class="s-${t.status} p-${t.prio}">
          <td class="num">#${t.no}</td>
          <td class="g-text"><div>${esc(t.text)}</div></td>
          <td>${t.module ? `<span class="chip mod">${esc(t.module)}</span>` : '<span class="muted">—</span>'}</td>
          <td>${sel('prio', t.prio, PRIO_LABEL, 'p-' + t.prio)}</td>
          <td>${sel('status', t.status, STATUS_LABEL, 's-' + t.status)}</td>
          <td>${st.length ? `<div class="g-steps"><div class="progress"><span style="width:${Math.round(d / st.length * 100)}%"></span></div>${d}/${st.length}</div>` : '<span class="muted">—</span>'}</td>
          <td><span class="devs">${peopleOf(t).slice(0, 3).map(avatar).join('')}</span></td>
          <td>${t.who ? esc(t.who) : '<span class="muted">—</span>'}</td>
          <td class="nowrap" title="${fmt(t.createdAt)}">${shortDate(t.createdAt)}</td>
          <td class="nowrap ${isOverdue(t) ? 'warn' : ''}">${t.due ? niceDate(t.due) : '<span class="muted">—</span>'}</td>
          <td class="nowrap">${t.plan ? niceDate(t.plan) : '<span class="muted">—</span>'}</td>
        </tr>`;
      }).join('') || `<tr><td colspan="11" class="empty-row">No tasks match these filters</td></tr>`}</tbody>
    </table></div>`;
  $('#gridCsv').onclick = () => downloadFile(`tasks-${todayStr()}.csv`, tasksCSV(list));
}
document.addEventListener('click', e => {
  const h = e.target.closest('#grid th[data-sort]'); if (!h) return;
  const k = h.dataset.sort;
  V.gridSort = V.gridSort?.k === k ? (V.gridSort.dir > 0 ? { k, dir: -1 } : null) : { k, dir: 1 };
  render();
});

/* ================= page router ================= */
function renderPage() {
  if (state.page === 'calendar') renderCalendar();
  else if (state.page === 'journal') renderJournal();
  else if (state.page === 'reports') renderReports();
}
document.addEventListener('click', e => {
  const o = e.target.closest('[data-open]');
  if (o && !e.target.closest('[data-act2]')) openModal(o.dataset.open);
});

/* ================= CALENDAR ================= */
function renderCalendar() {
  const today = todayStr();
  V.calMonth ||= today.slice(0, 7);
  V.calSel ||= today;
  const [y, m] = V.calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1), dim = new Date(y, m, 0).getDate();
  const offset = (first.getDay() + 6) % 7; // Monday first
  const weeks = Math.ceil((offset + dim) / 7);
  const gridStart = dstr(new Date(y, m - 1, 1 - offset));
  const gridEnd = addDays(gridStart, weeks * 7);
  const ev = activity(dayStart(gridStart), dayStart(gridEnd));
  const byDay = {};
  for (const e of ev) (byDay[dstr(e.at)] ||= []).push(e);
  const planned = {}, due = {};
  for (const t of tasks) { if (t.plan) (planned[t.plan] ||= []).push(t); if (t.due) (due[t.due] ||= []).push(t); }
  const monthName = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  let cells = '';
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(gridStart, i);
    const evs = byDay[d] || [];
    const doneN = evs.filter(e => e.kind === 'done' || e.kind === 'step-done').length;
    const pl = (planned[d] || []).filter(t => t.status !== 'done' || d < today);
    const du = (due[d] || []).filter(t => t.status !== 'done');
    const j = jGet(d);
    const items = [...pl.map(t => ({ t, c: 'plan' })), ...du.filter(t => !pl.includes(t)).map(t => ({ t, c: 'due' }))];
    cells += `<button class="cal-day ${d.slice(0, 7) !== V.calMonth ? 'other' : ''} ${d === today ? 'today' : ''} ${d === V.calSel ? 'sel' : ''} ${d < today ? 'past' : ''}" data-day="${d}">
      <div class="cd-top"><span class="cd-num">${+d.slice(8)}</span>${j && (j.learned || j.plan) ? `<span class="cd-j" title="Journal written">${ic('bulb')}</span>` : ''}${doneN ? `<span class="cd-done" title="${doneN} completed">${ic('check')}${doneN}</span>` : ''}</div>
      <div class="cd-items">${items.slice(0, 3).map(({ t, c }) => `<span class="cd-item ${c} p-${t.prio}"><span class="dot"></span>${esc(t.text.split('\n')[0])}</span>`).join('')}
        ${items.length > 3 ? `<span class="cd-more">+${items.length - 3} more</span>` : ''}</div>
      <div class="cd-dots">${items.slice(0, 5).map(({ c }) => `<i class="${c}"></i>`).join('')}${doneN ? '<i class="done"></i>' : ''}</div>
    </button>`;
  }

  const d = V.calSel, devs = byDay[d] || [];
  const dPlan = (planned[d] || []), dDue = (due[d] || []).filter(t => !dPlan.includes(t)), j = jGet(d) || {};
  const keep = $('#calAdd')?.value || '';
  $('#pageCalendar').innerHTML = `
    <div class="page-head">
      <div><h1>Calendar</h1><p class="muted">Plan your days, see what got done, and what is due.</p></div>
      <div class="ph-actions">
        <button class="icon-btn" data-cal="-1" title="Previous month">${ic('left')}</button>
        <div class="cal-month">${monthName}</div>
        <button class="icon-btn" data-cal="1" title="Next month">${ic('right')}</button>
        <button class="soft-btn small" data-cal="0">Today</button>
      </div>
    </div>
    <div class="cal-legend"><span><i class="plan"></i>Planned</span><span><i class="due"></i>Due</span><span><i class="done"></i>Completed</span><span>${ic('bulb')}Journal</span></div>
    <div class="cal-layout">
      <div class="cal-card">
        <div class="cal-grid cal-head">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => `<div>${x}</div>`).join('')}</div>
        <div class="cal-grid">${cells}</div>
      </div>
      <aside class="day-panel">
        <div class="dp-head"><div><div class="dp-nice">${niceDate(d)}</div><div class="muted">${longDate(d)}</div></div>
          <button class="soft-btn small" data-goj="${d}">${ic('book')}<span>Journal</span></button></div>
        ${d >= today ? `<div class="dp-add"><input id="calAdd" placeholder="Plan a new task for this day… (Enter)" value="${esc(keep)}"></div>` : ''}
        <div class="dp-sec"><h4>${ic('target')}Planned <span class="muted">${dPlan.length || ''}</span></h4>${dPlan.map(t => taskLine(t)).join('') || '<div class="muted">Nothing planned</div>'}</div>
        ${dDue.length ? `<div class="dp-sec"><h4>${ic('calendar')}Due</h4>${dDue.map(t => taskLine(t)).join('')}</div>` : ''}
        <div class="dp-sec"><h4>${ic('sparkle')}What happened <span class="muted">${devs.length || ''}</span></h4>${feed(devs) || '<div class="muted">No activity</div>'}</div>
        ${j.learned ? `<div class="dp-sec"><h4>${ic('bulb')}Learned</h4><div class="j-quote">${esc(j.learned)}</div></div>` : ''}
        ${j.plan ? `<div class="dp-sec"><h4>${ic('right')}Plan noted</h4><div class="j-quote">${esc(j.plan)}</div></div>` : ''}
      </aside>
    </div>`;
}
function feed(evs, withDate) {
  return evs.map(e => `<div class="feed-item ${KIND[e.kind].cls}" data-open="${e.t.id}">
    <span class="fi-ic">${ic(KIND[e.kind].icon)}</span>
    <div class="fi-body"><div class="fi-text">${e.kind === 'step-done' ? `<b>${esc(e.text)}</b> <span class="muted">in #${e.t.no} ${esc(e.t.text.split('\n')[0].slice(0, 60))}</span>` : e.kind === 'note' ? `${esc(e.text)} <span class="muted">· #${e.t.no}</span>` : `<span class="muted">#${e.t.no}</span> ${esc(e.text.split('\n')[0])}`}</div>
      <div class="fi-meta"><span class="fi-kind">${KIND[e.kind].label}</span>${e.t.module ? ` · ${esc(e.t.module)}` : ''} · ${withDate ? shortDate(e.at) + ' ' : ''}${timeOf(e.at)}</div></div>
    ${avatar(e.who)}</div>`).join('');
}
document.addEventListener('click', e => {
  if (state.page !== 'calendar') return;
  const nav = e.target.closest('[data-cal]');
  if (nav) {
    const n = +nav.dataset.cal;
    if (!n) { V.calMonth = todayStr().slice(0, 7); V.calSel = todayStr(); }
    else { const [y, m] = V.calMonth.split('-').map(Number); V.calMonth = dstr(new Date(y, m - 1 + n, 1)).slice(0, 7); }
    return renderCalendar();
  }
  const day = e.target.closest('[data-day]');
  if (day) { V.calSel = day.dataset.day; if (day.dataset.day.slice(0, 7) !== V.calMonth) V.calMonth = day.dataset.day.slice(0, 7); renderCalendar(); if (innerWidth < 900) $('.day-panel')?.scrollIntoView({ behavior: 'smooth' }); return; }
  const gj = e.target.closest('[data-goj]');
  if (gj) { V.jDate = gj.dataset.goj; setPage('journal'); }
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'calAdd' && e.key === 'Enter' && e.target.value.trim()) {
    const items = parseBulk(e.target.value) || [e.target.value.trim()];
    items.forEach(text => quickCreate(text, { plan: V.calSel }));
    e.target.value = '';
    toast(`✅ ${plural(items.length, 'task')} planned for ${niceDate(V.calSel)}`);
    render(); $('#calAdd')?.focus();
  }
});

/* ================= JOURNAL ================= */
function journalStreak() {
  let n = 0, d = todayStr();
  if (!(jGet(d)?.learned || jGet(d)?.plan)) d = addDays(d, -1);
  while (jGet(d)?.learned || jGet(d)?.plan) { n++; d = addDays(d, -1); }
  return n;
}
function renderJournal() {
  const today = todayStr();
  V.jDate ||= today;
  const d = V.jDate, next = addDays(d, 1), e = jGet(d) || {};
  const evs = activity(dayStart(d), dayStart(next));
  const doneT = evs.filter(x => x.kind === 'done'), stepsD = evs.filter(x => x.kind === 'step-done');
  const started = evs.filter(x => x.kind === 'start'), created = evs.filter(x => x.kind === 'create');
  const myDay = tasks.filter(t => d === today ? isMyDay(t) : t.plan === d);
  const tomorrow = tasks.filter(t => t.plan === next);
  const candidates = tasks.filter(t => t.status !== 'done' && t.plan !== next)
    .sort((a, b) => (a.status === 'progress' ? -1 : 0) - (b.status === 'progress' ? -1 : 0) || PRIO_RANK[a.prio] - PRIO_RANK[b.prio]).slice(0, 12);

  if (V.jBuilt !== d || !$('#jLearned')) {
    V.jBuilt = d;
    const streak = journalStreak();
    $('#pageJournal').innerHTML = `
      <div class="page-head">
        <div><h1>Daily Journal</h1><p class="muted">What you did, what you learned, and what is next.</p></div>
        <div class="ph-actions">
          <button class="icon-btn" data-jd="-1" title="Previous day">${ic('left')}</button>
          <input type="date" id="jDatePick" value="${d}" class="date-pill">
          <button class="icon-btn" data-jd="1" title="Next day">${ic('right')}</button>
          <button class="soft-btn small" data-jd="0">Today</button>
        </div>
      </div>
      <div class="j-hero">
        <div><div class="j-day">${niceDate(d)}</div><div class="muted">${longDate(d)}</div></div>
        <div class="j-hero-right">
          ${streak ? `<span class="streak" title="Days in a row with a journal entry">🔥 ${plural(streak, 'day')} streak</span>` : ''}
          <label class="me-input" title="Your name in reports">${ic('user')}<input id="meName" value="${esc(me() === 'Me' ? '' : me())}" placeholder="Your name"></label>
          <button class="primary" id="jCopy">${ic('copy')}Copy daily report</button>
        </div>
      </div>
      <div class="j-summary" id="jSummary"></div>
      <div class="j-layout">
        <div class="j-col">
          <section class="panel"><h3>${ic('sparkle')}What I did <span class="muted" id="jDidCount"></span></h3><div id="jDid"></div></section>
          <section class="panel"><h3>${ic('target')}${d === today ? 'My Day — planned for today' : 'Planned for this day'}</h3><div id="jMyDay"></div></section>
        </div>
        <div class="j-col">
          <section class="panel learned"><h3>${ic('bulb')}Today I learned</h3>
            <textarea id="jLearned" rows="4" placeholder="e.g. How to fix the grade dropdown cache issue in Nucleus…"></textarea><div class="saved muted" data-for="learned"></div></section>
          <section class="panel"><h3>${ic('right')}Plan for ${niceDate(next).toLowerCase() === 'tomorrow' ? 'tomorrow' : niceDate(next)}</h3>
            <div id="jTomorrow"></div>
            <textarea id="jPlan" rows="3" placeholder="Other plans, meetings, reminders for tomorrow…"></textarea><div class="saved muted" data-for="plan"></div></section>
          <section class="panel"><h3>${ic('file')}Notes</h3>
            <textarea id="jNotes" rows="3" placeholder="Anything else about this day…"></textarea><div class="saved muted" data-for="notes"></div></section>
        </div>
      </div>`;
  }
  for (const [id, f] of [['#jLearned', 'learned'], ['#jPlan', 'plan'], ['#jNotes', 'notes']])
    if (document.activeElement !== $(id)) $(id).value = e[f] || '';

  $('#jSummary').innerHTML = [
    ['checkCircle', doneT.length, 'tasks completed', 'k-done'], ['check', stepsD.length, 'steps done', 'k-step'],
    ['play', started.length, 'started', 'k-start'], ['plus', created.length, 'new tasks', 'k-new'],
  ].map(([i, n, l, c]) => `<div class="js-tile ${c}"><span class="fi-ic">${ic(i)}</span><b>${n}</b><span>${l}</span></div>`).join('');
  $('#jDidCount').textContent = evs.length ? `· ${plural(evs.length, 'update')}` : '';
  $('#jDid').innerHTML = feed(evs.filter(x => x.kind !== 'note').concat(evs.filter(x => x.kind === 'note')).sort((a, b) => a.at - b.at))
    || `<div class="empty-sm">${ic('inbox')}Nothing logged ${d === today ? 'yet today' : 'on this day'}. Start or finish tasks and steps — they appear here automatically.</div>`;
  $('#jMyDay').innerHTML = myDay.map(t => taskLine(t, `<button class="mt-check ${t.status === 'done' ? 'on' : ''}" data-act2="toggle" data-id="${t.id}" title="Mark done / not done">${ic('check')}</button>`)).join('')
    || `<div class="empty-sm">${ic('target')}Nothing planned. Use “Plan for tomorrow” the day before, or open a task → Plan → Today.</div>`;
  $('#jTomorrow').innerHTML = `
    ${tomorrow.map(t => taskLine(t, `<button class="mt-x" data-act2="unplan" data-id="${t.id}" title="Remove from plan">${ic('x')}</button>`)).join('')}
    ${candidates.length ? `<details class="pick" ${tomorrow.length ? '' : 'open'}><summary>${ic('plus')}Pick open tasks for ${niceDate(next).toLowerCase()}</summary>
      ${candidates.map(t => taskLine(t, `<button class="mt-plus" data-act2="plan" data-id="${t.id}" title="Plan for ${niceDate(next)}">${ic('plus')}</button>`)).join('')}</details>` : ''}`;
}
let jTimer;
document.addEventListener('input', e => {
  const f = { jLearned: 'learned', jPlan: 'plan', jNotes: 'notes' }[e.target.id];
  if (f) {
    clearTimeout(jTimer);
    const d = V.jDate, val = e.target.value;
    $(`.saved[data-for="${f}"]`).textContent = 'Saving…';
    jTimer = setTimeout(() => { jSave(d, f, val); const s = $(`.saved[data-for="${f}"]`); if (s) s.textContent = 'Saved ✓'; }, 600);
  }
  if (e.target.id === 'meName') { localStorage.setItem('me', e.target.value.trim() || 'Me'); renderStats(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'jDatePick' && e.target.value) { V.jDate = e.target.value; renderJournal(); }
  if (e.target.id === 'meName') render();
});
document.addEventListener('click', e => {
  if (state.page !== 'journal') return;
  const nav = e.target.closest('[data-jd]');
  if (nav) { const n = +nav.dataset.jd; V.jDate = n ? addDays(V.jDate, n) : todayStr(); return renderJournal(); }
  const a = e.target.closest('[data-act2]');
  if (a) {
    const t = tasks.find(x => x.id === a.dataset.id); if (!t) return;
    const next = addDays(V.jDate, 1);
    if (a.dataset.act2 === 'toggle') setStatus(t, t.status === 'done' ? 'progress' : 'done');
    if (a.dataset.act2 === 'plan') { t.plan = next; log(t, `Planned for ${next}`); save(t); }
    if (a.dataset.act2 === 'unplan') { t.plan = ''; log(t, 'Removed from plan'); save(t); }
    return render();
  }
  if (e.target.closest('#jCopy')) copyOut(dailyReport(V.jDate), '📋 Daily report copied — paste it in WhatsApp / email');
});
function dailyReport(d) {
  const next = addDays(d, 1), e = jGet(d) || {};
  const evs = activity(dayStart(d), dayStart(next));
  const line = t => `• #${t.no} ${t.text.split('\n')[0]}${t.module ? ` (${t.module})` : ''}`;
  const uniqT = k => [...new Map(evs.filter(x => x.kind === k).map(x => [x.t.id, x.t])).values()];
  const out = [`📋 Daily report — ${longDate(d)}${me() !== 'Me' ? ` — ${me()}` : ''}`, ''];
  const sec = (title, arr) => { if (arr.length) out.push(title, ...arr, ''); };
  sec('✅ Completed', uniqT('done').map(line));
  sec('🔧 Steps done', evs.filter(x => x.kind === 'step-done').map(x => `• ${x.text} — #${x.t.no} ${x.t.text.split('\n')[0].slice(0, 50)}${x.who !== me() ? ` (${x.who})` : ''}`));
  sec('▶ In progress', tasks.filter(t => t.status === 'progress').map(t => { const s = stepsOf(t); return line(t) + (s.length ? ` — ${s.filter(x => x.status === 'done').length}/${s.length} steps` : ''); }));
  sec('🆕 New requests', uniqT('create').map(t => line(t) + (t.who ? ` — from ${t.who}` : '')));
  if (e.learned) out.push('💡 Learned', e.learned, '');
  const plan = tasks.filter(t => t.plan === next).map(line);
  if (plan.length || e.plan) out.push(`🗓 Plan for ${niceDate(next).toLowerCase() === 'tomorrow' ? 'tomorrow' : niceDate(next)}`, ...plan, ...(e.plan ? [e.plan] : []), '');
  if (out.length <= 2) out.push('No activity logged.');
  return out.join('\n').trim();
}

/* ================= REPORTS ================= */
function reportRange() {
  const t = todayStr(), d = new Date(t + 'T12:00:00');
  const mon = addDays(t, -((d.getDay() + 6) % 7));
  const monthStart = t.slice(0, 8) + '01';
  const lastMonthStart = dstr(new Date(d.getFullYear(), d.getMonth() - 1, 1));
  return {
    today: [t, addDays(t, 1), 'Today'],
    week: [mon, addDays(mon, 7), 'This week'],
    lastweek: [addDays(mon, -7), mon, 'Last week'],
    month: [monthStart, dstr(new Date(d.getFullYear(), d.getMonth() + 1, 1)), 'This month'],
    lastmonth: [lastMonthStart, monthStart, 'Last month'],
    q: [addDays(t, -89), addDays(t, 1), 'Last 90 days'],
    custom: [V.from || addDays(t, -29), addDays(V.to || t, 1), 'Custom'],
  }[V.range];
}
function barRows(rows, unit) {
  const max = Math.max(1, ...rows.map(r => r.v));
  return rows.map(r => `<div class="hbar" data-tip="<b>${esc(r.label)}</b><br>${r.tip || r.v + ' ' + unit}">
    <span class="hb-label">${r.pre || ''}${esc(r.label)}</span>
    <span class="hb-track"><span class="hb-fill" style="width:${Math.max(2, r.v / max * 100)}%"></span></span>
    <span class="hb-val">${r.v}</span></div>`).join('') || '<div class="muted">No data in this period</div>';
}
function renderReports() {
  const [fromS, toS, label] = reportRange();
  const from = dayStart(fromS), to = dayStart(toS);
  const P = V.rPerson, M = V.rModule;
  const evAll = activity(from, to), ev = evFilter(evAll, P, M);
  const inScope = t => (!M || (t.module || '') === M) && (!P || peopleOf(t).includes(P));
  const doneTasks = [...new Map(ev.filter(e => e.kind === 'done').map(e => [e.t.id, e.t])).values()];
  const stepsDone = ev.filter(e => e.kind === 'step-done');
  const created = ev.filter(e => e.kind === 'create');
  const openNow = tasks.filter(t => t.status !== 'done' && inScope(t));
  const overdue = openNow.filter(isOverdue);
  const fin = doneTasks.filter(t => t.completedAt && t.completedAt >= from && t.completedAt < to);
  const avg = fin.length ? fin.reduce((s, t) => s + (t.completedAt - t.createdAt), 0) / fin.length : 0;

  // per day (or week for long ranges)
  const days = Math.round((to - from) / 864e5);
  const weekly = days > 62;
  const buckets = [];
  const chartEnd = toS > addDays(todayStr(), 1) ? addDays(todayStr(), 1) : toS; // don't draw empty future days
  for (let d = fromS; d < chartEnd; d = addDays(d, weekly ? 7 : 1)) buckets.push({ d, end: weekly ? addDays(d, 7) : addDays(d, 1), t: 0, s: 0 });
  for (const e of ev) {
    if (e.kind !== 'done' && e.kind !== 'step-done') continue;
    const b = buckets.find(b => dayStart(b.d) <= e.at && e.at < dayStart(b.end)); if (!b) continue;
    e.kind === 'done' ? b.t++ : b.s++;
  }
  const maxB = Math.max(1, ...buckets.map(b => b.t + b.s));
  const everyN = Math.ceil(buckets.length / 10);
  const chart = buckets.map((b, i) => {
    const v = b.t + b.s, lbl = weekly ? 'Week of ' + niceDate(b.d) : longDate(b.d);
    return `<div class="vb ${b.d === todayStr() ? 'today' : ''}" data-tip="<b>${lbl}</b><br>${plural(b.t, 'task')} completed<br>${plural(b.s, 'step')} done">
      <span class="vb-val">${v || ''}</span><span class="vb-bar" style="height:${v ? Math.max(4, v / maxB * 100) : 0}%"></span>
      <span class="vb-x">${i % everyN === 0 ? new Date(b.d + 'T12:00:00').toLocaleDateString(undefined, buckets.length <= 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }) : ''}</span></div>`;
  }).join('');

  // by module
  const mods = {};
  const mrow = k => (mods[k] ||= { label: k, newT: 0, doneT: 0, steps: 0, open: 0 });
  for (const e of ev) { const r = mrow(e.t.module || 'No module'); if (e.kind === 'create') r.newT++; if (e.kind === 'step-done') r.steps++; }
  for (const t of doneTasks) mrow(t.module || 'No module').doneT++;
  for (const t of openNow) mrow(t.module || 'No module').open++;
  const modRows = Object.values(mods).map(r => ({ ...r, v: r.doneT + r.steps })).sort((a, b) => b.v - a.v || b.open - a.open);

  // by developer
  const devs = {};
  const drow = k => (devs[k] ||= { label: k, steps: 0, doneT: 0, prog: 0, openSteps: 0 });
  for (const e of evAll.filter(e => !M || (e.t.module || '') === M)) { if (e.kind === 'step-done') drow(e.who).steps++; }
  for (const e of evAll.filter(e => e.kind === 'done' && (!M || (e.t.module || '') === M))) drow(e.who).doneT++;
  for (const t of tasks.filter(t => t.status !== 'done' && (!M || (t.module || '') === M))) {
    if (t.status === 'progress') drow(t.assignee || me()).prog++;
    for (const s of stepsOf(t)) if (s.status !== 'done') drow(s.who || me()).openSteps++;
  }
  const devRows = Object.values(devs).filter(r => !P || r.label === P).map(r => ({ ...r, v: r.steps + r.doneT })).sort((a, b) => b.v - a.v || b.prog - a.prog);

  // requesters
  const req = {};
  for (const e of created) { const k = e.t.who || 'Not set'; (req[k] ||= { label: k, n: 0, done: 0, open: 0 }).n++; }
  for (const r of Object.values(req)) { const ts = created.filter(e => (e.t.who || 'Not set') === r.label).map(e => e.t); r.done = ts.filter(t => t.status === 'done').length; r.open = ts.length - r.done; }
  const reqRows = Object.values(req).sort((a, b) => b.n - a.n).slice(0, 10);

  // priority mix
  const prio = PRIO_ORDER.map(p => ({ p, done: doneTasks.filter(t => t.prio === p).length, open: openNow.filter(t => t.prio === p).length }));

  // month vs month (modules)
  const t0 = todayStr(), dd = new Date(t0 + 'T12:00:00');
  const thisM = dayStart(t0.slice(0, 8) + '01'), lastM = dayStart(dstr(new Date(dd.getFullYear(), dd.getMonth() - 1, 1))), nextM = dayStart(dstr(new Date(dd.getFullYear(), dd.getMonth() + 1, 1)));
  const work = (a, b) => { const o = {}; for (const e of evFilter(activity(a, b), P, '')) if (['done', 'step-done', 'start', 'create'].includes(e.kind)) { const k = e.t.module || 'No module'; o[k] = (o[k] || 0) + 1; } return o; };
  const wl = work(lastM, thisM), wt = work(thisM, nextM);
  const mm = [...new Set([...Object.keys(wl), ...Object.keys(wt)])].map(k => ({ k, a: wl[k] || 0, b: wt[k] || 0 })).sort((x, y) => y.b - x.b || y.a - x.a);
  const mName = ts => new Date(ts).toLocaleDateString(undefined, { month: 'long' });

  // work log by day
  const byDay = {};
  for (const e of ev) (byDay[dstr(e.at)] ||= []).push(e);
  const logDays = Object.keys(byDay).sort().reverse();
  const learned = journal.filter(j => j.learned && j.id >= fromS && j.id < toS).sort((a, b) => b.id.localeCompare(a.id));

  const allMods = [...new Set(tasks.map(t => t.module).filter(Boolean))].sort();
  const allDevs = [...new Set([me(), ...tasks.flatMap(peopleOf)])].sort();
  const rangeBtn = (k, l) => `<button data-range="${k}" class="${V.range === k ? 'sel' : ''}">${l}</button>`;
  const kpi = (icon, n, l, cls, sub = '') => `<div class="rk ${cls}"><span class="rk-ic">${ic(icon)}</span><div><div class="rk-num">${n}</div><div class="rk-lbl">${l}</div>${sub ? `<div class="rk-sub">${sub}</div>` : ''}</div></div>`;

  $('#pageReports').innerHTML = `
    <div class="page-head">
      <div><h1>Reports</h1><p class="muted">${label}: ${longDate(fromS)} → ${longDate(addDays(toS, -1))}${P ? ` · ${esc(P)}` : ''}${M ? ` · ${esc(M)}` : ''}</p></div>
      <div class="ph-actions">
        <button class="soft-btn small" id="rCopy">${ic('copy')}<span>Copy summary</span></button>
        <button class="soft-btn small" id="rCsv">${ic('download')}<span>Excel / CSV</span></button>
      </div>
    </div>
    <div class="r-filters">
      <div class="seg scroll-x">${rangeBtn('today', 'Today')}${rangeBtn('week', 'This week')}${rangeBtn('lastweek', 'Last week')}${rangeBtn('month', 'This month')}${rangeBtn('lastmonth', 'Last month')}${rangeBtn('q', '90 days')}${rangeBtn('custom', 'Custom')}</div>
      ${V.range === 'custom' ? `<div class="r-custom"><input type="date" id="rFrom" value="${fromS}"><span class="muted">to</span><input type="date" id="rTo" value="${addDays(toS, -1)}"></div>` : ''}
      <select id="rPerson" class="select"><option value="">Everyone</option>${allDevs.map(n => `<option ${n === P ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <select id="rModule" class="select"><option value="">All modules</option>${allMods.map(n => `<option ${n === M ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    </div>

    <div class="r-kpis">
      ${kpi('checkCircle', doneTasks.length, 'Tasks completed', 'k-done')}
      ${kpi('check', stepsDone.length, 'Steps completed', 'k-step')}
      ${kpi('plus', created.length, 'New tasks', 'k-new')}
      ${kpi('clock', fin.length ? duration(avg) : '—', 'Avg. time to finish', 'k-time', fin.length ? `over ${plural(fin.length, 'task')}` : '')}
      ${kpi('inbox', openNow.length, 'Open right now', 'k-open', `${openNow.filter(t => t.status === 'progress').length} in progress`)}
      ${kpi('alert', overdue.length, 'Overdue now', overdue.length ? 'k-bad' : 'k-open')}
    </div>

    <section class="panel r-wide">
      <h3>${ic('trend')}Work completed ${weekly ? 'per week' : 'per day'} <span class="muted">· tasks + steps</span></h3>
      <div class="vbars" style="--n:${buckets.length}">${chart}</div>
    </section>

    <div class="r-grid">
      <section class="panel"><h3>${ic('folder')}By module <span class="muted">· tasks + steps completed</span></h3>
        ${barRows(modRows.filter(r => r.v).slice(0, 8).map(r => ({ label: r.label, v: r.v, tip: `${plural(r.doneT, 'task')} completed<br>${plural(r.steps, 'step')} done<br>${r.newT} new · ${r.open} open now` })), 'items')}
        <details class="r-table"><summary>Show table</summary><div class="table-scroll"><table class="mtable"><thead><tr><th>Module</th><th>New</th><th>Completed</th><th>Steps done</th><th>Open now</th></tr></thead>
          <tbody>${modRows.map(r => `<tr><td>${esc(r.label)}</td><td>${r.newT}</td><td>${r.doneT}</td><td>${r.steps}</td><td>${r.open}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No data</td></tr>'}</tbody></table></div></details>
      </section>
      <section class="panel"><h3>${ic('users')}By developer <span class="muted">· steps + tasks completed</span></h3>
        ${barRows(devRows.filter(r => r.v).slice(0, 8).map(r => ({ label: r.label, pre: avatar(r.label), v: r.v, tip: `${plural(r.steps, 'step')} done<br>${plural(r.doneT, 'task')} completed<br>${r.prog} in progress · ${r.openSteps} open steps` })), 'items')}
        <details class="r-table"><summary>Show table</summary><div class="table-scroll"><table class="mtable"><thead><tr><th>Developer</th><th>Steps done</th><th>Tasks done</th><th>In progress</th><th>Open steps</th></tr></thead>
          <tbody>${devRows.map(r => `<tr><td>${esc(r.label)}</td><td>${r.steps}</td><td>${r.doneT}</td><td>${r.prog}</td><td>${r.openSteps}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No data</td></tr>'}</tbody></table></div></details>
      </section>
      <section class="panel"><h3>${ic('calendar')}Modules: ${mName(lastM)} vs ${mName(thisM)} <span class="muted">· updates logged</span></h3>
        <div class="table-scroll"><table class="mtable"><thead><tr><th>Module</th><th>${mName(lastM)}</th><th>${mName(thisM)}</th><th></th></tr></thead>
          <tbody>${mm.map(r => `<tr><td>${esc(r.k)}</td><td>${r.a}</td><td><b>${r.b}</b></td><td class="${r.b > r.a ? 'up' : r.b < r.a ? 'down' : 'muted'}">${r.b > r.a ? '▲' : r.b < r.a ? '▼' : '='}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No work logged in these two months</td></tr>'}</tbody></table></div>
      </section>
      <section class="panel"><h3>${ic('user')}Requests by person <span class="muted">· new in this period</span></h3>
        <div class="table-scroll"><table class="mtable"><thead><tr><th>Asked by</th><th>Requests</th><th>Done</th><th>Open</th></tr></thead>
          <tbody>${reqRows.map(r => `<tr><td><span class="who">${avatar(r.label)}${esc(r.label)}</span></td><td><b>${r.n}</b></td><td>${r.done}</td><td>${r.open}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No new requests</td></tr>'}</tbody></table></div>
      </section>
      <section class="panel"><h3>${ic('flame')}Priority mix</h3>
        <div class="table-scroll"><table class="mtable"><thead><tr><th>Priority</th><th>Completed (period)</th><th>Open now</th></tr></thead>
          <tbody>${prio.map(r => `<tr><td><span class="chip prio p-${r.p}"><span class="dot"></span>${PRIO_LABEL[r.p]}</span></td><td>${r.done}</td><td>${r.open}</td></tr>`).join('')}</tbody></table></div>
      </section>
      <section class="panel"><h3>${ic('bulb')}Learned in this period <span class="muted">${learned.length || ''}</span></h3>
        ${learned.slice(0, 8).map(j => `<div class="learn-item"><span class="muted">${niceDate(j.id)}</span>${esc(j.learned)}</div>`).join('') || '<div class="muted">Nothing written yet. Use the Journal page to note what you learn each day.</div>'}
      </section>
    </div>

    <section class="panel r-wide">
      <h3>${ic('book')}Work log <span class="muted">· day by day</span></h3>
      ${logDays.slice(0, 45).map(d => {
        const es = byDay[d], c = k => es.filter(e => e.kind === k).length;
        return `<details class="log-day" ${d === logDays[0] ? 'open' : ''}><summary><span class="ld-date">${niceDate(d)}</span><span class="muted">${longDate(d)}</span><span class="spacer"></span>
          ${c('done') ? `<span class="chip stat s-done">${c('done')} done</span>` : ''}${c('step-done') ? `<span class="chip ghost">${c('step-done')} steps</span>` : ''}${c('create') ? `<span class="chip ghost">${c('create')} new</span>` : ''}</summary>
          ${feed(es)}${jGet(d)?.learned ? `<div class="learn-item"><b>${ic('bulb')} Learned:</b> ${esc(jGet(d).learned)}</div>` : ''}</details>`;
      }).join('') || '<div class="muted">No activity in this period.</div>'}
    </section>`;

  $('#rCsv').onclick = () => downloadFile(`tasks-report-${fromS}.csv`, tasksCSV(tasks.filter(t => inScope(t) && (
    (t.createdAt >= from && t.createdAt < to) || ev.some(e => e.t === t)))));
  $('#rCopy').onclick = () => copyOut([
    `📊 Work report — ${label} (${longDate(fromS)} → ${longDate(addDays(toS, -1))})${P ? ' — ' + P : ''}${M ? ' — ' + M : ''}`, '',
    `✅ Tasks completed: ${doneTasks.length}   🔧 Steps done: ${stepsDone.length}   🆕 New: ${created.length}   📂 Open now: ${openNow.length}`,
    fin.length ? `⏱ Average time to finish: ${duration(avg)}` : '', '',
    modRows.length ? 'By module:' : '', ...modRows.map(r => `• ${r.label} — ${r.doneT} completed, ${r.steps} steps, ${r.open} open`), '',
    devRows.length ? 'By developer:' : '', ...devRows.map(r => `• ${r.label} — ${r.steps} steps, ${r.doneT} tasks, ${r.prog} in progress`), '',
    doneTasks.length ? 'Completed tasks:' : '', ...doneTasks.map(t => `• #${t.no} ${t.text.split('\n')[0]}${t.module ? ` (${t.module})` : ''}`),
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n').trim(), '📋 Report summary copied');
}
document.addEventListener('click', e => {
  if (state.page !== 'reports') return;
  const r = e.target.closest('[data-range]');
  if (r) { V.range = r.dataset.range; renderReports(); }
});
document.addEventListener('change', e => {
  if (state.page !== 'reports') return;
  if (e.target.id === 'rPerson') V.rPerson = e.target.value;
  else if (e.target.id === 'rModule') V.rModule = e.target.value;
  else if (e.target.id === 'rFrom') V.from = e.target.value;
  else if (e.target.id === 'rTo') V.to = e.target.value;
  else return;
  renderReports();
});
