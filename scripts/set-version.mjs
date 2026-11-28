// Sets `version` in src/environments/environment.ts to the git tag the app
// is being built from. Runs automatically before `npm run build` / `npm start`.
//
// Version source priority:
//   1. BUILD_TAG / VERSION env var
//   2. GITHUB_REF_NAME when GITHUB_REF_TYPE=tag (GitHub Actions tag build)
//   3. `git describe --tags --exact-match HEAD` (HEAD is exactly on a tag)
//   4. first tag pointing at HEAD
//   5. `git describe --tags` (nearest tag + commits ahead + short sha)
//   6. package.json version
//   7. 'unknown'

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, 'src', 'environments', 'environment.ts');

function git(...args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function packageVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

let version =
  process.env.BUILD_TAG ||
  process.env.VERSION ||
  (process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : '') ||
  '';

if (!version) version = git('describe', '--tags', '--exact-match', 'HEAD');
if (!version) version = git('tag', '--points-at', 'HEAD').split(/\r?\n/)[0] || '';
if (!version) version = git('describe', '--tags');
if (!version) version = packageVersion() || 'unknown';

const src = readFileSync(envFile, 'utf8');
const versionLine = `version: ${JSON.stringify(version)}`;
let updated;
if (/version:\s*(['"]).*?\1/.test(src)) {
  updated = src.replace(/version:\s*(['"]).*?\1/, versionLine);
} else {
  updated = src.replace(
    /export const environment = \{/,
    `export const environment = {\n  ${versionLine},`,
  );
}
writeFileSync(envFile, updated);
console.log(`App version: ${version}`);
