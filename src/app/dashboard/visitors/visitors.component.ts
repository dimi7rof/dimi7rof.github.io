import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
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
  readonly page = signal(1);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly pageSize = environment.pageSize;

  private myIp = '';

  ngOnInit(): void {
    this.load();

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
        // A filter toggled before the IP arrived needs one more request.
        if (this.exclude()) this.load();
      });

    interval(60_000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');

    this.user
      .getAll(this.exclude(), this.myIp, this.page() - 1)
      .pipe(
        timeout(20_000),
        catchError(() => {
          this.error.set('Could not load visitors.');
          return of([]);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((data: Visitor[]) => {
        this.rows.set(Array.isArray(data) ? data : []);
        this.loading.set(false);
      });
  }

  toggleExclude(): void {
    this.exclude.update((value) => !value);
    this.page.set(1);
    this.load();
  }

  previous(): void {
    if (this.page() <= 1) return;
    this.page.update((page) => page - 1);
    this.load();
  }

  next(): void {
    if (!this.hasNext()) return;
    this.page.update((page) => page + 1);
    this.load();
  }

  hasNext(): boolean {
    return this.rows().length >= this.pageSize;
  }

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

  private join(...values: (string | undefined)[]): string {
    return values
      .map((value) => value?.trim() ?? '')
      .filter((value) => value !== '')
      .join(' ');
  }
}
