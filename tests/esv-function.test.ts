import { afterEach, describe, expect, it, vi } from 'vitest';
import schedule from '../public/content/schedule.json';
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
  it('serves a reading of several passages, asking singly if they come back merged', async () => {
    vi.stubEnv('ESV_API_KEY', 'k');
    const reading = 'Isaiah 9:6; John 1:1-2, 14';
    schedule.readings.push({ date: '2099-01-01', passage: reading });
    const asked: string[] = [];
    const answer = (merge: boolean) => async (url: string) => {
      const q = new URL(url).searchParams.get('q')!;
      asked.push(q);
      const parts = q.split(';').map((r) => `  [${r.split(':')[1].split('-')[0]}] ${r}`);
      return Response.json({ passages: merge ? [parts.join('\n\n')] : parts });
    };
    for (const merge of [false, true]) {
      vi.stubGlobal('fetch', answer(merge));
      const { paras } = await (await call(reading)).json();
      expect(paras.map((p: { kind: string; text?: string; items?: unknown[] }) => p.text ?? (p.items![1] as { t: string }).t.trim())).toEqual(['Isaiah 9:6', 'Isaiah 9:6', 'John 1:1-2, 14', 'John 1:1-2', 'John 1:14']);
    }
    schedule.readings.pop();
    expect(asked).toEqual(['Isaiah 9:6;John 1:1-2;John 1:14', 'Isaiah 9:6;John 1:1-2;John 1:14', 'Isaiah 9:6', 'John 1:1-2', 'John 1:14']);
  });
  it('hides upstream failures', async () => {
    vi.stubEnv('ESV_API_KEY', 'k');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('no', { status: 401 }));
    expect((await call('Genesis 1')).status).toBe(502);
  });
});
