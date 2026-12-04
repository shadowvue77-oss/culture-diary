import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
process.env.MOCK_CLAUDE = '1';
const { default: handler, runReminders } = await import('../lib/app.js');
const { sent } = await import('../lib/push.js');
const { today } = await import('../lib/util.js');

let server, base;
before(async () => { server = http.createServer(handler); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
after(() => server.close());

const plus = n => { const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
async function call(path, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const setC = r.headers.get('set-cookie');
  const t = await r.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data, cookie: setC && setC.split(';')[0] };
}
const S = {};

test('join with invite code, PIN rules, login', async () => {
  assert.equal((await call('/api/join', { method: 'POST', body: { code: 'wrong', name: 'Alex', pin: '1234' } })).status, 403);
  assert.equal((await call('/api/join', { method: 'POST', body: { code: 'local', name: 'Alex', pin: '12' } })).status, 400);
  S.alex = (await call('/api/join', { method: 'POST', body: { code: 'local', name: 'Alex', pin: '1234' } })).cookie;
  S.sam = (await call('/api/join', { method: 'POST', body: { code: 'local', name: 'Sam', pin: '5555' } })).cookie;
  S.jo = (await call('/api/join', { method: 'POST', body: { code: 'local', name: 'Jo', pin: '0000' } })).cookie;
  assert.equal((await call('/api/join', { method: 'POST', body: { code: 'local', name: 'alex', pin: '1111' } })).status, 409);
  assert.equal((await call('/api/login', { method: 'POST', body: { code: 'local', name: 'alex', pin: '9999' } })).status, 401);
  const ok = await call('/api/login', { method: 'POST', body: { code: 'local', name: 'alex', pin: '1234' } });
  assert.equal(ok.status, 200); assert.ok(ok.cookie);
  assert.equal((await call('/api/me')).status, 401);
  assert.deepEqual((await call('/api/names', { method: 'POST', body: { code: 'local' } })).data.names, ['Alex', 'Jo', 'Sam']);
});

test('stage 1: share an idea, group gets pinged', async () => {
  sent.length = 0;
  const parsed = await call('/api/parse', { method: 'POST', cookie: S.alex, body: { text: `Check this out MOCK{"is_booking":false,"is_event":true,"title":"Fontaines D.C.","kind":"gig","date":"${plus(30)}","doors":"19:00","start":"20:30","end":"","venue":"O2 Academy Brixton","address":"","url":"https://dice.fm/event/abc","notes":"","platform":"DICE","seats":"","ref":"","price":""}END` } });
  assert.equal(parsed.status, 200); assert.equal(parsed.data.title, 'Fontaines D.C.');
  const r = await call('/api/events', { method: 'POST', cookie: S.alex, body: { event: parsed.data, status: 'in' } });
  assert.equal(r.status, 200); S.ev = r.data.id;
  assert.equal(sent.length, 2);
  assert.match(sent[0].title, /Alex fancies Fontaines/);
  // Same link again doesn't duplicate
  const again = await call('/api/events', { method: 'POST', cookie: S.sam, body: { event: { ...parsed.data, start_time: '20:30' }, status: 'maybe' } });
  assert.equal(again.data.id, S.ev); assert.equal(again.data.existed, true);
});

test('stage 2: booking pings the keen people; booking ref stays private; clash warning', async () => {
  sent.length = 0;
  await call(`/api/events/${S.ev}/status`, { method: 'POST', cookie: S.jo, body: { status: 'out' } });
  await call(`/api/events/${S.ev}/status`, { method: 'POST', cookie: S.alex, body: { status: 'booked', booking: { seats: '1 × standing', ref: 'DICE-999' } } });
  assert.deepEqual(sent.map(s => s.to).length, 1); // only Sam (maybe), not Jo (out)
  assert.match(sent[0].title, /Alex booked Fontaines/);
  const samView = (await call('/api/me', { cookie: S.sam })).data.events.find(e => e.id === S.ev);
  assert.equal(JSON.stringify(samView).includes('DICE-999'), false);
  const alexView = (await call('/api/me', { cookie: S.alex })).data.events.find(e => e.id === S.ev);
  assert.equal(alexView.mine.ref, 'DICE-999');
  const other = await call('/api/events', { method: 'POST', cookie: S.alex, body: { event: { title: 'Hamlet', kind: 'theatre', date: plus(30) }, status: 'in' } });
  assert.equal(other.data.clashes.length, 1); assert.equal(other.data.clashes[0].title, 'Fontaines D.C.');
});

test('forwarded booking email is added and marked booked; newsletters ignored', async () => {
  const settings = (await call('/api/settings', { cookie: S.sam })).data;
  assert.match(settings.calendarUrl, /\/cal\/.+\.ics$/);
  const me = (await call('/api/me', { cookie: S.sam })).data.me;
  const { one } = await import('../lib/db.js');
  const tok = (await one('select inbox_token from members where id=$1', [me.id])).inbox_token;
  const news = await call('/api/inbound/local', { method: 'POST', body: { MailboxHash: tok, From: 'news@dice.fm', Subject: 'This week', TextBody: 'Gigs you might like' } });
  assert.equal(news.data.ignored, 'not a booking');
  const mail = await call('/api/inbound/local', { method: 'POST', body: { MailboxHash: tok, From: 'tickets@dice.fm', Subject: 'You’re going!', TextBody: `MOCK{"is_booking":true,"is_event":true,"title":"Fontaines DC","kind":"gig","date":"${plus(30)}","doors":"19:00","start":"","end":"","venue":"O2 Brixton","address":"","url":"","notes":"","platform":"DICE","seats":"1 ticket","ref":"X1","price":"£35"}END` } });
  assert.ok(mail.data.added);
  assert.equal(mail.data.added, S.ev); // matched the existing plan instead of duplicating
  const ev = (await call('/api/me', { cookie: S.sam })).data.events.find(e => e.id === S.ev);
  assert.equal(ev.mine.status, 'booked'); assert.equal(ev.mine.ref, 'X1');
  const gm = await call('/api/inbound/local', { method: 'POST', body: { MailboxHash: tok, From: 'Gmail Team <forwarding-noreply@google.com>', TextBody: 'Confirmation code: 123456789' } });
  assert.equal(gm.data.confirmation, true);
  assert.match((await call('/api/settings', { cookie: S.sam })).data.notices[0].text, /123456789/);
  assert.equal((await call('/api/inbound/wrongsecret', { method: 'POST', body: {} })).status, 404);
});

test('stage 3: reminders at 30 days, once only, different for booked vs keen', async () => {
  sent.length = 0;
  await call(`/api/events/${S.ev}/status`, { method: 'POST', cookie: S.jo, body: { status: 'in' } });
  sent.length = 0;
  const n = await runReminders();
  const mine = sent.filter(s => /Fontaines/.test(s.title));
  assert.equal(mine.length, 3);
  assert.ok(mine.some(s => /^In a month: Fontaines D\.C\.$/.test(s.title) && /with Sam/.test(s.body)));
  assert.ok(mine.some(s => /Not booked yet/.test(s.title) && /Alex, Sam have booked/.test(s.body)));
  assert.equal(await runReminders(), 0);
  assert.ok(n >= 3);
});

test('calendar feed', async () => {
  const url = (await call('/api/settings', { cookie: S.alex })).data.calendarUrl;
  const r = await fetch(base + new URL(url).pathname);
  const t = await r.text();
  assert.match(r.headers.get('content-type'), /text\/calendar/);
  assert.match(t, /SUMMARY:Fontaines D\.C\./);
  assert.match(t, /SUMMARY:Maybe: Hamlet/);
  assert.match(t, /Booking ref: DICE-999/);
  assert.match(t, /DTSTART:\d{8}T203000/);
});

test('per-event picture switch', async () => {
  const r = await call('/api/events', { method: 'POST', cookie: S.alex, body: { event: { title: 'Poster Test', kind: 'gig', date: plus(50), image: 'https://example.com/a.jpg' }, status: 'in' } });
  let ev = (await call('/api/me', { cookie: S.sam })).data.events.find(e => e.id === r.data.id);
  assert.equal(ev.art, 'image'); assert.equal(ev.image, 'https://example.com/a.jpg');
  assert.equal((await call('/api/events/' + r.data.id, { method: 'PATCH', cookie: S.sam, body: { art: 'abstract' } })).status, 200);
  ev = (await call('/api/me', { cookie: S.alex })).data.events.find(e => e.id === r.data.id);
  assert.equal(ev.art, 'abstract'); assert.equal(ev.title, 'Poster Test'); assert.equal(ev.image, 'https://example.com/a.jpg');
  await call('/api/events/' + r.data.id, { method: 'PATCH', cookie: S.sam, body: { art: 'image' } });
  assert.equal((await call('/api/me', { cookie: S.alex })).data.events.find(e => e.id === r.data.id).art, 'image');
  const bad = await call('/api/events', { method: 'POST', cookie: S.alex, body: { event: { title: 'X', date: plus(51), image: 'javascript:alert(1)' }, status: 'in' } });
  assert.equal((await call('/api/me', { cookie: S.alex })).data.events.find(e => e.id === bad.data.id).image, '');
});
