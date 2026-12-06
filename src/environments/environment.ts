export const environment = {
  production: false,
  /** App version; injected at build time from the git tag by scripts/set-version.mjs. */
  version: "2.17.0-1-g51b7545",
  backendUrl: 'https://cvbackend-0-0-1.onrender.com/api',
  pageSize: 20,
};
/** Apps Script web app URL (Deploy -> Manage deployments -> Web app URL, ends with /exec). */
export const PELLETS_URL =
  'https://script.google.com/macros/s/AKfycbyx6-3FuxlQGK3LoFqEi0RfAjiPIpbj5_fffj-jexC-SC-_4gR97f6Z5UdZZFBqNs9Ukg/exec';

export const TEMPERATURE_URL =
  'https://script.google.com/macros/s/AKfycbzDMQon895LRHNiWUZAGKT5nmLH507ovAu4o0UyXnDNGwxza9-pL50HxYm-xvMIdHYeBg/exec';

export const IP_URL =
  'https://script.google.com/macros/s/AKfycbzH7fjznHwKstF_dJqZzgHnkFS_vCGfDG1sukmd177x_Q-eHwimpqEd_AGz-o2N-74H/exec';

/** Optional: only if you set an API_KEY Script Property in Apps Script. */
export const API_KEY = '';
