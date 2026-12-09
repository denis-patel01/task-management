/**
 * Task Desk → Google Sheet bridge            (Task Desk · designed & built by Denis Patel)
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
 *   - The manager link reads that data. Every request must carry the secret key that Task Desk
 *     created on your first sync — without it nothing is returned (and nothing can be written).
 *   - Lost the key or want to cut off old links? Run resetKey() once from the editor (▶ Run),
 *     then press Sync to Sheet again and send the new link.
 */

const DATA_SHEET = '_taskdesk_data';
const JOURNAL_SHEET = 'Journal';
const CHUNK = 40000; // a sheet cell holds 50,000 characters at most

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad request' }); }
  if (body.action === 'read') {                       // the manager link asks for the data
    if (!checkKey_(body.key, false)) return out_({ ok: false, error: 'wrong key' });
    return out_(readData_());
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!checkKey_(body.key, true)) return out_({ ok: false, error: 'wrong key' });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    writeTable_(firstSheet_(ss), body.sheet.header, body.sheet.rows, true);
    writeTable_(ss.getSheetByName(JOURNAL_SHEET) || ss.insertSheet(JOURNAL_SHEET), body.journalSheet.header, body.journalSheet.rows, false);
    writeData_(ss, JSON.stringify(body.data));
    return out_({ ok: true, rows: body.sheet.rows.length, at: new Date().toISOString(), sheetUrl: ss.getUrl() });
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
  const visible = ss.getSheets().filter(s => s.getName() !== DATA_SHEET && s.getName() !== JOURNAL_SHEET);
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
