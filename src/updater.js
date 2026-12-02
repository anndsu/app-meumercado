import pkg from '../package.json';

export const APP_VERSION = pkg.version;
const GITHUB_REPO = 'anndsu/app-meumercado';

function parseSemver(v) {
  return String(v || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

function isNewerVersion(remote, current) {
  const r = parseSemver(remote);
  const c = parseSemver(current);
  for (let i = 0; i < 3; i++) {
    if ((r[i] || 0) > (c[i] || 0)) return true;
    if ((r[i] || 0) < (c[i] || 0)) return false;
  }
  return false;
}

export function isAndroidDevice() {
  return /Android/i.test(navigator.userAgent || '');
}

export async function checkForUpdates() {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!res.ok) return { status: 'error' };

    const release = await res.json();
    const latestTag = release.tag_name || '';
    const hasUpdate = isNewerVersion(latestTag, APP_VERSION);

    const assets = Array.isArray(release.assets) ? release.assets : [];
    const wantExt = isAndroidDevice() ? '.apk' : '.exe';
    const matchingAsset = assets.find((a) =>
      String(a.name || '').toLowerCase().endsWith(wantExt)
    );

    return {
      status: hasUpdate ? 'available' : 'latest',
      currentVersion: APP_VERSION,
      latestVersion: latestTag.replace(/^v/i, ''),
      downloadUrl: matchingAsset?.browser_download_url || release.html_url,
      releaseUrl: release.html_url,
      platformLabel: isAndroidDevice() ? 'Android (.apk)' : 'Windows (.exe)',
      notes: release.body || ''
    };
  } catch (err) {
    console.warn('Falha ao buscar atualizações:', err);
    return { status: 'offline' };
  }
}
