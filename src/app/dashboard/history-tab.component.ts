import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
} from '@angular/core';
import { SkeletonComponent } from '../shared/skeleton.component';
import { downloadCsv } from '../shared/chart.utils';
import { DashboardStore } from './dashboard.store';

@Component({
  selector: 'app-history-tab',
  standalone: true,
  imports: [SkeletonComponent],
  templateUrl: './history-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryTabComponent implements OnInit {
  readonly store = inject(DashboardStore);

  ngOnInit(): void {
    this.store.ensureSeasons();
  }

  exportHistoryCsv(): void {
    const rows: (string | number | null)[][] = [
      [
        this.store.t('thDate'),
        this.store.t('thBags'),
        'kg',
        this.store.t('thHours'),
        this.store.t('kgPerDay'),
        `${this.store.currency() || this.store.t('currency')}/${this.store.t('perDay')}`,
        this.store.t('thWebAvg'),
        this.store.t('thEspAvg'),
        this.store.t('thWaterMax'),
        this.store.t('thWeather'),
        this.store.t('thBurner'),
        this.store.t('thInfo'),
      ],
      ...this.store
        .historyRows()
        .map((record) => [
          record.dateLabel,
          record.bags,
          record.kg,
          record.hours,
          record.kgPerDay,
          record.costPerDay,
          record.webAvg,
          record.espAvg,
          record.waterMax,
          record.weather,
          this.store.burner(record),
          record.info,
        ]),
    ];
    downloadCsv(
      rows,
      `heating-history-${this.store.selectedSeason() || 'season'}.csv`,
    );
  }

  printReport(): void {
    window.print();
  }
}
