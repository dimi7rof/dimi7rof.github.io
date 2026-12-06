import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap, timeout } from 'rxjs';
import { UserService } from './user.service';

/**
 * Records a visit without blocking the page. Geolocation failures are ignored
 * so a blocked third-party request never prevents the visit from being sent.
 */
@Injectable({ providedIn: 'root' })
export class VisitTrackerService {
  private readonly user = inject(UserService);
  private readonly destroyRef = inject(DestroyRef);

  track(page: string): void {
    this.user
      .getUserIp()
      .pipe(
        timeout(10_000),
        switchMap((ipData: { ip?: string }) =>
          this.user.getLocation(ipData.ip ?? '').pipe(
            map(
              (location: {
                city?: string;
                country?: string;
                org?: string;
              }) => ({
                ip: ipData.ip ?? '',
                location,
              }),
            ),
            catchError(() => of({ ip: ipData.ip ?? '', location: null })),
          ),
        ),
        switchMap(({ ip, location }) =>
          this.user
            .sendUserData({
              ip,
              os: this.user.getOperatingSystem(),
              browser: this.user.getBrowserInfo(),
              city: location?.city,
              country: location?.country,
              org: location?.org,
              page,
            })
            .pipe(catchError(() => of(null))),
        ),
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }
}
