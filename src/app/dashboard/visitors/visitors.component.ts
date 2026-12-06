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
  ref?: string;
  utm?: string;
  visit?: number;
}

/** One aggregated row per IP, plus the row that reveals its visit history. */
type DisplayRow =
  | {
      type: 'group';
      ip: string;
      visits: number;
      visitor: Visitor;
      visitors: Visitor[];
    }
  | {
      type: 'detail';
      ip: string;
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
  imports: [RouterLink],
  templateUrl: './visitors.component.html',
  styleUrl: './visitors.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisitorsPageComponent implements OnInit {
  private readonly user = inject(UserService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rows = signal<Visitor[]>([]);
  readonly exclude = signal(false);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly pageSize = environment.pageSize;

  private myIp = '';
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
        this.myIp = ip;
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
      .getAll(this.exclude(), this.myIp, 0)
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

  toggleExclude(): void {
    this.exclude.update((value) => !value);
    this.allVisitors.set([]);
    this.load();
  }

  toggleExpand(ip: string): void {
    this.expandedIp.update((current) => (current === ip ? null : ip));
  }

  onRowClick(ip: string): void {
    this.toggleExpand(ip);
  }

  onToggleClick(ip: string, event: MouseEvent): void {
    // Keep the click from bubbling up to the row toggle.
    event.stopPropagation();
    this.toggleExpand(ip);
  }

  /**
   * Normalizes an IP address for grouping: trims whitespace and lower-cases
   * so that semantically identical IPs are always grouped together.
   */
  private normalizedIp(ip: string | undefined): string {
    return (ip || '').trim().toLowerCase() || 'unknown';
  }

  /**
   * One row per IP: the visits are bucketed by IP, their visit counts are summed
   * and the buckets are sorted by total visits, most active first. While an IP
   * is expanded a follow-up "detail" row is inserted into the same list.
   */
  readonly displayRows = computed<DisplayRow[]>(() => {
    const buckets = new Map<string, Visitor[]>();

    for (const visitor of this.allVisitors()) {
      const key = this.normalizedIp(visitor.ip);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(visitor);
      else buckets.set(key, [visitor]);
    }

    const groups = Array.from(buckets.entries())
      .map(([ip, visitors]) => ({
        ip, // display the normalized key (or original if you prefer)
        visits: visitors.reduce(
          (sum, visitor) => sum + (Number(visitor.visit) || 1),
          0,
        ),
        visitor: visitors[0],
        visitors,
      }))
      .sort((a, b) => b.visits - a.visits);

    const rows: DisplayRow[] = [];
    for (const group of groups) {
      rows.push({
        type: 'group',
        ip: group.ip,
        visits: group.visits,
        visitor: group.visitor,
        visitors: group.visitors,
      });
      if (this.expandedIp() === group.ip) {
        rows.push({
          type: 'detail',
          ip: group.ip,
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

  sourceLabel(visitor: Visitor): string {
    const ref = visitor.ref?.trim() ?? '';
    const utm = visitor.utm?.trim() ?? '';
    if (ref && utm) return `${ref} · ${utm}`;
    return ref || utm || '—';
  }

  private join(...values: (string | number | undefined)[]): string {
    return values
      .map((value) => String(value ?? '').trim())
      .filter((value) => value !== '')
      .join(' ');
  }
}
