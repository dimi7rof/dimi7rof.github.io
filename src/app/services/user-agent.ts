/**
 * User-Agent and Client Hints parsing for visit analytics.
 *
 * Kept as pure functions so the heuristics can be unit-tested: every Chromium
 * browser claims to be Chrome and Safari, and every iPhone claims to be a Mac,
 * so the order of the checks matters as much as the patterns themselves.
 */

export type DeviceType = 'mobile' | 'tablet' | 'desktop';

export interface DeviceInfo {
  os: string;
  osVersion: string;
  browser: string;
  browserVersion: string;
  /** Hardware model when exposed (e.g. "Pixel 8"); empty when unavailable. */
  device: string;
  deviceType: DeviceType;
  /** CPU architecture from Client Hints (e.g. "x86", "arm"); empty elsewhere. */
  architecture: string;
  /** Bitness of the browser process (e.g. "64", "86"); empty when unknown. */
  bitness: string;
  /** Full browser version list, e.g. "120.0.6099.109"; empty when frozen. */
  browserFullVersion: string;
  /** Device form factor: "desktop", "mobile", "tablet", "tv", etc. */
  formFactor: string;
}

/** The subset of User-Agent Client Hints values consumed by the tracker. */
export interface ClientHints {
  model?: string;
  platform?: string;
  platformVersion?: string;
  mobile?: boolean;
  architecture?: string;
  bitness?: string;
  fullVersionList?: { brand: string; version: string }[];
  formFactors?: string[];
}

/** Windows NT version -> marketing version, used when Client Hints are absent. */
const WINDOWS_NT_VERSIONS: Record<string, string> = {
  '10.0': '10',
  '6.3': '8.1',
  '6.2': '8',
  '6.1': '7',
  '6.0': 'Vista',
  '5.2': 'XP',
  '5.1': 'XP',
};

interface OsInfo {
  name: string;
  version: string;
}

interface BrowserInfo {
  name: string;
  version: string;
}

/** Tokens that look like an Android model but carry no hardware information. */
const MODEL_PLACEHOLDERS = new Set(['k', 'mobile', 'tablet', 'wv', 'u']);

export function detectDevice(
  userAgent: string,
  hints: ClientHints = {},
  maxTouchPoints = 0,
): DeviceInfo {
  const browser = detectBrowser(userAgent);
  const os = detectOs(userAgent, hints, maxTouchPoints);

  return {
    os: os.name,
    osVersion: os.version,
    browser: browser.name,
    browserVersion: browser.version,
    device: detectModel(userAgent, hints),
    deviceType: detectDeviceType(userAgent, hints, maxTouchPoints),
    architecture: hints.architecture ?? '',
    bitness: hints.bitness ?? '',
    browserFullVersion: fullVersionOf(browser.name, hints.fullVersionList),
    formFactor: hints.formFactors?.[0] ?? '',
  };
}

/** Picks the version of the matching brand from the full version list. */
function fullVersionOf(
  browser: string,
  fullVersionList: { brand: string; version: string }[] = [],
): string {
  const brands: Record<string, string[]> = {
    Edge: ['Microsoft Edge', 'Edge'],
    Opera: ['Opera'],
    'Samsung Internet': ['Samsung Internet'],
    Firefox: ['Firefox'],
    Chrome: ['Google Chrome', 'Chromium'],
    Safari: ['Safari'],
  };

  for (const brand of brands[browser] ?? []) {
    const entry = fullVersionList.find((item) => item.brand === brand);
    if (entry) return entry.version;
  }
  return '';
}

function detectBrowser(userAgent: string): BrowserInfo {
  const versionOf = (pattern: RegExp): string =>
    userAgent.match(pattern)?.[1] ?? '';

  // Edge, Opera and Samsung are Chromium-based, so they also advertise Chrome
  // and Safari; they have to be matched first. Safari is matched last because
  // its token is present in every browser above.
  if (/Edg(?:e|A|iOS)?\//.test(userAgent)) {
    return { name: 'Edge', version: versionOf(/Edg(?:e|A|iOS)?\/([\d.]+)/) };
  }
  if (/OPR\/|Opera\//.test(userAgent)) {
    return { name: 'Opera', version: versionOf(/OPR\/([\d.]+)/) };
  }
  if (/SamsungBrowser\//.test(userAgent)) {
    return {
      name: 'Samsung Internet',
      version: versionOf(/SamsungBrowser\/([\d.]+)/),
    };
  }
  if (/FxiOS\/|Firefox\//.test(userAgent)) {
    return {
      name: 'Firefox',
      version: versionOf(/(?:FxiOS|Firefox)\/([\d.]+)/),
    };
  }
  if (/CriOS\/|Chrome\//.test(userAgent)) {
    return {
      name: 'Chrome',
      version: versionOf(/(?:CriOS|Chrome)\/([\d.]+)/),
    };
  }
  if (/Safari\//.test(userAgent)) {
    return { name: 'Safari', version: versionOf(/Version\/([\d.]+)/) };
  }

  return { name: 'Unknown Browser', version: '' };
}

function detectOs(
  userAgent: string,
  hints: ClientHints,
  maxTouchPoints: number,
): OsInfo {
  const platform = (hints.platform ?? '').toLowerCase();
  const hintVersion = preferredVersion(hints.platformVersion);

  if (/windows/i.test(userAgent) || platform === 'windows') {
    const ntVersion = userAgent.match(/Windows NT ([\d.]+)/)?.[1] ?? '';
    const major = Number((hints.platformVersion ?? '').split('.')[0]);
    // Chrome freezes Windows 7/8 as 0.x, reports 10 for Windows 10 and 13+
    // for Windows 11, which is the only way to tell 10 and 11 apart.
    if (major >= 13) return { name: 'Windows', version: '11' };
    if (major >= 1) return { name: 'Windows', version: '10' };

    return {
      name: 'Windows',
      version: WINDOWS_NT_VERSIONS[ntVersion] ?? ntVersion,
    };
  }

  if (/android/i.test(userAgent) || platform === 'android') {
    const uaVersion = userAgent.match(/Android ([\d.]+)/)?.[1] ?? '';
    return { name: 'Android', version: hintVersion || uaVersion };
  }

  // iPadOS 13+ reports itself as "Macintosh"; touch support gives it away.
  const isIpad =
    /ipad/i.test(userAgent) ||
    (/macintosh/i.test(userAgent) && maxTouchPoints > 1);

  if (isIpad) return { name: 'iPadOS', version: iosVersion(userAgent) };
  if (/iphone|ipod/i.test(userAgent)) {
    return { name: 'iOS', version: iosVersion(userAgent) };
  }

  if (/macintosh|mac os x/i.test(userAgent) || platform === 'macos') {
    const uaVersion =
      userAgent.match(/Mac OS X (\d+(?:[._]\d+)*)/)?.[1]?.replace(/_/g, '.') ??
      '';
    return { name: 'macOS', version: hintVersion || uaVersion };
  }

  if (/cros/i.test(userAgent)) {
    const uaVersion = userAgent.match(/CrOS \S+ ([\d.]+)/)?.[1] ?? '';
    return { name: 'ChromeOS', version: hintVersion || uaVersion };
  }

  if (/linux/i.test(userAgent) || platform === 'linux') {
    return { name: 'Linux', version: '' };
  }

  return { name: 'Unknown', version: '' };
}

function iosVersion(userAgent: string): string {
  return (
    userAgent
      .match(/OS (\d+(?:[._]\d+)*) like Mac OS X/)?.[1]
      ?.replace(/_/g, '.') ?? ''
  );
}

/**
 * Client Hints versions are more precise than the frozen UA strings, except
 * when the browser deliberately reduces them to 0.x for privacy.
 */
function preferredVersion(version: string | undefined): string {
  if (!version || /^0(?:\.0)*$/.test(version)) return '';
  return version.replace(/(?:\.0)+$/, '');
}

function detectModel(userAgent: string, hints: ClientHints): string {
  const hinted = hints.model?.trim() ?? '';
  if (hinted) return hinted;

  // Android exposes the model in the UA, but Chrome's reduced UA reports a
  // plain "K" and Firefox only lists "Mobile"/"Tablet", so those are skipped.
  const model = (
    userAgent.match(/Android[^;]*;\s*([^;)]+?)\s+Build\//)?.[1] ??
    userAgent.match(/Android[\d. ]*;\s*([^;)]+?)\)/)?.[1] ??
    ''
  ).trim();

  if (!model || MODEL_PLACEHOLDERS.has(model.toLowerCase())) return '';
  // Old UAs put the locale before the model: "Android 4.0.3; en-us; GT-I9100".
  if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(model)) return '';
  return model;
}

function detectDeviceType(
  userAgent: string,
  hints: ClientHints,
  maxTouchPoints: number,
): DeviceType {
  if (/ipad|tablet|playbook|silk/i.test(userAgent)) return 'tablet';
  if (/android/i.test(userAgent) && !/mobile/i.test(userAgent)) return 'tablet';
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'tablet';

  if (hints.mobile === true) return 'mobile';
  if (/mobi|iphone|ipod/i.test(userAgent)) return 'mobile';

  return 'desktop';
}
