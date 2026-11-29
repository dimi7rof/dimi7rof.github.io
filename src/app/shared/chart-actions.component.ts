import { Component, output } from '@angular/core';
import { ChartFormat } from './chart.utils';

@Component({
  selector: 'app-chart-actions',
  standalone: true,
  template: `
    <div class="chart-actions">
      <button
        type="button"
        class="chart-btn"
        title="CSV"
        aria-label="CSV"
        (click)="export.emit('csv')"
      >
        CSV
      </button>
      <button
        type="button"
        class="chart-btn"
        title="PNG"
        aria-label="PNG"
        (click)="export.emit('png')"
      >
        PNG
      </button>
    </div>
  `,
})
export class ChartActionsComponent {
  readonly export = output<ChartFormat>();
}
