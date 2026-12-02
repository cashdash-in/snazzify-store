// 📲 WhatsApp bot import — reads the product feed of the "Resell Ready" WhatsApp bot (Supabase)
// and adds the products to the Snazzify catalogue with Snazzify pricing:
//   seller price = feed price − bot margin;  shop price = (seller price + shipping) × 2, ending in 9.
// Products with a clear name, price and photo go live straight away (if auto-publish is on);
// the rest wait, hidden, in Admin → Products → "To review".
import { getCatalogue, saveCatalogue, getSettings, sellPrice, LIFE_MS, counterfeitReason, isReplica } from './util.js';

export const DEFAULT_BOT = { on: false, feed: '', margin: 100, ship: 100, autoPublish: true, suppliers: {} };
/** Supplier code prefix of a bot product code, e.g. "LOVEKU-12" → "LOVEKU". */
export const prefixOf = code => String(code || '').toUpperCase().split('-')[0] || 'BOT';
/** Seller details for a bot product, from Admin → Products → 📲 → Suppliers. */
export function sellerFor(bot, prefix) {
  const d = (bot.suppliers || {})[prefix] || {};
  return { sellerName: d.name || 'WhatsApp bot · ' + prefix, sellerPhone: d.phone || '', sellerUpi: d.upi || '' };
}
const SYNC_EVERY_MS = 15 * 60e3;

const CAT_WORDS = [
  ['Sarees', /\b(saree|sari|sarees)\b/i],
  ['Suits & Sets', /\b(suit|kurti|kurta|kurtis|dupatta|lehenga|gown|co-?ord|palazzo|anarkali|salwar|dress|top)\b/i],
  ['Bags', /\b(bag|bags|potli|clutch|purse|sling|tote|handbag|wallet)\b/i],
  ['Jewellery', /\b(earring|earrings|jhumka|jhumki|necklace|neckpiece|bangle|bangles|kada|aanwla|anwla|ring|rings|mangalsutra|pochi|bracelet|anklet|payal|chain|pendant|choker|maang|tikka|nath|polish|jewel\w*|kundan|oxidi[sz]ed)\b/i],
  ['Home & Festive', /\b(thali|diya|decor|puja|pooja|toran|rangoli|candle|lantern)\b/i],
  ['Accessories', /\b(scarf|stole|watch|belt|clip|hair|scrunchie|sunglass\w*|keychain)\b/i],
];
export const guessCat = t => (CAT_WORDS.find(([, re]) => re.test(t)) || ['Accessories'])[0];

const PRICE_LINE = /(price|rate|rs\.?|inr|₹|\/-|\bshipping\b|\bship\b|\bfree\b|\bcod\b|\+\s*ship)/i;
const NUM_ONLY = /^[\s\d.,/+\-]*$/;
// WhatsApp formatting (*bold*, _italic_) removed; SHOUTING CAPS turned into Title Case; "KEY=VALUE" into "Key: Value".
const tidy = t => {
  t = String(t).replace(/[*_~`]+/g, '').replace(/\s*=+\s*/g, ': ').replace(/\s+/g, ' ').trim();
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length > 3 && letters === letters.toUpperCase()) t = t.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(With|And|Of|For|In|On|The|A|M)\b/g, w => w.toLowerCase());
  return t.charAt(0).toUpperCase() + t.slice(1);
};
function cleanLines(text) {
  return String(text || '').split('\n').map(tidy)
    .filter(s => s && !PRICE_LINE.test(s) && !NUM_ONLY.test(s) && !/^https?:\/\//i.test(s));
}
const bare = t => String(t || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
function niceName(p, lines) {
  const title = p.title && p.title !== p.id ? tidy(p.title) : '';
  // the bot shortens titles; use the full first line when it starts the same way
  let n = (title && lines[0] && bare(lines[0]).startsWith(bare(title).slice(0, 20)) ? lines[0] : title) || lines[0] || '';
  n = n.replace(/^[\d\s.,/+\-₹]+(rs\.?)?\s*/i, '').replace(/\b\d{2,6}\s*(\/-|rs)?\b/gi, '').replace(/\s+/g, ' ').trim();
  n = n.charAt(0).toUpperCase() + n.slice(1);
  return n.length >= 4 && /[a-z]{3}/i.test(n) ? n.slice(0, 80) : '';
}
function sizesOf(p, text) {
  if (Array.isArray(p.sizes) && p.sizes.length) return p.sizes.slice(0, 12);
  const m = String(text || '').match(/sizes?\s*[:\-–]\s*([^\n]+)/i);
  return m ? m[1].split(/[\/,|]/).map(s => s.trim()).filter(s => s && s.length <= 12).slice(0, 12) : [];
}
/** When the bot couldn't read a price (e.g. "PRICE ONLY =590///"), the number in the text is still the supplier's own
 *  price (the bot only adds your margin to prices it recognises), so it's used as the seller price as is. */
export function textPrice(text) {
  for (const line of String(text || '').split('\n')) {
    const l = line.replace(/[*_~]/g, '').replace(/\b(shipping|courier|delivery)\b.*$/i, '');
    const m = l.match(/(?:price|rate|rs\.?|inr|₹|mrp|@)[^\d\n]{0,15}(\d[\d,]{1,6})/i) || l.match(/(\d[\d,]{1,6})\s*(?:\/-|\/\/+|rs\b|inr\b|₹)/i);
    if (m) { const v = Number(m[1].replace(/,/g, '')); if (v >= 50 && v <= 200000) return v; }
  }
  return null;
}
export function textShipping(text) {
  const m = String(text || '').replace(/[*_~]/g, '').match(/(?:shipping|courier|delivery)[^\d\n]{0,25}(\d{2,4})/i);
  return m ? Number(m[1]) : null;
}
const imgId = u => { const m = String(u).match(/[?&]img=[A-Za-z0-9]+\.(\d+)/); return m ? m[1] : null; };

/** Turn one feed product into a Snazzify product (or null if unusable). */
export function mapProduct(p, bot) {
  const ids = (p.images || []).map(imgId).filter(Boolean);
  const lines = cleanLines(p.description);
  const name = niceName(p, lines);
  const fromText = p.price != null && Number(p.price) > 0 ? null : textPrice(p.description);
  const cost = fromText ?? (p.price != null && Number(p.price) > 0 ? Math.max(1, Number(p.price) - (Number(bot.margin) || 0)) : null);
  const shipText = textShipping(p.description);
  const ship = Math.max(0, shipText ?? (Number(bot.ship) || 0));
  const text = `${p.title || ''}\n${p.description || ''}`;
  const sizes = sizesOf(p, p.description);
  const ready = !!(name && cost && ids.length);
  const prefix = prefixOf(p.id);
  return {
    id: 'wb-' + String(p.id || '').toLowerCase().replace(/[^a-z0-9-]/g, ''),
    code: String(p.id || '').toUpperCase().slice(0, 20),
    name: name || `New piece ${p.id}`,
    cat: guessCat(text),
    cost, ship, price: cost ? sellPrice(cost, ship) : 0,
    img: ids.length ? `b/${ids[0]}.jpg` : '',
    imgs: ids.map(i => `b/${i}.jpg`),
    addedAt: p.posted_at && !isNaN(Date.parse(p.posted_at)) ? new Date(p.posted_at).toISOString() : new Date().toISOString(),
    details: lines.filter(l => bare(l) !== bare(name) && !/^sizes?\s*[:\-–]/i.test(l)).slice(0, 8),
    ...(sizes.length ? { sizes } : {}),
    ...sellerFor(bot, prefix),
    source: 'bot', botOrderUrl: p.order_url || undefined,
    hidden: !(ready && bot.autoPublish) || undefined,
    review: !(ready && bot.autoPublish) || undefined,
    reviewWhy: ready ? (bot.autoPublish ? undefined : 'Auto-publish is off') : [!name && 'needs a name', !cost && 'needs a price', !ids.length && 'needs a photo'].filter(Boolean).join(', '),
  };
}

/** Fetch the feed and merge it into the catalogue. Only writes to storage when something changed. */
export async function syncBot(env, { force = false } = {}) {
  const s = await getSettings(env);
  const bot = { ...DEFAULT_BOT, ...(s.bot || {}) };
  if (!bot.on || !bot.feed) return { ok: false, reason: 'off' };
  if (!force) {
    const last = (await env.STORE.get('bot:report', 'json'))?.at || 0;
    if (Date.now() - last < SYNC_EVERY_MS) return { ok: true, skipped: true };
  }
  const url = new URL(bot.feed); url.searchParams.set('days', '14');
  let feed;
  try {
    const r = await fetch(url.toString(), { headers: { accept: 'application/json' }, cf: { cacheTtl: 60 } });
    if (!r.ok) throw new Error('Feed answered ' + r.status);
    feed = await r.json();
    if (!Array.isArray(feed.products)) throw new Error('Feed has no products list');
  } catch (e) {
    const rep = { ok: false, at: Date.now(), error: String(e.message || e) };
    await env.STORE.put('bot:report', JSON.stringify(rep));
    return rep;
  }
  const cat = await getCatalogue(env);
  const deleted = new Set((await env.STORE.get('products:deleted', 'json')) || []);
  const have = new Map(cat.map(p => [p.id, p]));
  const inFeed = new Set();
  const added = [], review = [], blocked = [];
  let changed = false;
  for (const fp of feed.products) {
    const m = mapProduct(fp, bot);
    if (!m.id || m.id === 'wb-') continue;
    inFeed.add(m.id);
    const text = `${fp.title || ''}\n${fp.description || ''}`;
    if (isReplica(text)) { blocked.push({ id: m.id, code: m.code, why: counterfeitReason(text) }); continue; } // never imported
    const brand = counterfeitReason(text);
    if (brand) { m.hidden = true; m.review = true; m.reviewWhy = brand; }
    if (deleted.has(m.id)) continue;
    const ex = have.get(m.id);
    if (ex) {
      if (ex.soldOut) { ex.soldOut = undefined; ex.hidden = ex.review ? true : undefined; changed = true; } // back in the feed
      continue; // never overwrite a product you may have edited
    }
    cat.unshift(m); have.set(m.id, m); changed = true;
    (m.review ? review : added).push({ id: m.id, name: m.name, why: m.reviewWhy });
  }
  // Supplier removed it or marked it sold out → take it off the shop (still within its 7 days).
  const gone = [];
  for (const p of cat) {
    if (p.source === 'bot' && !inFeed.has(p.id) && !p.soldOut && Date.parse(p.addedAt) + LIFE_MS > Date.now()) {
      p.soldOut = true; p.hidden = true; changed = true; gone.push(p.id);
    }
  }
  if (changed) await saveCatalogue(env, cat);
  const rep = { ok: true, at: Date.now(), inFeed: feed.products.length, added, review, gone, blocked, shop: feed.shop?.name || '' };
  await env.STORE.put('bot:report', JSON.stringify(rep)); // one small write per sync (at most every 15 min)
  return rep;
}
