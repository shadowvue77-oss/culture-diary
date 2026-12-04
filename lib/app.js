import Anthropic from '@anthropic-ai/sdk';
// All server routes. Used by the Vercel function (api/handler.js) and by dev.js.
import { q, one } from './db.js';
import { extract, pageText, ReadError } from './claude.js';
import { notify } from './push.js';
import { calendar } from './ics.js';
import {
  KINDS, STATUSES, id, isDate, time, httpsUrl, str, today, daysBetween, niceDate,
  hashPin, checkPin, sessionCookie, clearCookie, readSession, safeEqual,
} from './util.js';

const INVITE = () => process.env.INVITE_CODE || (process.env.DATABASE_URL ? '' : 'local');
const EVENT_FIELDS = { title: 120, kind: 20, date: 10, doors: 5, start_time: 5, end_time: 5, venue: 120, address: 200, url: 500, notes: 1000, image: 600 };
const BOOKING_FIELDS = { seats: 120, ref: 80, price: 40, platform: 60 };

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (s, m) => { throw new HttpError(s, m); };

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 6e6) fail(413, 'Too large'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function send(res, status, data, headers = {}) {
  const isText = typeof data === 'string';
  res.writeHead(status, { 'content-type': isText ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(isText ? data : JSON.stringify(data));
}

const baseUrl = req => {
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  return process.env.PUBLIC_URL || `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
};

// ---------- data helpers ----------
function cleanEvent(input, base = {}) {
  const e = {};
  for (const [k, max] of Object.entries(EVENT_FIELDS)) e[k] = input[k] !== undefined ? str(input[k], max) : base[k] ?? '';
  if (input.start !== undefined) e.start_time = str(input.start, 5);
  if (input.end !== undefined) e.end_time = str(input.end, 5);
  e.kind = KINDS.includes(e.kind) ? e.kind : 'other';
  for (const t of ['doors', 'start_time', 'end_time']) e[t] = time(e[t]);
  e.url = httpsUrl(e.url);
  e.image = httpsUrl(e.image);
  e.art = (input.art ?? base.art) === 'abstract' ? 'abstract' : 'image';
  if (!e.title) fail(400, 'Add a name for the plan.');
  if (!isDate(e.date)) fail(400, 'Add a date.');
  return e;
}
const cleanBooking = b => Object.fromEntries(Object.entries(BOOKING_FIELDS).map(([k, max]) => [k, str(b?.[k], max)]));

async function clashes(memberId, date, exceptId) {
  return q(`select e.id, e.title from events e join attendance a on a.event_id = e.id
            where a.member_id = $1 and e.date = $2 and e.id <> $3 and a.status in ('in','booked')`, [memberId, date, exceptId || '']);
}

async function setStatus(event, me, status, booking) {
  const prev = await one('select status from attendance where event_id = $1 and member_id = $2', [event.id, me.id]);
  if (!status) {
    await q('delete from attendance where event_id = $1 and member_id = $2', [event.id, me.id]);
    return;
  }
  const b = cleanBooking(booking || {});
  await q(`insert into attendance (event_id, member_id, status, seats, ref, price, platform, updated_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8)
           on conflict (event_id, member_id) do update set status = excluded.status,
             seats = case when excluded.seats <> '' then excluded.seats else attendance.seats end,
             ref = case when excluded.ref <> '' then excluded.ref else attendance.ref end,
             price = case when excluded.price <> '' then excluded.price else attendance.price end,
             platform = case when excluded.platform <> '' then excluded.platform else attendance.platform end,
             updated_at = excluded.updated_at`,
    [event.id, me.id, status, b.seats, b.ref, b.price, b.platform, Date.now()]);
  if (prev?.status === status) return;
  const when = niceDate(event.date);
  const url = '/#e-' + event.id;
  if (status === 'booked') {
    const keen = await q(`select member_id from attendance where event_id = $1 and member_id <> $2 and status in ('in','maybe')`, [event.id, me.id]);
    await notify(keen.map(r => r.member_id), { title: `${me.name} booked ${event.title}`, body: `${when}${event.venue ? ' · ' + event.venue : ''}. Want to join? Tap to see the ticket link.`, url });
  } else if (status === 'in') {
    const going = await q(`select member_id from attendance where event_id = $1 and member_id <> $2 and status in ('in','booked')`, [event.id, me.id]);
    await notify(going.map(r => r.member_id), { title: `${me.name} is in for ${event.title}`, body: when, url });
  }
}

async function announceNew(event, me, status) {
  const others = await q('select id from members where id <> $1', [me.id]);
  const when = niceDate(event.date);
  const msg = status === 'booked'
    ? { title: `${me.name} booked ${event.title}`, body: `${when}${event.venue ? ' · ' + event.venue : ''}. Anyone else?` }
    : { title: `${me.name} fancies ${event.title}`, body: `${when}${event.venue ? ' · ' + event.venue : ''}. Are you in?` };
  await notify(others.map(r => r.id), { ...msg, url: '/#e-' + event.id });
}

async function createEvent(input, me, status, booking) {
  const e = cleanEvent(input);
  // Same link already in the diary: reuse it rather than duplicating.
  let existing = e.url ? await one('select * from events where url = $1 and date = $2', [e.url, e.date]) : null;
  if (!existing) existing = await findSimilar(e.title, e.date);
  if (existing) {
    if (!existing.image && e.image) await q('update events set image = $2 where id = $1', [existing.id, e.image]);
    await setStatus(existing, me, status, booking);
    return { event: existing, existed: true };
  }
  const now = Date.now();
  const ev = { id: id(9), ...e, created_by: me.id, created_at: now, updated_at: now };
  await q(`insert into events (id, title, kind, date, doors, start_time, end_time, venue, address, url, notes, image, art, created_by, created_at, updated_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [ev.id, ev.title, ev.kind, ev.date, ev.doors, ev.start_time, ev.end_time, ev.venue, ev.address, ev.url, ev.notes, ev.image, ev.art, ev.created_by, now, now]);
  const b = cleanBooking(booking || {});
  await q(`insert into attendance (event_id, member_id, status, seats, ref, price, platform, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ev.id, me.id, status, b.seats, b.ref, b.price, b.platform, now]);
  await announceNew(ev, me, status);
  return { event: ev, existed: false };
}

const words = s => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length > 2 && !['the', 'and', 'live', 'tour', 'presents', 'with'].includes(w)));
async function findSimilar(title, date) {
  const same = await q('select * from events where date = $1', [date]);
  const a = words(title);
  return same.find(e => { const b = words(e.title); let n = 0; for (const w of a) if (b.has(w)) n++; return n > 0 && n >= Math.min(a.size, b.size) / 2; }) || null;
}

async function listEvents(me) {
  const since = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const events = await q('select * from events where date >= $1 order by date, start_time', [since]);
  const att = await q('select a.* from attendance a join events e on e.id = a.event_id where e.date >= $1', [since]);
  const by = {};
  for (const a of att) {
    (by[a.event_id] ||= []).push({ member_id: a.member_id, status: a.status });
    if (a.member_id === me.id) {
      const ev = events.find(e => e.id === a.event_id);
      if (ev) ev.mine = { status: a.status, seats: a.seats, ref: a.ref, price: a.price, platform: a.platform };
    }
  }
  return events.map(e => ({ ...e, people: by[e.id] || [] }));
}

// ---------- reading links, emails and screenshots ----------
async function parseMaterial({ text, url, images }) {
  const content = [];
  const imgs = Array.isArray(images) ? images.slice(0, 3) : [];
  for (const im of imgs) {
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(im || '');
    if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  const link = httpsUrl(str(url, 500)) || (/(https:\/\/[^\s<>"']+)/.exec(text || '') || [])[1] || '';
  let page = '', image = '';
  if (link) { try { ({ text: page, image } = await pageText(link)); } catch { page = ''; } }
  const t = str(text, 40000);
  if (!content.length && !t && !page) {
    if (link) return { title: '', kind: 'other', date: '', url: link, unread: true };
    fail(400, 'Paste a link, the ticket email, or add a screenshot.');
  }
  content.push({ type: 'text', text: [link && `Link: ${link}`, page && `Event page:\n${page}`, t && `Shared text or email:\n"""\n${t}\n"""`].filter(Boolean).join('\n\n') || 'The material is in the attached screenshot(s).' });
  const d = await extract(content);
  if (!d.url && link) d.url = link;
  d.image = httpsUrl(image);
  if (!page && link && !d.date) d.unread = true; // the site would not let us read the page
  return d;
}

const stripHtml = h => String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/tr>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');

async function addNotice(memberId, text) {
  await q('insert into notices (id, member_id, text, created_at) values ($1,$2,$3,$4)', [id(8), memberId, text.slice(0, 500), Date.now()]);
}

// Postmark inbound webhook (also accepts {from, subject, text, html, mailboxHash}).
async function inbound(body) {
  const hash = body.MailboxHash || body.mailboxHash || (body.ToFull || []).map(t => t.MailboxHash).find(Boolean) || '';
  const me = hash && await one('select * from members where inbox_token = $1', [hash]);
  if (!me) return { ignored: 'unknown recipient' };
  const from = String(body.From || body.from || '');
  const subject = str(body.Subject || body.subject, 300);
  const text = str(body.TextBody || body.text || '', 40000) || stripHtml(body.HtmlBody || body.html).slice(0, 40000);

  // Gmail / Outlook ask to confirm a new forwarding address by email. Show the code in the app.
  if (/forwarding-noreply@google\.com|account-security-noreply@accountprotection\.microsoft\.com/i.test(from)) {
    const code = (/confirmation code:\s*(\d+)/i.exec(text) || [])[1];
    const link = (/(https:\/\/mail(?:-settings)?\.google\.com\/[^\s<>"']+)/.exec(text) || [])[1];
    await addNotice(me.id, code ? `Gmail forwarding confirmation code: ${code}` : `Your email provider sent a forwarding confirmation.${link ? ' Link: ' + link : ''}`);
    await notify([me.id], { title: 'Forwarding confirmation', body: code ? `Your Gmail code is ${code}` : 'Open the diary to finish setting up forwarding.', url: '/#me' });
    return { confirmation: true };
  }

  const d = await extract([{ type: 'text', text: `Email from: ${from}\nSubject: ${subject}\n\n${text}` }]);
  if (!d.is_booking || !d.title || !isDate(d.date)) return { ignored: 'not a booking' };
  if (d.date < today()) return { ignored: 'past event' };
  const { event, existed } = await createEvent({ ...d, start_time: d.start, end_time: d.end }, me, 'booked', d);
  await addNotice(me.id, `Added from your email: ${event.title}, ${niceDate(event.date)}${existed ? ' (it was already in the diary, marked as booked)' : ''}`);
  await notify([me.id], { title: `Added to the diary: ${event.title}`, body: `${niceDate(event.date)} · marked as booked`, url: '/#e-' + event.id });
  return { added: event.id };
}

// ---------- reminders (run daily) ----------
const STEPS = { 30: 'In a month', 14: 'In 2 weeks', 7: 'In 1 week', 0: 'Tonight' };
export async function runReminders(day = today()) {
  const dates = Object.keys(STEPS).map(n => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + +n); return d.toISOString().slice(0, 10); });
  const events = await q('select * from events where date = any($1)', [dates]);
  let count = 0;
  for (const e of events) {
    const n = daysBetween(day, e.date);
    const people = await q(`select a.member_id, a.status, a.seats, m.name from attendance a join members m on m.id = a.member_id where a.event_id = $1 and a.status in ('in','maybe','booked')`, [e.id]);
    const booked = people.filter(p => p.status === 'booked');
    for (const p of people) {
      if (n === 0 && p.status !== 'booked') continue;
      const fresh = await q(`insert into reminders_sent (event_id, member_id, kind) values ($1,$2,$3) on conflict do nothing returning kind`, [e.id, p.member_id, String(n)]);
      if (!fresh.length) continue;
      const with_ = booked.filter(b => b.member_id !== p.member_id).map(b => b.name);
      let title, body;
      const times = [e.doors && 'doors ' + e.doors, e.start_time && 'starts ' + e.start_time].filter(Boolean).join(', ');
      if (p.status === 'booked') {
        title = `${STEPS[n]}: ${e.title}`;
        body = [niceDate(e.date), times, e.venue, p.seats, with_.length && 'with ' + with_.join(', ')].filter(Boolean).join(' · ');
      } else {
        title = `${STEPS[n]}: ${e.title}. Not booked yet`;
        body = with_.length ? `${with_.join(', ')} ${with_.length > 1 ? 'have' : 'has'} booked. Still keen?` : 'Nobody has booked yet. Still keen?';
      }
      await notify([p.member_id], { title, body, url: '/#e-' + e.id });
      count++;
    }
  }
  return count;
}

// ---------- router ----------
export default async function handler(req, res) {
  try {
    const u = new URL(req.url, 'http://x');
    const path = '/' + (u.searchParams.get('p') ? u.searchParams.get('p') : u.pathname.replace(/^\//, '')).replace(/^\/+/, '');
    const method = req.method;
    const secure = baseUrl(req).startsWith('https');

    // Public routes
    if (method === 'GET' && path.startsWith('/cal/')) {
      const token = path.slice(5).replace(/\.ics$/, '');
      const me = await one('select * from members where cal_token = $1', [token]);
      if (!me) return send(res, 404, 'Not found');
      const rows = await q(`select e.*, a.status, a.seats, a.ref, a.platform from events e join attendance a on a.event_id = e.id
                            where a.member_id = $1 and a.status in ('in','maybe','booked') and e.date >= $2`, [me.id, new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)]);
      const all = await q(`select a.event_id, a.status, m.name from attendance a join members m on m.id = a.member_id where a.status in ('in','booked')`);
      return send(res, 200, calendar(rows, all), { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'max-age=900' });
    }
    if (path.startsWith('/api/inbound/')) {
      if (!safeEqual(path.slice(13), process.env.INBOUND_SECRET || (process.env.DATABASE_URL ? '' : 'local'))) return send(res, 404, 'Not found');
      return send(res, 200, await inbound(await readBody(req)));
    }
    if (path === '/api/cron') {
      const want = process.env.CRON_SECRET;
      if (process.env.DATABASE_URL && (!want || !safeEqual(req.headers.authorization, 'Bearer ' + want))) return send(res, 401, 'No');
      return send(res, 200, { sent: await runReminders() });
    }
    if (path === '/api/names' && method === 'POST') {
      const { code } = await readBody(req);
      if (!safeEqual(code, INVITE())) fail(403, 'That invite link isn’t valid. Ask for the latest one.');
      return send(res, 200, { names: (await q('select name from members order by lower(name)')).map(r => r.name) });
    }
    if (path === '/api/join' && method === 'POST') {
      const { code, name, pin } = await readBody(req);
      if (!safeEqual(code, INVITE())) fail(403, 'That invite link isn’t valid. Ask for the latest one.');
      const n = str(name, 30);
      if (!n) fail(400, 'Add your name.');
      if (!/^\d{4}$/.test(pin || '')) fail(400, 'Choose a 4-digit PIN.');
      if (await one('select id from members where lower(name) = lower($1)', [n])) fail(409, 'Someone already uses that name. Pick “I’ve been here before” or choose another name.');
      const mid = id(9);
      await q('insert into members (id, name, pin_hash, inbox_token, cal_token, created_at) values ($1,$2,$3,$4,$5,$6)', [mid, n, hashPin(pin), id(6).toLowerCase().replace(/[^a-z0-9]/g, 'x'), id(18), Date.now()]);
      return send(res, 200, { ok: true }, { 'set-cookie': sessionCookie(mid, secure) });
    }
    if (path === '/api/login' && method === 'POST') {
      const { code, name, pin } = await readBody(req);
      if (!safeEqual(code, INVITE())) fail(403, 'That invite link isn’t valid. Ask for the latest one.');
      const m = await one('select * from members where lower(name) = lower($1)', [str(name, 30)]);
      if (!m) fail(404, 'No one with that name yet.');
      if (m.locked_until > Date.now()) fail(429, 'Too many wrong PINs. Try again in 15 minutes.');
      if (!checkPin(String(pin || ''), m.pin_hash)) {
        await q('update members set fails = fails + 1, locked_until = case when fails + 1 >= 5 then $2::bigint else 0 end where id = $1', [m.id, Date.now() + 15 * 6e4]);
        fail(401, 'Wrong PIN.');
      }
      await q('update members set fails = 0, locked_until = 0 where id = $1', [m.id]);
      return send(res, 200, { ok: true }, { 'set-cookie': sessionCookie(m.id, secure) });
    }
    if (path === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'set-cookie': clearCookie() });

    // Signed-in routes
    const mid = readSession(req.headers.cookie);
    const me = mid && await one('select id, name, inbox_token, cal_token from members where id = $1', [mid]);
    if (!me) fail(401, 'Not signed in');

    if (path === '/api/me' && method === 'GET') {
      const members = await q('select id, name from members order by lower(name)');
      return send(res, 200, { me: { id: me.id, name: me.name }, members, events: await listEvents(me), today: today() });
    }
    if (path === '/api/settings' && method === 'GET') {
      const addr = process.env.INBOUND_ADDRESS || '';
      const notices = await q('select id, text, created_at from notices where member_id = $1 order by created_at desc limit 10', [me.id]);
      const base = baseUrl(req);
      return send(res, 200, {
        calendarUrl: `${base}/cal/${me.cal_token}.ics`,
        inboxAddress: addr ? addr.replace('@', `+${me.inbox_token}@`) : '',
        inviteUrl: `${base}/?join=${encodeURIComponent(INVITE())}`,
        vapidKey: process.env.VAPID_PUBLIC_KEY || '',
        notices,
      });
    }
    if (path === '/api/push' && method === 'POST') {
      const { subscription } = await readBody(req);
      if (!subscription?.endpoint || !/^https:\/\//.test(subscription.endpoint) || !subscription.keys) fail(400, 'Bad subscription');
      await q('insert into push_subs (endpoint, member_id, sub) values ($1,$2,$3) on conflict (endpoint) do update set member_id = excluded.member_id, sub = excluded.sub', [subscription.endpoint, me.id, JSON.stringify(subscription)]);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/parse' && method === 'POST') {
      return send(res, 200, await parseMaterial(await readBody(req)));
    }
    if (path === '/api/events' && method === 'POST') {
      const b = await readBody(req);
      const status = STATUSES.includes(b.status) && b.status !== 'out' ? b.status : 'in';
      const { event, existed } = await createEvent(b.event || {}, me, status, b.booking);
      return send(res, 200, { id: event.id, existed, clashes: await clashes(me.id, event.date, event.id) });
    }
    const m = /^\/api\/events\/([\w-]+)(\/status)?$/.exec(path);
    if (m) {
      const ev = await one('select * from events where id = $1', [m[1]]);
      if (!ev) fail(404, 'That plan has been deleted.');
      if (m[2] && method === 'POST') {
        const b = await readBody(req);
        const status = b.status === null || b.status === '' ? null : STATUSES.includes(b.status) ? b.status : fail(400, 'Bad status');
        await setStatus(ev, me, status, b.booking);
        return send(res, 200, { ok: true, clashes: status === 'in' || status === 'booked' ? await clashes(me.id, ev.date, ev.id) : [] });
      }
      if (!m[2] && method === 'PATCH') {
        const e = cleanEvent(await readBody(req), ev);
        await q(`update events set title=$2, kind=$3, date=$4, doors=$5, start_time=$6, end_time=$7, venue=$8, address=$9, url=$10, notes=$11, image=$12, art=$13, updated_at=$14 where id=$1`,
          [ev.id, e.title, e.kind, e.date, e.doors, e.start_time, e.end_time, e.venue, e.address, e.url, e.notes, e.image, e.art, Date.now()]);
        if (e.date !== ev.date) await q('delete from reminders_sent where event_id = $1', [ev.id]);
        return send(res, 200, { ok: true });
      }
      if (!m[2] && method === 'DELETE') {
        await q('delete from events where id = $1', [ev.id]);
        return send(res, 200, { ok: true });
      }
    }
    fail(404, 'Not found');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    if (e instanceof ReadError) return send(res, 422, { error: e.message });
    if (e instanceof SyntaxError) return send(res, 400, { error: 'Bad request' });
    if (e instanceof Anthropic.APIError) { console.error(e); return send(res, 502, { error: 'Couldn’t read that right now. Try again, or fill it in by hand.' }); }
    console.error(e);
    return send(res, 500, { error: 'Something went wrong. Try again.' });
  }
}
