/**
 * Pellet Heating Monitor — Apps Script backend.
 * Keeps the spreadsheet as the source of truth and normalizes the different
 * historical season layouts into one API contract for index.html.
 */

const DASHBOARD_CONFIG = Object.freeze({
  overviewSheet: 'Overview',
  bagWeightKg: 15,
  firstDataRow: 4,
});

function getDashboardTimezone_() {
  return Session.getScriptTimeZone();
}

function doGet(e) {
  const params = (e && e.parameter) || {};

  // No ?format -> old HTML dashboard (remove this block if you no longer use it)
  if (!params.format) {
    return HtmlService.createHtmlOutputFromFile('index')
      .setTitle('Pellet Heating Monitor')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (params.format.toLowerCase() !== 'json') {
    return jsonOut_({ error: 'Unsupported format: ' + params.format });
  }

  try {
    // Optional: set a Script Property API_KEY to require ?key=...
    const apiKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');
    if (apiKey && params.key !== apiKey)
      return jsonOut_({ error: 'Unauthorized' });

    const resource = params.resource;
    // v3 resources: one read of PelletLog serves the whole compare tab.
    if (resource === 'compare') return jsonOut_(getCompareData_());
    if (resource === 'manifest') return jsonOut_(getDashboardSheets());
    if (resource === 'overview') return jsonOut_(getDashboardData('Overview'));
    if (resource === 'season' && params.season)
      return jsonOut_(getDashboardData(params.season));

    const sheet = params.sheet;
    // Full daily temperatures from the `avg` tab (season tabs are sparse).
    if (params.temperatures === '1' || params.temperatures === 'true') {
      return jsonOut_(getDailyTemperatures_());
    }
    if (!sheet) return jsonOut_(getDashboardSheets()); // list of seasons
    if (sheet === 'Overview' || /^\d{2}-\d{2}$/.test(sheet)) {
      return jsonOut_(getDashboardData(sheet)); // Overview or a season like 26-27
    }
    return jsonOut_({ error: 'Unknown sheet: ' + sheet });
  } catch (err) {
    return jsonOut_({ error: err.message || String(err) });
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/** Season-specific column maps. All column indexes are zero-based. */
function getSeasonSchema_(season) {
  const commonOld = {
    firstDataRow: 4,
    date: 3,
    bags: 4,
    kg: 5,
    costPerDay: 6,
    kgPerHour: 7,
    hours: 8,
    feed: 10,
    pause: 11,
    fan: 12,
    targetTemp: 13,
    correction: 14,
    cleaner: 15,
    currency: 'BGN',
  };

  if (/^(19|20|21|22)-/.test(season)) return commonOld;

  if (season === '23-24')
    return {
      firstDataRow: 4,
      date: 2,
      bags: 3,
      kg: 4,
      kgPerHour: 5,
      costPerDay: 6,
      bagsPerDay: 7,
      hours: 8,
      kgPerDay: 9,
      feed: 10,
      pause: 11,
      fan: 12,
      targetTemp: 13,
      correction: 14,
      cleaner: 15,
      stockBags: 16,
      currency: 'BGN',
    };

  if (season === '24-25')
    return {
      firstDataRow: 4,
      date: 2,
      bags: 3,
      kg: 4,
      hours: 5,
      costPerDay: 6,
      bagsPerDay: 7,
      kgPerHour: 8,
      kgPerDay: 9,
      webMin: 10,
      webMax: 11,
      webAvg: 12,
      weather: 13,
      feed: 14,
      pause: 15,
      fan: 16,
      targetTemp: 17,
      correction: 18,
      cleaner: 19,
      info: 20,
      stockBags: 21,
      currency: 'BGN',
    };

  if (season === '25-26')
    return {
      firstDataRow: 4,
      date: 2,
      bags: 3,
      kg: 4,
      hours: 5,
      costPerDay: 6,
      bagsPerDay: 7,
      kgPerHour: 8,
      kgPerDay: 9,
      webMin: 10,
      webMax: 11,
      webAvg: 12,
      weather: 13,
      espMin: 14,
      espMax: 15,
      espAvg: 16,
      feed: 17,
      pause: 18,
      fan: 19,
      targetTemp: 20,
      correction: 21,
      cleaner: 22,
      info: 23,
      stockBags: 24,
      currency: 'BGN',
    };

  return {
    firstDataRow: 4,
    date: 2,
    bags: 3,
    kg: 4,
    hours: 5,
    costPerDay: 6,
    bagsPerDay: 7,
    kgPerHour: 8,
    kgPerDay: 9,
    webMin: 10,
    webMax: 11,
    webAvg: 12,
    weather: 13,
    espMin: 14,
    espMax: 15,
    espAvg: 16,
    waterMax: 17,
    f1Max: 18,
    f2Max: 19,
    feed: 20,
    pause: 21,
    fan: 22,
    targetTemp: 23,
    correction: 24,
    waterPump: 25,
    info: 26,
    stockBags: 27,
    currency: 'EUR',
  };
}

/* ---------------- PelletLog (v3) reader ---------------- */

const PELLET_LOG_SHEET = 'PelletLog';
const OVERVIEW_MONTH_NAMES_ = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr'];
const OVERVIEW_MONTH_NUMBERS_ = [9, 10, 11, 0, 1, 2, 3];
const BGN_PER_EUR_ = 1.95583;

function round2_(value) {
  return Math.round(value * 100) / 100;
}

/** `2026-12-12` / timestamp -> `26-27` (season starts in August). */
function seasonKeyFromDate_(date) {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const startYear = month >= 8 ? year : year - 1;
  return String(startYear).slice(-2) + '-' + String(startYear + 1).slice(-2);
}

function convertCurrency_(value, from, to) {
  if (value === null || value === undefined) return null;
  const f = String(from || '').toUpperCase();
  const t = String(to || '').toUpperCase();
  if (!f || !t || f === t) return value;
  if (f === 'BGN' && t === 'EUR') return value / BGN_PER_EUR_;
  if (f === 'EUR' && t === 'BGN') return value * BGN_PER_EUR_;
  return value;
}

/**
 * Reads the single canonical `PelletLog` tab once and groups rows by season.
 * Row 1 is the header; columns are resolved by name (unknown/renamed columns
 * are ignored, missing optional columns become null/'').
 */
function readPelletLog_() {
  const sheet =
    SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PELLET_LOG_SHEET);
  if (!sheet) return null;

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) {
    return { seasonOrder: [], seasons: new Map() };
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map((h) => safeString_(h));
  const index = {};
  headers.forEach((header, i) => {
    if (!header) return;
    index[header] = i;
    index[header.toLowerCase()] = i;
  });

  const col = (row, names) => {
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const at =
        index[name] !== undefined ? index[name] : index[name.toLowerCase()];
      if (at !== undefined) return row[at];
    }
    return null;
  };

  const raw = [];
  const meta = new Map();
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const date = parseSheetDate_(col(row, ['timestamp']));
    if (!date) continue;
    const bags = toNumber_(col(row, ['bags']));
    const kgInput = toNumber_(col(row, ['kg']));
    const hours = toNumber_(col(row, ['hours']));
    if (bags === null && kgInput === null && hours === null) continue;

    const season =
      safeString_(col(row, ['season'])) || seasonKeyFromDate_(date);
    const pricePerBag = toNumber_(col(row, ['pricePerBag']));
    const currency = safeString_(col(row, ['currency'])).toUpperCase();

    let info = meta.get(season);
    if (!info) {
      info = { currency: '', pricePerBag: null };
      meta.set(season, info);
    }
    if (currency) info.currency = currency;
    if (pricePerBag !== null) info.pricePerBag = pricePerBag;

    raw.push({
      row,
      rowNumber: r + 1,
      date,
      season,
      bags,
      kgInput,
      hours,
      pricePerBag,
      currency,
    });
  }

  const tz = getDashboardTimezone_();
  const seasons = new Map();
  raw.forEach((item) => {
    const info = meta.get(item.season) || {
      currency: '',
      pricePerBag: null,
    };
    const currency = item.currency || info.currency || 'EUR';
    const pricePerBag =
      item.pricePerBag !== null ? item.pricePerBag : info.pricePerBag;
    const row = item.row;
    const hours = item.hours;
    const bags = item.bags;
    let kg = item.kgInput;
    if (kg === null && bags !== null) kg = bags * DASHBOARD_CONFIG.bagWeightKg;

    const kgPerHour =
      kg !== null && hours !== null && hours > 0 ? kg / hours : null;
    const kgPerDay = kgPerHour !== null ? kgPerHour * 24 : null;
    const bagsPerDay =
      bags !== null && hours !== null && hours > 0 ? bags / (hours / 24) : null;
    const costPerDay =
      bagsPerDay !== null && pricePerBag !== null
        ? bagsPerDay * pricePerBag
        : null;
    const cost =
      bags !== null && pricePerBag !== null ? bags * pricePerBag : null;
    const stockBags = toNumber_(col(row, ['stockBags']));
    const n = (names) => toNumber_(col(row, names));
    const s = (names) => safeString_(col(row, names));

    const record = {
      rowNumber: item.rowNumber,
      timestamp: item.date.getTime(),
      date: Utilities.formatDate(item.date, tz, 'yyyy-MM-dd'),
      dateLabel: Utilities.formatDate(item.date, tz, 'dd MMM yyyy'),
      bags: bags,
      kg: kg,
      hours: hours,
      bagsPerDay: bagsPerDay,
      kgPerHour: kgPerHour,
      kgPerDay: kgPerDay,
      costPerDay: costPerDay,
      cost: cost,
      currency: currency,
      webMin: n(['webMin']),
      webMax: n(['webMax']),
      webAvg: n(['webAvg']),
      espMin: n(['espMin']),
      espMax: n(['espMax']),
      espAvg: n(['espAvg']),
      weather: s(['weather']),
      waterMax: n(['waterMax']),
      f1Max: n(['floor1Max', 'f1Max']),
      f2Max: n(['floor2Max', 'f2Max']),
      feed: s(['feed']),
      pause: s(['pause']),
      fan: s(['fan']),
      targetTemp: n(['targetTemp']),
      correction: n(['correction']),
      waterPump: n(['waterPump', 'waterpump']),
      cleaner: s(['cleaner']),
      info: s(['note', 'info']),
      stockBags: stockBags,
      stockKg:
        stockBags === null ? null : stockBags * DASHBOARD_CONFIG.bagWeightKg,
      recordId: s(['recordId']),
    };

    let entry = seasons.get(item.season);
    if (!entry) {
      entry = {
        name: item.season,
        currency: info.currency || 'EUR',
        pricePerBag: info.pricePerBag,
        records: [],
      };
      seasons.set(item.season, entry);
    }
    entry.records.push(record);
  });

  seasons.forEach((entry) => {
    entry.records.sort((a, b) => a.timestamp - b.timestamp);
    const last = entry.records[entry.records.length - 1];
    if (last && last.currency) entry.currency = last.currency;
  });

  const seasonOrder = Array.from(seasons.keys()).sort((a, b) => {
    const left = seasons.get(a).records;
    const right = seasons.get(b).records;
    const leftTs = left.length ? left[left.length - 1].timestamp : 0;
    const rightTs = right.length ? right[right.length - 1].timestamp : 0;
    return rightTs - leftTs || b.localeCompare(a);
  });

  return { seasonOrder: seasonOrder, seasons: seasons };
}

function buildOverviewFromLog_(log) {
  const seasons = log.seasonOrder.map((name) => {
    const entry = log.seasons.get(name);
    const records = entry.records;
    const months = OVERVIEW_MONTH_NAMES_.map((monthName, index) => {
      const monthNumber = OVERVIEW_MONTH_NUMBERS_[index];
      const matching = records.filter(
        (record) => new Date(record.timestamp).getMonth() === monthNumber,
      );
      const rates = matching
        .map((row) => row.kgPerDay)
        .filter((value) => value !== null && Number.isFinite(value));
      const costs = matching
        .map((row) =>
          row.cost == null
            ? null
            : convertCurrency_(row.cost, row.currency, entry.currency),
        )
        .filter((value) => value !== null && Number.isFinite(value));
      return {
        month: monthName,
        averageKgPerDay: rates.length
          ? rates.reduce((a, b) => a + b, 0) / rates.length
          : null,
        recordedKg: matching.reduce((total, row) => total + (row.kg || 0), 0),
        recordedCost: costs.length
          ? round2_(costs.reduce((a, b) => a + b, 0))
          : null,
      };
    });
    const totalKg = records.reduce((total, row) => total + (row.kg || 0), 0);
    const totalHours = records.reduce(
      (total, row) => total + (row.hours || 0),
      0,
    );
    const totalBags = records.reduce(
      (total, row) => total + (row.bags || 0),
      0,
    );
    let totalCost = 0;
    let hasCost = false;
    records.forEach((row) => {
      if (row.cost != null) {
        totalCost += convertCurrency_(row.cost, row.currency, entry.currency);
        hasCost = true;
      }
    });
    return {
      name: name,
      currency: entry.currency,
      recordCount: records.length,
      totalKg: totalKg,
      totalBags: totalBags,
      totalCost: hasCost ? round2_(totalCost) : null,
      pricePerBag: entry.pricePerBag,
      averageKgPerDay: totalHours > 0 ? (totalKg / totalHours) * 24 : null,
      months: months,
    };
  });
  return {
    isOverview: true,
    monthNames: OVERVIEW_MONTH_NAMES_.slice(),
    seasons: seasons,
    error: null,
  };
}

function getDashboardSheets() {
  const log = readPelletLog_();
  if (log) {
    return log.seasonOrder
      .map((name) => {
        const records = log.seasons.get(name).records;
        return {
          name: name,
          recordCount: records.length,
          latestTimestamp: records.length
            ? records[records.length - 1].timestamp
            : 0,
        };
      })
      .filter((item) => item.recordCount > 0);
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss
    .getSheets()
    .filter((sheet) => /^\d{2}-\d{2}$/.test(sheet.getName()))
    .map((sheet) => {
      const records = readSeasonRecords_(sheet);
      return {
        name: sheet.getName(),
        recordCount: records.length,
        latestTimestamp: records.length
          ? records[records.length - 1].timestamp
          : 0,
      };
    })
    .filter((item) => item.recordCount > 0)
    .sort(
      (a, b) =>
        b.latestTimestamp - a.latestTimestamp || b.name.localeCompare(a.name),
    );
}

function getDashboardData(sheetKey) {
  try {
    if (sheetKey === 'Overview') return getSeasonOverview_();

    const log = readPelletLog_();
    if (log) {
      const entry = log.seasons.get(sheetKey);
      if (!entry || !/^\d{2}-\d{2}$/.test(sheetKey)) {
        return {
          error: 'Heating season not found: ' + sheetKey,
          records: [],
          kpis: {},
        };
      }
      return {
        season: sheetKey,
        currency: entry.currency,
        pricePerBag: entry.pricePerBag,
        records: entry.records,
        kpis: calculateSeasonKpis_(
          entry.records,
          entry.currency,
          entry.pricePerBag,
        ),
        error: null,
      };
    }

    const sheet =
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetKey);
    if (!sheet || !/^\d{2}-\d{2}$/.test(sheetKey)) {
      return {
        error: 'Heating season not found: ' + sheetKey,
        records: [],
        kpis: {},
      };
    }

    const records = readSeasonRecords_(sheet);
    const schema = getSeasonSchema_(sheetKey);
    return {
      season: sheetKey,
      currency: schema.currency,
      pricePerBag: getNumericCell_(sheet, 1, 7),
      records: records,
      kpis: calculateSeasonKpis_(
        records,
        schema.currency,
        getNumericCell_(sheet, 1, 7),
      ),
      error: null,
    };
  } catch (error) {
    console.error('getDashboardData failed', error);
    return { error: error.message || String(error), records: [], kpis: {} };
  }
}

/**
 * Full daily outdoor temperatures from the shared `avg` tab.
 *
 * Season tabs only contain refill rows, so their dates are sparse. This reads
 * every daily `Date | Min | Max | Average` row instead, for the comparison
 * chart. Exposed as `?format=json&temperatures=1`.
 *
 * The tab may have one header row or a merged `Temperature (C°)` title row
 * followed by a `Min | Max | Average` row; rows without a date are skipped.
 */
function getDailyTemperatures_() {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('avg');
    if (!sheet) return { temperatures: [], error: 'Sheet "avg" not found' };

    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return { temperatures: [], error: null };

    const tz = getDashboardTimezone_();
    const values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
    const byDate = {};
    values.forEach((row) => {
      const date = parseSheetDate_(row[0]);
      const min = toNumber_(row[1]);
      const max = toNumber_(row[2]);
      const avg = toNumber_(row[3]);
      if (!date || (min === null && max === null && avg === null)) return;
      const key = Utilities.formatDate(date, tz, 'yyyy-MM-dd');
      // Later rows win if a date was recorded twice.
      byDate[key] = {
        date: key,
        timestamp: date.getTime(),
        min: min,
        max: max,
        avg: avg,
      };
    });

    return {
      temperatures: Object.keys(byDate)
        .map((key) => byDate[key])
        .sort((a, b) => a.timestamp - b.timestamp),
      error: null,
    };
  } catch (err) {
    return { temperatures: [], error: err.message || String(err) };
  }
}

function readSeasonRecords_(sheet) {
  const schema = getSeasonSchema_(sheet.getName());
  if (!schema) return [];

  const lastRow = sheet.getLastRow();
  if (lastRow < schema.firstDataRow) return [];

  const lastColumn =
    Math.max.apply(
      null,
      Object.keys(schema)
        .filter((key) => typeof schema[key] === 'number')
        .map((key) => schema[key]),
    ) + 1;
  const values = sheet
    .getRange(
      schema.firstDataRow,
      1,
      lastRow - schema.firstDataRow + 1,
      lastColumn,
    )
    .getValues();
  const pricePerBag = getNumericCell_(sheet, 1, 7);

  return values
    .map((row, index) => {
      const date = parseSheetDate_(row[schema.date]);
      if (!date) return null;
      const rowBags = toNumber_(row[schema.bags]);
      const rowKg = toNumber_(row[schema.kg]);
      const rowHours = toNumber_(row[schema.hours]);
      // Ignore dated setup/configuration rows that do not represent a consumption interval.
      if (rowBags === null && rowKg === null && rowHours === null) return null;

      const n = (key) =>
        schema[key] === undefined ? null : toNumber_(row[schema[key]]);
      const s = (key) =>
        schema[key] === undefined || row[schema[key]] === null
          ? ''
          : String(row[schema[key]]).trim();

      const bags = n('bags');
      const kg = n('kg');
      const hours = n('hours');
      let kgPerHour = n('kgPerHour');
      let kgPerDay = n('kgPerDay');
      let bagsPerDay = n('bagsPerDay');

      if (kgPerHour === null && kg !== null && hours > 0)
        kgPerHour = kg / hours;
      if (kgPerDay === null && kgPerHour !== null) kgPerDay = kgPerHour * 24;
      if (bagsPerDay === null && bags !== null && hours > 0)
        bagsPerDay = bags / (hours / 24);

      // Derive the daily cost from raw bags and the price cell. The stored
      // costPerDay column used a wrong /24 formula in 19-20…22-23 (it should
      // divide by the 15 kg bag weight), so only trust it when the row has no
      // hours to derive a rate from.
      let costPerDay =
        bagsPerDay !== null && pricePerBag !== null
          ? bagsPerDay * pricePerBag
          : n('costPerDay');
      const cost =
        bags !== null && pricePerBag !== null
          ? bags * pricePerBag
          : costPerDay !== null && hours > 0
            ? (costPerDay * hours) / 24
            : null;

      const stockBags = n('stockBags');
      return {
        rowNumber: schema.firstDataRow + index,
        timestamp: date.getTime(),
        date: Utilities.formatDate(date, getDashboardTimezone_(), 'yyyy-MM-dd'),
        dateLabel: Utilities.formatDate(
          date,
          getDashboardTimezone_(),
          'dd MMM yyyy',
        ),
        bags: bags,
        kg: kg,
        hours: hours,
        bagsPerDay: bagsPerDay,
        kgPerHour: kgPerHour,
        kgPerDay: kgPerDay,
        costPerDay: costPerDay,
        cost: cost,
        webMin: n('webMin'),
        webMax: n('webMax'),
        webAvg: n('webAvg'),
        weather: s('weather'),
        espMin: n('espMin'),
        espMax: n('espMax'),
        espAvg: n('espAvg'),
        waterMax: n('waterMax'),
        f1Max: n('f1Max'),
        f2Max: n('f2Max'),
        feed: s('feed'),
        pause: s('pause'),
        fan: s('fan'),
        targetTemp: n('targetTemp'),
        correction: n('correction'),
        waterPump: n('waterPump'),
        cleaner: s('cleaner'),
        info: s('info'),
        stockBags: stockBags,
        stockKg:
          stockBags === null ? null : stockBags * DASHBOARD_CONFIG.bagWeightKg,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);
}

function calculateSeasonKpis_(records, currency, pricePerBag) {
  const sum = (key) =>
    records.reduce((total, row) => total + (row[key] || 0), 0);
  const latest = records.length ? records[records.length - 1] : null;
  const totalKg = sum('kg');
  const totalBags = sum('bags');
  const totalHours = sum('hours');
  const averageKgPerDay = totalHours > 0 ? (totalKg / totalHours) * 24 : null;
  const averageBagsPerDay =
    totalHours > 0 ? (totalBags / totalHours) * 24 : null;
  const averageCostPerDay =
    averageBagsPerDay !== null && pricePerBag !== null
      ? averageBagsPerDay * pricePerBag
      : weightedAverage_(records, 'costPerDay', 'hours');
  const recentRates = records
    .slice(-3)
    .map((row) => row.kgPerDay)
    .filter((value) => value !== null && value > 0);
  const recentAverage = recentRates.length
    ? recentRates.reduce((a, b) => a + b, 0) / recentRates.length
    : null;

  return {
    totalKg: totalKg,
    totalBags: totalBags,
    totalHours: totalHours,
    averageKgPerDay: averageKgPerDay,
    averageBagsPerDay: averageBagsPerDay,
    averageCostPerDay: averageCostPerDay,
    latestKgPerDay: latest ? latest.kgPerDay : null,
    latestCostPerDay: latest ? latest.costPerDay : null,
    stockBags: latest ? latest.stockBags : null,
    stockKg: latest ? latest.stockKg : null,
    pricePerBag: pricePerBag,
    currency: currency,
    estimatedDaysRemaining:
      latest && latest.stockKg !== null && recentAverage > 0
        ? latest.stockKg / recentAverage
        : null,
    latest: latest,
  };
}

function weightedAverage_(records, valueKey, weightKey) {
  let total = 0;
  let weight = 0;
  records.forEach((row) => {
    if (row[valueKey] !== null && row[weightKey] > 0) {
      total += row[valueKey] * row[weightKey];
      weight += row[weightKey];
    }
  });
  return weight ? total / weight : null;
}

function parseSheetDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  let match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (match)
    return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function toNumber_(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value === 'number') return isFinite(value) ? value : null;
  const parsed = Number(String(value).replace(',', '.'));
  return isFinite(parsed) ? parsed : null;
}

function safeString_(value) {
  if (value === null || value === undefined) return '';
  // Sheets turns short numeric ranges like feed "2-4" into Date cells (month-day).
  // Render those back as M-d instead of Date.toString() ("Wed Feb 04 2026 …").
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, getDashboardTimezone_(), 'M-d');
  }
  return String(value).trim();
}

function getNumericCell_(sheet, row, column) {
  return toNumber_(sheet.getRange(row, column).getValue());
}

/* ---------------- Existing data collection / reminder functions ---------------- */

function getWeather(location) {
  const apiKey = PropertiesService.getScriptProperties().getProperty(
    'OPENWEATHER_API_KEY',
  );
  if (!apiKey)
    throw new Error(
      'Set OPENWEATHER_API_KEY in Apps Script Project Settings > Script properties.',
    );
  const city = encodeURIComponent(location || 'Bratsigovo');
  const url =
    'https://api.openweathermap.org/data/2.5/weather?q=' +
    city +
    '&units=metric&APPID=' +
    encodeURIComponent(apiKey);
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200)
    throw new Error('Weather API error: ' + response.getResponseCode());
  return JSON.parse(response.getContentText());
}

function getCurrentTemperature(location) {
  return Number(getWeather(location).main.temp).toFixed(2);
}

function saveTemperatureWithTime() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('temp');
  if (!sheet) throw new Error('Sheet "temp" was not found.');
  const pz = parseFloat(getCurrentTemperature('Pazardzhik'));
  const pld = parseFloat(getCurrentTemperature('Plovdiv'));
  const brc = ((pz + pld) / 2 - 2).toFixed(1);
  const weather = getWeather();
  const row = sheet.getLastRow() + 1;
  sheet
    .getRange(row, 1, 1, 10)
    .setValues([
      [
        Utilities.formatDate(
          new Date(),
          getDashboardTimezone_(),
          'yyyy-MM-dd HH:mm:ss',
        ),
        Number(weather.main.temp.toFixed(1)),
        Number(brc),
        weather.weather[0].main,
        weather.weather[0].description,
        weather.main.pressure,
        weather.main.humidity,
        Number((weather.wind.speed * 3.6).toFixed(1)),
        weather.wind.gust ? Number((weather.wind.gust * 3.6).toFixed(1)) : '',
        weather.visibility
          ? Number((weather.visibility / 1000).toFixed(1))
          : '',
      ],
    ]);
}

function saveMinAndMaxTemperature() {
  const avgSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('avg');
  if (!avgSheet) throw new Error('Sheet "avg" was not found.');
  const tempData = avgSheet.getRange(2, 19, 1, 11).getValues();
  const nextRow = avgSheet.getLastRow() + 1;
  avgSheet.getRange(nextRow, 1, 1, 11).setValues(tempData);

  const weather = getWeather();
  avgSheet
    .getRange(nextRow, 12)
    .setValue(new Date(weather.sys.sunrise * 1000).toLocaleTimeString('en-GB'));
  avgSheet
    .getRange(nextRow, 13)
    .setValue(new Date(weather.sys.sunset * 1000).toLocaleTimeString('en-GB'));
  const durationSeconds =
    (weather.sys.sunset - weather.sys.sunrise + 86400) % 86400;
  avgSheet
    .getRange(nextRow, 14)
    .setValue(
      Math.floor(durationSeconds / 3600) +
        'h ' +
        Math.floor((durationSeconds % 3600) / 60) +
        'm',
    );
  avgSheet.getRange(nextRow, 15).setValue(createWeatherSummaryWithPercentage());
  // Historical weather cells in `avg` are retained; only the raw `temp` rows
  // for days already archived above are removed.
  const targetDate = parseSheetDate_(avgSheet.getRange('S2').getValue());
  if (targetDate) cleanupTempBefore_(targetDate);
}

/**
 * Deletes `temp` rows dated before the archived day (keep the archived day's
 * rows so the live summary formulas in `avg` row 2 still have their source).
 * `temp` is append-only and time-ordered, so rows older than the cutoff are a
 * contiguous block starting at row 2.
 */
function cleanupTempBefore_(cutoffDate) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('temp');
  if (!sheet) return 0;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  const tz = getDashboardTimezone_();
  const cutKey = Utilities.formatDate(cutoffDate, tz, 'yyyy-MM-dd');
  const dates = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  let count = 0;
  while (count < dates.length) {
    const date = parseSheetDate_(dates[count][0]);
    if (!date) break;
    if (Utilities.formatDate(date, tz, 'yyyy-MM-dd') >= cutKey) break;
    count++;
  }
  if (count > 0) sheet.deleteRows(2, count);
  return count;
}

function createWeatherSummaryWithPercentage() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('temp');
  const avgSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('avg');
  if (!sheet || !avgSheet || sheet.getLastRow() < 2) return '';
  const dateToMatch = avgSheet.getRange('S2').getValue();
  const target = Utilities.formatDate(
    parseSheetDate_(dateToMatch) || new Date(dateToMatch),
    getDashboardTimezone_(),
    'yyyy-MM-dd',
  );
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  const counts = {};
  data.forEach((row) => {
    const date = parseSheetDate_(row[0]);
    const condition = safeString_(row[3]);
    if (
      date &&
      condition &&
      Utilities.formatDate(date, getDashboardTimezone_(), 'yyyy-MM-dd') ===
        target
    ) {
      counts[condition] = (counts[condition] || 0) + 1;
    }
  });
  const total = Object.keys(counts).reduce((sum, key) => sum + counts[key], 0);
  return Object.keys(counts)
    .sort((a, b) => counts[b] - counts[a])
    .map((key) => key + ' ' + ((counts[key] / total) * 100).toFixed(1) + '%')
    .join(', ');
}

/** Cost of one refill row = bags × price per bag (derived in readSeasonRecords_). */
function recordCost_(row) {
  return row.cost == null ? null : row.cost;
}

/**
 * Single payload for the compare tab: overview + all seasons' records +
 * daily temperatures, computed from one PelletLog read and one `avg` read.
 * Replaces the Overview request plus one request per season.
 */
function getCompareData_() {
  const log = readPelletLog_();
  if (log) {
    return {
      overview: buildOverviewFromLog_(log),
      seasons: log.seasonOrder.map((name) => ({
        name: name,
        records: log.seasons.get(name).records,
      })),
      temperatures: getDailyTemperatures_(),
      error: null,
    };
  }

  // Legacy fallback while the old per-season tabs still exist.
  const overview = getSeasonOverview_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    overview: overview,
    seasons: (overview.seasons || []).map((item) => {
      const sheet = ss.getSheetByName(item.name);
      return {
        name: item.name,
        records: sheet ? readSeasonRecords_(sheet) : [],
      };
    }),
    temperatures: getDailyTemperatures_(),
    error: null,
  };
}

function getSeasonOverview_() {
  const log = readPelletLog_();
  if (log) return buildOverviewFromLog_(log);

  const sheets = getDashboardSheets();
  const monthNames = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr'];
  const seasons = sheets.map((item) => {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(
      item.name,
    );
    const records = readSeasonRecords_(sheet);
    const schema = getSeasonSchema_(item.name);
    const months = monthNames.map((name, index) => {
      const monthNumber = [9, 10, 11, 0, 1, 2, 3][index];
      const matching = records.filter(
        (record) => new Date(record.timestamp).getMonth() === monthNumber,
      );
      const rates = matching
        .map((row) => row.kgPerDay)
        .filter((value) => value !== null);
      const costs = matching
        .map((row) => recordCost_(row))
        .filter((value) => value !== null);
      return {
        month: name,
        averageKgPerDay: rates.length
          ? rates.reduce((a, b) => a + b, 0) / rates.length
          : null,
        recordedKg: matching.reduce((total, row) => total + (row.kg || 0), 0),
        recordedCost: costs.length
          ? Math.round(costs.reduce((a, b) => a + b, 0) * 100) / 100
          : null,
      };
    });
    const totalKg = records.reduce((total, row) => total + (row.kg || 0), 0);
    const totalHours = records.reduce(
      (total, row) => total + (row.hours || 0),
      0,
    );
    const totalBags = records.reduce(
      (total, row) => total + (row.bags || 0),
      0,
    );
    let totalCost = 0;
    let hasCost = false;
    records.forEach((row) => {
      if (row.cost != null) {
        totalCost += row.cost;
        hasCost = true;
      }
    });
    return {
      name: item.name,
      currency: schema.currency,
      recordCount: records.length,
      totalKg: totalKg,
      totalBags: totalBags,
      totalCost: hasCost ? Math.round(totalCost * 100) / 100 : null,
      pricePerBag: getNumericCell_(sheet, 1, 7),
      averageKgPerDay: totalHours > 0 ? (totalKg / totalHours) * 24 : null,
      months: months,
    };
  });
  return {
    isOverview: true,
    monthNames: monthNames,
    seasons: seasons,
    error: null,
  };
}

function sendReminder() {
  const recipient = PropertiesService.getScriptProperties().getProperty(
    'PELLET_REMINDER_EMAIL',
  );
  if (!recipient)
    throw new Error(
      'Set PELLET_REMINDER_EMAIL in Apps Script Script properties.',
    );
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('26-27');
  if (!sheet) throw new Error('Sheet "26-27" was not found.');
  const passedTime = Number(sheet.getRange('B1').getValue());
  const lastRow = sheet.getLastRow();
  const values = sheet.getRange(4, 3, Math.max(1, lastRow - 3), 4).getValues();
  let lastRecord = null;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i][1] !== '' && values[i][1] !== null) {
      lastRecord = {
        date: values[i][0],
        bags: Number(values[i][1]),
        hours: Number(values[i][3]),
      };
      break;
    }
  }
  if (!lastRecord || !lastRecord.bags || !lastRecord.hours) return;
  const expectedHours = (lastRecord.hours / lastRecord.bags) * 5;
  if (passedTime > 168 || expectedHours > passedTime) return;
  const dateText = parseSheetDate_(lastRecord.date)
    ? Utilities.formatDate(
        parseSheetDate_(lastRecord.date),
        getDashboardTimezone_(),
        'dd.MM.yyyy HH:mm',
      )
    : safeString_(lastRecord.date);
  const overBy = (passedTime - expectedHours).toFixed(1);
  const body =
    'Време е да заредиш пелети! 🔥\n\n' +
    'Последно зареждане: ' +
    (dateText || 'няма данни') +
    '\n' +
    'Изминало време: ' +
    passedTime +
    ' часа\n' +
    'Очаквано време за изгаряне: ' +
    expectedHours.toFixed(1) +
    ' часа\n' +
    'Превишение: ' +
    overBy +
    ' часа\n\n' +
    'Таблица: ' +
    SpreadsheetApp.getActiveSpreadsheet().getUrl();
  MailApp.sendEmail({ to: recipient, subject: 'Зареди пелети!', body: body });
}

const SEASON_LOG_TAB = 'PelletLog';
const SEASONS_TAB = 'Seasons';

/**
 * Installable "On edit" trigger.
 * Apps Script > Triggers > Add Trigger:
 *   function:     syncEditedSeasonRow
 *   event source: From spreadsheet
 *   event type:   On edit
 */
function syncEditedSeasonRow(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const season = sheet.getName();

  // Ignore writes to PelletLog (prevents any reaction to our own writes)
  // and edits outside season tabs like 26-27.
  if (season === SEASON_LOG_TAB) return;
  if (!/^\d{2}-\d{2}$/.test(season)) return;

  const firstRow = Math.max(e.range.getRow(), 4); // data starts at row 4
  const lastRow = e.range.getLastRow();
  if (lastRow < firstRow) return;

  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) return;

  try {
    const ss = e.source || SpreadsheetApp.getActiveSpreadsheet();

    // Check whether the edit intersects columns C or D on a layout whose date
    // column is C (23-24 and newer). Older layouts use column D for dates.
    const firstColumn = e.range.getColumn();
    const lastColumn = e.range.getLastColumn();
    const schema = getSeasonSchema_(season);
    const editsRefillData =
      schema.date === 2 && firstColumn <= 4 && lastColumn >= 3;

    if (editsRefillData) {
      updateHistoricalStatsForEdit_(ss, sheet, firstRow, lastRow);
    }

    const logSheet = ss.getSheetByName(SEASON_LOG_TAB);
    if (!logSheet) return;

    const headers = logSheet
      .getRange(1, 1, 1, logSheet.getLastColumn())
      .getValues()[0]
      .map((h) => String(h || '').trim());
    const col = headerIndex_(headers);
    const lastLogRow = logSheet.getLastRow();
    const logValues =
      lastLogRow > 1
        ? logSheet.getRange(2, 1, lastLogRow - 1, headers.length).getValues()
        : [];

    const seasonConfig = readSeasonConfig_(ss, season);
    const records = readSeasonRecords_(sheet);
    const byRow = new Map(records.map((record) => [record.rowNumber, record]));
    const tz = ss.getSpreadsheetTimeZone();

    for (let rowNumber = firstRow; rowNumber <= lastRow; rowNumber++) {
      const record = byRow.get(rowNumber);
      if (!record) continue;

      record.season = season;
      record.recordId = season + '-r' + rowNumber;
      record.pricePerBag = seasonConfig.pricePerBag;
      record.currency = seasonConfig.currency;

      const existing = findExistingLogRow_(logValues, col, record, season, tz);

      if (existing) {
        // Update only the mapped columns; keep unknown/extra columns intact.
        const values = existing.values.slice();
        headers.forEach((header, i) => {
          const value = logValueForHeader_(header, record);
          if (value !== undefined) values[i] = value;
        });
        logSheet
          .getRange(existing.rowNumber, 1, 1, headers.length)
          .setValues([values]);
        existing.values.splice(0, existing.values.length, ...values);
      } else {
        const values = headers.map((header) => {
          const value = logValueForHeader_(header, record);
          return value === undefined ? '' : value;
        });
        logSheet.appendRow(values);
        logValues.push(values);
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function headerIndex_(headers) {
  const col = {};
  headers.forEach((header, i) => {
    const key = String(header || '')
      .trim()
      .toLowerCase();
    if (key) col[key] = i;
  });
  return col;
}

function readSeasonConfig_(ss, season) {
  const fallback = { currency: 'EUR', pricePerBag: null };
  const sheet = ss.getSheetByName(SEASONS_TAB);
  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 1) {
    return fallback;
  }

  const values = sheet
    .getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn())
    .getValues();
  const col = headerIndex_(values[0]);
  const seasonCol = col.season !== undefined ? col.season : 0;

  for (let r = 1; r < values.length; r++) {
    if (String(values[r][seasonCol] || '').trim() !== season) continue;
    const currency =
      col.currency !== undefined
        ? String(values[r][col.currency] || '')
            .trim()
            .toUpperCase()
        : '';
    const price =
      col.priceperbag !== undefined
        ? toNumber_(values[r][col.priceperbag])
        : null;
    return {
      currency: currency || fallback.currency,
      pricePerBag: price,
    };
  }
  return fallback;
}

/** Maps a PelletLog header to the normalized record value, or undefined if unknown. */
function logValueForHeader_(header, record) {
  switch (
    String(header || '')
      .trim()
      .toLowerCase()
  ) {
    case 'timestamp':
      return new Date(record.timestamp);
    case 'season':
      return record.season;
    case 'bags':
      return record.bags;
    case 'kg':
      return record.kg;
    case 'hours':
      return record.hours;
    case 'priceperbag':
      return record.pricePerBag;
    case 'currency':
      return record.currency;
    case 'webmin':
      return record.webMin;
    case 'webmax':
      return record.webMax;
    case 'webavg':
      return record.webAvg;
    case 'espmin':
      return record.espMin;
    case 'espmax':
      return record.espMax;
    case 'espavg':
      return record.espAvg;
    case 'floor1max':
      return record.f1Max;
    case 'floor2max':
      return record.f2Max;
    case 'watermax':
      return record.waterMax;
    case 'weather':
      return record.weather;
    case 'feed':
      return record.feed;
    case 'pause':
      return record.pause;
    case 'fan':
      return record.fan;
    case 'targettemp':
      return record.targetTemp;
    case 'correction':
      return record.correction;
    case 'waterpump':
      return record.waterPump;
    case 'stockbags':
      return record.stockBags;
    case 'note':
      return record.info;
    case 'recordid':
      return record.recordId;
    default:
      return undefined; // unknown/extra columns preserved on update, blank on append
  }
}

function findExistingLogRow_(logValues, col, record, season, tz) {
  // 1) Exact recordId match (fast path).
  const recordIdCol = col.recordid;
  if (recordIdCol !== undefined) {
    const id = String(record.recordId || '').trim();
    for (let i = 0; i < logValues.length; i++) {
      if (String(logValues[i][recordIdCol] || '').trim() === id) {
        return { rowNumber: i + 2, values: logValues[i] };
      }
    }
  }

  // 2) Fallback for migrated rows whose recordId differs: match season +
  //    date + bags/kg/hours so we update instead of duplicating.
  const dateStr = Utilities.formatDate(
    new Date(record.timestamp),
    tz,
    'yyyy-MM-dd',
  );
  for (let i = 0; i < logValues.length; i++) {
    const row = logValues[i];
    if (
      col.season !== undefined &&
      String(row[col.season] || '').trim() !== season
    ) {
      continue;
    }
    if (col.timestamp !== undefined) {
      const ts = parseSheetDate_(row[col.timestamp]);
      const rowDate = ts ? Utilities.formatDate(ts, tz, 'yyyy-MM-dd') : '';
      if (rowDate !== dateStr) continue;
    }
    if (col.bags !== undefined && toNumber_(row[col.bags]) !== record.bags)
      continue;
    if (col.kg !== undefined && toNumber_(row[col.kg]) !== record.kg) continue;
    if (col.hours !== undefined && toNumber_(row[col.hours]) !== record.hours)
      continue;
    return { rowNumber: i + 2, values: row };
  }

  return null;
}

/**
 * Recomputes columns K:T for the edited refill rows from the `temp` and
 * `temps` tabs. Reads the sheets once for the whole edited range.
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss Spreadsheet.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet Season sheet.
 * @param {number} firstRow First edited row.
 * @param {number} lastRow Last edited row.
 */
function updateHistoricalStatsForEdit_(ss, sheet, firstRow, lastRow) {
  const tempSheet = ss.getSheetByName('temp');
  const tempsSheet = ss.getSheetByName('temps');
  if (!tempSheet || !tempsSheet) return;

  const readData = (sourceSheet, columns) => {
    const lastRow = sourceSheet.getLastRow();
    if (lastRow < 1) return [];
    return sourceSheet.getRange(1, 1, lastRow, columns).getValues();
  };

  const tempData = readData(tempSheet, 4);
  const tempsData = readData(tempsSheet, 6);

  // Read the previous row's date and every edited row's date in one call.
  const dateStartRow = Math.max(firstRow - 1, 1);
  const dates = sheet
    .getRange(dateStartRow, 3, lastRow - dateStartRow + 1, 1)
    .getValues();

  const output = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const startDate = parseSheetDate_(dates[row - 1 - dateStartRow][0]);
    const endDate = parseSheetDate_(dates[row - dateStartRow][0]);
    output.push(
      calculateHistoricalStats_(startDate, endDate, tempData, tempsData),
    );
  }

  sheet.getRange(firstRow, 11, output.length, 10).setValues(output);
}

/**
 * Calculates historical statistics for one refill interval.
 *
 * Output columns:
 * K: Minimum outdoor temperature (temp!C)
 * L: Maximum outdoor temperature (temp!C)
 * M: Average outdoor temperature (temp!C)
 * N: Most frequent weather condition (temp!D)
 * O: Minimum temperature (temps!E)
 * P: Maximum temperature (temps!E)
 * Q: Average temperature (temps!E)
 * R: Maximum temperature (temps!F)
 * S: Average temperature (temps!C)
 * T: Average temperature (temps!D)
 *
 * @param {Date|null} startDate Previous refill date (row above).
 * @param {Date|null} endDate Current refill date.
 * @param {Array<Array<*>>} tempData Data from temp!A:D.
 * @param {Array<Array<*>>} tempsData Data from temps!A:F.
 * @return {Array<*>} Values for columns K:T.
 */
function calculateHistoricalStats_(startDate, endDate, tempData, tempsData) {
  const emptyResult = ['', '', '', '', '', '', '', '', '', ''];

  if (!startDate || !endDate || endDate < startDate) {
    return emptyResult;
  }

  // Match the sheet formulas exactly: >= previous date and <= current date.
  const startTime = startDate.getTime();
  const endTime = endDate.getTime();

  const isInRange = (value) => {
    const date = parseSheetDate_(value);
    if (!date) return false;

    const timestamp = date.getTime();
    return timestamp >= startTime && timestamp <= endTime;
  };

  const getNumbers = (data, dateColumn, valueColumn) =>
    data
      .filter((item) => isInRange(item[dateColumn]))
      .map((item) => toNumber_(item[valueColumn]))
      .filter((value) => value !== null);

  const min = (values) =>
    values.length ? values.reduce((a, b) => Math.min(a, b)) : '';

  const max = (values) =>
    values.length ? values.reduce((a, b) => Math.max(a, b)) : '';

  const round1 = (value) =>
    typeof value === 'number' ? Math.round(value * 10) / 10 : '';

  const average = (values) =>
    values.length
      ? round1(values.reduce((sum, value) => sum + value, 0) / values.length)
      : '';

  // temp!C — outdoor temperature.
  const outdoorTemperatures = getNumbers(tempData, 0, 2);

  // temp!D — weather condition.
  const weatherCounts = new Map();

  tempData.forEach((item) => {
    if (!isInRange(item[0])) return;

    const condition = safeString_(item[3]);
    if (!condition) return;

    weatherCounts.set(condition, (weatherCounts.get(condition) || 0) + 1);
  });

  // Select the first most frequent condition.
  const mostCommonWeather = weatherCounts.size
    ? [...weatherCounts.entries()].reduce((best, current) =>
        current[1] > best[1] ? current : best,
      )[0]
    : '';

  // temps!E — temperature statistics.
  const temperatureE = getNumbers(tempsData, 0, 4);

  // temps!F — maximum temperature.
  const temperatureF = getNumbers(tempsData, 0, 5);

  // temps!C and temps!D — average temperatures.
  const temperatureC = getNumbers(tempsData, 0, 2);
  const temperatureD = getNumbers(tempsData, 0, 3);

  return [
    min(outdoorTemperatures), // K
    max(outdoorTemperatures), // L
    average(outdoorTemperatures), // M
    mostCommonWeather, // N
    min(temperatureE), // O
    max(temperatureE), // P
    average(temperatureE), // Q
    round1(max(temperatureF)), // R
    average(temperatureC), // S
    average(temperatureD), // T
  ];
}
