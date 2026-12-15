---
title: "Run the test suite through the Angular builder, not raw vitest"
author: Dimi7
date: 2026-12-15
branch: v2
id: l-c293492c
scope: repo
status: active
src: agent
touches:
  - src/app/climate/climate.component.ts
  - src/app/shared/storage.spec.ts
  - src/app/shared/storage.ts
  - angular.json
---

## Decided
Run tests with `ng test --watch=false` (the `@angular/build:unit-test` builder in angular.json). It supplies the browser-like environment the specs need.

## Tried and ruled out
`npx vitest run <spec>` fails every spec that touches `localStorage` with `ReferenceError: localStorage is not defined`. That looks like a real regression in the code under test but is only a missing environment, so it wastes time chasing a non-bug. There is no vitest.config/vite.config in the repo, so raw vitest has nothing to configure the environment from.

`--browsers=ChromeHeadless` also fails: it needs @vitest/browser-playwright / -webdriverio / -preview, none installed. Use the plain `ng test --watch=false`.

## Watch out
Storage helpers are expected to never throw (private mode, quota, disabled storage). New helpers added here must keep that contract, and their specs cover the throwing case by monkeypatching Storage.prototype.

In the code:
- `src/app/shared/storage.ts` — `readStoredNumber`/`writeStoredNumber`, plus `readStoredBoolean`/`writeStoredBoolean` (store `'true'`/`'false'`, fallback when missing or invalid).
- `src/app/climate/climate.component.ts` — persist-on-change pattern: `setHours`, `setColdChangeMin`, `toggleWaterIntervals` each write their key; `restore*` reads it with a default.
