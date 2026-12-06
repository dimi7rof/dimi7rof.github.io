import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, defer, from, map, of, timeout } from 'rxjs';
import { environment, IP_URL } from '../../environments/environment';
import { ClientHints, DeviceInfo, detectDevice } from './user-agent';

interface NavigatorWithHints extends Navigator {
  userAgentData?: {
    getHighEntropyValues(hints: string[]): Promise<ClientHints>;
  };
}

@Injectable({
  providedIn: 'root',
})
export class UserService {
  private get nav(): NavigatorWithHints {
    return navigator as NavigatorWithHints;
  }

  constructor(private http: HttpClient) {}

  getUserIp(): Observable<any> {
    return this.http.get('https://api.ipify.org?format=json'); // Use any IP API
  }

  sendUserData(userData: any): Observable<any> {
    return this.http
      .post(IP_URL, JSON.stringify(userData), {
        headers: {
          'Content-Type': 'text/plain',
        },
        responseType: 'text',
      })
      .pipe(timeout(30000));
  }

  getAll(filter: boolean, ip: string, page: number): Observable<any> {
    return this.http
      .get(IP_URL, {
        params: {
          action: 'getVisitors',
          filter: String(filter),
          ip,
          page: String(page),
          size: String(environment.pageSize),
        },
      })
      .pipe(timeout(300000));
  }

  getStat(): Observable<any> {
    return this.http
      .get(`${environment.backendUrl}/getStatistics`)
      .pipe(timeout(300000));
  }

  getLocation(ip: string): Observable<any> {
    return this.http.get(`https://ipapi.co/${ip}/json/`);
  }

  /**
   * Best-effort device details. Chromium exposes the hardware model and the
   * real OS version through User-Agent Client Hints; other browsers fall back
   * to UA parsing, where the model is usually unavailable.
   */
  getDeviceInfo(): Observable<DeviceInfo> {
    const hints = this.nav.userAgentData;
    const fromUa = (): DeviceInfo =>
      detectDevice(this.nav.userAgent, {}, this.nav.maxTouchPoints);

    if (!hints?.getHighEntropyValues) return of(fromUa());

    return defer(() =>
      from(
        hints.getHighEntropyValues([
          'model',
          'platform',
          'platformVersion',
          'mobile',
          'architecture',
          'bitness',
          'fullVersionList',
          'formFactors',
        ]),
      ),
    ).pipe(
      map((values) =>
        detectDevice(this.nav.userAgent, values, this.nav.maxTouchPoints),
      ),
      catchError(() => of(fromUa())),
    );
  }

  getOperatingSystem(): string {
    return this.getDeviceInfoSync().os;
  }

  getBrowserInfo(): string {
    return this.getDeviceInfoSync().browser;
  }

  private getDeviceInfoSync(): DeviceInfo {
    return detectDevice(this.nav.userAgent, {}, this.nav.maxTouchPoints);
  }
}
