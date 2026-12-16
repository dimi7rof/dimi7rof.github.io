import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, interval, map, of, timeout } from 'rxjs';
import { UserService } from '../../services/user.service';
import { environment } from '../../../environments/environment';
import { SkeletonComponent } from '../../shared/skeleton.component';

interface Visitor {
  dateTime?: string;
  ip?: string;
  os?: string;
  osVersion?: string;
  browser?: string;
  browserVersion?: string;
  device?: string;
  deviceType?: string;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
  org?: string;
  page?: string;
  ref?: string;
  utm?: string;
  visit?: number;
}

/** One aggregated row per city + provider + device, plus the row that reveals its visit history. */
type DisplayRow =
  | {
      type: 'group';
      city: string;
      provider: string;
      device: string;
      ips: string[];
      key: string;
      visits: number;
      visitor: Visitor;
      visitors: Visitor[];
    }
  | {
      type: 'detail';
      key: string;
      visits: number;
      visitor: Visitor;
      visitors: Visitor[];
    };

/**
 * Hidden visitors page, reachable only from the "DeepSeek" word in the
 * dashboard footer. Not linked from any navigation.
 */
@Component({
  selector: 'app-visitors',
  standalone: true,
  imports: [RouterLink, SkeletonComponent],
  templateUrl: './visitors.component.html',
  styleUrl: './visitors.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisitorsPageComponent implements OnInit {
  private readonly user = inject(UserService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rows = signal<Visitor[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly pageSize = environment.pageSize;

  /** The visitor's own IP address, resolved on init; shown near the top. */
  readonly myIp = signal<string>('');
  private loadSeq = 0;
  readonly expandedIp = signal<string | null>(null);
  readonly allVisitors = signal<Visitor[]>([]);

  ngOnInit(): void {
    this.user
      .getUserIp()
      .pipe(
        timeout(5_000),
        map((data: { ip?: string }) => data?.ip ?? ''),
        catchError(() => of('')),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((ip) => {
        this.myIp.set(ip);
        // Load with the resolved IP so the current filter/page state is
        // applied to a real address instead of an empty placeholder.
        this.load();
      });

    interval(60_000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  load(): void {
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.error.set('');

    this.user
      .getAll(false, this.myIp(), 0)
      .pipe(
        timeout(20_000),
        catchError(() => {
          // Ignore responses from superseded loads.
          if (seq !== this.loadSeq) return of([]);
          this.error.set('Could not load visitors.');
          return of([]);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((data: Visitor[]) => {
        // Ignore stale responses so an older (unfiltered / unresolved-IP)
        // result never overwrites a newer filtered one.
        if (seq !== this.loadSeq) return;
        this.rows.set(Array.isArray(data) ? data : []);
        this.loading.set(false);

        // Accumulate visits so the table can aggregate across loads.
        const newVisitors = Array.isArray(data) ? data : [];
        const known = new Set(
          this.allVisitors().map((v) => `${v.ip ?? ''}|${v.dateTime ?? ''}`),
        );
        const fresh = newVisitors.filter(
          (v) => !known.has(`${v.ip ?? ''}|${v.dateTime ?? ''}`),
        );
        if (fresh.length) {
          this.allVisitors.set([...this.allVisitors(), ...fresh]);
        }
      });
  }

  refresh(): void {
    // A fresh lookup cycle starts without previously accumulated visits.
    this.allVisitors.set([]);
    this.load();
  }

  toggleExpand(key: string): void {
    this.expandedIp.update((current) => (current === key ? null : key));
  }

  onRowClick(row: DisplayRow): void {
    // Only group rows are expandable; ignore clicks on detail rows.
    if (row.type !== 'group') return;
    this.toggleExpand(row.key);
  }

  onRowKeydown(row: DisplayRow, event: KeyboardEvent): void {
    // Enter/Space toggle the row just like a click; ignore detail rows.
    if (row.type !== 'group') return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    // Space would otherwise scroll the page.
    event.preventDefault();
    this.toggleExpand(row.key);
  }

  /**
   * Creates a grouping key from city + provider + device so visitors are
   * grouped by where they are, which network they use and their device type,
   * regardless of their IP address.
   */
  private groupingKey(visitor: Visitor): string {
    const city = (visitor.city || '').trim().toLowerCase() || 'unknown';
    const provider = (visitor.org || '').trim().toLowerCase() || 'unknown';
    const device =
      (visitor.device || visitor.deviceType || '').trim().toLowerCase() ||
      'unknown';
    return `${city}|${provider}|${device}`;
  }

  /**
   * One row per city+provider+device: the visits are bucketed by that
   * combination, the visit count is the number of entries in each group
   * (not a field taken from the data) and the buckets are sorted by last visit,
   * most recent first. While a group is expanded a follow-up "detail" row is
   * inserted into the same list.
   */
  readonly displayRows = computed<DisplayRow[]>(() => {
    const buckets = new Map<string, Visitor[]>();

    for (const visitor of this.allVisitors()) {
      const key = this.groupingKey(visitor);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(visitor);
      else buckets.set(key, [visitor]);
    }

    const groups = Array.from(buckets.entries())
      .map(([key, visitors]) => {
        // Most recent visit first; `visitor` is the group's last visit.
        const sortedVisits = [...visitors].sort(
          (a, b) => this.visitTimestamp(b) - this.visitTimestamp(a),
        );
        const latest = sortedVisits[0];
        // Distinct IPs seen in this group, latest first.
        const ips = Array.from(
          new Set(
            sortedVisits
              .map((v) => (v.ip || '').trim())
              .filter((ip) => ip !== ''),
          ),
        );
        return {
          key, // full grouping key "city|provider|device"
          city: (latest.city || '').trim(),
          provider: (latest.org || '').trim(),
          device: this.deviceLabel(latest),
          ips,
          // Count the group; don't take the visit count from the data.
          visits: visitors.length,
          visitor: latest,
          visitors: sortedVisits,
          lastVisit: this.visitTimestamp(latest),
        };
      })
      // Sort in by last visit, most recent first.
      .sort((a, b) => b.lastVisit - a.lastVisit);

    const rows: DisplayRow[] = [];
    for (const group of groups) {
      // Both onRowClick and onRowKeydown toggle by the full group key.
      rows.push({
        type: 'group',
        key: group.key,
        city: group.city,
        provider: group.provider,
        device: group.device,
        ips: group.ips,
        visits: group.visits,
        visitor: group.visitor,
        visitors: group.visitors,
      });
      // Insert the detail row directly below the selected group row.
      if (this.expandedIp() === group.key) {
        rows.push({
          type: 'detail',
          key: group.key,
          visits: group.visits,
          visitor: group.visitor,
          visitors: group.visitors,
        });
      }
    }
    return rows;
  });

  osLabel(visitor: Visitor): string {
    return this.join(visitor.os, visitor.osVersion);
  }

  browserLabel(visitor: Visitor): string {
    return this.join(visitor.browser, visitor.browserVersion);
  }

  deviceLabel(visitor: Visitor): string {
    return visitor.device || visitor.deviceType || '—';
  }

  locationLabel(visitor: Visitor): string {
    return this.join(visitor.city, visitor.region, visitor.country) || '—';
  }

  sourceLabel(visitor: Visitor): string {
    const ref = visitor.ref?.trim() ?? '';
    const utm = visitor.utm?.trim() ?? '';
    if (ref && utm) return `${ref} · ${utm}`;
    return ref || utm || '—';
  }

  /**
   * Epoch ms for a visit's `dateTime`; unknown or unparseable values sort
   * last (`Number.NEGATIVE_INFINITY`). Backend timestamps look like
   * "yyyy-MM-dd HH:mm:ss"; a space is normalized to `T` for reliable parsing.
   */
  private visitTimestamp(visitor: Visitor | undefined): number {
    const raw = visitor?.dateTime?.trim();
    if (!raw) return Number.NEGATIVE_INFINITY;
    const time = Date.parse(raw.replace(' ', 'T'));
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
  }

  private join(...values: (string | number | undefined)[]): string {
    return values
      .map((value) => String(value ?? '').trim())
      .filter((value) => value !== '')
      .join(' ');
  }
}
