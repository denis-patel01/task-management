/* Morning reminder: once a day, the first time the app is looked at (from 5 AM),
   a small pop-up shows what is planned for today and what is overdue. */
const Morning = (() => {
  const KEY = 'mornSeen', FROM = 5, SHOW = 6;
  let box = null, last = '';

  function lists() {
    const mine = tasks.filter(t => t.status !== 'done' && !t.dropped && !t.follow && (!state.person || peopleOf(t).includes(state.person)));
    const today = mine.filter(t => planBucket(t) === 'today'), late = mine.filter(isOverdue);
    const all = [...new Set([...today, ...late])].sort((a, b) => isOverdue(b) - isOverdue(a) || PRIO_RANK[a.prio] - PRIO_RANK[b.prio]);
    return { open: mine.length, today, late, all };
  }
  function bodyHTML() {
    const { open, today, late, all } = lists();
    const row = t => `<button type="button" class="morn-row" data-mt="${t.id}"><span class="no">#${t.no}</span><span class="morn-t">${esc(taskLabel(t))}</span>${isOverdue(t) ? `<span class="chip warn">Due ${niceDate(t.due)}</span>` : ''}</button>`;
    return `<div class="morn-nums">
        <span class="morn-n"><b>${today.length}</b>planned for today</span>
        <span class="morn-n${late.length ? ' late' : ''}"><b>${late.length}</b>overdue</span></div>`
      + (all.length
        ? `<div class="morn-list">${all.slice(0, SHOW).map(row).join('')}</div>${all.length > SHOW ? `<p class="muted">+${all.length - SHOW} more in Open</p>` : ''}`
        : `<p class="muted">Nothing is planned for today. You have ${plural(open, 'open task')}; press <b>Today</b> on the ones you will do.</p>`);
  }
  function paint() {   // also runs while open, so tasks that sync brings in appear
    const html = bodyHTML();
    if (html !== last) { last = html; $('#mornBody').innerHTML = html; }
  }
  function build() {
    box = document.createElement('div');
    box.className = 'modal'; box.id = 'morning'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'mornHi');
    box.innerHTML = `<div class="modal-box small-box">
        <div class="modal-head"><b id="mornHi"></b><div class="spacer"></div><button type="button" class="icon-btn" data-close title="Close (Esc)">${ic('x')}</button></div>
        <div id="mornBody"></div>
        <button type="button" class="primary" id="mornGo">${ic('check')}Start my day</button>
      </div>`;
    document.body.append(box);
    box.addEventListener('click', e => {
      const row = e.target.closest('[data-mt]');
      if (row) { close(); return openModal(row.dataset.mt); }
      if (e.target.closest('#mornGo')) {
        close();
        if (state.page !== 'tasks') setPage('tasks');
        setStatusTab('open'); return render();
      }
      if (e.target === box || e.target.closest('[data-close]')) close();
    });
  }
  function close() { box.hidden = true; }
  function show() {
    if (!box) build();
    const h = new Date().getHours();
    $('#mornHi').textContent = (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + (state.person ? ', ' + state.person.split(' ')[0] : '');
    last = ''; paint();
    box.hidden = false; $('#mornGo').focus();
  }
  function check() {
    if (box && !box.hidden) return paint();
    if (window.VIEW_ONLY || document.hidden || new Date().getHours() < FROM) return;
    let seen;
    try { seen = localStorage.getItem(KEY); } catch { return; }
    if (seen === todayStr() || !lists().open) return;
    const el = document.activeElement;
    if ($$('.modal').some(m => !m.hidden) || !$('#lightbox').hidden || el?.value || el?.isContentEditable) return;   // busy: tries again shortly
    try { localStorage.setItem(KEY, todayStr()); } catch { return; }
    show();
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && box && !box.hidden) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  setTimeout(check, 2500);          // a moment after opening, so sync can bring the latest tasks first
  setInterval(check, 15000);        // tab left open overnight, or you were typing the first time
  document.addEventListener('visibilitychange', () => setTimeout(check, 800));
  return { check };
})();
