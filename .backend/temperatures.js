// File: Code.gs
// Google Apps Script Web App: temperature logger + dashboard
//
// Deploy: Deploy -> Manage deployments -> edit -> New version (needed after every code change)
// Execute as: Me | Access: Anyone with the link
//
// Cleanup: add a time-driven trigger for deleteOldEntries
// (Triggers -> Add Trigger -> deleteOldEntries -> Time-driven -> Day timer)

const SHEET_NAME = 'Sheet1';
const RETENTION_DAYS = 7;
const API_KEY = 'youarewelcometolickmyballsalldaylongagainandagain';

const CACHE_KEY = 'dashboard';
const CACHE_TTL = 120; // seconds, safety net: the cache is also cleared on every new reading
const CACHE_CHUNK = 90000; // one cache value is limited to 100 KB, so data is split into chunks

// ------------------------------------------------------------
// Receive readings from the ESP32s
// ------------------------------------------------------------
function doPost(e) {
  const params = e?.parameter || {};

  // Authenticate request
  if (params.key !== API_KEY) {
    const message = 'Unauthorized request: invalid key:' + params.key;
    //throw new Error(message);
  }
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(10000);

    const sheet =
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
    if (!sheet) {
      throw new Error('Sheet1 not found');
    }

    const data = JSON.parse(e.postData.contents);

    // Find first empty row
    const row = sheet.getLastRow() + 1;

    // Timestamp in column A
    sheet.getRange(row, 1).setValue(new Date());

    // Store readings in columns B-J
    sheet
      .getRange(row, 2, 1, 9)
      .setValues([
        [
          data.floor0 ?? '',
          data.floor1 ?? '',
          data.floor2 ?? '',
          data.out ?? '',
          data.hot ?? '',
          data.cold ?? '',
          data.pressure ?? '',
          data.humidity ?? '',
          params.key ?? 'no key',
        ],
      ]);

    cacheClear(); // next dashboard load shows the new reading

    return ContentService.createTextOutput(
      JSON.stringify({ success: true, row: row }),
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ success: false, error: err.message }),
    ).setMimeType(ContentService.MimeType.JSON);
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

// ------------------------------------------------------------
// Delete entries older than RETENTION_DAYS (run from a time trigger)
// Assumes row 1 is a header and rows are in time order (they are appended).
// The newest row is always kept, so the dashboard never ends up empty.
// ------------------------------------------------------------
function deleteOldEntries() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheet =
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
    if (!sheet) {
      throw new Error('Sheet1 not found');
    }

    const lastRow = sheet.getLastRow();
    if (lastRow < 3) return; // header + at most one reading

    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const times = sheet.getRange(2, 1, lastRow - 1, 1).getValues();

    // Find the last row that is older than the cutoff
    let lastOld = -1;
    for (let i = 0; i < times.length; i++) {
      const value = times[i][0];
      if (value === '' || value === null) continue;

      const time = new Date(value).getTime();
      if (Number.isFinite(time) && time < cutoff) lastOld = i;
    }

    // Never delete the newest row
    const count = Math.min(lastOld + 1, times.length - 1);

    if (count > 0) {
      sheet.deleteRows(2, count); // removes the rows from the grid, which frees the cells
      cacheClear();
    }

    console.log(
      'Deleted ' +
        Math.max(count, 0) +
        ' rows older than ' +
        RETENTION_DAYS +
        ' days',
    );
  } finally {
    lock.releaseLock();
  }
}

// ------------------------------------------------------------
// Dashboard
// ------------------------------------------------------------
function toChartNumber(value) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Reads the sheet and builds the object the page needs (last 72 hours)
function buildData() {
  const sheet =
    SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  const values = sheet.getDataRange().getValues();

  const timedRows = values
    .slice(1)
    .map((row) => ({
      row,
      time:
        row[0] === '' || row[0] === null || row[0] === undefined
          ? NaN
          : new Date(row[0]).getTime(),
    }))
    .filter((item) => Number.isFinite(item.time))
    .sort((a, b) => a.time - b.time);

  const latestTime = timedRows.length
    ? timedRows[timedRows.length - 1].time
    : null;

  const rows =
    latestTime === null
      ? []
      : timedRows
          .filter((item) => item.time >= latestTime - 72 * 60 * 60 * 1000)
          .map((item) => item.row);

  const last = rows[rows.length - 1] || [];

  return {
    current: {
      time: last[0] ? new Date(last[0]).toLocaleString() : '',
      floor0: last[1] ?? '',
      floor1: last[2] ?? '',
      floor2: last[3] ?? '',
      out: last[4] ?? '',
      hot: last[5] ?? '',
      cold: last[6] ?? '',
      pressure: last[7] ?? '',
      humidity: last[8] ?? '',
    },
    chartData: rows.map((r) => [
      r[0],
      toChartNumber(r[1]),
      toChartNumber(r[2]),
      toChartNumber(r[3]),
      toChartNumber(r[4]),
      toChartNumber(r[5]),
      toChartNumber(r[6]),
      toChartNumber(r[7]), // Pressure
      toChartNumber(r[8]), // Humidity
    ]),
  };
}

function doGet(e) {
  const params = (e && e.parameter) || {};

  // ?format=json  ->  JSON for the Angular app
  if (String(params.format || '').toLowerCase() === 'json') {
    try {
      let data = cacheGet();
      if (!data) {
        data = buildData();
        cachePut(data);
      }
      // rows: [isoTime, floor0, floor1, floor2, out, hot, cold, pressure, humidity]
      return ContentService.createTextOutput(
        JSON.stringify({ rows: data.chartData }),
      ).setMimeType(ContentService.MimeType.JSON);
    } catch (err) {
      return ContentService.createTextOutput(
        JSON.stringify({ error: err.message || String(err), rows: [] }),
      ).setMimeType(ContentService.MimeType.JSON);
    }
  }

  // No format -> your existing HTML dashboard
  let data = cacheGet();
  if (!data) {
    data = buildData();
    cachePut(data);
  }

  const t = HtmlService.createTemplateFromFile('index');
  t.data = data;

  return t
    .evaluate()
    .setTitle('Temperature Dashboard')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// ------------------------------------------------------------
// Cache helpers (data is stored as numbered chunks + a chunk count)
// ------------------------------------------------------------
function cacheGet() {
  try {
    const cache = CacheService.getScriptCache();
    const count = Number(cache.get(CACHE_KEY + ':n'));
    if (!count) return null;

    const keys = [];
    for (let i = 0; i < count; i++) keys.push(CACHE_KEY + ':' + i);

    const parts = cache.getAll(keys);
    let json = '';
    for (const key of keys) {
      if (parts[key] == null) return null; // a chunk expired: rebuild
      json += parts[key];
    }

    return JSON.parse(json);
  } catch (err) {
    return null;
  }
}

function cachePut(data) {
  try {
    const json = JSON.stringify(data);
    const items = {};
    let count = 0;

    for (let i = 0; i < json.length; i += CACHE_CHUNK) {
      items[CACHE_KEY + ':' + count++] = json.slice(i, i + CACHE_CHUNK);
    }
    items[CACHE_KEY + ':n'] = String(count);

    CacheService.getScriptCache().putAll(items, CACHE_TTL);
  } catch (err) {
    // The dashboard still works without the cache
  }
}

function cacheClear() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY + ':n');
  } catch (err) {
    // ignore
  }
}
