// Netlify scheduled function: makes one tiny query every day so the free
// Supabase project never goes 7 days without activity (when it would pause).
import { SUPABASE_URL, SUPABASE_KEY } from '../../js/config.js';

export default async () => {
  const url = process.env.SUPABASE_URL || SUPABASE_URL;
  const key = process.env.SUPABASE_KEY || SUPABASE_KEY;
  if (!url || !key) {
    console.log('keepalive: Supabase not configured, skipping');
    return new Response('not configured');
  }
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  const res = await fetch(`${url}/rest/v1/rpc/lax_ping`, { method: 'POST', headers, body: '{}' });
  const body = await res.text();
  console.log('keepalive:', res.status, body);
  return new Response(`keepalive ${res.status} ${body}`, { status: res.ok ? 200 : 502 });
};

export const config = { schedule: '@daily' };
