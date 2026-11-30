// Vercel serverless function: GET /api/tm?url=<tourneymachine page>
// Fetches a public Tourney Machine page server-side and returns the HTML, so
// the app can read it (browsers block cross-site reads without CORS headers).
// Only tourneymachine.com is allowed, so this is not an open proxy.

const ALLOWED = /(^|\.)tourneymachine\.com$/i;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(204).end();

  let target;
  try { target = new URL(String(req.query.url || '')); }
  catch { return res.status(400).send('Missing or invalid ?url='); }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return res.status(400).send('Bad protocol');
  if (!ALLOWED.test(target.hostname)) return res.status(403).send('Only tourneymachine.com pages are allowed');
  target.protocol = 'https:';

  try {
    const upstream = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; LaxStatsSchedule/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });
    const finalHost = new URL(upstream.url).hostname;
    if (!ALLOWED.test(finalHost)) return res.status(502).send('Redirected off tourneymachine.com');
    const body = await upstream.text();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Final-Url', upstream.url);
    res.setHeader('Access-Control-Expose-Headers', 'X-Final-Url');
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(upstream.status).send(body);
  } catch (e) {
    return res.status(502).send('Upstream fetch failed: ' + e.message);
  }
}
