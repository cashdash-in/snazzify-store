// GET  /api/admin/bot  → bot import settings + last sync report
// POST /api/admin/bot  → sync now
import { json, getSettings } from '../../../lib/util.js';
import { syncBot, DEFAULT_BOT } from '../../../lib/bot.js';
export async function onRequestGet({ env }) {
  const s = await getSettings(env);
  return json({ bot: { ...DEFAULT_BOT, ...(s.bot || {}) }, report: await env.STORE.get('bot:report', 'json') });
}
export async function onRequestPost({ env }) {
  return json(await syncBot(env, { force: true }));
}
