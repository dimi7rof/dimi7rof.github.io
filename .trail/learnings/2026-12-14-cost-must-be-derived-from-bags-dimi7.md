---
title: Cost must be derived from bags × G1; old costPerDay used /24 instead of /15
author: Dimi7
date: 2026-12-14
branch: v2
id: l-5d502386
scope: repo
status: active
src: agent
touches:
  - pellets.js
  - src/app/dashboard/compare-tab.component.ts
  - src/app/models.ts
---

## Decided
- Total refill cost is derived from raw facts: per row `cost = bags ? pricePerBag` (`G1`), and `costPerDay = bagsPerDay ? pricePerBag` when hours exist. `pellets.js` no longer trusts the stored `costPerDay` column; Overview also returns `totalBags`, `totalCost`, `pricePerBag`, and the summary table prefers `totalCost`.
- Overview's monthly `recordedCost` now sums the derived row `cost`, so opening refills (bags with no hours) are included.

## Tried and ruled out
- Treating `G1` as a price that moved after the season, with the stored column correct for the old price ? ruled out by data: for 20-21, 21-22, 22-23 every row's stored `costPerDay` equals `kgPerDay ? G1 / 24` exactly (max error 0). G1 is the season price; the sheet formula divided by 24 hours instead of 15 kg/bag, so costs were 15/24 = 0.625? correct. 19-20's first row is correct, later rows buggy; 23-24+ use `bagsPerDay ? G1` and are correct.

## Watch out
- Monthly cost buckets are fixed to Oct?Apr, so a Sep (19-20) or May (25-26) refill is in `totalCost` but not in the monthly bars.
- If `G1` is blank, cost falls back to the stored `costPerDay` column.
