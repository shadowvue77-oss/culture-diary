// Reads ticket emails, screenshots and event pages with Claude and returns
// structured event details.
import Anthropic from '@anthropic-ai/sdk';
import { KINDS, today, isDate, time, httpsUrl, str } from './util.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const FIELDS = ['title', 'kind', 'date', 'doors', 'start', 'end', 'venue', 'address', 'url', 'notes', 'platform', 'seats', 'ref', 'price'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_booking', 'is_event', ...FIELDS],
  properties: {
    is_booking: { type: 'boolean', description: 'true only if this confirms tickets or a reservation that were actually bought or booked' },
    is_event: { type: 'boolean', description: 'true if this describes a specific dated event, show, exhibition or reservation' },
    title: { type: 'string' },
    kind: { type: 'string', enum: KINDS },
    date: { type: 'string', description: 'YYYY-MM-DD or ""' },
    doors: { type: 'string', description: 'HH:MM 24h or ""' },
    start: { type: 'string', description: 'HH:MM 24h or ""' },
    end: { type: 'string', description: 'HH:MM 24h or ""' },
    venue: { type: 'string' },
    address: { type: 'string' },
    url: { type: 'string' },
    notes: { type: 'string' },
    platform: { type: 'string' },
    seats: { type: 'string' },
    ref: { type: 'string' },
    price: { type: 'string' },
  },
};

const INSTRUCTIONS = `You read material about cultural outings (gigs, club nights, theatre, comedy, exhibitions, restaurant bookings) for a friends' shared diary, and extract the event details.
Today is {TODAY}. If a date has no year, use the next occurrence on or after today.
Rules:
- Only use facts that appear in the material. Never guess. Use "" for anything not stated.
- title: the artist, line-up headliner, show, exhibition or restaurant. No "Your tickets for", no venue, no date.
- kind: gig (live music), club (club night or DJs), theatre (plays, musicals, opera, dance), comedy, gallery (exhibitions, museums), dinner (restaurant or bar booking), other.
- doors = doors open or arrival time; start = show, set or booking time; end = finish or curfew. 24h HH:MM.
- platform: the company that sold the ticket or took the booking (e.g. DICE, Resident Advisor, See Tickets, Ticketmaster, Barbican, OpenTable).
- url: an https link to the event page or to view the tickets, if present.
- seats: seat, row, section, "standing", or the number of tickets or covers. ref: order or booking reference. price: total paid with currency.
- notes: at most two short lines of useful facts (support acts, age limit, ID, entry or dress rules, last entry, deposit, table time limit).
- is_booking is true only for a purchase or reservation confirmation (not newsletters, recommendations, "on sale soon", waiting lists, refunds or cancellations).
- If several events are listed, describe the first upcoming one.`;

let client;
const getClient = () => (client ||= new Anthropic());

export class ReadError extends Error {}

function clean(raw) {
  const d = {};
  for (const f of FIELDS) d[f] = str(raw?.[f], f === 'notes' ? 600 : 300);
  if (!KINDS.includes(d.kind)) d.kind = 'other';
  if (!isDate(d.date)) d.date = '';
  for (const t of ['doors', 'start', 'end']) d[t] = time(d[t]);
  d.url = httpsUrl(d.url);
  d.is_booking = raw?.is_booking === true;
  d.is_event = raw?.is_event === true || !!d.title;
  return d;
}

// content: array of Claude content blocks describing the material.
export async function extract(content) {
  if (process.env.MOCK_CLAUDE) return clean(mockAnswer(content));
  const params = {
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [...content, { type: 'text', text: INSTRUCTIONS.replace('{TODAY}', today()) }] }],
  };
  // Refusal fallback: if the main model declines, the API retries on another model.
  // Not offered for Haiku models.
  const useFallback = !/haiku/.test(MODEL);
  const res = useFallback
    ? await getClient().beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await getClient().messages.create(params);
  if (res.stop_reason === 'refusal') throw new ReadError('Claude could not read this one.');
  if (res.stop_reason === 'max_tokens') throw new ReadError('That was too long to read.');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  try { return clean(JSON.parse(text)); } catch { throw new ReadError('Could not make sense of that.'); }
}

// Fetch an event page and boil it down to text Claude can read.
export async function pageText(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || /^(localhost|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(u.hostname) || !u.hostname.includes('.')) throw new Error('bad url');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; CultureDiary/1.0)', accept: 'text/html' } });
    if (!r.ok) throw new Error('status ' + r.status);
    const html = (await r.text()).slice(0, 2_000_000);
    const meta = [...html.matchAll(/<meta[^>]+(?:property|name)=["'](og:title|og:description|description|twitter:title)["'][^>]*content=["']([^"']*)["']/gi)].map(m => `${m[1]}: ${m[2]}`);
    const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1].trim()).join('\n').slice(0, 8000);
    const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
    const body = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').slice(0, 8000);
    const img = (/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]*content=["'](https:[^"']+)["']/i.exec(html) || /<meta[^>]+content=["'](https:[^"']+)["'][^>]*property=["']og:image["']/i.exec(html) || [])[1] || '';
    return { text: `Page title: ${title}\n${meta.join('\n')}\nStructured data: ${ld}\nPage text: ${body}`, image: img.replace(/&amp;/g, '&') };
  } finally { clearTimeout(t); }
}

// Test double: material containing MOCK{...json...} returns that JSON.
function mockAnswer(content) {
  const all = content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  const m = /MOCK(\{[\s\S]*?\})END/.exec(all);
  if (m) return JSON.parse(m[1]);
  return { is_booking: false, is_event: false, title: '' };
}
