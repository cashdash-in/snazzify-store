// GET  /api/admin/bot  → bot import settings + last sync report
// POST /api/admin/bot  → sync now
// PUT  /api/admin/bot {suppliers: {PREFIX: {name, phone, upi}}} → save the supplier directory and fill seller
//      details on products already imported from the bot
import { json, clean, getSettings, getCatalogue, saveCatalogue } from '../../../lib/util.js';
import { syncBot, DEFAULT_BOT, prefixOf, sellerFor } from '../../../lib/bot.js';
export async function onRequestGet({ env }) {
  const s = await getSettings(env);
  return json({ bot: { ...DEFAULT_BOT, ...(s.bot || {}) }, report: await env.STORE.get('bot:report', 'json') });
}
export async function onRequestPost({ env }) {
  return json(await syncBot(env, { force: true }));
}
export async function onRequestPut({ request, env }) {
  let b; try { b = await request.json(); } catch { return json({ error: 'Invalid request' }, 400); }
  if (!b.suppliers || typeof b.suppliers !== 'object') return json({ error: 'Nothing to save' }, 400);
  const dir = {};
  for (const [k, v] of Object.entries(b.suppliers).slice(0, 100)) {
    const key = String(k).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    if (!key) continue;
    const phone = clean(v?.phone, 15).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (phone && !/^[6-9]\d{9}$/.test(phone)) return json({ error: `${key}: WhatsApp number must be 10 digits.` }, 400);
    const upi = clean(v?.upi, 60);
    if (upi && !/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(upi)) return json({ error: `${key}: UPI ID looks wrong (e.g. name@okhdfcbank).` }, 400);
    dir[key] = { name: clean(v?.name, 60), phone, upi };
  }
  const s = await getSettings(env);
  const bot = { ...DEFAULT_BOT, ...(s.bot || {}), suppliers: dir };
  await env.STORE.put('settings', JSON.stringify({ ...s, bot }));
  // fill in seller details on bot products you haven't given your own seller details
  const cat = await getCatalogue(env);
  let updated = 0;
  for (const p of cat) {
    if (p.source !== 'bot') continue;
    const pre = prefixOf(p.code);
    if (!dir[pre]) continue;
    if (p.sellerName && !p.sellerName.startsWith('WhatsApp bot') && p.sellerPhone) continue; // edited by you
    Object.assign(p, sellerFor(bot, pre)); updated++;
  }
  if (updated) await saveCatalogue(env, cat);
  return json({ ok: true, updated, suppliers: dir });
}
