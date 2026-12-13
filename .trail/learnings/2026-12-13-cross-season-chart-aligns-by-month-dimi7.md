---
title: Cross-season chart aligns by month/day; Chart.js mutates shared scale options
author: Dimi7
date: 2026-12-13
branch: heads/2.0.0
id: l-283a1ad1
scope: repo
status: active
src: agent
touches:
  - src/app/dashboard/analytics.spec.ts
  - src/app/dashboard/analytics.ts
  - src/app/dashboard/compare-charts.ts
  - src/app/shared/chart.utils.ts
  - src/environments/environment.ts
---

## Decided
- The cross-season normalized chart must plot every season on a shared Aug?Jul month/day axis (project to a reference year via `alignedTimestamp`), not on real timestamps. Real dates stay in the tooltip; CSV export uses the point `xLabel`.
- Reference year `SEASON_ALIGN_YEAR = 2003` so its Jan?Jul half is a leap year and 29 Feb rows land on 29 Feb.

## Tried and ruled out
- Reusing the shared `chartBase()` options object for the time-axis chart after category-axis charts were built. Chart.js rewrites `config.options.scales` during chart construction (`initOptions` ? `mergeScaleConfig`), so the line chart's `overrides.line.scales._index_.type = 'category'` leaked `CategoryScale` defaults, including `ticks.callback = _getLabelForValue`, into the time scale. The result was raw epoch numbers as x tick labels. Fix: build a fresh `chartBase()` inside `renderNormalizedComparison`.

## Watch out
- `upsertChart` assigns `options` but `Chart.update()` rebuilds from `chart.config.options`. Any shared options object passed to `new Chart` is mutated in place; never reuse one `chartBase()` across charts that need different scale types.
- `water-intervals.spec.ts` has 3 failing tests on this branch, unrelated to the dashboard charts.
