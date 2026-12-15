/* 🎄 Task Desk — festive extras (snow + Christmas objects + flying Santa + corner scene).
   Runs ONLY while <html class="xmas"> is set, which app gates to on-or-before 31 Dec 2026.
   Pure decoration: adds nothing to data; everything is pointer-events:none so clicks pass through. */
(function () {
  'use strict';
  if (!document.documentElement.classList.contains('xmas')) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FLAKES = ['❄', '❅', '❆', '•', '✦', '✧', '*'];
  // lots of Christmas objects, tumbling down with the snow
  const OBJECTS = ['🎁', '🎄', '⛄', '🔔', '🦌', '🧦', '⭐', '🍬', '🕯️', '🤶', '🎅', '🎀', '🌟', '❄️', '🏂', '🛷', '🎶', '☃️'];
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[(Math.random() * a.length) | 0];

  function build() {
    if (document.querySelector('.xsnow-layer')) return;   // never double up

    const layer = document.createElement('div');
    layer.className = 'xsnow-layer';
    layer.setAttribute('aria-hidden', 'true');

    // --- snowflakes (small, fast, spinning) ---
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

    // --- Christmas objects (bigger, slower, gentle tumble) ---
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

    // --- a decorated corner: tree, snowman, gifts ---
    const scene = document.createElement('div');
    scene.className = 'xmas-scene';
    scene.setAttribute('aria-hidden', 'true');
    scene.innerHTML = '<span class="x-tree">🎄</span><span class="x-snowman">⛄</span><span class="x-gifts">🎁🎁</span>';
    document.body.appendChild(scene);

    // --- Santa + reindeer sleigh flying across the sky (skip for reduced-motion) ---
    if (!reduce) {
      const santa = document.createElement('div');
      santa.className = 'xmas-santa';
      santa.setAttribute('aria-hidden', 'true');
      santa.textContent = '🦌🛷🎅';
      document.body.appendChild(santa);
    }

    // --- a row of colourful stockings hanging from the header, like a mantelpiece ---
    const top = document.querySelector('.top');
    if (top && !top.querySelector('.xmas-stockings')) {
      const row = document.createElement('div');
      row.className = 'xmas-stockings';
      row.setAttribute('aria-hidden', 'true');
      const n = 7;
      for (let i = 0; i < n; i++) {
        const s = document.createElement('span');
        s.className = 'x-sock';
        s.textContent = '🧦';
        // hue-rotate gives each stocking its own colour (red / green / blue / gold…)
        s.style.filter = `hue-rotate(${i * 52}deg) drop-shadow(0 3px 3px rgba(0,0,0,.28))`;
        if (!reduce) s.style.animationDelay = (i * 0.28).toFixed(2) + 's';
        row.appendChild(s);
      }
      top.appendChild(row);
    }

    // --- a cheerful "Merry Christmas" pill under the greeting ---
    const sub = document.querySelector('.brand-sub');
    if (sub && !document.querySelector('.xmas-greet')) {
      const p = document.createElement('span');
      p.className = 'xmas-greet';
      p.textContent = '🎄 Merry Christmas!';
      sub.after(p);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
