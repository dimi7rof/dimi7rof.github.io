---
title: "Expected burned follows current weather, not refill cadence"
author: Dimi7
date: 2026-12-13
branch: heads/2.0.0
id: l-a9b9aef8
scope: repo
status: active
src: agent
touches:
  - src/app/dashboard/analytics.spec.ts
  - src/app/dashboard/analytics.ts
  - src/app/dashboard/dashboard.store.ts
  - src/app/dashboard/season-tab.component.ts
  - src/app/translations.ts
---

## Decided
- The season KPI `expectedBurned` now projects the newest recorded kg/day onto current conditions: kg/day ? (current indoor?outdoor ?T ? the row's own indoor?outdoor ?T) ? days since the latest refill. A live climate outdoor reading wins over the row's `espAvg`/`webAvg`; indoor is the row's `f1Max`/`f2Max` average.
- When the newest row lacks consumption or temperatures, or either ?T is under `MIN_DEGREE_DELTA`, it falls back to the previous last-3-refill-gap rate. `BurnForecast.basis` records which path ran so the KPI foot shows the temperatures used.

## Tried and ruled out
- Latest consumption ? elapsed days with no rescaling: ignores the weather, which is what the KPI is meant to reflect.
- Season-wide kg/degree-day: smooths away the recent rate, so the KPI would lag behind the current burner setting.

In the code: `expectedBurnForecast` / `temperatureBurnForecast` in `src/app/dashboard/analytics.ts`; wired via `DashboardStore.burnForecast` with `currentOutdoorTemp()`; foot text key `expectedBurnedTempFoot` in `src/app/translations.ts`.
