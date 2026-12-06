# Visit tracking

`VisitTrackerService.track(page)` records one row per page view. It is
fire-and-forget: IP, geolocation and Client Hints failures never block the page.

The payload is a flat JSON object `POST`ed as `text/plain` to the Apps Script
web app in `IP_URL` (text/plain avoids a CORS preflight that Apps Script cannot
answer).

## Payload

| Key              | Source                                | Notes                                               |
| ---------------- | ------------------------------------- | --------------------------------------------------- |
| `ip`             | `api.ipify.org`                       | Existing field                                      |
| `os`             | UA / Client Hints                     | `Windows`, `macOS`, `iOS`, `iPadOS`, `Android`, ... |
| `osVersion`      | Client Hints, else UA                 | `11`, `14.5`, `17.4.1`, ...                         |
| `browser`        | UA                                    | `Chrome`, `Safari`, `Edge`, `Firefox`, `Opera`, ... |
| `browserVersion` | UA                                    | `120.0.6099.119`, ...                               |
| `device`         | Client Hints `model`, else Android UA | e.g. `Pixel 8`; empty for Safari/Firefox            |
| `deviceType`     | UA + `mobile` hint                    | `mobile`, `tablet`, `desktop`                       |
| `city`           | `ipapi.co`                            | Existing field                                      |
| `region`         | `ipapi.co`                            | New                                                 |
| `country`        | `ipapi.co`                            | Existing field                                      |
| `countryCode`    | `ipapi.co` `country_code`             | New, ISO 3166-1 alpha-2                             |
| `timezone`       | `ipapi.co`                            | New, IANA name                                      |
| `org`            | `ipapi.co`                            | Existing field                                      |
| `asn`            | `ipapi.co`                            | New, e.g. `AS15169 Google LLC`                      |
| `lang`           | `navigator.language`                  | New                                                 |
| `page`           | caller                                | Existing field, `dashboard` / `cv-green`            |
| `ref`            | `document.referrer`, first of session | New, external host or `direct`                      |
| `utm`            | `utm_source/medium/campaign`          | New, `source/medium/campaign`, kept for the session |
| `visit`          | `localStorage` counter                | New, 1 on the first tracked page view               |

Geolocation is cached in `sessionStorage` for 30 minutes, so navigating between
pages does not hit `ipapi.co` twice.

## Backend changes

Visits are written through the Apps Script web app (`IP_URL`), and since `getAll`
targets the same URL, the visitors page reads them back from it too:
`GET ?action=getVisitors&filter=&ip=&page=&size=`.

### 1. Sheet columns

The sheet is `ip`, with the timestamp in column A and the tracker fields
appended after `page`:

| A        | B   | C   | D       | E    | F       | G   | H    | I      | J          | K         | L              | M      | N           | O        | P   | Q    | R   | S   | T     |
| -------- | --- | --- | ------- | ---- | ------- | --- | ---- | ------ | ---------- | --------- | -------------- | ------ | ----------- | -------- | --- | ---- | --- | --- | ----- |
| dateTime | ip  | os  | browser | city | country | org | page | device | deviceType | osVersion | browserVersion | region | countryCode | timezone | asn | lang | ref | utm | visit |

### 2. `doPost`

```js
function doPost(e) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('ip');

  if (!sheet) {
    throw new Error('Sheet "ip" was not found.');
  }

  const data = JSON.parse(e.postData.contents);

  sheet.appendRow([
    new Date(),
    data.ip || 'hidden',
    data.os || '',
    data.browser || '',
    data.city || '',
    data.country || '',
    data.org || '',
    data.page || '',
    // Added by the visit tracker.
    data.device || '',
    data.deviceType || '',
    data.osVersion || '',
    data.browserVersion || '',
    data.region || '',
    data.countryCode || '',
    data.timezone || '',
    data.asn || '',
    data.lang || '',
    data.ref || '',
    data.utm || '',
    data.visit || '',
  ]);

  if (data.country !== 'BG') {
    sendEmail(data);
  }

  return ContentService.createTextOutput('OK');
}
```

### 3. `doGet`

```js
function doGet(e) {
  const params = e.parameter || {};
  const action = String(params.action || e.pathInfo || 'getVisitors')
    .replace(/^\/+/, '')
    .toLowerCase();

  if (action === 'getvisitors') {
    return jsonResponse(getVisitors(params));
  }

  return jsonResponse({ error: 'Unknown action: ' + action });
}

/**
 * Query parameters:
 *   filter  "true" excludes rows whose IP equals `ip`
 *   ip      IP of the requesting device
 *   page    0-based page index
 *   size    rows per page
 */
function getVisitors(params) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('ip');

  if (!sheet) {
    throw new Error('Sheet "ip" was not found.');
  }

  const values = sheet.getDataRange().getValues();
  const rows =
    values.length && isHeaderRow(values[0]) ? values.slice(1) : values;

  const excludedIp =
    String(params.filter) === 'true' ? String(params.ip || '') : '';
  const size = Math.min(500, Math.max(1, Number(params.size) || 20));
  const page = Math.max(0, Number(params.page) || 0);

  return rows
    .filter((row) => row[0])
    .filter((row) => !excludedIp || String(row[1]) !== excludedIp)
    .sort((a, b) => new Date(b[0]) - new Date(a[0]))
    .slice(page * size, page * size + size)
    .map(toVisitor);
}

function toVisitor(row) {
  return {
    dateTime: formatVisitDate(row[0]),
    ip: row[1] || '',
    os: row[2] || '',
    browser: row[3] || '',
    city: row[4] || '',
    country: row[5] || '',
    org: row[6] || '',
    page: row[7] || '',
    device: row[8] || '',
    deviceType: row[9] || '',
    osVersion: row[10] || '',
    browserVersion: row[11] || '',
    region: row[12] || '',
    countryCode: row[13] || '',
    timezone: row[14] || '',
    asn: row[15] || '',
    lang: row[16] || '',
    ref: row[17] || '',
    utm: row[18] || '',
    visit: row[19] ? Number(row[19]) : null,
  };
}

function isHeaderRow(row) {
  return (
    String(row[0]).toLowerCase().indexOf('date') !== -1 ||
    String(row[1]).toLowerCase() === 'ip'
  );
}

function formatVisitDate(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(
      value,
      SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
      'yyyy-MM-dd HH:mm:ss',
    );
  }
  return value || '';
}

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
```

Rows written before this change simply return empty strings for the new keys,
and the visitors table renders `—` for a missing device or source. `getStat`
still reads from `environment.backendUrl`; only visitors moved to the script.

## Privacy

This is a public CV site logging IP addresses, which is already personal data
under the GDPR. The new fields deliberately stay coarse: `deviceType` instead
of screen resolution/DPI/fonts, a first-party visit counter instead of a
persistent identifier, and no canvas or hardware fingerprinting. Update the
privacy notice to mention device, referrer and campaign attribution, and check
`ipapi.co`'s terms for storing derived location data.
