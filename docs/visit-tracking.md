# Visit tracking

`VisitTrackerService.track(page)` records one row per page view. It is
fire-and-forget: IP, geolocation and Client Hints failures never block the page.

The payload is a flat JSON object `POST`ed as `text/plain` to the Apps Script
web app in `IP_URL` (text/plain avoids a CORS preflight that Apps Script cannot
answer). The visitors page reads the same data back with
`GET ?action=getVisitors`.

## Payload

| Group               | Keys                                                                                                                                                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network / location  | `ip`, `city`, `region`, `country`, `countryCode`, `timezone`, `org`, `asn`, `postal`, `latitude`, `longitude`, `continentCode`, `callingCode`, `currency`, `locationLanguages`                                                                                                                                 |
| Device / browser    | `device`, `deviceType`, `architecture`, `bitness`, `formFactor`, `os`, `osVersion`, `browser`, `browserVersion`, `browserFullVersion`                                                                                                                                                                          |
| Browser environment | `languages`, `lang`, `userAgent`, `screen`, `viewport`, `pixelRatio`, `colorDepth`, `orientation`, `cores`, `memory`, `touchPoints`, `connection`, `downlink`, `colorScheme`, `reducedMotion`, `contrast`, `hdr`, `cookieEnabled`, `doNotTrack`, `pdfViewer`, `webglVendor`, `webglRenderer`, `timezoneOffset` |
| Attribution / page  | `page`, `ref`, `utm`, `visit`                                                                                                                                                                                                                                                                                  |

Geolocation is cached in `sessionStorage` for 30 minutes, so navigating between
pages does not hit `ipapi.co` twice. `ref` and `utm` keep the landing source for
the whole session, and `visit` is a first-party `localStorage` counter.

## Sheet columns (row 1 of the `ip` sheet)

Existing columns A–T keep their order so old rows stay aligned; the new fields
are appended in U–BA.

```text
dateTime	ip	os	browser	city	country	org	page	device	deviceType	osVersion	browserVersion	region	countryCode	timezone	asn	lang	ref	utm	visit	postal	latitude	longitude	continentCode	callingCode	currency	locationLanguages	architecture	bitness	browserFullVersion	formFactor	languages	userAgent	screen	viewport	pixelRatio	colorDepth	orientation	cores	memory	touchPoints	connection	downlink	colorScheme	reducedMotion	contrast	hdr	cookieEnabled	doNotTrack	pdfViewer	webglVendor	webglRenderer	timezoneOffset
```

## `doPost`

Header-driven: the script writes each payload value into the column whose header
matches its key, so the sheet order is whatever row 1 says.

```js
// Fallback order for sheets without a header row.
const VISITOR_COLUMNS = [
  'dateTime',
  'ip',
  'os',
  'browser',
  'city',
  'country',
  'org',
  'page',
  'device',
  'deviceType',
  'osVersion',
  'browserVersion',
  'region',
  'countryCode',
  'timezone',
  'asn',
  'lang',
  'ref',
  'utm',
  'visit',
  'postal',
  'latitude',
  'longitude',
  'continentCode',
  'callingCode',
  'currency',
  'locationLanguages',
  'architecture',
  'bitness',
  'browserFullVersion',
  'formFactor',
  'languages',
  'userAgent',
  'screen',
  'viewport',
  'pixelRatio',
  'colorDepth',
  'orientation',
  'cores',
  'memory',
  'touchPoints',
  'connection',
  'downlink',
  'colorScheme',
  'reducedMotion',
  'contrast',
  'hdr',
  'cookieEnabled',
  'doNotTrack',
  'pdfViewer',
  'webglVendor',
  'webglRenderer',
  'timezoneOffset',
];

function doPost(e) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('ip');

  if (!sheet) {
    throw new Error('Sheet "ip" was not found.');
  }

  const data = JSON.parse(e.postData.contents);
  const headers = readHeaders(sheet);

  sheet.appendRow(
    headers.map((header) =>
      header === 'dateTime' ? new Date() : cell(data[header]),
    ),
  );

  if (data.country !== 'BG') {
    sendEmail(data);
  }

  return ContentService.createTextOutput('OK');
}
```

## `doGet`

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
  const hasHeader = values.length > 0 && isHeaderRow(values[0]);
  const headers = hasHeader
    ? values[0].map(cleanHeader)
    : VISITOR_COLUMNS.slice();
  const rows = hasHeader ? values.slice(1) : values;

  const ipIndex = headers.indexOf('ip') === -1 ? 1 : headers.indexOf('ip');
  const dateIndex =
    headers.indexOf('dateTime') === -1 ? 0 : headers.indexOf('dateTime');

  const excludedIp =
    String(params.filter) === 'true' ? String(params.ip || '') : '';
  const size = Math.min(500, Math.max(1, Number(params.size) || 20));
  const page = Math.max(0, Number(params.page) || 0);

  return rows
    .filter((row) => row[dateIndex])
    .filter((row) => !excludedIp || String(row[ipIndex]) !== excludedIp)
    .sort((a, b) => new Date(b[dateIndex]) - new Date(a[dateIndex]))
    .slice(page * size, page * size + size)
    .map((row) => toVisitor(headers, row));
}

function toVisitor(headers, row) {
  const visitor = {};

  headers.forEach((header, index) => {
    if (!header) return;
    visitor[header] = typedCell(header, row[index]);
  });

  return visitor;
}

function typedCell(header, value) {
  if (value === undefined || value === null || value === '') return '';
  if (header === 'dateTime') return formatVisitDate(value);

  if (header === 'visit' || header === 'latitude' || header === 'longitude') {
    const number = Number(value);
    return isNaN(number) ? '' : number;
  }

  return value;
}

function readHeaders(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (!lastColumn) return VISITOR_COLUMNS;

  const firstRow = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  const headers = firstRow.map(cleanHeader);

  return isHeaderRow(firstRow) && headers.every(Boolean)
    ? headers
    : VISITOR_COLUMNS;
}

function isHeaderRow(row) {
  if (!row) return false;

  return (
    String(row[0]).toLowerCase().indexOf('date') !== -1 ||
    String(row[1]).toLowerCase() === 'ip'
  );
}

function cleanHeader(value) {
  return String(value || '').trim();
}

function cell(value) {
  return value === undefined || value === null ? '' : value;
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

Rows written before a column was added simply return empty strings for that
key, and the visitors table renders `—` for a missing device or source.
`getStat` still reads from `environment.backendUrl`; only visitors moved to the
script.

## Privacy

This is a public CV site logging IP addresses, which is already personal data
under the GDPR. `deviceType`, `screen`, `pixelRatio`, `webglVendor` and
`webglRenderer` together form a fairly strong fingerprint, so keep that in mind
when deciding how long rows are retained and what the privacy notice says.
