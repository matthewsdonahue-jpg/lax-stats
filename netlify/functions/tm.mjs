// Netlify Function: GET /api/tm?url=<tourneymachine page>
// Fetches a public Tourney Machine page server-side and returns the HTML, so
// the app can read it (browsers block cross-site reads without CORS headers).
// Only tourneymachine.com is allowed, so this is not an open proxy.

const ALLOWED = /(^|\.)tourneymachine\.com$/i;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Final-Url' };
const text = (body, status) => new Response(body, { status, headers: { ...CORS, 'Content-Type': 'text/plain' } });

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  let target;
  try { target = new URL(new URL(req.url).searchParams.get('url') || ''); }
  catch { return text('Missing or invalid ?url=', 400); }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return text('Bad protocol', 400);
  if (!ALLOWED.test(target.hostname)) return text('Only tourneymachine.com pages are allowed', 403);
  target.protocol = 'https:';

  try {
    // Follow redirects ourselves: every hop must stay on tourneymachine.com and
    // is upgraded to https (short share links redirect through plain http).
    let upstream, url = target;
    for (let hop = 0; hop < 6; hop++) {
      upstream = await fetch(url, {
        headers: {
          // A desktop-style agent: phone agents get redirected to Tourney Machine's mobile app.
          'User-Agent': 'Mozilla/5.0 (compatible; LaxStatsSchedule/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
      });
      const loc = upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location');
      if (!loc) break;
      url = new URL(loc, url);
      url.protocol = 'https:';
      if (!ALLOWED.test(url.hostname)) return text('Redirected off tourneymachine.com', 502);
    }
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: {
        ...CORS,
        'Content-Type': 'text/html; charset=utf-8',
        'X-Final-Url': url.toString(),
        'Cache-Control': 'public, max-age=60',
        'Netlify-CDN-Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600',
      },
    });
  } catch (e) {
    return text('Upstream fetch failed: ' + e.message, 502);
  }
};

export const config = { path: '/api/tm' };
