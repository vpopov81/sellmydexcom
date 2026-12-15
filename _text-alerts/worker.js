// Sell My Dexcom text alerts (Cloudflare Worker, summary-bot).
// Texts the owner's phone through Telnyx:
//   POST /phonic   Phonic "conversation.ended" webhook -> one text per call: "Call summary", plus
//                  "Invoice summary" in the same text when a Sam (sam-dexcom) call gave a name and items
//   POST /invoice  Send my invoice on sellmydexcom.com -> "Invoice summary" text
// Secrets (Cloudflare: Settings > Variables and Secrets, type Secret):
//   TELNYX_API_KEY, TELNYX_FROM (your Telnyx texting number, like +14435551234),
//   PHONIC_WEBHOOK_SECRET (from the Phonic webhook), PHONIC_API_KEY (a Phonic API key)

const TO = '+14434672931';
const SITE = 'https://sellmydexcom.com';
const SAM = 'sam-dexcom';
const SCHEMA = 'conv_extract_schema_a493157d-3a23-4cfe-af57-08efd3cffb20';
const MAX = 1200; // Telnyx joins long texts; each 153 characters counts as one part

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
    if (req.method !== 'POST') return new Response('ok');
    try {
      if (url.pathname === '/phonic') return await phonic(req, env, ctx);
      if (url.pathname === '/invoice') return await invoice(req, env);
    } catch (e) {
      return new Response('error', { status: 500, headers: cors() });
    }
    return new Response('not found', { status: 404 });
  },
};

async function phonic(req, env, ctx) {
  const body = await req.text();
  if (!(await svixOk(req.headers, body, env.PHONIC_WEBHOOK_SECRET))) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(body);
  if (ev.event_type !== 'conversation.ended') return new Response('ignored');
  const cid = (ev.data && ev.data.conversation && ev.data.conversation.id) || req.headers.get('svix-id');
  if (await seen(cid)) return new Response('already sent'); // Phonic can send the same call twice
  ctx.waitUntil(callText(ev, env).catch(e => console.log('call text failed: ' + e.message)));
  return new Response('ok');
}

async function callText(ev, env) {
  const c = (ev.data && ev.data.conversation) || {};
  const call = (ev.data && ev.data.call_info) || {};
  const inbound = String(c.origin || '').includes('inbound');
  const other = inbound ? call.from_phone_number : call.to_phone_number;
  const agent = (c.agent && c.agent.name) || 'agent';

  // One text per call: "Call summary" first, then "Invoice summary" when Sam took an order.
  let inv = '';
  if (agent === SAM && env.PHONIC_API_KEY && c.id) {
    const x = await extract(c.id, env).catch(() => null);
    if (x && clean(x.name) && Array.isArray(x.items) && x.items.some(clean)) {
      inv = [
        'Invoice summary',
        clean(x.name),
        'Phone: ' + (clean(x.phone) || fmtPhone(other)),
        'Email: ' + (clean(x.email) || 'not given'),
        'Ship from: ' + (clean(x.address) || 'not given'),
        'Preferred: ' + (clean(x.carrier) || 'not given'),
        ...x.items.map(clean).filter(Boolean),
        'Total ' + (clean(x.total) || 'not given'),
      ].join('\n');
    }
  }

  const secs = Math.round((c.duration_ms || 0) / 1000);
  let about = (c.summary || '').trim();
  if (!about) {
    const t = (c.post_call_transcript || c.live_transcript || '').split('\n').slice(1, 4).join(' / ');
    about = t ? 'Start of call: ' + t : '';
  }
  if (inv && !about) return sms(env, cut(inv, MAX)); // invoice only
  const head = `Call summary\n${agent}, ${inbound ? 'call from' : 'call to'} ${fmtPhone(other)}, ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}\n`;
  const callPart = head + cut(about || 'No summary given.', (inv ? 240 : 300) - head.length);
  return sms(env, inv ? cut(callPart + '\n\n' + inv, MAX) : callPart);
}

async function extract(id, env) {
  const r = await fetch(`https://api.phonic.ai/v1/conversations/${encodeURIComponent(id)}/extractions`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.PHONIC_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ schema_id: SCHEMA }),
  });
  if (!r.ok) throw new Error('phonic ' + r.status);
  return (await r.json()).result || null;
}

async function invoice(req, env) {
  const origin = req.headers.get('Origin') || '';
  if (origin !== SITE && origin !== 'https://www.sellmydexcom.com') return new Response('forbidden', { status: 403 });
  const d = JSON.parse((await req.text()).slice(0, 6000));
  const items = String(d.items || '').slice(0, 1500).split('\n').map(clean).filter(Boolean);
  const lines = [
    'Invoice summary',
    `${clean(d.invoice)} from ${clean(d.name)}`,
    'Phone: ' + fmtPhone(clean(d.phone)),
    'Email: ' + clean(d.email),
    'Ship from: ' + clean(d.address),
    'Preferred: ' + clean(d.carrier),
    ...items,
    'Total ' + clean(d.total),
    'Pay: ' + clean(d.pay),
  ];
  await sms(env, cut(lines.join('\n'), MAX));
  return new Response('sent', { headers: cors() });
}

// One text per call: remember each call for a day so a repeat webhook sends nothing.
async function seen(id) {
  if (!id) return false;
  const key = new Request('https://summary-bot.local/seen/' + encodeURIComponent(id));
  const cache = caches.default;
  if (await cache.match(key)) return true;
  await cache.put(key, new Response('1', { headers: { 'Cache-Control': 'max-age=86400' } }));
  return false;
}

async function sms(env, text) {
  const key = String(env.TELNYX_API_KEY || '').trim().replace(/^Bearer\s+/i, '');
  const digits = String(env.TELNYX_FROM || '').replace(/\D/g, '');
  const from = digits.length === 10 ? '+1' + digits : '+' + digits; // accepts 443-555-1234 or +14435551234
  const r = await fetch('https://api.telnyx.com/v2/messages', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: TO, text }),
  });
  if (!r.ok) {
    const why = (await r.text()).slice(0, 300);
    console.log('telnyx ' + r.status + ' ' + why); // shows in Cloudflare > Worker > Logs
    throw new Error('telnyx ' + r.status);
  }
}

// Phonic signs webhooks the Svix way: HMAC-SHA256 of "id.timestamp.body" with the base64 secret after "whsec_".
async function svixOk(h, body, secret) {
  const id = h.get('svix-id'), ts = h.get('svix-timestamp'), sig = h.get('svix-signature');
  if (!secret || !id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), ch => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`));
  const want = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return sig.split(' ').some(p => p.split(',')[1] === want);
}

function cors() {
  return { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' };
}
const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 250);
const cut = (t, n) => (t.length > n ? t.slice(0, Math.max(0, n - 3)).trimEnd() + '...' : t);
function fmtPhone(p) {
  const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (p || 'unknown number');
}
