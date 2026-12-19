import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, shareReplay, throwError } from 'rxjs';
import {
  ClimateResponse,
  CompareDataResponse,
  DailyTemperature,
  DailyTemperaturesResponse,
  OverviewData,
  SeasonData,
} from '../models';
import { parseDailyTemperatureCsv } from '../dashboard/daily-temperatures';
import {
  API_KEY,
  PELLETS_URL,
  TEMPERATURE_URL,
} from '../../environments/environment';

/**
 * Talks to the Apps Script web app.
 * Do NOT add custom headers here: they trigger a CORS preflight, which Apps Script can't answer.
 */
@Injectable({ providedIn: 'root' })
export class PelletApiService {
  private http = inject(HttpClient);
  /** Successful (or in-flight) season requests, so the same sheet is never fetched twice. */
  private seasonCache = new Map<string, Observable<SeasonData>>();

  private get<T>(url: string, sheet?: string): Observable<T> {
    let params = new HttpParams().set('format', 'json');
    if (sheet) params = params.set('sheet', sheet);
    if (API_KEY) params = params.set('key', API_KEY);
    return this.http.get<T>(url, { params });
  }

  /** ?format=json&sheet=26-27 — cached per sheet name. */
  season(name: string): Observable<SeasonData> {
    const cached = this.seasonCache.get(name);
    if (cached) return cached;

    const request = this.get<SeasonData>(PELLETS_URL, name).pipe(
      shareReplay({ bufferSize: 1, refCount: true }),
      catchError((error) => {
        this.seasonCache.delete(name);
        return throwError(() => error);
      }),
    );
    this.seasonCache.set(name, request);
    return request;
  }

  /** Drops cached season data so a refresh hits the spreadsheet again. */
  clearSeasonCache(name?: string): void {
    if (name) this.seasonCache.delete(name);
    else this.seasonCache.clear();
  }

  /** ?format=json&sheet=Overview */
  overview(): Observable<OverviewData> {
    return this.get<OverviewData>(PELLETS_URL, 'Overview');
  }

  /** ?format=json&resource=compare — overview + all seasons + daily temps in one request. */
  compare(): Observable<CompareDataResponse> {
    let params = new HttpParams()
      .set('format', 'json')
      .set('resource', 'compare');
    if (API_KEY) params = params.set('key', API_KEY);
    return this.http.get<CompareDataResponse>(PELLETS_URL, { params });
  }

  /** ?format=json&sheet=climate  (last 72 h of the `temps` tab) */
  climate(): Observable<ClimateResponse> {
    return this.get<ClimateResponse>(TEMPERATURE_URL, 'climate');
  }

  /** ?format=json&temperatures=1 — every daily row from the shared `avg` tab. */
  temperatures(): Observable<DailyTemperaturesResponse> {
    let params = new HttpParams()
      .set('format', 'json')
      .set('temperatures', '1');
    if (API_KEY) params = params.set('key', API_KEY);
    return this.http.get<DailyTemperaturesResponse>(PELLETS_URL, { params });
  }

  /** Bundled Open-Meteo daily temperatures used for dates the API lacks. */
  localTemperatures(): Observable<DailyTemperature[]> {
    return this.http
      .get('assets/weather/bratsigovo-daily.csv', { responseType: 'text' })
      .pipe(map((csv) => parseDailyTemperatureCsv(csv)));
  }
}
