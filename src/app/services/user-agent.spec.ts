import { describe, expect, it } from 'vitest';
import { detectDevice } from './user-agent';

const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const WINDOWS_EDGE = `${WINDOWS_CHROME} Edg/120.0.0.0`;
const WINDOWS_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:122.0) Gecko/20100101 ' +
  'Firefox/122.0';
const WINDOWS_7 =
  'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36';
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 ' +
  '(KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 ' +
  'Safari/604.1';
const IPAD_SAFARI =
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 ' +
  '(KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const CHROME_IOS = IPHONE_SAFARI.replace(
  'Version/17.4 Mobile/15E148 Safari/604.1',
  'CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
);
const FIREFOX_IOS = IPHONE_SAFARI.replace(
  'Version/17.4 Mobile/15E148 Safari/604.1',
  'FxiOS/122.0 Mobile/15E148 Safari/605.1.15',
);
const EDGE_IOS = IPHONE_SAFARI.replace(
  'Version/17.4 Mobile/15E148 Safari/604.1',
  'EdgiOS/120.0.2210.126 Mobile/15E148 Safari/605.1.15',
);
const ANDROID_PIXEL =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const ANDROID_SAMSUNG_BROWSER =
  'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile ' +
  'Safari/537.36';
const ANDROID_REDUCED =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const DESKTOP_LINUX =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

describe('detectDevice', () => {
  it('does not mistake Edge for Chrome', () => {
    const device = detectDevice(WINDOWS_EDGE);

    expect(device.browser).toBe('Edge');
    expect(device.browserVersion).toBe('120.0.0.0');
  });

  it('detects desktop Chrome on Windows 10', () => {
    expect(detectDevice(WINDOWS_CHROME)).toMatchObject({
      os: 'Windows',
      osVersion: '10',
      browser: 'Chrome',
      device: '',
      deviceType: 'desktop',
    });
  });

  it('reports Windows 11 from Client Hints instead of the frozen UA', () => {
    const device = detectDevice(WINDOWS_CHROME, {
      platform: 'Windows',
      platformVersion: '15.0.0',
    });

    expect(device.os).toBe('Windows');
    expect(device.osVersion).toBe('11');
  });

  it('keeps the UA version when Client Hints are frozen to 0.x', () => {
    const device = detectDevice(WINDOWS_7, {
      platform: 'Windows',
      platformVersion: '0.1.0',
    });

    expect(device.os).toBe('Windows');
    expect(device.osVersion).toBe('7');
  });

  it('detects Firefox on Windows', () => {
    expect(detectDevice(WINDOWS_FIREFOX).browser).toBe('Firefox');
  });

  it('detects Safari without confusing it with Chrome', () => {
    expect(detectDevice(MAC_SAFARI)).toMatchObject({
      os: 'macOS',
      osVersion: '10.15.7',
      browser: 'Safari',
      browserVersion: '17.4',
      deviceType: 'desktop',
    });
  });

  it('prefers the real macOS version from Client Hints', () => {
    const device = detectDevice(MAC_SAFARI, {
      platform: 'macOS',
      platformVersion: '14.5.0',
    });

    expect(device.osVersion).toBe('14.5');
  });

  it('reports iPhone as iOS, not MacOS', () => {
    expect(detectDevice(IPHONE_SAFARI)).toMatchObject({
      os: 'iOS',
      osVersion: '17.4.1',
      browser: 'Safari',
      deviceType: 'mobile',
    });
  });

  it('detects iPad as a tablet', () => {
    expect(detectDevice(IPAD_SAFARI)).toMatchObject({
      os: 'iPadOS',
      osVersion: '17.4',
      deviceType: 'tablet',
    });
  });

  it('detects iPadOS when it masquerades as a Mac', () => {
    expect(detectDevice(MAC_SAFARI, {}, 5)).toMatchObject({
      os: 'iPadOS',
      deviceType: 'tablet',
    });
  });

  it('detects Chrome on iOS instead of Safari', () => {
    expect(detectDevice(CHROME_IOS)).toMatchObject({
      os: 'iOS',
      browser: 'Chrome',
      browserVersion: '120.0.6099.119',
    });
  });

  it('detects Firefox on iOS', () => {
    expect(detectDevice(FIREFOX_IOS).browser).toBe('Firefox');
  });

  it('detects Edge on iOS', () => {
    expect(detectDevice(EDGE_IOS).browser).toBe('Edge');
  });

  it('reads the Android device model from the UA', () => {
    expect(detectDevice(ANDROID_PIXEL)).toMatchObject({
      os: 'Android',
      osVersion: '14',
      device: 'Pixel 8',
      deviceType: 'mobile',
    });
  });

  it('prefers the model from Client Hints', () => {
    const device = detectDevice(ANDROID_REDUCED, {
      platform: 'Android',
      platformVersion: '14.0.0',
      model: 'Pixel 8 Pro',
      mobile: true,
    });

    expect(device.device).toBe('Pixel 8 Pro');
    expect(device.osVersion).toBe('14');
  });

  it('treats Android tablets without "Mobile" as tablets', () => {
    expect(detectDevice(ANDROID_TABLET)).toMatchObject({
      device: 'SM-X700',
      deviceType: 'tablet',
    });
  });

  it('detects Samsung Internet instead of Chrome', () => {
    expect(detectDevice(ANDROID_SAMSUNG_BROWSER)).toMatchObject({
      device: 'SM-S918B',
      browser: 'Samsung Internet',
      browserVersion: '23.0',
    });
  });

  it('ignores Chrome reduced-UA placeholder models', () => {
    expect(detectDevice(ANDROID_REDUCED).device).toBe('');
  });

  it('falls back to desktop for an unrecognised UA', () => {
    expect(detectDevice('curl/8.5.0')).toMatchObject({
      os: 'Unknown',
      browser: 'Unknown Browser',
      device: '',
      deviceType: 'desktop',
    });
  });

  it('treats desktop Linux as desktop, not Android', () => {
    expect(detectDevice(DESKTOP_LINUX)).toMatchObject({
      os: 'Linux',
      deviceType: 'desktop',
    });
  });
});
