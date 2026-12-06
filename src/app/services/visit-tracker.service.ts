import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Observable,
  catchError,
  forkJoin,
  map,
  of,
  switchMap,
  timeout,
} from 'rxjs';
import { DeviceInfo } from './user-agent';
import { UserService } from './user.service';

interface LocationInfo {
  city?: string;
  country?: string;
  countryCode?: string;
  region?: string;
  timezone?: string;
  org?: string;
  asn?: string;
  postal?: string;
  latitude?: number;
  longitude?: number;
  continentCode?: string;
  callingCode?: string;
  currency?: string;
  languages?: string;
}

/** Everything the browser exposes locally, without any network call. */
interface EnvironmentInfo {
  languages: string;
  userAgent: string;
  screen: string;
  viewport: string;
  pixelRatio: string;
  colorDepth: string;
  orientation: string;
  cores: string;
  memory: string;
  touchPoints: string;
  connection: string;
  downlink: string;
  colorScheme: string;
  reducedMotion: string;
  contrast: string;
  hdr: string;
  cookieEnabled: string;
  doNotTrack: string;
  pdfViewer: string;
  webglVendor: string;
  webglRenderer: string;
  timezoneOffset: string;
}

/** Page-level facts captured synchronously, before any network round trip. */
interface TrackContext {
  page: string;
  visit: number;
  lang: string;
  ref: string;
  utm: string;
}

/** ipapi.co's free tier is limited, so one lookup per session is enough. */
const LOCATION_CACHE_KEY = 'visit-tracker:location';
const LOCATION_TTL_MS = 30 * 60_000;
const VISIT_COUNT_KEY = 'visit-tracker:visits';
const REFERRER_KEY = 'visit-tracker:referrer';
const UTM_KEY = 'visit-tracker:utm';

/**
 * Records a visit without blocking the page. Geolocation, device hints and
 * reporting failures are all ignored so a blocked third-party request never
 * prevents the visit from being sent.
 */
@Injectable({ providedIn: 'root' })
export class VisitTrackerService {
  private readonly user = inject(UserService);
  private readonly destroyRef = inject(DestroyRef);

  track(page: string): void {
    // Captured up front: the async lookups below can outlive a navigation, and
    // both the page view and the landing attribution belong to this call.
    const context: TrackContext = {
      page,
      visit: this.nextVisit(),
      lang: navigator.language,
      ref: this.referrer(),
      utm: this.utm(),
    };

    this.user
      .getUserIp()
      .pipe(
        timeout(10_000),
        switchMap((ipData: { ip?: string }) => {
          const ip = ipData.ip ?? '';
          return forkJoin({
            location: this.location(ip),
            device: this.user.getDeviceInfo(),
          }).pipe(map(({ location, device }) => ({ ip, location, device })));
        }),
        switchMap(({ ip, location, device }) =>
          this.user
            .sendUserData(this.payload(context, ip, location, device))
            .pipe(catchError(() => of(null))),
        ),
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  private payload(
    context: TrackContext,
    ip: string,
    location: LocationInfo | null,
    device: DeviceInfo,
  ) {
    return {
      ip,
      os: device.os,
      osVersion: device.osVersion,
      browser: device.browser,
      browserVersion: device.browserVersion,
      device: device.device,
      deviceType: device.deviceType,
      city: location?.city ?? '',
      region: location?.region ?? '',
      country: location?.country ?? '',
      countryCode: location?.countryCode ?? '',
      timezone: location?.timezone ?? '',
      org: location?.org ?? '',
      asn: location?.asn ?? '',
      postal: location?.postal ?? '',
      latitude: location?.latitude ?? '',
      longitude: location?.longitude ?? '',
      continentCode: location?.continentCode ?? '',
      callingCode: location?.callingCode ?? '',
      currency: location?.currency ?? '',
      locationLanguages: location?.languages ?? '',
      architecture: device.architecture,
      bitness: device.bitness,
      browserFullVersion: device.browserFullVersion,
      formFactor: device.formFactor,
      ...this.environment(),
      ...context,
    };
  }

  /**
   * Local-only browser facts. Every field is guarded because feature detection
   * differs wildly between browsers and some APIs throw in hardened contexts.
   */
  private environment(): EnvironmentInfo {
    const nav = navigator as any;
    const screen = window.screen;
    const gpu = this.webgl();

    return {
      languages: (nav.languages ?? [nav.language ?? '']).join(', '),
      userAgent: nav.userAgent ?? '',
      screen: screen ? `${screen.width}x${screen.height}` : '',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      pixelRatio: String(window.devicePixelRatio ?? ''),
      colorDepth: String(screen?.colorDepth ?? ''),
      orientation: screen?.orientation?.type ?? '',
      cores: String(nav.hardwareConcurrency ?? ''),
      memory: String(nav.deviceMemory ?? ''),
      touchPoints: String(nav.maxTouchPoints ?? 0),
      connection: nav.connection?.effectiveType ?? nav.mozConnection?.effectiveType ?? '',
      downlink: String(nav.connection?.downlink ?? nav.mozConnection?.downlink ?? ''),
      colorScheme: this.media('(prefers-color-scheme: dark)', 'dark'),
      reducedMotion: this.media('(prefers-reduced-motion: reduce)', 'reduce'),
      contrast: this.media('(prefers-contrast: more)', 'more'),
      hdr: this.media('(dynamic-range: high)', 'high'),
      cookieEnabled: String(nav.cookieEnabled ?? ''),
      doNotTrack: String(nav.doNotTrack ?? (window as any).doNotTrack ?? ''),
      pdfViewer: String(nav.pdfViewerEnabled ?? ''),
      webglVendor: gpu.vendor,
      webglRenderer: gpu.renderer,
      timezoneOffset: String(new Date().getTimezoneOffset()),
    };
  }

  private media(query: string, when: string): string {
    try {
      return window.matchMedia(query).matches ? when : 'no';
    } catch {
      return '';
    }
  }

  /** Unmasked GPU identity; empty when WebGL is unavailable or blocked. */
  private webgl(): { vendor: string; renderer: string } {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') as WebGLRenderingContext | null;
      if (!gl) return { vendor: '', renderer: '' };

      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const vendor = debug
        ? String(gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) ?? '')
        : String(gl.getParameter(gl.VENDOR) ?? '');
      const renderer = debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) ?? '')
        : String(gl.getParameter(gl.RENDERER) ?? '');
      return { vendor, renderer };
    } catch {
      return { vendor: '', renderer: '' };
    }
  }


  private location(ip: string): Observable<LocationInfo | null> {
    const cached = this.cachedLocation(ip);
    if (cached) return of(cached);

    return this.user.getLocation(ip).pipe(
      map((raw: any): LocationInfo => ({
        city: raw?.city,
        country: raw?.country,
        countryCode: raw?.country_code,
        region: raw?.region,
        timezone: raw?.timezone,
        org: raw?.org,
        asn: raw?.asn,
        postal: raw?.postal,
        latitude: raw?.latitude,
        longitude: raw?.longitude,
        continentCode: raw?.continent_code,
        callingCode: raw?.calling_code,
        currency: raw?.currency,
        languages: raw?.languages,
      })),
      map((location) => {
        this.cacheLocation(ip, location);
        return location;
      }),
      catchError(() => of(null)),
    );
  }

  private cachedLocation(ip: string): LocationInfo | null {
    try {
      const raw = sessionStorage.getItem(LOCATION_CACHE_KEY);
      if (!raw) return null;

      const entry = JSON.parse(raw) as {
        ip: string;
        storedAt: number;
        location: LocationInfo;
      };
      if (entry.ip !== ip || Date.now() - entry.storedAt > LOCATION_TTL_MS) {
        return null;
      }
      return entry.location;
    } catch {
      // Storage may be unavailable or hold data from an older version.
      return null;
    }
  }

  private cacheLocation(ip: string, location: LocationInfo): void {
    try {
      sessionStorage.setItem(
        LOCATION_CACHE_KEY,
        JSON.stringify({ ip, storedAt: Date.now(), location }),
      );
    } catch {
      // The cache is an optimisation; ignore quota and private-mode failures.
    }
  }

  private nextVisit(): number {
    try {
      const stored = Number(localStorage.getItem(VISIT_COUNT_KEY) ?? 0);
      const visits = (Number.isFinite(stored) ? stored : 0) + 1;
      localStorage.setItem(VISIT_COUNT_KEY, String(visits));
      return visits;
    } catch {
      // Storage unavailable: still record the page view, just without history.
      return 1;
    }
  }

  /**
   * First external referrer of the session, so navigating inside the app keeps
   * the original source instead of reporting the site itself.
   */
  private referrer(): string {
    const host = this.externalHost(document.referrer);
    if (host) {
      this.remember(REFERRER_KEY, host);
      return host;
    }
    return this.recall(REFERRER_KEY) || 'direct';
  }

  private externalHost(referrer: string): string {
    if (!referrer) return '';

    try {
      const url = new URL(referrer);
      return url.hostname === location.hostname
        ? ''
        : url.hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  /** Campaign of the landing page, kept for later in-session page views. */
  private utm(): string {
    const params = new URLSearchParams(location.search);
    const campaign = ['utm_source', 'utm_medium', 'utm_campaign']
      .map((key) => params.get(key)?.trim() ?? '')
      .filter((value) => value !== '')
      .join('/');

    if (campaign) {
      this.remember(UTM_KEY, campaign);
      return campaign;
    }
    return this.recall(UTM_KEY);
  }

  private remember(key: string, value: string): void {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // Attribution is best-effort; storage can be unavailable.
    }
  }

  private recall(key: string): string {
    try {
      return sessionStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  }
}
