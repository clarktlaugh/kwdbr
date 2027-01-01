import { getVersion } from '@tauri-apps/api/app';
import { SITE } from './content/load';

const LATEST = 'https://api.github.com/repos/clarktlaugh/kwdbr/releases/latest';
const HOUR = 3_600_000;

/** "v1.0.10" is newer than "1.0.9". Anything that is not a version is not. */
export function isNewer(release: unknown, mine: string): boolean {
  const parts = (v: unknown) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v))?.slice(1).map(Number);
  const [a, b] = [parts(release), parts(mine)];
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

/** Says at the top of the desk that there is a new version. Nothing reloads or downloads until it is clicked. */
function announce(label: string, href: string): HTMLAnchorElement {
  const a = Object.assign(document.createElement('a'), { textContent: label, href });
  document.getElementById('fresh')!.replaceChildren(a);
  return a;
}

export function offerRefresh(): void {
  announce('New version: refresh', location.href).onclick = (e) => {
    e.preventDefault();
    location.reload();
  };
}

/** The desktop app asks GitHub, as a release is only there once its installers are. */
export async function watchReleases(say: (message: string) => void): Promise<void> {
  const mine = await getVersion();
  const mac = navigator.userAgent.includes('Mac');
  let asked = -HOUR;
  const ask = async () => {
    if (performance.now() - asked < HOUR) return;
    asked = performance.now();
    const res = await fetch(LATEST, { signal: AbortSignal.timeout(15000) }).catch(() => null); // offline; there will be another chance
    const release = res?.ok ? ((await res.json().catch(() => null)) as { tag_name?: string } | null) : null;
    if (!isNewer(release?.tag_name, mine)) return;
    const a = announce('New version: download', `${SITE}/download/${mac ? 'mac' : 'windows'}`);
    a.target = '_blank'; // in the computer's own browser
    a.onclick = () => say(`Downloading in your browser. When it is done, quit this app and open the ${mac ? 'file, then drag the app to Applications' : 'installer'}.`);
  };
  void ask();
  setInterval(ask, 10 * 60_000);
  addEventListener('focus', () => void ask());
}
