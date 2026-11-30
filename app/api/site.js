// Same file as /api/site.js at the repo root — keep the two identical. Vercel uses whichever
// one sits under the project's root directory (repo root or app/).
// Link previews for business websites (bermione.com/<name>).
// WhatsApp, Facebook, Telegram, X and the like do not run JavaScript, so they
// would only ever see "Bermi One". vercel.json sends those preview bots — and
// only them — here; this returns a tiny page whose tags carry the shop's own
// name, tagline and logo or cover photo. People still get the normal app.
export const config = { runtime: 'edge' };

// Public by design (the same values ship in the web app's bundle, app/.env).
const SB_URL = (typeof process !== 'undefined' && process.env && process.env.VITE_SUPABASE_URL) || 'https://uqmzbhymqgcwselvzabg.supabase.co';
const SB_KEY = (typeof process !== 'undefined' && process.env && process.env.VITE_SUPABASE_ANON_KEY) || 'sb_publishable_PbOLJCUKxybnFRJUW8oocw_4aM3tLv7';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function rpc(name, args) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) return null;
  return r.json();
}

export default async function handler(req) {
  const url = new URL(req.url);
  const slug = (url.searchParams.get('slug') || '').toLowerCase();
  const origin = `${url.protocol}//${url.host}`;
  let title = 'Bermi One';
  let desc = 'Stock, cash and reporting for African small business. One system.';
  let image = `${origin}/icons/icon-512.png`;
  let big = false;
  if (/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) {
    try {
      let s = await rpc('shop_public', { p_slug: slug });
      if (!s) s = await rpc('parts_public', { p_slug: slug });
      if (!s) { const b = await rpc('salon_public', { p_slug: slug }); if (b) s = { name: b.name, city: b.city, type: 'barber', site: {} }; }
      if (s && s.name) {
        const site = s.site || {};
        const kind = s.type === 'bar' ? 'Menu & orders' : s.type === 'barber' ? 'Services & booking' : 'Spare parts — order online';
        title = `${s.name}${s.city ? ` · ${s.city}` : ''}`;
        desc = site.tagline || s.note || kind;
        if (site.cover) { image = site.cover; big = true; } else if (site.logo) image = site.logo;
      }
    } catch { /* fall back to Bermi One's own preview */ }
  }
  const page = `${origin}/${slug}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bermi One">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(page)}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="${big ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(image)}">
<link rel="canonical" href="${esc(page)}">
</head><body><h1>${esc(title)}</h1><p>${esc(desc)}</p><a href="${esc(page)}">${esc(page)}</a></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400' } });
}
