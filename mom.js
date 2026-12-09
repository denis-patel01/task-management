/* Task Desk · Meetings — Minutes of Meeting (MoM). Designed & developed by Denis Patel.
 *
 * A meeting = { id, title, date 'YYYY-MM-DD', time 'HH:MM', kind, attendees[], points[], createdAt, updatedAt, deleted? }
 * A point   = { id, text, type: decision | action | question | note, owners[], due, topics[], done, taskIds[] }
 *
 * Paste raw notes → they are split into points and sorted into Decisions / Action items / Open questions / Notes.
 * An action item becomes a task in one click (one task per owner); its tick follows that task's status.
 * Deleting a meeting or a point is soft and written to History, so it can always be restored.
 */
let moms = [];

const MOM_TYPES = {   // plain words, so everyone understands at first look
  decision: { label: 'Decided', plural: 'Decided', icon: 'checkCircle', emoji: '✅', hint: 'Final — agreed in the meeting' },
  action: { label: 'To do', plural: 'To do', icon: 'target', emoji: '🎯', hint: 'Work someone has to do' },
  question: { label: 'To confirm', plural: 'To confirm', icon: 'help', emoji: '❓', hint: 'Not sure yet — ask someone' },
  note: { label: 'Info', plural: 'Good to know', icon: 'file', emoji: '📝', hint: 'Just for information' },
};
const MOM_ORDER = ['decision', 'action', 'question', 'note'];
const MOM_KINDS = ['Team meeting', 'Client meeting', 'Review', 'Stand-up', 'Planning', 'One-to-one', 'Other'];
const MOM_STOP = new Set(['NEFT', 'RTGS', 'IMPS', 'UPI', 'MOM', 'PDF', 'API', 'URL', 'CSV', 'OTP', 'SMS', 'UI', 'UX', 'OK', 'AM', 'PM', 'IST',
  'TBD', 'TBC', 'FYI', 'ASAP', 'EOD', 'KPI', 'IT', 'HR', 'ID', 'NA', 'QA', 'UAT', 'DB', 'SQL', 'JSON', 'MOU']);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

Object.assign(ICONS, {
  meet: '<path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M21 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  wand: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M12.2 6.2 11 5"/><path d="m3 21 9-9"/>',
  arrowUpRight: '<path d="M7 17 17 7M7 7h10v10"/>',
});

/* ---------------- store ---------------- */
const momLive = () => moms.filter(m => !m.deleted)
  .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')) || (b.createdAt || 0) - (a.createdAt || 0));
const momCur = () => moms.find(m => m.id === V.momId && !m.deleted);
function momSave(m) {
  if (window.VIEW_ONLY) return GSheet.blocked();
  m.updatedAt = now();
  DB.put(m, 'mom').catch(e => toast('Could not save meeting: ' + e.message));
  Sync.schedule();
}
function momPeople() {
  const set = new Set();
  tasks.forEach(t => { peopleOf(t).forEach(n => set.add(n)); if (t.who) set.add(t.who); });
  moms.forEach(m => { (m.attendees || []).forEach(n => set.add(n)); (m.points || []).forEach(p => (p.owners || []).forEach(n => set.add(n))); });
  if (me() !== 'Me') set.add(me());
  set.delete('Me'); set.delete('');
  return [...set].sort((a, b) => a.localeCompare(b));
}
const ptTasks = p => (p.taskIds || []).map(id => tasks.find(t => t.id === id)).filter(Boolean);
function ptDone(p) {
  const ts = ptTasks(p);
  return ts.length ? ts.every(t => t.status === 'done') : !!p.done;
}
function momCounts(m) {
  const c = { decision: 0, action: 0, question: 0, note: 0, open: 0, doneA: 0 };
  (m.points || []).forEach(p => { c[p.type]++; if (p.type === 'action') ptDone(p) ? c.doneA++ : c.open++; });
  return c;
}
const momTopics = m => [...new Set((m.points || []).flatMap(p => p.topics || []))];

/* ---------------- smart paste: raw notes → organised points ---------------- */
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function parseDateText(s) {
  let m = s.match(/\b(\d{1,2})[-\/ .]([A-Za-z]{3,9})[-\/ .,]*(\d{2,4})\b/);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return { iso: `${y}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`, raw: m[0] }; }
  }
  m = s.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})\b/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return { iso: `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`, raw: m[0] }; }
  m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return { iso: m[0], raw: m[0] };
  return null;
}
const tidyName = n => n.trim().replace(/\s+/g, ' ').replace(/\bma'?am\b/i, "Ma'am").replace(/\bsir\b/i, 'Sir')
  .replace(/^\w/, c => c.toUpperCase());
function findOwners(text, known) {
  const out = [];
  const add = n => { if (n && !out.some(x => x.toLowerCase() === n.toLowerCase())) out.push(n); };
  const match = cand => {
    const first = cand.split(/\s+/)[0].toLowerCase();
    return known.find(k => k.toLowerCase() === cand.toLowerCase()) || known.find(k => k.split(/\s+/)[0].toLowerCase() === first);
  };
  // people you already work with, mentioned by first name
  known.forEach(k => { const f = k.split(/\s+/)[0]; if (f.length >= 3 && new RegExp(`\\b${escRe(f)}\\b`, 'i').test(text)) add(k); });
  // "assign … to Anjali and Avneesh", "confirm with Suruchi ma'am", "ask Rahul"
  const NAME = "[A-Z][a-z]{2,}(?:\\s+(?:[A-Z][a-z]{2,}|[Mm]a'?am|[Ss]ir))?";
  const re = new RegExp(`\\b(with|ask|by|to)\\s+(${NAME}(?:\\s*(?:,|and|&)\\s*${NAME})*)`, 'g');
  for (const m of text.matchAll(re)) {
    if (m[1] === 'to' && !/\bassign/i.test(text)) continue;   // "to" only counts in "assign … to …"
    m[2].split(/\s*(?:,|\band\b|&)\s*/).forEach(c => {
      if (!c) return;
      const k = match(c);
      if (k) add(k); else if (!NOT_NAMES.test(c.split(/\s+/)[0])) add(tidyName(c));
    });
  }
  return out;
}
const NOT_NAMES = /^(how|what|why|when|where|which|who|whom|whether|the|this|that|these|those|all|also|and|any|each|every|same|new|next|current|need|please|team|grade|student|students|school|parents?|fees?|admission|dashboard|report|portal|data|module|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)$/i;
function topicsOf(text) {
  const out = [];
  for (const m of text.matchAll(/(?:^|[^A-Za-z0-9])([A-Z][A-Z0-9]{1,6}\+?)(?![a-z])/g)) {
    const t = m[1];
    if (!MOM_STOP.has(t.replace('+', '')) && !/^\d/.test(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 4);
}
function typeOf(text) {
  const s = ' ' + text.toLowerCase() + ' ';
  if (/\?\s*$/.test(text) || /^\s*(how|what|why|when|which|who|whether|can we|should we|is it|are we)\b/i.test(text)
    || /\b(need(s)? to (confirm|check|ask|clarify|discuss)|confirm with|check with|to be confirmed|tbc|tbd|clarify|pending confirmation)\b/.test(s)) return 'question';
  if (/\b(need(s)? to|have to|has to|must|to ?do|action|assign|follow[- ]?up|develop|implement|prepare|send|share|fix|build|set ?up|deploy|schedule|arrange|create|update|lenge|karna|karo|banana|will do)\b/.test(s)) return 'action';
  if (/\b(no|not|only|will|won'?t|decided|agreed|final|finali[sz]ed|approved|rejected|same with|same as|instead|nikal|hoga|nahi|dropped|removed|confirmed|going ahead)\b/.test(s)) return 'decision';
  return 'note';
}
function parseNotes(raw) {
  const known = momPeople();
  const lines = String(raw).replace(/\r/g, '').split('\n');
  const res = { title: '', date: '', attendees: [], points: [] };
  const paras = []; let cur = null, gap = true;
  for (let line of lines) {
    const bullet = /^\s*(?:[-*•▪◦·]|\d{1,2}[.)])\s+/.test(line);
    line = line.replace(/^\s*(?:[-*•▪◦·]|\d{1,2}[.)])\s+/, '').trim();
    if (!line) { gap = true; continue; }
    const glue = cur && !gap && !bullet && (/[,:;&-]$/.test(cur) || /^[a-z(]/.test(line));
    if (glue) paras[paras.length - 1] = cur = cur + ' ' + line;
    else { paras.push(line); cur = line; }
    gap = false;
  }
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const att = p.match(/^(attendees|present|participants|members|attended by)\s*[:\-–]\s*(.+)$/i);
    if (att) { att[2].split(/\s*(?:,|\band\b|&|;)\s*/).filter(Boolean).forEach(n => res.attendees.push(known.find(k => k.toLowerCase() === n.toLowerCase()) || tidyName(n))); continue; }
    if (i === 0 && /^(mom|m\.o\.m\.?|minutes|meeting|call|sync)\b/i.test(p) && p.length < 90) {
      const d = parseDateText(p);
      if (d) res.date = d.iso;
      res.title = (d ? p.replace(d.raw, '') : p).replace(/^(mom|m\.o\.m\.?|minutes of (the )?meeting|minutes)\b/i, '').replace(/^[\s\-–—:|·]+|[\s\-–—:|·,]+$/g, '').trim();
      continue;
    }
    if (i === 0 && !res.date) { const d = parseDateText(p); if (d && p.replace(d.raw, '').trim().length < 4) { res.date = d.iso; continue; } }
    const text = p.replace(/^(action|todo|to do|decision|question|note|ai)\s*[:\-–]\s*/i, '');
    const forced = (p.match(/^(action|todo|to do|ai|decision|question|note)\s*[:\-–]/i) || [])[1]?.toLowerCase();
    const type = forced ? ({ todo: 'action', 'to do': 'action', ai: 'action' }[forced] || forced) : typeOf(text);
    res.points.push({ id: uid(), text, type, owners: type === 'note' ? [] : findOwners(text, known), topics: topicsOf(text), due: '', done: false, taskIds: [] });
  }
  return res;
}
function momTitleFor(res) {
  const lead = res.points.map(p => (p.text.match(/^([A-Z][A-Z0-9]{1,6}\+?)\s*[-–—:]/) || [])[1]).filter(Boolean);
  const tops = [...new Set([...lead, ...res.points.flatMap(p => p.topics)])].slice(0, 3);
  return res.title || (tops.length ? `${tops.join(' · ')} discussion` : 'Team meeting');
}

/* ---------------- actions ---------------- */
function momCreate(res) {
  if (window.VIEW_ONLY) return GSheet.blocked();
  const m = {
    id: uid(), title: momTitleFor(res || { points: [] }), date: res?.date || todayStr(), time: '', kind: 'Team meeting',
    attendees: res?.attendees?.length ? res.attendees : (me() !== 'Me' ? [me()] : []), points: res?.points || [], raw: res?.raw || '', createdAt: now(),
  };
  if (!res) m.title = '';
  moms.push(m); momSave(m);
  History.add({ kind: 'create', note: `Meeting “${m.title || 'Untitled'}” (${m.date}) · ${plural(m.points.length, 'point')}` });
  V.momId = m.id; V.momNew = false; V.momF = 'all';
  return m;
}
function momDelete(m) {
  m.deleted = true; m.deletedAt = now(); momSave(m);
  History.add({ kind: 'delete', mom: true, momId: m.id, snap: JSON.parse(JSON.stringify(m)), note: `Meeting “${m.title || 'Untitled'}” (${m.date}) with ${plural((m.points || []).length, 'point')}` });
  V.momId = null; renderMeetings();
  toast(`🗑 Meeting deleted`, 'Undo', () => { m.deleted = false; delete m.deletedAt; momSave(m); V.momId = m.id; renderMeetings(); });
}
function momRestore(e) {
  if (e.point) {
    const m = moms.find(x => x.id === e.momId);
    if (!m || m.deleted) return toast('Restore the meeting first');
    if (m.points.some(p => p.id === e.point.id)) return toast('That point is already back');
    m.points.push(JSON.parse(JSON.stringify(e.point))); momSave(m);
    History.add({ kind: 'restore', note: `Point restored in “${m.title}”` });
    toast('↩ Point restored'); V.momId = m.id; if (state.page === 'meetings') renderMeetings(); return;
  }
  let m = moms.find(x => x.id === e.momId);
  if (m && !m.deleted) return toast('That meeting is already there');
  if (m) { m.deleted = false; delete m.deletedAt; } else { m = JSON.parse(JSON.stringify(e.snap)); delete m.deleted; m._sha = null; moms.push(m); }
  momSave(m);
  History.add({ kind: 'restore', note: `Meeting “${m.title}” restored` });
  V.momId = m.id; toast('↩ Meeting restored'); setPage('meetings');
}
function momTaskFrom(m, p) {
  const owners = p.owners?.length ? p.owners : [''];
  const short = p.text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0];
  const title = short.length > 70 ? short.slice(0, 67).replace(/\s+\S*$/, '') + '…' : short;
  const made = owners.map(o => {
    const t = quickCreate(`${p.text}\n\nFrom meeting: ${m.title || 'Meeting'} · ${longDate(m.date)}`, {
      title, assignee: o, module: p.topics?.[0] || '', due: p.due || '',
    });
    log(t, `Created from meeting “${m.title || 'Meeting'}” (${m.date})`);
    return t;
  });
  p.taskIds = [...(p.taskIds || []), ...made.map(t => t.id)];
  momSave(m); render();
  toast(`✅ ${made.length > 1 ? `${made.length} tasks created (${made.map(t => '#' + t.no).join(', ')})` : `Task #${made[0].no} created${made[0].assignee ? ' for ' + made[0].assignee : ''}`}`);
}
const momPlain = m => [`${m.title || 'Meeting'} — ${longDate(m.date)}`, '', ...m.points.map(p => p.text)].join('\n\n').replace('\n\n\n\n', '\n\n');
function momText(m) {
  const lines = [`*${m.title || 'Meeting'}*`, `🗓 ${longDate(m.date)}${m.time ? ' · ' + m.time : ''} · ${m.kind || 'Meeting'}`];
  if (m.attendees?.length) lines.push(`👥 ${m.attendees.join(', ')}`);
  for (const ty of MOM_ORDER) {
    const ps = m.points.filter(p => p.type === ty);
    if (!ps.length) continue;
    lines.push('', `${MOM_TYPES[ty].emoji} *${MOM_TYPES[ty].plural}*`);
    ps.forEach(p => {
      const extra = [p.owners?.length ? '— ' + p.owners.join(', ') : '', p.due ? `(by ${niceDate(p.due)})` : '',
        ptTasks(p).length ? `[${ptTasks(p).map(t => '#' + t.no).join(', ')}]` : '', ty === 'action' && ptDone(p) ? '✔ done' : ''].filter(Boolean).join(' ');
      lines.push(`• ${p.text}${extra ? ' ' + extra : ''}`);
    });
  }
  return lines.join('\n');
}

/* ---------------- render ---------------- */
function renderMeetings(force) {
  localStorage.setItem('mmSeen', '1'); $('[data-page="meetings"]')?.classList.remove('nav-new');
  const root = $('#pageMeetings');
  if (!root) return;
  V.momF ||= 'all';
  const list = momLive();
  if (V.momId && !momCur()) V.momId = null;
  if (!V.momId && !V.momNew && list.length) V.momId = list[0].id;
  if (!root.querySelector('.mm')) {
    root.innerHTML = `
      <div class="mm">
        <aside class="mm-side">
          <div class="mm-side-head">
            <div class="mm-mark">${ic('meet')}</div>
            <div><h1>Meetings</h1><p class="muted">Minutes · decisions · action items</p></div>
          </div>
          <button class="mm-new" data-mm="new">${ic('plus')}<span>New meeting</span></button>
          <label class="mm-search">${ic('search')}<input id="mmQ" type="search" placeholder="Search meetings, people, topics…" autocomplete="off"></label>
          <div class="mm-list" id="mmList"></div>
        </aside>
        <section class="mm-main" id="mmMain"></section>
      </div>
      <datalist id="mmPeople"></datalist>`;
  }
  $('#mmPeople').innerHTML = momPeople().map(n => `<option value="${esc(n)}">`).join('');
  renderMomList();
  const doc = $('#mmMain .mm-doc');
  if (!force && document.activeElement && $('#mmMain').contains(document.activeElement) && doc && doc.dataset.id === V.momId
    && document.activeElement.matches('[contenteditable], #mmAdd')) return renderMomLive();
  renderMomMain();
}
function renderMomList() {
  const q = ($('#mmQ')?.value || '').trim().toLowerCase();
  const list = momLive().filter(m => !q || [m.title, m.kind, m.date, ...(m.attendees || []), ...momTopics(m), ...m.points.flatMap(p => [p.text, ...(p.owners || [])])]
    .join(' ').toLowerCase().includes(q));
  let month = '', html = '';
  if (V.momNew) html += `<div class="mm-item sel draft"><span class="mm-date"><b>${ic('wand')}</b></span><span class="mm-item-body"><span class="mm-item-title">New meeting</span><span class="mm-item-meta">Paste notes or start blank</span></span></div>`;
  for (const m of list) {
    const d = new Date(m.date + 'T12:00:00');
    const mon = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (mon !== month) { month = mon; html += `<div class="mm-month">${mon}</div>`; }
    const c = momCounts(m), acts = c.open + c.doneA;
    const ppl = [...new Set([...(m.attendees || []), ...m.points.flatMap(p => p.owners || [])])];
    html += `<button class="mm-item${m.id === V.momId && !V.momNew ? ' sel' : ''}" data-mm-open="${m.id}">
      <span class="mm-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span></span>
      <span class="mm-item-body">
        <span class="mm-item-title">${esc(m.title || 'Untitled meeting')}</span>
        <span class="mm-item-meta">${plural(m.points.length, 'point')}${c.decision ? ` · ${c.decision} decided` : ''}${c.open ? ` · <b class="mm-open">${c.open} to do</b>` : acts ? ' · all done ✓' : ''}</span>
        ${ppl.length || acts ? `<span class="mm-item-foot"><span class="devs">${ppl.slice(0, 4).map(avatar).join('')}${ppl.length > 4 ? `<span class="avatar more">+${ppl.length - 4}</span>` : ''}</span>
          ${acts ? `<span class="mm-mini"><i style="width:${Math.round(c.doneA / acts * 100)}%"></i></span>` : ''}</span>` : ''}
      </span>
    </button>`;
  }
  if (!list.length && !V.momNew) html += `<div class="mm-none">${q ? `No meeting matches “${esc(q)}”.` : 'No meetings yet.<br>Your minutes will appear here.'}</div>`;
  $('#mmList').innerHTML = html;
}
function ring(done, total) {
  const r = 22, c = 2 * Math.PI * r, pct = total ? done / total : 0;
  return `<svg class="mm-ring" viewBox="0 0 56 56"><circle cx="28" cy="28" r="${r}" class="bg"/><circle cx="28" cy="28" r="${r}" class="fg" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - pct)}"/></svg>`;
}
function renderMomStart() {
  $('#mmMain').innerHTML = `
    <section class="mm-start">
      <div class="mm-orbs" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="mm-start-ic">${ic('wand')}</div>
      <h2>Turn messy notes into <span class="grad">clear minutes</span></h2>
      <p>Paste your meeting notes just as you wrote them. Task Desk sorts every line into <b>Decided</b>, <b>To do</b>, <b>To confirm</b> and <b>Good to know</b> — and turns a “To do” into a task in one click.</p>
      <div class="mm-paste">
        <textarea id="mmPaste" rows="9" placeholder="MoM - 09-Dec-2026&#10;&#10;FALH - Fees by NEFT. No online portal.&#10;FWGS - Need to develop payment gateway for admission fees&#10;Need to confirm with Suruchi Ma'am how the dashboard counts…&#10;Assign some tasks to Anjali and Avneesh"></textarea>
        <div class="mm-paste-foot">
          <div class="mm-legend">${MOM_ORDER.map(t => `<span class="mm-tag t-${t}" title="${MOM_TYPES[t].hint}">${ic(MOM_TYPES[t].icon)}${MOM_TYPES[t].plural}</span>`).join('')}</div>
          <span class="spacer"></span>
          <button class="mm-btn ghost" data-mm="blank">Start blank</button>
          <button class="mm-btn primary" data-mm="organise">${ic('sparkle')}<span>Organise notes</span></button>
        </div>
      </div>
      ${momLive().length ? `<button class="mm-link" data-mm="cancel">${ic('left')}Back to meetings</button>` : ''}
    </section>`;
  setTimeout(() => $('#mmPaste')?.focus(), 30);
}
function pointHTML(m, p) {
  const T = MOM_TYPES[p.type], done = p.type === 'action' && ptDone(p), ts = ptTasks(p);
  const canDue = p.type === 'action' || p.type === 'question';
  return `<div class="mm-pt t-${p.type}${done ? ' done' : ''}" data-pid="${p.id}">
    ${p.type === 'action'
      ? `<button class="mm-check${done ? ' on' : ''}" data-pt="done" title="${ts.length ? 'Follows its task — mark the task done' : 'Mark done'}">${ic('check')}</button>`
      : `<span class="mm-pt-ic">${ic(T.icon)}</span>`}
    <div class="mm-pt-body">
      <div class="mm-pt-text" contenteditable="plaintext-only" spellcheck="true" data-pt-text>${esc(p.text)}</div>
      <div class="mm-pt-meta">
        <button class="mm-type t-${p.type}" data-pt="type" title="Click to change: Decided → To do → To confirm → Info">${T.label}</button>
        ${(p.topics || []).map(t => `<span class="mm-topic">#${esc(t)}</span>`).join('')}
        ${(p.owners || []).map(o => `<span class="mm-owner">${avatar(o)}<span>${esc(o)}</span><button data-pt="unowner" data-name="${esc(o)}" title="Remove">${ic('x')}</button></span>`).join('')}
        ${ts.map(t => `<button class="mm-task s-${t.status}" data-open="${t.id}" title="Open task #${t.no}">${ic(STATUS_ICON[t.status])}#${t.no} · ${esc(t.assignee || 'Unassigned')} · ${STATUS_LABEL[t.status]}</button>`).join('')}
        ${p.type === 'action' && !ts.length ? `<button class="mm-mk" data-pt="task" title="Create a task${(p.owners || []).length > 1 ? ' for each owner' : ''}">${ic('arrowUpRight')}<span>Make ${(p.owners || []).length > 1 ? (p.owners.length + ' tasks') : 'task'}</span></button>` : ''}
        ${p.type !== 'note' ? `<span class="mm-add-owner"><input list="mmPeople" data-pt="owner" placeholder="${p.type === 'question' ? '+ Ask whom' : '+ Who will do it'}" autocomplete="off"></span>` : ''}
        ${canDue ? `<span class="mm-due${p.due ? ' set' : ''}"><input type="date" data-pt="due" value="${p.due || ''}" placeholder="+ Due date"></span>` : ''}
      </div>
    </div>
    <button class="mm-pt-x" data-pt="del" title="Remove this point (kept in History)">${ic('trash')}</button>
  </div>`;
}
/** "As I wrote it": the points as plain text, in the order they were written (still editable) */
function plainHTML(m) {
  return `<section class="mm-plain">
    <div class="mm-plain-head"><span>${ic('file')}Plain notes · ${plural(m.points.length, 'point')}, in the order you wrote them</span>
      <button class="mm-icon" data-mm="copyplain" title="Copy this plain text">${ic('copy')}<span>Copy text</span></button></div>
    <div class="mm-plain-body">
      ${m.points.map(p => `<div class="mm-pl" data-pid="${p.id}"><div class="mm-pt-text" contenteditable="plaintext-only" spellcheck="true" data-pt-text>${esc(p.text)}</div></div>`).join('')
        || '<div class="muted">Nothing written yet — type below.</div>'}
    </div>
    ${m.raw ? `<details class="mm-raw"><summary>${ic('eye')}Show the exact text I pasted</summary><pre>${esc(m.raw)}</pre>
      <button class="mm-icon" data-mm="copyraw">${ic('copy')}<span>Copy</span></button></details>` : ''}
  </section>`;
}
function renderMomMain() {
  const m = momCur();
  if (V.momNew || !m) return renderMomStart();
  const c = momCounts(m), acts = c.open + c.doneA, f = V.momF, plainV = localStorage.getItem('mmView') === 'plain';
  const groups = (f === 'all' ? MOM_ORDER : [f]).map(ty => {
    const ps = m.points.filter(p => p.type === ty);
    if (!ps.length) return f === 'all' ? '' : `<div class="mm-empty-g">${ic(MOM_TYPES[ty].icon)}Nothing in “${MOM_TYPES[ty].plural}” yet — add one below.</div>`;
    return `<section class="mm-group t-${ty}"><h3><span class="mm-g-ic">${ic(MOM_TYPES[ty].icon)}</span>${MOM_TYPES[ty].plural}<span class="mm-g-n">${ps.length}</span><span class="mm-g-hint">${MOM_TYPES[ty].hint}</span></h3>
      ${ps.map(p => pointHTML(m, p)).join('')}</section>`;
  }).join('');
  const topics = momTopics(m);
  const enter = $('#mmMain .mm-doc')?.dataset.id !== m.id;
  $('#mmMain').innerHTML = `
  <article class="mm-doc${enter ? ' enter' : ''}" data-id="${m.id}">
    <header class="mm-hero">
      <div class="mm-orbs" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="mm-hero-top">
        <span class="mm-kind">${ic('meet')}<select data-f="kind">${MOM_KINDS.map(k => `<option${k === m.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></span>
        <span class="mm-when"><input type="date" data-f="date" value="${m.date}" placeholder="Date"></span>
        <label class="mm-time${m.time ? '' : ' empty'}" title="Time (optional)">${ic('clock')}<span>Add time</span><input type="time" data-f="time" value="${m.time || ''}"></label>
        <span class="spacer"></span>
        <button class="mm-icon" data-mm="copy" title="Copy as a message (WhatsApp / email)">${ic('copy')}<span>Copy</span></button>
        <button class="mm-icon" data-mm="print" title="Print or save as PDF">${ic('print')}<span>PDF</span></button>
        <button class="mm-icon danger" data-mm="delete" title="Delete meeting (kept in History)">${ic('trash')}</button>
      </div>
      <div class="mm-eyebrow">${esc(longDate(m.date))}${m.time ? ' · ' + esc(m.time) : ''}</div>
      <h2 class="mm-title" contenteditable="plaintext-only" spellcheck="true" data-f="title" data-ph="Untitled meeting — click to name it">${esc(m.title)}</h2>
      <div class="mm-people">
        <span class="mm-lbl">${ic('users')}Attendees</span>
        ${(m.attendees || []).map(n => `<span class="mm-person">${avatar(n)}<span>${esc(n)}</span><button data-mm="unattend" data-name="${esc(n)}" title="Remove">${ic('x')}</button></span>`).join('')}
        <span class="mm-add-person"><input list="mmPeople" id="mmAttend" placeholder="+ Add person" autocomplete="off"></span>
      </div>
      ${topics.length ? `<div class="mm-topics">${topics.map(t => `<span class="mm-topic big">#${esc(t)}</span>`).join('')}</div>` : ''}
    </header>

    <section class="mm-stats">
      ${MOM_ORDER.map(ty => `<button class="mm-stat t-${ty}${f === ty ? ' sel' : ''}" data-mm-f="${ty}">
        <span class="mm-stat-ic">${ic(MOM_TYPES[ty].icon)}</span><b>${c[ty]}</b><span class="mm-stat-name">${MOM_TYPES[ty].plural}</span><span class="mm-stat-hint">${MOM_TYPES[ty].hint}</span></button>`).join('')}
      <div class="mm-stat prog" title="Action items done">
        ${ring(c.doneA, acts)}<span class="mm-ring-n">${acts ? Math.round(c.doneA / acts * 100) + '%' : '—'}</span>
        <span class="mm-prog-t"><b>${c.doneA}/${acts}</b><span>to-dos done</span></span>
      </div>
    </section>

    <div class="mm-bar">
      <div class="mm-viewsw" role="tablist" aria-label="How to show the points">
        <button class="${plainV ? '' : 'sel'}" data-mm-v="sorted" title="Grouped into Decided / To do / To confirm / Good to know">${ic('board')}<span>Sorted</span></button>
        <button class="${plainV ? 'sel' : ''}" data-mm-v="plain" title="Plain text, in the order you wrote it">${ic('file')}<span>As I wrote it</span></button>
      </div>
      ${plainV ? '' : `<div class="mm-filter">
        ${['all', ...MOM_ORDER].map(k => `<button class="${f === k ? 'sel' : ''}" data-mm-f="${k}">${k === 'all' ? 'All' : MOM_TYPES[k].plural}</button>`).join('')}
      </div>`}
    </div>

    ${plainV ? plainHTML(m) : `<div class="mm-points" id="mmPoints">${groups || `<div class="mm-empty-g big">${ic('sparkle')}<b>No points yet</b>Type below, or paste your notes — each line is sorted automatically.</div>`}</div>`}

    <footer class="mm-composer">
      <div class="mm-c-types">${MOM_ORDER.map(t => `<button class="mm-tag t-${t}${(V.momT || 'auto') === t ? ' sel' : ''}" data-mm-t="${t}" title="${MOM_TYPES[t].hint}">${ic(MOM_TYPES[t].icon)}${MOM_TYPES[t].label}</button>`).join('')}
        <button class="mm-tag auto${(V.momT || 'auto') === 'auto' ? ' sel' : ''}" data-mm-t="auto" title="Task Desk picks the right section from your words">${ic('sparkle')}Auto-pick</button></div>
      <div class="mm-c-row">
        <textarea id="mmAdd" rows="1" placeholder="Add a point, or paste many lines…"></textarea>
        <button class="mm-btn primary" data-mm="add" title="Add (Enter)">${ic('plus')}<span>Add</span></button>
      </div>
      <div class="mm-c-hint"><kbd>Enter</kbd> add · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · names like <i>“with Suruchi”</i> or <i>“assign to Anjali”</i> become owners</div>
    </footer>
  </article>`;
}
/** refresh only the numbers while the user is typing somewhere in the meeting */
function renderMomLive() {
  const m = momCur(); if (!m) return;
  const c = momCounts(m);
  $$('.mm-stat[data-mm-f]').forEach(b => { b.querySelector('b').textContent = c[b.dataset.mmF]; });
}

/* ---------------- edits ---------------- */
function momAddPoints(m, raw) {
  const res = parseNotes(raw);
  if (!res.points.length) return;
  if (V.momT && V.momT !== 'auto' && res.points.length === 1) { res.points[0].type = V.momT; if (V.momT === 'note') res.points[0].owners = []; }
  m.points.push(...res.points);
  res.attendees.forEach(a => { if (!m.attendees.includes(a)) m.attendees.push(a); });
  momSave(m);
  const box = $('#mmAdd'); if (box) { box.value = ''; box.style.height = 'auto'; }
  renderMeetings(true);
  $('#mmPoints [data-pid="' + res.points.at(-1).id + '"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (res.points.length > 1) {
    const by = MOM_ORDER.map(t => [t, res.points.filter(p => p.type === t).length]).filter(x => x[1]).map(([t, n]) => `${n} ${MOM_TYPES[t].label.toLowerCase()}`);
    toast(`✨ ${res.points.length} points sorted: ${by.join(', ')}`);
  }
}
const ptOf = el => { const m = momCur(), id = el.closest('[data-pid]')?.dataset.pid; return [m, m?.points.find(p => p.id === id)]; };
let momTimer;
function bindMeetings() {
  const root = $('#pageMeetings');
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-mm], [data-mm-open], [data-mm-f], [data-mm-t], [data-mm-v], [data-pt]');
    if (!b) return;
    if (b.dataset.mmV) { localStorage.setItem('mmView', b.dataset.mmV); return renderMomMain(); }
    if (b.dataset.mmOpen) { V.momId = b.dataset.mmOpen; V.momNew = false; renderMeetings(); if (innerWidth < 900) $('#mmMain').scrollIntoView({ behavior: 'smooth' }); return; }
    if (b.dataset.mmF) { V.momF = V.momF === b.dataset.mmF && b.classList.contains('mm-stat') ? 'all' : b.dataset.mmF; return renderMomMain(); }
    if (b.dataset.mmT) { V.momT = b.dataset.mmT; $$('.mm-c-types .mm-tag').forEach(x => x.classList.toggle('sel', x === b)); $('#mmAdd').focus(); return; }
    const a = b.dataset.mm, m = momCur();
    if (a === 'new') { if (window.VIEW_ONLY) return GSheet.blocked(); V.momNew = true; return renderMeetings(); }
    if (a === 'cancel') { V.momNew = false; return renderMeetings(); }
    if (a === 'blank') { momCreate(null); renderMeetings(); setTimeout(() => $('.mm-title')?.focus(), 30); return; }
    if (a === 'organise') {
      const raw = $('#mmPaste').value.trim();
      if (!raw) { $('#mmPaste').focus(); return toast('Paste or type your meeting notes first'); }
      const res = parseNotes(raw);
      res.raw = raw;
      const nm = momCreate(res); renderMeetings();
      const c = momCounts(nm);
      return toast(`✨ Organised ${plural(nm.points.length, 'point')}: ${[`${c.decision} decided`, `${c.action} to do`, `${c.question} to confirm`, `${c.note} info`].join(' · ')}`);
    }
    if (!m) return;
    if (a === 'copy') return copyOut(localStorage.getItem('mmView') === 'plain' ? momPlain(m) : momText(m), '📋 Minutes copied — paste them in WhatsApp or email');
    if (a === 'copyplain') return copyOut(momPlain(m), '📋 Plain notes copied');
    if (a === 'copyraw') return copyOut(m.raw, '📋 Original text copied');
    if (a === 'print') { document.body.classList.add('mm-printing'); setTimeout(() => { print(); document.body.classList.remove('mm-printing'); }, 50); return; }
    if (a === 'delete') return momDelete(m);
    if (a === 'unattend') { m.attendees = m.attendees.filter(n => n !== b.dataset.name); momSave(m); return renderMeetings(); }
    if (a === 'add') { const v = $('#mmAdd').value.trim(); if (v) { momAddPoints(m, v); setTimeout(() => $('#mmAdd')?.focus(), 0); } return; }
    const [, p] = ptOf(b); if (!p) return;
    const pt = b.dataset.pt;
    if (pt === 'type') { p.type = MOM_ORDER[(MOM_ORDER.indexOf(p.type) + 1) % 4]; momSave(m); return renderMeetings(); }
    if (pt === 'done') {
      const ts = ptTasks(p);
      if (ts.length) { const to = ptDone(p) ? 'pending' : 'done'; ts.forEach(t => setStatus(t, to)); }
      else p.done = !p.done;
      momSave(m); return render();
    }
    if (pt === 'unowner') { p.owners = p.owners.filter(n => n !== b.dataset.name); momSave(m); return renderMeetings(); }
    if (pt === 'task') return momTaskFrom(m, p);
    if (pt === 'del') {
      m.points = m.points.filter(x => x !== p); momSave(m);
      History.add({ kind: 'delete', mom: true, momId: m.id, point: JSON.parse(JSON.stringify(p)), note: `Point removed from “${m.title || 'meeting'}”: ${p.text}` });
      renderMeetings();
      toast('🗑 Point removed', 'Undo', () => { m.points.push(p); momSave(m); renderMeetings(); });
    }
  });
  // typing: titles and point texts save as you go
  root.addEventListener('input', e => {
    if (e.target.id === 'mmQ') return renderMomList();
    if (e.target.id === 'mmAdd') { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 220) + 'px'; return; }
    const m = momCur(); if (!m) return;
    clearTimeout(momTimer);
    momTimer = setTimeout(() => {
      if (e.target.matches('[data-f="title"]')) { m.title = e.target.innerText.trim(); momSave(m); renderMomList(); }
      if (e.target.matches('[data-pt-text]')) { const [, p] = ptOf(e.target); if (p) { p.text = e.target.innerText.trim(); p.topics = topicsOf(p.text); momSave(m); } }
    }, 400);
  });
  root.addEventListener('focusout', e => {
    const m = momCur(); if (!m) return;
    if (e.target.matches('[data-pt-text]')) {
      const [, p] = ptOf(e.target);
      if (p && !e.target.innerText.trim()) { e.target.innerText = p.text; return toast('A point cannot be empty — use 🗑 to remove it'); }
      if (p) { clearTimeout(momTimer); p.text = e.target.innerText.trim(); p.topics = topicsOf(p.text); momSave(m); setTimeout(() => { if (!$('#mmMain').contains(document.activeElement)) renderMeetings(); }, 0); }
    }
    if (e.target.matches('[data-f="title"]')) { clearTimeout(momTimer); m.title = e.target.innerText.trim(); momSave(m); renderMomList(); }
  });
  root.addEventListener('change', e => {
    const m = momCur(); if (!m) return;
    const f = e.target.dataset.f, pt = e.target.dataset.pt;
    if (f === 'kind' || f === 'time' || (f === 'date' && e.target.value)) { m[f] = e.target.value; momSave(m); return renderMeetings(); }
    if (e.target.id === 'mmAttend') {
      const v = tidyName(e.target.value); e.target.value = '';
      if (v && !m.attendees.includes(v)) { m.attendees.push(v); momSave(m); renderMeetings(); setTimeout(() => $('#mmAttend')?.focus(), 0); }
      return;
    }
    const [, p] = ptOf(e.target); if (!p) return;
    if (pt === 'owner') { const v = tidyName(e.target.value); e.target.value = ''; if (v && !(p.owners ||= []).includes(v)) { p.owners.push(v); momSave(m); renderMeetings(); } }
    if (pt === 'due') { p.due = e.target.value; momSave(m); renderMeetings(); }
  });
  root.addEventListener('keydown', e => {
    if (e.target.id === 'mmAdd' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); root.querySelector('[data-mm="add"]').click(); }
    if ((e.target.matches('[data-pt-text], [data-f="title"]')) && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.target.blur(); }
    if (e.target.matches('#mmAttend, [data-pt="owner"]') && e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); }
    if (e.target.id === 'mmPaste' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); root.querySelector('[data-mm="organise"]').click(); }
  });
}
if (localStorage.getItem('mmSeen')) document.querySelector('[data-page="meetings"]')?.classList.remove('nav-new');
window.MoM = { restore: momRestore, parse: parseNotes };
