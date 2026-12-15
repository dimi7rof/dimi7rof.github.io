---
title: Read effect-tracked signals before early returns
author: Dimi7
date: 2026-12-15
branch: v2
id: l-b197fe6d
scope: repo
status: active
src: agent
touches:
  - src/app/climate/climate.component.html
  - src/app/climate/climate.component.ts
  - src/app/translations.ts
  - src/environments/environment.ts
---

## Decided
Chart visibility toggles in the climate component must read the hide signals at the top of `render()`, before the `!points.length` / hidden-tab early returns. The render effect only tracks signals read during its own execution, so reading them deep in the draw path left the four eye buttons dead: clicking one updated the signal and localStorage but never re-ran the effect (Chart.js datasets kept `hidden: false` until an unrelated signal changed).

## Watch out
Angular effects depend only on what `render()` actually reads on each run. Any new toggle/hide state must be read before early returns, or have its toggle call `redraw()` explicitly. Verified in the browser via `ng.getComponent(...).charts` dataset `hidden` flags.

Hiding a chart means collapsing its card (`.hidden` on `.chart-wrap` + legend), not just setting `dataset.hidden`. Do not use a chart canvas to detect whether the dashboard tab is visible: a hidden chart has no measurable canvas and would suppress redraws for the other charts. `isVisible()` now checks the component host's `offsetParent`, which tracks the tab only.
