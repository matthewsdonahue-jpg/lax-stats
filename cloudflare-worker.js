// Optional alternative to /api/tm.js if you host the app somewhere without
// serverless functions (e.g. GitHub Pages). Deploy this as a Cloudflare Worker,
// then in the app: Settings → Schedule proxy → https://<your-worker>.workers.dev/?url=

const ALLOWED = /(^|\.)tourneymachine\.com$/i;

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const target = new URL(request.url).searchParams.get('url') || '';
    let url;
    try { url = new URL(target); } catch { return new Response('Missing ?url=', { status: 400, headers: cors }); }
    if (!ALLOWED.test(url.hostname)) return new Response('Only tourneymachine.com', { status: 403, headers: cors });
    url.protocol = 'https:';

    const upstream = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LaxStatsSchedule/1.0)', Accept: 'text/html' },
      cf: { cacheTtl: 120 },
    });
    if (!ALLOWED.test(new URL(upstream.url).hostname)) return new Response('Bad redirect', { status: 502, headers: cors });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'max-age=120',
        'X-Final-Url': upstream.url, 'Access-Control-Expose-Headers': 'X-Final-Url' },
    });
  },
};
