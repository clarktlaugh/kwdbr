import type { Config } from '@netlify/functions';
import schedule from '../../public/content/schedule.json' with { type: 'json' };
import { parseEsvText, type Passage } from '../../src/content/passage';
import { parseReference } from '../../src/content/reference';

const NOTICE =
  'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.';

/** The desktop app's webview origins (macOS, then Windows). */
const APP_ORIGINS = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];

const OPTIONS = {
  'include-passage-references': 'false',
  'include-verse-numbers': 'true',
  'include-first-verse-numbers': 'true',
  'include-footnotes': 'false',
  'include-headings': 'false',
  'include-short-copyright': 'false',
  'include-copyright': 'false',
  'include-passage-horizontal-lines': 'false',
  'include-heading-horizontal-lines': 'false',
  'indent-paragraphs': '2',
  'indent-poetry': 'true',
  'indent-poetry-lines': '4',
  'line-length': '0',
};

export default async (req: Request) => {
  const headers: Record<string, string> = { vary: 'Origin' };
  const origin = req.headers.get('origin');
  if (origin && APP_ORIGINS.includes(origin)) headers['access-control-allow-origin'] = origin;
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { ...headers, 'cache-control': 'no-store' } });

  // Only scheduled passages are served, so this can't be used as an open ESV proxy.
  const passage = new URL(req.url).searchParams.get('passage') ?? '';
  if (!schedule.readings.some((r) => r.passage === passage)) return fail(404, 'That passage is not in the reading plan.');

  const key = process.env.ESV_API_KEY;
  if (!key) return fail(503, 'The ESV has not been set up on this site yet.');

  let text: string | undefined;
  try {
    const res = await fetch(`https://api.esv.org/v3/passage/text/?${new URLSearchParams({ q: passage, ...OPTIONS })}`, {
      headers: { authorization: `Token ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.error('ESV API answered', res.status);
      return fail(502, 'The ESV service is not responding. Please try again later.');
    }
    text = ((await res.json()) as { passages?: string[] }).passages?.join('\n\n');
  } catch (e) {
    console.error('ESV API request failed', e);
  }
  if (!text) return fail(502, 'The ESV service is not responding. Please try again later.');

  const body: Passage = { version: 'ESV', reference: passage, paras: parseEsvText(text, parseReference(passage)), notice: NOTICE };
  return Response.json(body, { headers: { ...headers, 'cache-control': 'public, max-age=3600' } });
};

export const config: Config = {
  path: '/api/esv',
  method: 'GET',
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 30 },
};
