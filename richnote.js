/* Task Desk — formatted notes: bold, italic, underline, strike, links, lists, line breaks and emoji kept as pasted.
   Pasted content (Word, Outlook, Teams, Gmail, Google Docs, web pages) is rebuilt from an allow-list, so only
   formatting survives — never scripts, styles, colours, fonts or images.  Designed & built by Denis Patel. */
'use strict';

const RichNote = (() => {
  const DROP = new Set(['SCRIPT', 'STYLE', 'META', 'TITLE', 'LINK', 'HEAD', 'IMG', 'PICTURE', 'SVG', 'VIDEO', 'AUDIO', 'IFRAME', 'FRAME', 'OBJECT',
    'EMBED', 'INPUT', 'BUTTON', 'SELECT', 'OPTION', 'TEXTAREA', 'NOSCRIPT', 'TEMPLATE', 'CANVAS', 'FORM', 'MATH', 'XML']);
  const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER',
    'MAIN', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'ADDRESS', 'DT', 'DD', 'DL', 'TABLE', 'CENTER', 'HR']);
  const HEADING = /^H[1-6]$/;
  const safeHref = h => { try { const u = new URL(h, 'https://x.invalid/'); return /^(https?|mailto|tel):$/.test(u.protocol) && !/^https:\/\/x\.invalid\//.test(u.href) ? u.href : ''; } catch { return ''; } };

  /** rebuild src's children inside dst, keeping only allowed formatting */
  function copy(src, dst, pre) {
    for (const node of [...src.childNodes]) {
      if (node.nodeType === 3) {                                     // text
        const txt = pre ? node.data : node.data.replace(/[\t\n\r\f ]+/g, ' ');
        if (txt) dst.append(txt);
        continue;
      }
      if (node.nodeType !== 1) continue;                             // comments etc.
      const tag = node.tagName.toUpperCase().replace(/^[A-Z]+:/, ''); // Word's <o:p>, <w:…>
      if (DROP.has(tag)) continue;
      const st = node.style || {};
      const fw = (st.fontWeight || '').trim(), deco = `${st.textDecoration || ''} ${st.textDecorationLine || ''}`;
      const notBold = fw === 'normal' || fw === 'lighter' || (+fw && +fw < 600);   // Google Docs wraps everything in <b style="font-weight:normal">
      const flags = {
        b: (['B', 'STRONG'].includes(tag) && !notBold) || fw === 'bold' || fw === 'bolder' || +fw >= 600 || HEADING.test(tag),
        i: (['I', 'EM', 'CITE', 'DFN', 'VAR'].includes(tag) && st.fontStyle !== 'normal') || st.fontStyle === 'italic' || st.fontStyle === 'oblique',
        u: (['U', 'INS'].includes(tag) && !/none/.test(deco)) || /underline/.test(deco),
        s: ['S', 'STRIKE', 'DEL'].includes(tag) || /line-through/.test(deco),
      };

      let box = null, inner;
      if (tag === 'BR') { dst.append(document.createElement('br')); continue; }
      if (tag === 'UL' || tag === 'OL') box = document.createElement(tag.toLowerCase());
      else if (tag === 'LI') box = document.createElement('li');
      else if (tag === 'A') { const h = safeHref(node.getAttribute('href') || ''); if (h) { box = document.createElement('a'); box.href = h; box.target = '_blank'; box.rel = 'noopener noreferrer'; } }
      else if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') box = document.createElement('code');
      else if (tag === 'SUB' || tag === 'SUP' || tag === 'MARK') box = document.createElement(tag.toLowerCase());
      else if (tag === 'P') box = document.createElement('p');
      else if (tag === 'TD' || tag === 'TH') { box = document.createElement('span'); dst.append(' '); }
      else if (BLOCK.has(tag)) box = document.createElement('div');
      if (tag === 'HR') { dst.append(box); continue; }

      inner = box;
      for (const k of ['b', 'i', 'u', 's']) if (flags[k] && !(k === 'b' && ['B', 'STRONG'].includes(dst.tagName))) {
        const w = document.createElement(k);
        if (inner) inner.append(w); else box = w;
        inner = w;
      }
      const target = inner || dst;
      copy(node, target, pre || tag === 'PRE' || st.whiteSpace?.startsWith('pre'));
      if (box) {
        if (!box.textContent && !box.querySelector('br')) continue;   // drop empty <b></b>, <p></p> … (a blank line keeps its &nbsp; or <br>)
        dst.append(box);
      }
    }
  }

  const cache = new Map();
  /** clean any HTML down to safe formatting */
  function clean(html) {
    if (!html) return '';
    if (cache.has(html)) return cache.get(html);
    const doc = new DOMParser().parseFromString(String(html), 'text/html');   // inert: nothing runs or loads
    const out = document.createElement('div');
    copy(doc.body, out, false);
    // trim empty lines at the very start and end
    const blank = n => n && (n.nodeName === 'BR' || (n.nodeType === 3 && !n.data.trim()) || (/^(P|DIV)$/.test(n.nodeName) && !n.textContent.trim() && !n.querySelector('li')));
    while (blank(out.firstChild)) out.firstChild.remove();
    while (blank(out.lastChild)) out.lastChild.remove();
    const res = out.innerHTML;
    if (cache.size > 500) cache.clear();
    cache.set(html, res);
    return res;
  }

  /** plain-text copy (for search, Google Sheet, Copy as text, History): keeps lines and bullets */
  function toText(html) {
    const tpl = document.createElement('template'); tpl.innerHTML = clean(html);
    let out = '';
    const nl = () => { if (out && !out.endsWith('\n')) out += '\n'; };
    (function walk(el, listType, idx) {
      for (const n of el.childNodes) {
        if (n.nodeType === 3) { out += n.data; continue; }
        const t = n.nodeName;
        if (t === 'BR') { out += '\n'; continue; }
        if (t === 'UL' || t === 'OL') { nl(); let i = 0; for (const li of n.children) { nl(); out += t === 'OL' ? `${++i}. ` : '• '; walk(li); } nl(); continue; }
        if (t === 'P' || t === 'DIV' || t === 'LI') { nl(); walk(n); nl(); continue; }
        walk(n);
      }
    })(tpl.content);
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const escT = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** the note as safe HTML to put on screen (older notes are plain text: their line breaks are kept) */
  const view = n => n?.html ? `<div class="rich">${clean(n.html)}</div>` : `<div class="rich plain">${escT(n?.text)}</div>`;
  /** what goes inside an editable box when a note is edited */
  const editable = n => n?.html ? clean(n.html) : escT(n?.text).replace(/\n/g, '<br>');
  /** read an editable box: { html, text }, or null when it is empty */
  function read(el) {
    const html = clean(el.innerHTML), text = toText(html);
    return text.trim() ? { html, text } : null;
  }

  /* ---------- editable boxes: paste keeps formatting, toolbar buttons, shortcuts ---------- */
  document.addEventListener('paste', e => {
    const box = e.target.closest?.('.rich-input'); if (!box) return;
    const cd = e.clipboardData; if (!cd) return;
    const html = cd.getData('text/html'), text = cd.getData('text/plain');
    if (!html && !text) return;                                       // an image only: the screenshot paste handles it
    e.preventDefault(); e.stopPropagation();                          // text is a note, not a screenshot
    const ins = html ? clean(html) : escT(text).replace(/\r\n?|\n/g, '<br>');
    document.execCommand('insertHTML', false, ins || escT(text));
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }, true);
  document.addEventListener('mousedown', e => {
    const b = e.target.closest?.('[data-fmt]'); if (!b) return;
    e.preventDefault();                                               // keep the cursor in the note
    const box = b.closest('.rich-wrap')?.querySelector('.rich-input'); if (!box) return;
    if (!box.contains(document.getSelection()?.anchorNode)) box.focus();
    const cmd = b.dataset.fmt;
    if (cmd === 'link') { const u = prompt('Link address (https://…)'); const h = u && safeHref(/^[a-z]+:/i.test(u) ? u : 'https://' + u); if (h) document.execCommand('createLink', false, h); }
    else document.execCommand(cmd);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const TOOLS = [['bold', 'B', 'Bold (Ctrl+B)'], ['italic', 'I', 'Italic (Ctrl+I)'], ['underline', 'U', 'Underline (Ctrl+U)'], ['strikeThrough', 'S', 'Strike through'],
    ['insertUnorderedList', '•', 'Bullet list'], ['insertOrderedList', '1.', 'Numbered list'], ['link', '🔗', 'Add a link'], ['removeFormat', '⌫', 'Clear formatting']];
  const toolbar = () => `<div class="rich-tools" role="toolbar" aria-label="Note formatting">${TOOLS.map(([c, l, t]) => `<button type="button" tabindex="-1" data-fmt="${c}" title="${t}" class="rt-${c}">${l}</button>`).join('')}</div>`;
  /** inside a list, Enter makes the next bullet; elsewhere Enter saves (Shift+Enter = new line, Ctrl+Enter always saves) */
  const inList = () => { const a = document.getSelection()?.anchorNode; return !!(a?.nodeType === 1 ? a : a?.parentElement)?.closest('li'); };
  const enterSaves = e => e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || (!e.shiftKey && !inList()));

  return { clean, toText, view, editable, read, toolbar, enterSaves };
})();

/* ---------- folded notes: only the first line shows until you click it ----------
   Default: every note folded (remembered on this device via "Expand all notes"). A click on one note opens or
   folds just that note; the Expand/Collapse-all button resets them all.  Used on task cards and the Manager view. */
const NoteFold = (() => {
  const LS = 'notesOpen';
  let allOpen = localStorage.getItem(LS) === '1';
  const own = new Map();                                          // note key → true/false, set by a click on that note
  const key = (t, n) => `${t.id}:${n.at}`;
  const isOpen = k => (own.has(k) ? own.get(k) : allOpen);
  const looksLong = n => /\n/.test(n?.text || '') || (n?.text || '').length > 110;
  /** attributes for a note's wrapper element */
  const attrs = (t, n, cls = '') => { const k = key(t, n); return `data-nkey="${k}" class="${cls} nfold ${isOpen(k) ? 'open' : 'folded'}${looksLong(n) ? ' long' : ''}"`; };
  const ind = () => `<span class="nfold-ind" aria-hidden="true"></span>`;
  const btn = (extra = '') => `<button type="button" class="soft-btn small nfold-all ${extra}" data-nfold-all title="Show every note in full, or only its first line"></button>`;
  function sync() {
    const want = allOpen ? 'open' : 'closed';
    $$('[data-nfold-all]').forEach(b => {
      if (b.dataset.state === want) return;                      // unchanged: touching it would wake the redraw watcher again
      b.dataset.state = want;
      b.innerHTML = allOpen ? `${ic('left')}<span>Collapse all notes</span>` : `${ic('right')}<span>Expand all notes</span>`;
      b.classList.toggle('on', allOpen);
    });
  }
  /** a folded note that is not obviously long may still wrap past one line: mark it so it shows "more" */
  function measure() {
    $$('.nfold.folded:not(.long)').forEach(el => { const b = el.querySelector('.nfold-body'); if (b && b.scrollHeight > b.clientHeight + 2) el.classList.add('long'); });
    sync();
  }
  function setOne(el, open) {
    own.set(el.dataset.nkey, open);
    el.classList.toggle('open', open); el.classList.toggle('folded', !open);
    if (open) el.classList.add('long');
  }
  document.addEventListener('click', e => {
    const all = e.target.closest('[data-nfold-all]');
    if (all) {
      e.stopPropagation(); e.preventDefault();
      allOpen = !allOpen; own.clear(); localStorage.setItem(LS, allOpen ? '1' : '0');
      $$('.nfold').forEach(el => { el.classList.toggle('open', allOpen); el.classList.toggle('folded', !allOpen); });
      sync();                                                     // label now, not on the next frame
      return requestAnimationFrame(measure);
    }
    const el = e.target.closest('.nfold'); if (!el) return;
    if (e.target.closest('a')) { e.stopPropagation(); return; }     // a link in a note opens; the task does not
    if (getSelection()?.toString() && el.contains(getSelection().anchorNode)) return e.stopPropagation();   // selecting text to copy
    e.stopPropagation(); e.preventDefault();                       // open/fold this note only — not the task
    if (el.classList.contains('folded') && !el.classList.contains('long')) return;   // a one-line note: nothing to unfold
    setOne(el, el.classList.contains('folded'));
  }, true);
  // re-check after the page redraws cards
  let raf = 0;
  new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); }).observe(document.documentElement, { childList: true, subtree: true });
  return { attrs, ind, btn, sync, measure };
})();
