import { Injectable, signal } from '@angular/core';
import { ClimatePoint } from '../models';

/**
 * Keeps the loaded climate readings outside the component lifecycle.
 *
 * `ClimateComponent` lives inside the dashboard, which is destroyed when
 * navigating to another page (e.g. the visitors page) and recreated on
 * return. Holding the data in this root-level service keeps the chart
 * populated while a background refresh updates it.
 */
@Injectable({ providedIn: 'root' })
export class ClimateStore {
  /** Loaded readings, sorted ascending by time. */
  readonly points = signal<ClimatePoint[]>([]);
  /** Timestamp (ms) of the last successful load; 0 when nothing loaded yet. */
  readonly lastSuccessAt = signal(0);
}
