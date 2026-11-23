// GET /api/products — the public catalogue (seller names, costs and margins are removed).
import { json, publicCatalogue, publicProduct, productSlug } from '../../lib/util.js';
import { syncBot } from '../../lib/bot.js';

export async function onRequestGet({ env, waitUntil }) {
  // Pull new products from the WhatsApp bot in the background (at most every 15 minutes).
  if (env.STORE) waitUntil(syncBot(env).catch(e => console.log('bot sync', e && e.message)));
  const list = await publicCatalogue(env);
  return json(list.filter(p => !p.review && !p.soldOut).map(p => ({ ...publicProduct(p), slug: productSlug(p) })));
}
