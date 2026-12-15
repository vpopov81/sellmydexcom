// Sell My Dexcom text alerts (Cloudflare Worker).
// Texts the owner's phone through Telnyx:
//   POST /phonic   Phonic "conversation.ended" webhook  -> "Call summary" text
//   POST /invoice  Send my invoice on sellmydexcom.com  -> "Invoice summary" text
// Secrets (set in Cloudflare, Settings > Variables and Secrets):
//   TELNYX_API_KEY, TELNYX_FROM (your Telnyx number, like +14435551234), PHONIC_WEBHOOK_SECRET

const TO = '+14434672931';
const SITE = 'https://sellmydexcom.com';
const MAX = 300; // keeps most texts to two parts or fewer

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (req.method !== 'POST') return new Response('ok');
    try {
      if (url.pathname === '/phonic') return await phonic(req, env);
      if (url.pathname === '/invoice') return await invoice(req, env);
    } catch (e) {
      return new Response('error', { status: 500, headers: cors(req) });
    }
    return new Response('not found', { status: 404 });
  },
};

async function phonic(req, env) {
  const body = await req.text();
  if (!(await svixOk(req.headers, body, env.PHONIC_WEBHOOK_SECRET))) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(body);
  if (ev.event_type !== 'conversation.ended') return new Response('ignored');
  const c = (ev.data && ev.data.conversation) || {};
  const call = (ev.data && ev.data.call_info) || {};
  const inbound = String(c.origin || '').includes('inbound');
  const other = inbound ? call.from_phone_number : call.to_phone_number;
  const secs = Math.round((c.duration_ms || 0) / 1000);
  const agent = (c.agent && c.agent.name) || 'agent';
  let about = (c.summary || '').trim();
  if (!about) {
    const t = (c.post_call_transcript || c.live_transcript || '').split('\n').slice(1, 4).join(' / ');
    about = t ? 'Start of call: ' + t : 'No summary given.';
  }
  const head = `Call summary\n${agent}, ${inbound ? 'call from' : 'call to'} ${fmtPhone(other)}, ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}\n`;
  await sms(env, head + cut(about, MAX - head.length));
  return new Response('sent');
}

async function invoice(req, env) {
  const origin = req.headers.get('Origin') || '';
  if (origin !== SITE && origin !== 'https://www.sellmydexcom.com') return new Response('forbidden', { status: 403 });
  const d = JSON.parse((await req.text()).slice(0, 5000));
  const s = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 200);
  const head = `Invoice summary\n${s(d.invoice)} from ${s(d.name)}, ${fmtPhone(s(d.phone))}\n`;
  const tail = `\nTotal ${s(d.total)}\nPay: ${s(d.pay)}`;
  const items = String(d.items || '').slice(0, 1000).split('\n').map(s).filter(Boolean).join('\n');
  await sms(env, head + cut(items, MAX - head.length - tail.length) + tail);
  return new Response('sent', { headers: cors(req) });
}

async function sms(env, text) {
  const r = await fetch('https://api.telnyx.com/v2/messages', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.TELNYX_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.TELNYX_FROM, to: TO, text }),
  });
  if (!r.ok) throw new Error('telnyx ' + r.status);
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

function cors(req) {
  return { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' };
}
const cut = (t, n) => (t.length > n ? t.slice(0, Math.max(0, n - 3)).trimEnd() + '...' : t);
function fmtPhone(p) {
  const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (p || 'unknown number');
}
