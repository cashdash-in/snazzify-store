// GET /img/b/<photoId>.jpg — product photos from the WhatsApp bot, fetched from the bot and cached at Cloudflare.
// (The feed link stays private; customers only ever see snazzify.co.in addresses.)
import { getSettings } from '../../../lib/util.js';
export async function onRequestGet({ params, env, request, waitUntil }) {
  const m = String(params.name || '').match(/^(\d{1,12})\.jpg$/);
  if (!m) return new Response('Not found', { status: 404 });
  const cache = caches.default, key = new Request(new URL(request.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  const feed = (await getSettings(env)).bot?.feed;
  if (!feed) return new Response('Not found', { status: 404 });
  const u = new URL(feed), tok = u.searchParams.get('feed');
  u.search = '?img=' + tok + '.' + m[1];
  let r; try { r = await fetch(u.toString(), { redirect: 'follow' }); } catch { return new Response('Not available', { status: 502 }); }
  if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return new Response('Not found', { status: 404, headers: { 'cache-control': 'public, max-age=300' } });
  const res = new Response(r.body, { headers: { 'content-type': r.headers.get('content-type'), 'cache-control': 'public, max-age=1209600' } });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
