# Backend v3 — Sheet schema & API redesign

Status: implemented in `.backend/pellets-v3.js`, `.backend/migrate-v3.js` and `.backend/climate-v3.js` (frontend migration still pending).
Scope: `pellets.js` (season data + overview + reminders), `temperatures.js` (climate data), and the Angular data layer that consumes them.

---

## 1. TL;DR recommendation

1. **Stop hardcoding per-season column indexes.** Use one **`PelletLog`** sheet with a canonical header row and an explicit `season` column. A new season becomes "more rows" with zero code changes.
2. **Move configuration out of magic cells** (`G1` price, `B1` passed time, `firstDataRow = 4`) into two small tabs: `Seasons` (per-season config) and `Settings` (app-wide config).
3. **Use one resource-oriented GET contract** on both deployments: `?format=json&resource=manifest|season|season-set|overview|climate&...`, with a stable `{ ok, apiVersion, data, error }` envelope.
4. **Collapse multi-request flows into one.** The compare tab currently fires `1 (Overview) + N (one per season)` requests, and each overview read reads the whole workbook twice. Replace with a single `resource=season-set` request computed from one in-memory read.
5. **Add CacheService caching with a `DATA_VERSION` invalidation key**, bumped by an installable `onEdit`/`onChange` trigger and by the ingestion `doPost`. This removes almost all Sheets API cost for warm requests.
6. **Derive, don't store** `kgPerHour`, `kgPerDay`, `bagsPerDay`, `costPerDay`, `stockKg`, `dateLabel`. Store raw facts only; compute once on the server on read (the client already has fallbacks).
7. **Migration is mechanical**: the existing `getSeasonSchema_()` maps are the Rosetta stone. A one-off script copies every season tab into `PelletLog`; validate counts/totals before deleting the old tabs.

**Decided layout:** a single **`PelletLog`** tab with a `season` column, plus `Seasons` and `Settings`. Manifest, season, overview and compare all come from one sheet read and one cache entry.

The API contract is independent of the layout. Per-season canonical tabs remain a documented alternative (§3.6) if manual-entry ergonomics change later.

---

## 2. Current state analysis

### 2.1 Workbook tabs

| Tab                         | Purpose                                                                                                      | Written by                              | Read by                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- | ----------------------------------------- |
| `19-20` … `26-27` (`YY-YY`) | One row per refill/burn interval for that heating season; rows 1–3 are a title/config block; data from row 4 | manually                                | `pellets.js`                              |
| `Overview`                  | **Virtual** — not a real tab; computed in `getSeasonOverview_()`                                             | —                                       | `pellets.js`                              |
| `esp`                       | Legacy raw log `[timestamp, temp, pre]`                                                                      | `doPost`/`logData`                      | whitelisted as raw, not used by dashboard |
| `temp`                      | Weather samples (10 columns)                                                                                 | `saveTemperatureWithTime`               | `avg` summaries                           |
| `avg`                       | Daily aggregate: copies row 2 `S:AB` into the next row, then adds sunrise/sunset/duration/weather summary    | `saveMinAndMaxTemperature`              | used by reminder/summary helpers          |
| `temps`                     | Whitelisted raw tab (legacy)                                                                                 | —                                       | raw endpoint                              |
| Climate workbook `Sheet1`   | `[timestamp, floor0, floor1, floor2, out, hot, cold, pressure, humidity]`, last 7 days                       | separate ESP32 post (`temperatures.js`) | `temperatures.js` `buildData()`           |

`pellets.js` and `temperatures.js` are two _separate_ Apps Script projects bound to (likely) two different spreadsheets, exposed as two `/exec` URLs in `src/environments/environment.ts`.

### 2.2 Season layout drift (the core problem)

`getSeasonSchema_()` encodes **five different layouts plus a default**:

| Season(s)         | Date | Bags | kg  | Hours | Outdoor                                                           | Notes                                      |
| ----------------- | ---- | ---- | --- | ----- | ----------------------------------------------------------------- | ------------------------------------------ |
| `19-20`…`22-23`   | 3    | 4    | 5   | 8     | — (only `costPerDay` at 6, `kgPerHour` at 7)                      | oldest, BGN, no weather                    |
| `23-24`           | 2    | 3    | 4   | 8     | —                                                                 | adds `bagsPerDay`, `kgPerDay`, `stockBags` |
| `24-25`           | 2    | 3    | 4   | 5     | `webMin/Max/Avg` 10–12                                            | adds weather + settings                    |
| `25-26`           | 2    | 3    | 4   | 5     | `web*` 10–12, `esp*` 14–16                                        | adds ESP temps                             |
| `26-27` (default) | 2    | 3    | 4   | 5     | `web*` 10–12, `esp*` 14–16, `waterMax` 17, `f1Max` 18, `f2Max` 19 | EUR                                        |

Consequences:

- Inserting/moving one column silently corrupts every metric for that season.
- The `default` branch silently accepts **any future/unknown** season name as the 26-27 layout.
- `currency: 'EUR'` is hardcoded for 26-27 (and `BGN` for 25-26), but the 25-26 season actually crosses the BGN→EUR change. A season-level currency cannot represent a per-row change.
- Reading requires `firstDataRow = 4`; the config block is positional, not data.

### 2.3 GET surface today

`pellets.js`:

| Request                       | Response                                                          | Cost                                                                                     |
| ----------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `?format=json`                | `getDashboardSheets()` → `[{name, recordCount, latestTimestamp}]` | **Reads every season tab in full**                                                       |
| `?format=json&sheet=26-27`    | `{season, currency, pricePerBag, records[], kpis, error}`         | reads one tab + one cell (`G1`)                                                          |
| `?format=json&sheet=Overview` | `{isOverview, monthNames, seasons[], error}`                      | `getSeasonOverview_()` → `getDashboardSheets()` (all tabs) **then reads all tabs again** |
| anything else                 | `{error}` with HTTP 200                                           | —                                                                                        |

`temperatures.js`:
| `?format=json` | `{rows: [[isoTime, floor0…humidity], …]}` — last 72 h anchored at the newest reading | one sheet read, cached 120 s in chunks |
| no `format` | legacy HTML dashboard | — |

The `sheet=climate` value sent by the frontend is ignored by the climate backend.

### 2.4 What the frontend actually uses

Consumed by charts/analytics/KPIs: `timestamp`, `bags`, `kg`, `hours`, `kgPerDay`, `costPerDay`, `espAvg`, `webAvg`, `f1Max`, `f2Max`, `feed`, `pause`, `fan`, `targetTemp`, `correction`, `cleaner`, `stockBags`, `stockKg`, `info`, `weather`, `waterMax`, `webMin`/`webMax` only indirectly (not read at all), `dateLabel`, `rowNumber`, `date`.

Not consumed anywhere: `webMin`, `webMax` (0 references), `espMin`, `espMax` (only defined/mapped).

### 2.5 Problems, in priority order

1. **Read amplification.** `getDashboardSheets()` reads every season fully; `getSeasonOverview_()` calls it and then reads every season _again_. Overview = ~2× full workbook.
2. **N parallel requests from the client.** `loadNormalizedComparison()` uses `forkJoin` over every season; compare tab = `N + 1` HTTP requests. Each request is a fresh Apps Script execution with its own cold start + full tab read.
3. **No server cache for pellets.** Every reload pays the Sheets API. Climate has a cache; pellets has none.
4. **Dead/ignored season list.** The client ignores `?format=json` and derives the list locally from `startYear = 2019` (`getSheets()`), so empty/missing tabs show up and real server ordering is unused.
5. **Magic cells and hardcoding.** `pricePerBag` is `G1`; reminder time is `B1`; `sendReminder()` hardcodes the tab `'26-27'` and row/column offsets, so it breaks every new season.
6. **Duplicated derivation.** `kgPerHour`/`kgPerDay`/`bagsPerDay`/`costPerDay` are read from the sheet when present and recomputed otherwise; Angular's `analytics.ts` recomputes again. Three sources of truth.
7. **Date-only timestamps.** `readSeasonRecords_` formats dates to `yyyy-MM-dd` (midnight) and drops the time of day, while the reminder and "refill in X h" logic need the real time.
8. **Ingestion quirks.** `saveTemperatureWithTime()` calls `getWeather()` three times per run (once directly, twice via `getCurrentTemperature`). `saveMinAndMaxTemperature()` copies a fixed `S2:AB` row into the next row — fragile and impossible to reason about. The invalid-key path in `temperatures.js` logs but does not reject. A real API key is committed in `temperatures.js`.
9. **Protocol issues.** Errors return HTTP 200 with `{error}` and no code; there is no API version; the `sheet` param is overloaded (season name vs `Overview`); climate ignores the requested window and always returns 72 h.
10. **Dead code.** `latestNonEmptyRow_`, `testPing`, `createDescriptionSummaryWithPercentage` (verify) are unused; `recordCost_` guards `schema.costPerDay === undefined`, but the schema key always exists, so the guard never fires.
11. **Numeric parsing.** `toNumber_` does `String(value).replace(',', '.')` (first comma only); values like `1,234.5` fail.

---

## 3. Proposed workbook schema (decided: single `PelletLog` tab)

### 3.1 Design rules

- **Header row is row 1**, data starts at row 2. No title/config block.
- **All seasons live in one `PelletLog` tab**; the `season` column is the filter key and must match a `Seasons` row.
- **Headers are the contract.** The backend reads row 1, builds a name→index map, and ignores unknown columns. Reordering columns is safe.
- **Raw facts only.** Derived values are computed on read and never trusted from the sheet.
- **Per-row `pricePerBag` and `currency`**, with `Seasons` providing defaults. This makes the BGN→EUR transition representable.
- **No formulas are required** for the API to work. Optional "nice to look at" formula columns live to the right of the data block and are ignored.

### 3.2 `Seasons` tab (per-season config + manifest cache)

| Col | Header           | Type     | Notes                                                             |
| --- | ---------------- | -------- | ----------------------------------------------------------------- |
| A   | `season`         | text     | `26-27`, canonical id (must match every `PelletLog.season` value) |
| B   | `label`          | text     | optional display name                                             |
| C   | `currency`       | text     | default currency for rows (`EUR`)                                 |
| D   | `pricePerBag`    | number   | default price when a row leaves it blank                          |
| E   | `bagWeightKg`    | number   | default 15                                                        |
| F   | `archived`       | boolean  | hide from the season picker                                       |
| G   | `recordCount`    | number   | maintained by backend/trigger (optional)                          |
| H   | `firstTimestamp` | datetime | maintained (optional)                                             |
| I   | `lastTimestamp`  | datetime | maintained (optional); used to select the current season          |

This tab alone answers the manifest request in O(1) — no need to scan the data tab.

### 3.3 `PelletLog` tab — canonical columns

One row per refill/burn interval, all seasons appended chronologically. Minimum required headers: `timestamp`, `season`, `bags`, `hours`. Everything else is optional but recommended.

| Col | Header        | Type        | API field              | Notes                                         |
| --- | ------------- | ----------- | ---------------------- | --------------------------------------------- |
| A   | `timestamp`   | datetime    | `timestamp` (epoch ms) | interval start, **with time** (not date-only) |
| B   | `season`      | text        | `season`               | `26-27`; must match a `Seasons` row           |
| C   | `bags`        | number      | `bags`                 | bags loaded for this interval                 |
| D   | `kg`          | number      | `kg`                   | blank ⇒ `bags × bagWeightKg`                  |
| E   | `hours`       | number      | `hours`                | hours since previous entry                    |
| F   | `pricePerBag` | number      | `pricePerBag`          | blank ⇒ `Seasons` default                     |
| G   | `currency`    | text        | `currency`             | blank ⇒ `Seasons` default                     |
| H   | `webMin`      | number      | `webMin`               | kept for completeness                         |
| I   | `webMax`      | number      | `webMax`               | kept for completeness                         |
| J   | `webAvg`      | number      | `webAvg`               | outdoor (weather API)                         |
| K   | `espMin`      | number      | `espMin`               | outdoor (sensor)                              |
| L   | `espMax`      | number      | `espMax`               | outdoor (sensor)                              |
| M   | `espAvg`      | number      | `espAvg`               | outdoor (sensor)                              |
| N   | `floor1Max`   | number      | `f1Max`                | rename from `f1Max`                           |
| O   | `floor2Max`   | number      | `f2Max`                | rename from `f2Max`                           |
| P   | `floor0Max`   | number      | `f0Max`                | optional; new                                 |
| Q   | `waterMax`    | number      | `waterMax`             | hot water max                                 |
| R   | `weather`     | text        | `weather`              | summary                                       |
| S   | `feed`        | number      | `feed`                 | burner setting                                |
| T   | `pause`       | number      | `pause`                | burner setting                                |
| U   | `fan`         | number      | `fan`                  | burner setting                                |
| V   | `targetTemp`  | number      | `targetTemp`           | burner setting                                |
| W   | `correction`  | number      | `correction`           | burner setting                                |
| X   | `cleaner`     | text/number | `cleaner`              | burner setting                                |
| Y   | `stockBags`   | number      | `stockBags`            | manual inventory after refill                 |
| Z   | `note`        | text        | `info`                 | rename from `info` (API keeps `info`)         |
| AA  | `recordId`    | text        | `id`                   | optional stable uuid, for dedupe/ingestion    |

**Not stored** (computed on read): `kgPerHour`, `kgPerDay`, `bagsPerDay`, `costPerDay`, `stockKg`, `dateLabel`, `rowNumber`.
If you want them visible while editing, add them as formulas in columns `AB+` under a clearly separate header; the reader ignores them.

Ordering note: the API will still emit the legacy field names (`f1Max`, `f2Max`, `info`, `pricePerBag`, `currency`) so the current Angular models and charts keep working during the migration. Renaming in the UI is a separate, optional step.

### 3.4 `Settings` tab (app-wide)

| key                      | example        | used by              |
| ------------------------ | -------------- | -------------------- |
| `timezone`               | `Europe/Sofia` | formatting           |
| `bagWeightKg`            | `15`           | default kg, autonomy |
| `reminderEmail`          | `…`            | `sendReminder`       |
| `reminderThresholdHours` | `168`          | reminder             |
| `climateRetentionDays`   | `7`            | cleanup trigger      |
| `defaultSeason`          | `auto`         | manifest             |
| `apiVersion`             | `3`            | router               |

Key/value table (`key | value | description`), no positional reads.

### 3.5 Climate / weather tabs (separate workbook or same)

`Climate` (replaces the positional `Sheet1` in `temperatures.js`):

| A           | B        | C        | D        | E        | F     | G     | H      | I          | J          |
| ----------- | -------- | -------- | -------- | -------- | ----- | ----- | ------ | ---------- | ---------- |
| `timestamp` | `device` | `floor0` | `floor1` | `floor2` | `out` | `hot` | `cold` | `pressure` | `humidity` |

`Weather` (replaces `temp`):

| A           | B       | C           | D             | E             | F             | G         | H         | I              | J         | K        |
| ----------- | ------- | ----------- | ------------- | ------------- | ------------- | --------- | --------- | -------------- | --------- | -------- |
| `timestamp` | `tempC` | `condition` | `description` | `pressureHpa` | `humidityPct` | `windKph` | `gustKph` | `visibilityKm` | `sunrise` | `sunset` |

Optional `Daily` rollup (replaces the fragile `avg` row-copy): `date | season | outMin | outMax | outAvg | indoorAvg | waterMax | hotMax | coldMin | heatingHours | kg | bags | cost | degreeDays | weatherSummary`.
Prefer a scheduled rollup (daily trigger) or compute on read; never copy ranges across rows.

### 3.6 Alternative — one canonical tab per season

If manual entry later favors per-season tabs, use the same §3.3 layout **without** the `season` column and name each tab after the season (`26-27`). `Seasons` and `Settings` stay. The API contract is unchanged; `season` comes from the tab name, and `season-set`/`overview` read all tabs server-side inside one request. The decided `PelletLog` layout avoids that fan-out and is the default target.

---

## 4. Proposed GET API v3

### 4.1 One routing contract, one envelope

Each deployment (pellets and climate) exposes the same router contract. `doGet(e)` dispatches on `resource`. The old `sheet` parameter remains as a compatibility alias for one major version.

```
GET {base}?format=json&resource=<resource>&...params
```

Success:

```json
{
  "ok": true,
  "apiVersion": 3,
  "generatedAt": "2026-12-12T09:15:00+02:00",
  "cache": { "hit": true, "ageSeconds": 42 },
  "data": {}
}
```

Failure:

```json
{
  "ok": false,
  "apiVersion": 3,
  "error": {
    "code": "UNKNOWN_SEASON",
    "message": "Season 99-00 not found",
    "season": "99-00"
  }
}
```

Apps Script cannot set HTTP status codes via `ContentService`, so `ok` is the reliable signal. Keep returning HTTP 200.

### 4.2 Resources

| Resource     | Params                                 | Returns                                                                                                                                 | Read cost                              |
| ------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `manifest`   | —                                      | `{ seasons:[{id,label,currency,pricePerBag,recordCount,firstTimestamp,lastTimestamp,archived}], currentSeason, bagWeightKg, timezone }` | `Seasons` + `Settings` only            |
| `season`     | `season=26-27`                         | `{ season, currency, pricePerBag, bagWeightKg, records[], kpis }`                                                                       | one `PelletLog` read + filter (cached) |
| `season-set` | `seasons=24-25,25-26,26-27` (optional) | `{ columns:[...], seasons:[{id,currency,pricePerBag,rows:[[...]]}] }`                                                                   | same single read (cached)              |
| `overview`   | —                                      | `{ monthNames, seasons:[{id,currency,recordCount,totalKg,averageKgPerDay,months[]}] }`                                                  | one read (cached)                      |
| `climate`    | `hours=24`, `device=`                  | `{ columns:["t","floor0",…], rows:[[epochMs,…]], latest }`, window server-side                                                          | one tab + cache                        |
| `dashboard`  | `season=` (optional)                   | `{ manifest, season }` (optionally `climate` if merged)                                                                                 | one read                               |
| `health`     | —                                      | `{ ok:true, apiVersion:3, dataVersion, spreadsheetReachable }`                                                                          | cheap                                  |

Notes:

- `season-set` replaces the compare tab's `forkJoin`. With `PelletLog` it is one read and one cache entry; the per-season-tab alternative would be N sheet reads inside one request.
- `climate` gets `hours` and downsample server-side; stop shipping a fixed 72 h window regardless of the selected range.
- `dashboard` is an optional first-paint bundle. If pellets and climate remain separate deployments, it bundles only pellets resources; the client still makes 2 requests total.

### 4.3 Example — `season`

```json
{
  "ok": true,
  "apiVersion": 3,
  "data": {
    "season": "26-27",
    "currency": "EUR",
    "pricePerBag": 12.5,
    "bagWeightKg": 15,
    "records": [
      {
        "rowNumber": 2,
        "timestamp": 1765500000000,
        "date": "2026-12-12",
        "dateLabel": "12 Dec 2026",
        "bags": 3,
        "kg": 45,
        "hours": 24,
        "bagsPerDay": 3,
        "kgPerHour": 1.875,
        "kgPerDay": 45,
        "costPerDay": 37.5,
        "webAvg": 2.1,
        "espAvg": 2.3,
        "f1Max": 22.0,
        "f2Max": 21.5,
        "waterMax": 55,
        "weather": "Clouds",
        "feed": 4,
        "pause": 20,
        "fan": 30,
        "targetTemp": 22,
        "correction": 0,
        "cleaner": 1,
        "info": "",
        "stockBags": 12,
        "stockKg": 180
      }
    ],
    "kpis": {
      "totalKg": 45,
      "totalBags": 3,
      "totalHours": 24,
      "averageKgPerDay": 45,
      "averageBagsPerDay": 3,
      "averageCostPerDay": 37.5,
      "latestKgPerDay": 45,
      "latestCostPerDay": 37.5,
      "stockBags": 12,
      "stockKg": 180,
      "pricePerBag": 12.5,
      "currency": "EUR",
      "estimatedDaysRemaining": 4,
      "latest": {}
    }
  }
}
```

### 4.4 Example — `season-set` (compact, columnar)

```json
{
  "ok": true,
  "apiVersion": 3,
  "data": {
    "columns": [
      "t",
      "bags",
      "kg",
      "hours",
      "kgPerDay",
      "costPerDay",
      "webAvg",
      "espAvg",
      "f1Max",
      "f2Max"
    ],
    "seasons": [
      {
        "id": "25-26",
        "currency": "EUR",
        "pricePerBag": 12.0,
        "rows": [[1759000000000, 2, 30, 24, 30, 24.0, 8.1, 7.9, 22.1, 21.6]]
      },
      {
        "id": "26-27",
        "currency": "EUR",
        "pricePerBag": 12.5,
        "rows": [[1765500000000, 3, 45, 24, 45, 37.5, 2.1, 2.3, 22.0, 21.5]]
      }
    ]
  }
}
```

Columnar rows cut payload roughly 40–60 % versus objects and remove per-row key repetition.

### 4.5 Request count before / after

| Flow                           | v2 today                              | v3                                                    |
| ------------------------------ | ------------------------------------- | ----------------------------------------------------- |
| Initial dashboard (season tab) | 1 pellets + 1 climate = 2             | `dashboard` (pellets) + `climate` = 2, both cacheable |
| Switch season                  | 1                                     | 1 (cached)                                            |
| Compare tab                    | `1 (Overview) + N (forkJoin)`, e.g. 9 | 1 (`season-set`) + manifest (cached)                  |
| Refresh                        | repeats all of the above              | same + `fresh=1`                                      |
| Overview/compare cold reads    | ~2× full workbook                     | 1× full workbook                                      |

### 4.6 Caching & invalidation

- Use `CacheService.getScriptCache()` with **chunking** (the existing 90 KB-per-key helper in `temperatures.js` is reusable). Max value size is 100 KB per key.
- Key: `v3|<resource>|<sorted params>|<DATA_VERSION>`.
- `DATA_VERSION` lives in `PropertiesService.getScriptProperties()`. Bump it from:
  - an installable `onEdit` and `onChange` trigger on the spreadsheet (covers manual edits),
  - the ingestion `doPost`,
  - the migration script.
- TTLs: `manifest` 600 s, `season` 120 s, `overview` 300 s, `season-set` 180 s, `climate` 60 s.
- `fresh=1` bypasses the cache and repopulates it; use it for the UI's refresh button instead of clearing client caches only.
- If you don't want triggers, fall back to `getLastRow()` + last-row timestamp in the fingerprint as a cheap staleness check.

### 4.7 Backward compatibility

During rollout:

- `?sheet=<season>` → `resource=season`
- `?sheet=Overview` → `resource=overview`
- `?format=json` with no `sheet` → `resource=manifest`
- Climate `?format=json` → `resource=climate&hours=72`

Keep these aliases for one major version, then remove. Add `apiVersion` to every response from day one so the client can refuse an old server.

---

## 5. Migration plan

### Phase 0 — baseline & backup

- Make a copy of the spreadsheet (File → Make a copy).
- For every season, record `{recordCount, totalBags, totalKg, totalHours, firstTimestamp, lastTimestamp}` from the **v2** API. This is the acceptance baseline.

### Phase 1 — new tabs

- Create `Seasons`, `Settings`, and the `PelletLog` tab with the §3.3 headers.
- Migration script (`migrateToV3()`, run once manually):
  1. Read each old season tab using the existing `getSeasonSchema_()` map (this is why the map is worth keeping temporarily).
  2. Write all rows into `PelletLog` (with the `season` value) using header names, in one `setValues()` call per season, chronological.
  3. Write `Seasons` rows with currency/price per season; for `25-26`, set per-row currency where the price changes.
  4. Leave old tabs in place, renamed `archive-<name>`, until validation passes.

### Phase 2 — backend v3

- New file (e.g. `api.js`) with:
  - `readTable_(sheet, requiredHeaders)` — header-driven reader;
  - `readSeason_`, `readManifest_`, `readOverview_`, `readSeasonSet_`, `readClimate_`;
  - cache helpers (chunked) + `DATA_VERSION`;
  - router + envelope + legacy aliases.
- Deploy as a **new deployment version** (new URL) and test alongside v2.

### Phase 3 — frontend

- Add `ApiEnvelope<T>`, `Manifest`, `SeasonSetData`, update `PelletApiService` and `DashboardStore`.
- Replace local `getSheets()` with `manifest`; select current season by `lastTimestamp`.
- Replace `loadNormalizedComparison()` `forkJoin` with `api.seasonSet()`.
- Send the selected climate window to `climate?hours=`.
- Keep a feature flag (`API_V3`) so the app can fall back to v2 during the transition.

### Phase 4 — ingestion

- Rewrite `temperatures.js` to write header-mapped `Climate`, fetch weather **once** per run, reuse for both temp and summary, bump `DATA_VERSION`, and actually reject invalid keys.
- Replace the `avg` row-copy with a daily rollup trigger (or compute on read).

### Phase 5 — cleanup

- Delete archived tabs, `getSeasonSchema_`, dead helpers, and the old deployment once the new one is stable.
- Rotate the committed API key; move secrets to Script Properties.
- Update `README.md` and the environment URLs.

### Acceptance checks

- Per season: v3 `recordCount`, `totalBags`, `totalKg`, `totalHours` equal the Phase 0 baseline (floating-point tolerance only).
- Sorted timestamps identical; per-row currency matches the source.
- `overview` totals equal the sum of per-season totals.
- Climate: row count in the last 24 h matches raw readings; `latest` equals the newest row.
- Warm requests: `manifest`/`overview`/`season` served from cache (`cache.hit = true`); compare tab issues exactly 1 pellets request (verify in the Network tab).

---

## 6. Frontend changes (summary)

| File                                     | Change                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/models.ts`                      | Add `ApiEnvelope<T>`, `Manifest`, `SeasonSetData`; keep `SeasonRecord` field names for compatibility.                                                |
| `src/app/services/pellet-api.service.ts` | One `request<T>(resource, params)`; add `manifest()`, `seasonSet()`, `climate(hours)`; stop caching by sheet name (server caches now).               |
| `src/app/dashboard/dashboard.store.ts`   | Remove `getSheets()`; load `manifest`; select current/latest season from it; replace `forkJoin` compare with `seasonSet()`; use server `kpis` as-is. |
| `src/app/climate/climate.component.ts`   | Pass `hours` to the API; consume epoch-ms `t` and the server-side window; drop the "always 72 h" assumption.                                         |
| `src/environments/environment.ts`        | New URLs per deployment version; keep v2 URL for the fallback flag.                                                                                  |

---

## 7. Bugs / risks to fix during migration

1. `getSeasonOverview_()` double-reads every season (via `getDashboardSheets()` and again).
2. Client ignores the server season list and derives `2019…now` locally.
3. Hardcoded `'26-27'` and `B1`/row-4 offsets in `sendReminder()`.
4. Season-level currency cannot represent the 25-26 BGN→EUR change.
5. Date-only season timestamps lose the time of day.
6. `saveTemperatureWithTime()` performs three weather fetches per run.
7. `saveMinAndMaxTemperature()` copies a fixed `S2:AB` block — replace with a named/rollup computation.
8. Invalid climate key is logged but not rejected; a real key is committed in `temperatures.js`.
9. `toNumber_()` replaces only the first comma.
10. Dead code (`latestNonEmptyRow_`, `testPing`, `createDescriptionSummaryWithPercentage`) and the ineffective `recordCost_` guard.
11. Errors have no code and always return HTTP 200; add `ok`/`error.code`.
12. `bagWeightKg` is duplicated in `DASHBOARD_CONFIG.bagWeightKg` and Angular `KG_PER_BAG`; expose it in `manifest` and keep one default.

---

## 8. Decisions

Resolved:

1. **Layout** — single `PelletLog` tab with an explicit `season` column (per-season tabs documented as the alternative in §3.6).
2. **API surface** — keep two deployments (pellets + climate); unify only the request/response contract.
3. **Derived columns in the sheet** — compute-only; the migration writes raw values and the reader derives the rest.
4. **Season timestamps** — full datetime, preserving the time of day.
5. **Auth** — reads stay public unless `API_KEY` is set; writes (`doPost`) require the configured write key.
