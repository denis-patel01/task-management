/* 🎄 Task Desk — festive extras (snowfall + greeting).
   Runs ONLY while <html class="xmas"> is set, which app gates to on-or-before 31 Dec 2026.
   Pure decoration: adds nothing to data, removes itself cleanly when the class is absent. */
(function () {
  'use strict';
  if (!document.documentElement.classList.contains('xmas')) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FLAKES = ['❄', '❅', '❆', '•', '✦', '✧', '*'];
  const rand = (a, b) => a + Math.random() * (b - a);

  function build() {
    if (document.querySelector('.xsnow-layer')) return;   // never double up

    // --- heavy, visible snowfall (emoji flakes of many sizes, speeds and drifts) ---
    const layer = document.createElement('div');
    layer.className = 'xsnow-layer';
    layer.setAttribute('aria-hidden', 'true');
    const count = reduce ? 0 : 60;
    for (let i = 0; i < count; i++) {
      const f = document.createElement('span');
      f.className = 'xflake';
      f.textContent = FLAKES[(Math.random() * FLAKES.length) | 0];
      f.style.left = rand(0, 100).toFixed(2) + 'vw';
      f.style.fontSize = rand(9, 26).toFixed(1) + 'px';
      f.style.opacity = rand(0.45, 1).toFixed(2);
      f.style.setProperty('--drift', rand(-80, 80).toFixed(0) + 'px');
      f.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * rand(180, 540) + 'deg');
      f.style.animationDuration = rand(6, 15).toFixed(1) + 's';
      f.style.animationDelay = (-rand(0, 15)).toFixed(1) + 's';
      layer.appendChild(f);
    }
    document.body.appendChild(layer);

    // --- a cheerful "Merry Christmas" pill tucked under the greeting ---
    const sub = document.querySelector('.brand-sub');
    if (sub && !document.querySelector('.xmas-greet')) {
      const pill = document.createElement('span');
      pill.className = 'xmas-greet';
      pill.textContent = '🎄 Merry Christmas!';
      sub.after(pill);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
