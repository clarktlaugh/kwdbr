import { afterEach, describe, expect, it, vi } from 'vitest';
import esv from '../netlify/functions/esv.mts';

const call = (passage: string, origin?: string) => esv(new Request(`https://x.test/api/esv?passage=${encodeURIComponent(passage)}`, { headers: origin ? { origin } : {} }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('ESV function', () => {
  it('explains when no key is configured', async () => {
    vi.stubEnv('ESV_API_KEY', '');
    const res = await call('Genesis 1');
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not been set up/);
  });
  it('refuses passages outside the plan without calling Crossway', async () => {
    vi.stubEnv('ESV_API_KEY', 'k');
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await call('John 3')).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });
  it('returns the passage with its notice, and allows the desktop app', async () => {
    vi.stubEnv('ESV_API_KEY', 'secret');
    const f = vi.fn(async () => Response.json({ passages: ['  [1] Placeholder text.\n\n'] }));
    vi.stubGlobal('fetch', f);
    const res = await call('Genesis 1', 'tauri://localhost');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('tauri://localhost');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('q=Genesis+1');
    expect((init.headers as Record<string, string>).authorization).toBe('Token secret');
    const body = await res.json();
    expect(body.paras).toHaveLength(2);
    expect(body.notice).toMatch(/Crossway/);
    expect((await call('Genesis 1', 'https://evil.test')).headers.get('access-control-allow-origin')).toBeNull();
  });
  it('hides upstream failures', async () => {
    vi.stubEnv('ESV_API_KEY', 'k');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('no', { status: 401 }));
    expect((await call('Genesis 1')).status).toBe(502);
  });
});
