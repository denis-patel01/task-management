/* 🎄 Task Desk — festive extras (snow + Christmas objects + flying Santa + corner scene + stockings).
   The theme is ON automatically through 31 Dec 2026, OFF on its own after — but the header's 🎄
   button lets you turn it on or off any time, and that choice (saved on this device) wins.
   Pure decoration: adds nothing to data; everything is pointer-events:none so clicks pass through. */
(function () {
  'use strict';
  const END = new Date(2026, 11, 31, 23, 59, 59, 999);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FLAKES = ['❄', '❅', '❆', '•', '✦', '✧', '*'];
  const OBJECTS = ['🎁', '🎄', '⛄', '🔔', '🦌', '🧦', '⭐', '🍬', '🕯️', '🤶', '🎅', '🎀', '🌟', '❄️', '🏂', '🛷', '🎶', '☃️'];
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[(Math.random() * a.length) | 0];
  const root = document.documentElement;

  function build() {
    if (document.querySelector('.xsnow-layer')) return;   // already built

    const layer = document.createElement('div');
    layer.className = 'xsnow-layer';
    layer.setAttribute('aria-hidden', 'true');

    // snowflakes (small, fast, spinning)
    const flakes = reduce ? 0 : 50;
    for (let i = 0; i < flakes; i++) {
      const f = document.createElement('span');
      f.className = 'xflake';
      f.textContent = pick(FLAKES);
      f.style.left = rand(0, 100).toFixed(2) + 'vw';
      f.style.fontSize = rand(9, 24).toFixed(1) + 'px';
      f.style.opacity = rand(0.45, 1).toFixed(2);
      f.style.setProperty('--drift', rand(-80, 80).toFixed(0) + 'px');
      f.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * rand(180, 540) + 'deg');
      f.style.animationDuration = rand(6, 15).toFixed(1) + 's';
      f.style.animationDelay = (-rand(0, 15)).toFixed(1) + 's';
      layer.appendChild(f);
    }
    // Christmas objects (bigger, slower, gentle tumble)
    const objs = reduce ? 0 : 22;
    for (let i = 0; i < objs; i++) {
      const o = document.createElement('span');
      o.className = 'xobj';
      o.textContent = pick(OBJECTS);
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

    // decorated corner: tree, snowman, gifts
    const scene = document.createElement('div');
    scene.className = 'xmas-scene';
    scene.setAttribute('aria-hidden', 'true');
    scene.innerHTML = '<span class="x-tree">🎄</span><span class="x-snowman">⛄</span><span class="x-gifts">🎁🎁</span>';
    document.body.appendChild(scene);

    // Santa + reindeer sleigh flying across the sky (skip for reduced-motion)
    if (!reduce) {
      const santa = document.createElement('div');
      santa.className = 'xmas-santa';
      santa.setAttribute('aria-hidden', 'true');
      santa.textContent = '🦌🛷🎅';
      document.body.appendChild(santa);
    }

    // a row of colourful stockings hanging from the header
    const top = document.querySelector('.top');
    if (top && !top.querySelector('.xmas-stockings')) {
      const row = document.createElement('div');
      row.className = 'xmas-stockings';
      row.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 7; i++) {
        const s = document.createElement('span');
        s.className = 'x-sock';
        s.textContent = '🧦';
        s.style.filter = `hue-rotate(${i * 52}deg) drop-shadow(0 3px 3px rgba(0,0,0,.28))`;
        if (!reduce) s.style.animationDelay = (i * 0.28).toFixed(2) + 's';
        row.appendChild(s);
      }
      top.appendChild(row);
    }

    // "Merry Christmas" pill under the greeting
    const sub = document.querySelector('.brand-sub');
    if (sub && !document.querySelector('.xmas-greet')) {
      const p = document.createElement('span');
      p.className = 'xmas-greet';
      p.textContent = '🎄 Merry Christmas!';
      sub.after(p);
    }
  }

  function destroy() {
    document.querySelectorAll('.xsnow-layer, .xmas-scene, .xmas-santa, .xmas-stockings, .xmas-greet').forEach(n => n.remove());
  }

  function syncBtn() {
    const b = document.getElementById('btnXmas');
    if (!b) return;
    const on = root.classList.contains('xmas');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? 'Christmas theme: ON — click to turn off' : 'Christmas theme: OFF — click to turn on';
  }

  function apply(on) {
    root.classList.toggle('xmas', on);
    if (on) build(); else destroy();
    syncBtn();
  }

  function toggle() {
    const on = !root.classList.contains('xmas');
    try { localStorage.setItem('xmas', on ? 'on' : 'off'); } catch {}
    apply(on);
    if (window.toast) toast(on ? '🎄 Christmas theme on' : 'Christmas theme off — back to normal');
  }

  function start() {
    if (root.classList.contains('xmas')) build();   // the head script already decided the initial state
    const b = document.getElementById('btnXmas');
    if (b) b.addEventListener('click', toggle);
    syncBtn();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
