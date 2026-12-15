/* 🎄🪁 Task Desk — festive themes + theme picker.
   Two festival overlays sit on top of the Light/Dark base scheme:
     • xmas      — Christmas (auto through 31 Dec 2026)
     • uttrayan  — Uttarayan / Makar Sankranti (auto 10–15 Jan 2027)
   The header's theme button opens a menu: Light / Dark / Christmas / Uttarayan.
   A manual choice is saved to localStorage('festival') / ('theme') and wins over the auto dates.
   Pure decoration: nothing touches data; every piece is pointer-events:none so clicks pass through. */
(function () {
  'use strict';
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[(Math.random() * a.length) | 0];
  const hue = () => (Math.random() * 360) | 0;
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  /* ---------------- Christmas ---------------- */
  const X_FLAKES = ['❄', '❅', '❆', '•', '✦', '✧', '*'];
  const X_OBJECTS = ['🎁', '🎄', '⛄', '🔔', '🦌', '🧦', '⭐', '🍬', '🕯️', '🤶', '🎅', '🎀', '🌟', '❄️', '🏂', '🛷', '🎶', '☃️'];
  function buildXmas() {
    if (document.querySelector('.xsnow-layer')) return;
    const layer = document.createElement('div');
    layer.className = 'xsnow-layer'; layer.setAttribute('aria-hidden', 'true');
    for (let i = 0, n = reduce ? 0 : 50; i < n; i++) {
      const f = document.createElement('span');
      f.className = 'xflake'; f.textContent = pick(X_FLAKES);
      f.style.left = rand(0, 100).toFixed(2) + 'vw';
      f.style.fontSize = rand(9, 24).toFixed(1) + 'px';
      f.style.opacity = rand(0.45, 1).toFixed(2);
      f.style.setProperty('--drift', rand(-80, 80).toFixed(0) + 'px');
      f.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * rand(180, 540) + 'deg');
      f.style.animationDuration = rand(6, 15).toFixed(1) + 's';
      f.style.animationDelay = (-rand(0, 15)).toFixed(1) + 's';
      layer.appendChild(f);
    }
    for (let i = 0, n = reduce ? 0 : 22; i < n; i++) {
      const o = document.createElement('span');
      o.className = 'xobj'; o.textContent = pick(X_OBJECTS);
      o.style.left = rand(0, 100).toFixed(2) + 'vw';
      o.style.fontSize = rand(20, 40).toFixed(1) + 'px';
      o.style.opacity = rand(0.8, 1).toFixed(2);
      o.style.setProperty('--drift', rand(-60, 60).toFixed(0) + 'px');
      o.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * rand(60, 200) + 'deg');
      o.style.animationDuration = rand(11, 22).toFixed(1) + 's';
      o.style.animationDelay = (-rand(0, 22)).toFixed(1) + 's';
      layer.appendChild(o);
    }
    document.body.appendChild(layer);

    const scene = document.createElement('div');
    scene.className = 'xmas-scene'; scene.setAttribute('aria-hidden', 'true');
    scene.innerHTML = '<span class="x-tree">🎄</span><span class="x-snowman">⛄</span><span class="x-gifts">🎁🎁</span>';
    document.body.appendChild(scene);

    const santa = document.createElement('div');
    santa.className = 'xmas-santa'; santa.setAttribute('aria-hidden', 'true'); santa.textContent = '🎅';
    document.body.appendChild(santa);

    const top = document.querySelector('.top');
    if (top && !top.querySelector('.xmas-stockings')) {
      const row = document.createElement('div');
      row.className = 'xmas-stockings'; row.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 7; i++) {
        const s = document.createElement('span');
        s.className = 'x-sock'; s.textContent = '🧦';
        s.style.filter = `hue-rotate(${i * 52}deg) drop-shadow(0 3px 3px rgba(0,0,0,.28))`;
        if (!reduce) s.style.animationDelay = (i * 0.28).toFixed(2) + 's';
        row.appendChild(s);
      }
      top.appendChild(row);
    }
    greet('xmas-greet', '🎄 Merry Christmas!');
  }

  /* ---------------- Uttarayan / Makar Sankranti ---------------- */
  const U_OBJECTS = ['🪁', '🪁', '🪁', '🍬', '🟡', '🟠', '🔴', '🟢', '🔵', '🟣', '🌼', '✨', '🪔', '🎊', '🎉', '🌞', '🔶', '🔷', '🟥', '🟨'];
  const U_COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#ec407a', '#00acc1'];
  function buildUttrayan() {
    if (document.querySelector('.utt-layer')) return;
    // colourful confetti: kites, sweets, dots
    const layer = document.createElement('div');
    layer.className = 'utt-layer'; layer.setAttribute('aria-hidden', 'true');
    for (let i = 0, n = reduce ? 0 : 46; i < n; i++) {
      const o = document.createElement('span');
      o.className = 'xobj'; o.textContent = pick(U_OBJECTS);
      o.style.left = rand(0, 100).toFixed(2) + 'vw';
      o.style.fontSize = rand(16, 40).toFixed(1) + 'px';
      o.style.opacity = rand(0.82, 1).toFixed(2);
      o.style.setProperty('--drift', rand(-75, 75).toFixed(0) + 'px');
      o.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * rand(80, 260) + 'deg');
      o.style.animationDuration = rand(9, 20).toFixed(1) + 's';
      o.style.animationDelay = (-rand(0, 20)).toFixed(1) + 's';
      if (o.textContent === '🪁') o.style.filter = `hue-rotate(${hue()}deg)`;
      layer.appendChild(o);
    }
    document.body.appendChild(layer);

    // big kites gliding across the sky
    if (!reduce) for (let i = 0; i < 6; i++) {
      const k = document.createElement('span');
      k.className = 'utt-kite'; k.setAttribute('aria-hidden', 'true'); k.textContent = '🪁';
      k.style.top = rand(8, 68).toFixed(0) + 'vh';
      k.style.fontSize = rand(30, 54).toFixed(0) + 'px';
      k.style.filter = `hue-rotate(${hue()}deg) drop-shadow(0 3px 5px rgba(0,0,0,.28))`;
      k.style.animationDuration = rand(10, 19).toFixed(1) + 's';
      k.style.animationDelay = (-rand(0, 19)).toFixed(1) + 's';
      document.body.appendChild(k);
    }

    // bunting (triangular flags) under the header
    const top = document.querySelector('.top');
    if (top && !top.querySelector('.utt-bunting')) {
      const b = document.createElement('div');
      b.className = 'utt-bunting'; b.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 18; i++) {
        const s = document.createElement('span');
        s.style.setProperty('--c', U_COLORS[i % U_COLORS.length]);
        if (!reduce) s.style.animationDelay = (i * 0.12).toFixed(2) + 's';
        b.appendChild(s);
      }
      top.appendChild(b);
    }

    // a big rotating sun stuck in the corner, low opacity
    const sun = document.createElement('div');
    sun.className = 'utt-sun'; sun.setAttribute('aria-hidden', 'true'); sun.textContent = '☀️';
    document.body.appendChild(sun);

    greet('utt-greet', '🪁 Happy Uttarayan!');
  }

  function greet(cls, text) {
    const sub = document.querySelector('.brand-sub');
    if (sub && !document.querySelector('.' + cls)) {
      const p = document.createElement('span');
      p.className = cls; p.textContent = text;
      sub.after(p);
    }
  }

  /* ---------------- apply / clear ---------------- */
  function clearDecor() {
    document.querySelectorAll('.xsnow-layer, .utt-layer, .xmas-scene, .xmas-santa, .xmas-stockings, .xmas-greet, .utt-kite, .utt-bunting, .utt-sun, .utt-greet').forEach(n => n.remove());
  }
  const current = () => root.classList.contains('xmas') ? 'xmas' : root.classList.contains('uttrayan') ? 'uttrayan' : '';
  const faceEmoji = () => { const f = current(); return f === 'xmas' ? '🎄' : f === 'uttrayan' ? '🪁' : (root.dataset.theme === 'dark' ? '🌙' : '☀️'); };

  function applyFestival(f, announce) {
    root.classList.remove('xmas', 'uttrayan');
    clearDecor();
    if (f === 'xmas') { root.classList.add('xmas'); buildXmas(); }
    else if (f === 'uttrayan') { root.classList.add('uttrayan'); buildUttrayan(); }
    store('festival', f);
    syncMenu();
    if (announce && window.toast) toast(f === 'xmas' ? '🎄 Christmas theme on' : f === 'uttrayan' ? '🪁 Uttarayan theme on' : 'Festive theme off — back to normal');
  }
  function setBase(b) {
    root.dataset.theme = b; store('theme', b);
    const bt = document.getElementById('btnTheme');
    if (bt && window.ic) bt.innerHTML = ic(b === 'dark' ? 'sun' : 'moon');
    syncMenu();
  }
  function choose(v) {
    if (v === 'light' || v === 'dark') { setBase(v); applyFestival('', true); }
    else applyFestival(v, true);
    closeMenu();
  }

  /* ---------------- theme menu ---------------- */
  const ITEMS = [['light', '☀️', 'Light'], ['dark', '🌙', 'Dark'], ['xmas', '🎄', 'Christmas'], ['uttrayan', '🪁', 'Uttarayan']];
  function buildMenu() {
    if (document.querySelector('.theme-menu')) return;
    const m = document.createElement('div');
    m.className = 'theme-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = '<div class="tm-head">Theme</div>' + ITEMS.map(([v, i, l]) =>
      `<button type="button" role="menuitemradio" data-set="${v}"><span class="tm-ico">${i}</span><span class="tm-label">${l}</span><span class="tm-check">✓</span></button>`).join('');
    document.body.appendChild(m);
    m.addEventListener('click', e => { const b = e.target.closest('[data-set]'); if (b) choose(b.dataset.set); });
  }
  function syncMenu() {
    const active = current() || (root.dataset.theme === 'dark' ? 'dark' : 'light');
    document.querySelectorAll('.theme-menu [data-set]').forEach(b => b.classList.toggle('sel', b.dataset.set === active));
    const btn = document.getElementById('btnThemeMenu');
    if (btn) { btn.textContent = faceEmoji(); btn.setAttribute('aria-label', 'Theme: ' + active); }
  }
  function openMenu() { const m = document.querySelector('.theme-menu'); if (m) { m.classList.add('open'); syncMenu(); setTimeout(() => document.addEventListener('click', outside, true), 0); } }
  function closeMenu() { const m = document.querySelector('.theme-menu'); if (m) { m.classList.remove('open'); document.removeEventListener('click', outside, true); } }
  function outside(e) {
    const m = document.querySelector('.theme-menu'), btn = document.getElementById('btnThemeMenu');
    if (m && !m.contains(e.target) && btn && !btn.contains(e.target)) closeMenu();
  }

  function start() {
    buildMenu();
    const cur = current();
    if (cur === 'xmas') buildXmas(); else if (cur === 'uttrayan') buildUttrayan();
    const btn = document.getElementById('btnThemeMenu');
    if (btn) btn.addEventListener('click', e => {
      e.stopPropagation();
      const m = document.querySelector('.theme-menu');
      if (m && m.classList.contains('open')) closeMenu(); else openMenu();
    });
    syncMenu();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
