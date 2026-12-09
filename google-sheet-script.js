/**
 * Task Desk ⇄ Google Sheet bridge (two-way)            (Task Desk · designed & built by Denis Patel)
 *
 * HOW TO USE (one time, ~5 minutes):
 *   1. Open your Google Sheet → Extensions → Apps Script
 *   2. Delete everything there, paste ALL of this file, click 💾 Save
 *   3. Deploy → New deployment → ⚙ Select type: Web app
 *        Execute as: Me        Who has access: Anyone
 *   4. Click Deploy → Authorize access → choose your Google account → Allow
 *      (if you see "Google hasn't verified this app": Advanced → Go to … (unsafe) — it is your own script)
 *   5. Copy the "Web app URL" and paste it into Task Desk → Sheet
 *
 * What it does:
 *   - "Sync to Sheet" in Task Desk sends all tasks here. The first sheet gets one row per task,
 *     a "Journal" sheet gets one row per day, and a hidden "_taskdesk_data" sheet keeps the full data
 *     so the manager link can show the same lists, calendar and reports.
 *   - Two-way: you may edit Title, Description, Status, Priority, Module, Asked by, Assigned to, Due and
 *     Planned for right in the sheet, or type a new row (leave No. empty). Task Desk brings those edits
 *     back before every sync and when it opens. A hidden "_taskdesk_sent" sheet remembers what was last
 *     sent, so only the cells you really changed are taken. Deleting a row here never deletes a task.
 *   - Colleagues: on the shared link a colleague picks their name and can Start / Pause / Done the tasks
 *     assigned to them. That updates the Status cell here; Task Desk brings it in on its next sync.
 *   - Latest edit wins: a hidden "_taskdesk_edits" sheet notes the time of every cell you edit here.
 *     If the same field was also changed in Task Desk, whichever change is newer is kept.
 *   - The manager link reads that data. Every request must carry the secret key that Task Desk
 *     created on your first sync — without it nothing is returned (and nothing can be written).
 *   - Lost the key or want to cut off old links? Run resetKey() once from the editor (▶ Run),
 *     then press Sync to Sheet again and send the new link.
 */

const DATA_SHEET = '_taskdesk_data';
const SENT_SHEET = '_taskdesk_sent';   // copy of the rows as last sent — to spot what was edited in the sheet
const EDITS_SHEET = '_taskdesk_edits'; // when each cell was edited by hand (filled by onEdit below)
const EDITABLE = ['Title', 'Description', 'Status', 'Priority', 'Module', 'Asked by', 'Assigned to', 'Due', 'Planned for'];
const JOURNAL_SHEET = 'Journal';
const CHUNK = 40000; // a sheet cell holds 50,000 characters at most

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad request' }); }
  if (body.action === 'read') {                       // the manager link asks for the data
    if (!checkKey_(body.key, false)) return out_({ ok: false, error: 'wrong key' });
    return out_(readData_());
  }
  if (body.action === 'status') {                     // a colleague on the shared link updates their own task
    const saved = PropertiesService.getScriptProperties().getProperty('KEY');
    if (!saved || body.key !== saved) return out_({ ok: false, error: 'wrong key' });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return out_(setStatus_(body)); }
    catch (err) { return out_({ ok: false, error: String(err && err.message || err) }); }
    finally { lock.releaseLock(); }
  }
  if (body.action === 'pull') {                       // Task Desk asks: what was edited in the sheet?
    const saved = PropertiesService.getScriptProperties().getProperty('KEY');
    if (!saved) return out_({ ok: true, v: 2, changes: [], adds: [], baseline: false });
    if (!body.key || saved !== body.key) return out_({ ok: false, error: 'wrong key' });
    return out_(pull_());
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!checkKey_(body.key, true)) return out_({ ok: false, error: 'wrong key' });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    writeTable_(firstSheet_(ss), body.sheet.header, body.sheet.rows, true);
    writeSent_(ss, body.sheet.header, body.sheet.rows);
    resetEdits_(ss);                                   // the sheet now matches Task Desk: start a fresh edit log
    writeTable_(ss.getSheetByName(JOURNAL_SHEET) || ss.insertSheet(JOURNAL_SHEET), body.journalSheet.header, body.journalSheet.rows, false);
    writeData_(ss, JSON.stringify(body.data));
    return out_({ ok: true, v: 2, rows: body.sheet.rows.length, at: new Date().toISOString(), sheetUrl: ss.getUrl() });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Opening the Web app URL in a browser just says hello — handy to check the deployment works. */
function doGet() {
  return out_({ ok: true, hello: 'Task Desk sheet bridge is working. Paste this URL into Task Desk → Sync to Sheet.' });
}

function readData_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DATA_SHEET);
  if (!sh || sh.getLastRow() < 1) return { ok: false, error: 'nothing synced yet' };
  const json = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => String(r[0]).slice(1)).join('');
  return { ok: true, data: JSON.parse(json) };
}

/** Run this from the editor to forget the key; the next Sync to Sheet sets a new one. */
function resetKey() {
  PropertiesService.getScriptProperties().deleteProperty('KEY');
}

/* ---------------- helpers ---------------- */
function checkKey_(key, mayClaim) {
  if (!key || String(key).length < 16) return false;
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('KEY');
  if (!saved) {
    if (!mayClaim) return false;
    props.setProperty('KEY', key); // first sync claims this sheet
    return true;
  }
  return saved === key;
}

function firstSheet_(ss) {
  const visible = ss.getSheets().filter(s => [DATA_SHEET, SENT_SHEET, EDITS_SHEET, JOURNAL_SHEET].indexOf(s.getName()) < 0);
  return visible[0] || ss.insertSheet('Tasks', 0);
}

/** Cells starting with = + - @ would turn into formulas — the leading apostrophe keeps them as text. */
function safe_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') return v;
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function writeTable_(sh, header, rows, colour) {
  sh.clear();
  const all = [header].concat(rows).map(r => r.map(safe_));
  const range = sh.getRange(1, 1, all.length, header.length);
  range.setNumberFormat('@').setValues(all).setVerticalAlignment('top');
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold').setBackground('#4f46e5').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  const wide = { 'Task': 380, 'Title': 240, 'Description': 380, 'Steps': 300, 'Learned': 320, 'Plan for tomorrow': 320, 'Notes': 260 };
  header.forEach((h, i) => {
    if (wide[h]) { sh.setColumnWidth(i + 1, wide[h]); if (rows.length) sh.getRange(2, i + 1, rows.length, 1).setWrap(true); }
    else sh.setColumnWidth(i + 1, h.length > 10 ? 130 : 105);
  });
  if (!colour || !rows.length) return;
  const PAINT = {
    'Status': { 'Pending': '#fef3c7', 'In Progress': '#ede9fe', 'Completed': '#dcfce7' },
    'Priority': { 'Urgent': '#fee2e2', 'High': '#ffedd5', 'Medium': '#dbeafe', 'Low': '#f1f5f9' },
  };
  Object.keys(PAINT).forEach(col => {
    const i = header.indexOf(col);
    if (i < 0) return;
    sh.getRange(2, i + 1, rows.length, 1).setBackgrounds(rows.map(r => [PAINT[col][r[i]] || '#ffffff']));
  });
}

/** Compares the task sheet with the copy last sent: returns only the cells edited here, plus new rows. */
function pull_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const base = ss.getSheetByName(SENT_SHEET);
  if (!base || base.getLastRow() < 1) return { ok: true, v: 2, changes: [], adds: [], baseline: false };
  const sh = firstSheet_(ss);
  if (sh.getLastRow() < 1) return { ok: true, v: 2, changes: [], adds: [], baseline: true };
  const cur = sh.getDataRange().getDisplayValues(), old = base.getDataRange().getDisplayValues();
  const H = cur[0].map(h => String(h).trim()), OH = old[0].map(h => String(h).trim());
  const no = H.indexOf('No.'), ono = OH.indexOf('No.');
  if (no < 0 || ono < 0) return { ok: true, v: 2, changes: [], adds: [], baseline: true, note: 'No. column missing' };
  const before = {};
  old.slice(1).forEach(r => { before[String(r[ono]).trim()] = r; });
  const at = {}, who = {};                             // "12|Module" → newest time that cell was edited, and by whom
  const log = ss.getSheetByName(EDITS_SHEET);
  if (log && log.getLastRow() > 0) log.getRange(1, 1, log.getLastRow(), 4).getValues().forEach(r => {
    const k = String(r[0]).trim() + '|' + String(r[1]), t = Number(r[2]) || 0;
    if (t > (at[k] || 0)) { at[k] = t; who[k] = String(r[3] || ''); }
  });
  const changes = [], adds = [], ignored = [];
  cur.slice(1).forEach(r => {
    const n = String(r[no]).trim(), o = before[n], f = {};
    if (n && o) {
      const was = {}, when = {}, by = {};
      EDITABLE.forEach(h => {
        const i = H.indexOf(h), j = OH.indexOf(h);
        if (i >= 0 && j >= 0 && String(r[i]) !== String(o[j])) {
          f[h] = String(r[i]); was[h] = String(o[j]);
          if (at[n + '|' + h]) when[h] = at[n + '|' + h];
          if (who[n + '|' + h]) by[h] = who[n + '|' + h];
        }
      });
      if (Object.keys(f).length) changes.push({ no: Number(n), f: f, was: was, at: when, by: by });
      H.forEach((h, i) => {                             // edits in columns that only change in Task Desk: report, never lose
        const j = OH.indexOf(h);
        if (h && EDITABLE.indexOf(h) < 0 && h !== 'No.' && h !== 'Last updated' && j >= 0 && String(r[i]) !== String(o[j])) ignored.push({ no: Number(n), h: h, v: String(r[i]) });
      });
    } else if (!n) {
      EDITABLE.forEach(h => { const i = H.indexOf(h); if (i >= 0 && String(r[i]).trim()) f[h] = String(r[i]); });
      if (f['Title'] || f['Description']) adds.push(f);
      else H.forEach((h, i) => { if (h && String(r[i]).trim()) ignored.push({ no: 0, h: h, v: String(r[i]) }); });
    }
  });
  return { ok: true, v: 2, changes: changes, adds: adds, ignored: ignored, baseline: true };
}

/** Runs by itself whenever someone types or pastes in the sheet: notes which task cells were edited, and when. */
function onEdit(e) {
  try {
    const sh = e.range.getSheet(), ss = sh.getParent();
    const log = ss.getSheetByName(EDITS_SHEET);
    if (!log || sh.getName() !== firstSheet_(ss).getName()) return;
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(h => String(h).trim());
    const noC = head.indexOf('No.');
    if (noC < 0) return;
    const r0 = e.range.getRow(), c0 = e.range.getColumn(), nr = e.range.getNumRows(), nc = e.range.getNumColumns();
    const nos = sh.getRange(r0, noC + 1, nr, 1).getDisplayValues();
    const t = Date.now(), out = [];
    for (let i = 0; i < nr; i++) {
      const no = String(nos[i][0]).trim();
      if (r0 + i < 2 || !no) continue;
      for (let j = 0; j < nc; j++) { const h = head[c0 - 1 + j]; if (EDITABLE.indexOf(h) >= 0) out.push([no, h, t]); }
    }
    if (out.length) log.getRange(log.getLastRow() + 1, 1, out.length, 3).setValues(out);
  } catch (err) { /* never get in the way of typing */ }
}

/** Start / Pause / Done from the shared link — only for a task assigned to that person. */
function setStatus_(body) {
  const KEYS = { 'Pending': 'pending', 'In Progress': 'progress', 'Completed': 'done' };
  if (!KEYS[body.status]) return { ok: false, error: 'unknown status' };
  const by = String(body.by || '').trim(), no = String(body.no);
  if (!by) return { ok: false, error: 'pick your name first' };
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sh = firstSheet_(ss);
  const all = sh.getDataRange().getDisplayValues(), head = all[0].map(h => String(h).trim());
  const cNo = head.indexOf('No.'), cSt = head.indexOf('Status'), cAs = head.indexOf('Assigned to');
  if (cNo < 0 || cSt < 0 || cAs < 0) return { ok: false, error: 'the sheet columns were changed' };
  let row = -1;
  for (let i = 1; i < all.length; i++) if (String(all[i][cNo]).trim() === no) { row = i; break; }
  if (row < 0) return { ok: false, error: 'task #' + no + ' is not in the sheet' };
  if (String(all[row][cAs]).trim().toLowerCase() !== by.toLowerCase()) return { ok: false, error: 'task #' + no + ' is not assigned to ' + by };
  const before = all[row][cSt];
  sh.getRange(row + 1, cSt + 1, 1, 1).setValues([[body.status]]);
  const log = ss.getSheetByName(EDITS_SHEET);
  if (log) log.getRange(log.getLastRow() + 1, 1, 1, 4).setValues([[no, 'Status', Date.now(), by]]);
  // also update the shared data at once, so everyone with the link sees it straight away
  const r = readData_();
  if (r.ok) {
    const t = (r.data.tasks || []).filter(x => String(x.no) === no)[0];
    if (t) {
      const s = KEYS[body.status];
      t.status = s;
      if (s === 'progress' && !t.startedAt) t.startedAt = Date.now();
      if (s === 'done') t.completedAt = Date.now(); else delete t.completedAt;
      (t.log = t.log || []).push({ at: Date.now(), text: 'Status: ' + before + ' → ' + body.status + ' (by ' + by + ', shared link)' });
      writeData_(ss, JSON.stringify(r.data));
    }
  }
  return { ok: true, no: Number(no), status: body.status };
}

function resetEdits_(ss) {
  let sh = ss.getSheetByName(EDITS_SHEET);
  if (!sh) { sh = ss.insertSheet(EDITS_SHEET); sh.hideSheet(); }
  sh.clear();
}

function writeSent_(ss, header, rows) {
  let sh = ss.getSheetByName(SENT_SHEET);
  if (!sh) { sh = ss.insertSheet(SENT_SHEET); sh.hideSheet(); }
  sh.clear();
  const all = [header].concat(rows).map(r => r.map(safe_));
  sh.getRange(1, 1, all.length, header.length).setNumberFormat('@').setValues(all);
}

function writeData_(ss, json) {
  let sh = ss.getSheetByName(DATA_SHEET);
  if (!sh) { sh = ss.insertSheet(DATA_SHEET); sh.hideSheet(); }
  sh.clear();
  const parts = [];
  for (let i = 0; i < json.length; i += CHUNK) parts.push(['~' + json.slice(i, i + CHUNK)]); // "~" keeps every chunk plain text
  sh.getRange(1, 1, parts.length, 1).setNumberFormat('@').setValues(parts);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
