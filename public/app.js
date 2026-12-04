{
const KINDS = { gig: ['Gig', '#2b3bf0'], club: ['Club night', '#7b2ff0'], theatre: ['Theatre', '#d81e5b'], comedy: ['Comedy', '#c2410c'], gallery: ['Gallery', '#0e9384'], dinner: ['Dinner', '#b7791f'], other: ['Other', '#6b6f85'] };
const STATUS_LABEL = { booked: 'Booked', in: 'I’m in', maybe: 'Maybe', out: 'Not for me' };
const SENDERS = ['dice.fm', 'ra.co', 'residentadvisor.net', 'seetickets.com', 'barbican.org.uk', 'ticketmaster.co.uk', 'eventbrite.com', 'skiddle.com', 'axs.com', 'gigantic.com', 'fatsoma.com', 'nationaltheatre.org.uk', 'atgtickets.com', 'todaytix.com', 'southbankcentre.co.uk', 'sadlerswells.com', 'opentable.com', 'designmynight.com'];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const httpsUrl = u => /^https:\/\//i.test(u || '') ? u : '';
const parseD = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const kind = e => KINDS[e.kind] ? e.kind : 'other';
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

let me = null, members = [], events = [], today = '', filter = 'all', openId = null, bookingFor = null, clashFor = {};
let editId = null, stage = 'in', confirmDel = false, shots = [], settings = null;

async function api(path, opts = {}) {
  const r = await fetch(path, { method: opts.method || 'GET', headers: opts.body ? { 'content-type': 'application/json' } : {}, body: opts.body && JSON.stringify(opts.body), credentials: 'same-origin' });
  let data = {}; try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong. Check your connection.'); e.status = r.status; throw e; }
  return data;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 4500); }
const nameOf = id => (members.find(m => m.id === id) || {}).name || 'Someone';
const dayLabel = d => parseD(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
function countdown(d) { const n = Math.round((parseD(d) - parseD(today)) / 864e5); return n === 0 ? 'Tonight' : n === 1 ? 'Tomorrow' : n < 14 ? `In ${n} days` : n < 60 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30)} months`; }
const timeLine = e => [e.venue, e.doors && 'Doors ' + e.doors, e.start_time && 'Starts ' + e.start_time].filter(Boolean).join(' · ');
const sortKey = e => e.date + (e.start_time || e.doors || '99');

/* ---------- join ---------- */
const params = new URLSearchParams(location.search);
if (params.get('join')) { store.set('cd_code', params.get('join')); history.replaceState(null, '', '/' + location.hash); }
const code = () => store.get('cd_code') || '';
let returning = false;
async function showJoin() {
  $('#appView').hidden = true; $('#joinView').hidden = false;
  if (!code()) { $('#joinForm').hidden = true; $('#noCode').hidden = false; return; }
  try {
    const { names } = await api('/api/names', { method: 'POST', body: { code: code() } });
    $('#jPick').innerHTML = names.map(n => `<option>${esc(n)}</option>`).join('');
    $('#jSwap').hidden = !names.length;
  } catch (e) { $('#jMsg').textContent = e.message; $('#jMsg').classList.add('err'); }
}
$('#jSwap').onclick = () => {
  returning = !returning;
  $('#newBox').hidden = returning; $('#oldBox').hidden = !returning;
  $('#jPinLab').textContent = returning ? 'Your PIN' : 'Choose a 4-digit PIN';
  $('#jGo').textContent = returning ? 'Sign in' : 'Join';
  $('#jSwap').textContent = returning ? 'I’m new here' : 'I’ve been here before';
  $('#jMsg').textContent = '';
};
$('#joinForm').onsubmit = async ev => {
  ev.preventDefault();
  const pin = $('#jPin').value.trim(), m = $('#jMsg'); m.classList.add('err');
  if (!/^\d{4}$/.test(pin)) { m.textContent = 'The PIN is 4 numbers.'; return; }
  $('#jGo').disabled = true;
  try {
    await api(returning ? '/api/login' : '/api/join', { method: 'POST', body: { code: code(), name: returning ? $('#jPick').value : $('#jName').value, pin } });
    await load(); start();
  } catch (e) { m.textContent = e.message; }
  $('#jGo').disabled = false;
};

/* ---------- data ---------- */
async function load() {
  const d = await api('/api/me');
  me = d.me; members = d.members; events = d.events; today = d.today;
}
let polling;
function start() {
  $('#joinView').hidden = true; $('#appView').hidden = false;
  render(); route();
  clearInterval(polling);
  polling = setInterval(() => { if (document.visibilityState === 'visible' && $('#addVeil').hidden) refresh(); }, 30000);
  registerSW();
  handleShare();
}
async function refresh() { try { await load(); render(); } catch (e) { if (e.status === 401) showJoin(); } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me) refresh(); });

/* ---------- render ---------- */
const mine = e => e.mine?.status || '';
const FILTERS = {
  all: ['Coming up', e => e.date >= today && mine(e) !== 'out'],
  mine: ['My plans', e => e.date >= today && ['in', 'booked'].includes(mine(e))],
  new: ['Not answered', e => e.date >= today && !mine(e)],
  past: ['Been there', e => e.date < today && ['in', 'booked'].includes(mine(e))],
  out: ['Not for me', e => e.date >= today && mine(e) === 'out'],
};
function render() {
  // next up: my nearest booked (or in) plan
  const up = events.filter(e => e.date >= today && ['booked', 'in'].includes(mine(e))).sort((a, b) => (mine(b) === 'booked') - (mine(a) === 'booked') || sortKey(a).localeCompare(sortKey(b)));
  const soonest = events.filter(e => e.date >= today && mine(e) === 'booked').sort((a, b) => sortKey(a).localeCompare(sortKey(b)))[0] || up[0];
  if (soonest) {
    const d = parseD(soonest.date), k = KINDS[kind(soonest)];
    const others = soonest.people.filter(p => p.member_id !== me.id && p.status === 'booked').map(p => nameOf(p.member_id));
    $('#next').innerHTML = `<div class="stub" style="--k:${k[1]}" data-open="${esc(soonest.id)}" role="button" tabindex="0">
      <div class="d"><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { month: 'short' })}</span></div>
      <div class="b"><span class="lab">${mine(soonest) === 'booked' ? 'Next up' : 'Not booked yet'} · ${k[0]}</span><h2>${esc(soonest.title)}</h2><span>${esc(timeLine(soonest))}</span>
      ${others.length ? `<span class="lab">With ${esc(others.join(', '))}</span>` : ''}<span class="cd">${countdown(soonest.date)}</span></div></div>`;
  } else $('#next').innerHTML = `<div class="stub none"><div><h2>Nothing lined up yet</h2><p style="margin:6px 0 0">Your next night out will show here.</p></div></div>`;

  $('#chips').innerHTML = Object.entries(FILTERS).map(([k, [label, fn]]) => {
    const n = events.filter(fn).length;
    if ((k === 'out' || k === 'past') && !n) return '';
    return `<button class="chip" data-f="${k}" aria-pressed="${filter === k}">${label}${k === 'new' && n ? `<span class="n">${n}</span>` : ''}</button>`;
  }).join('');

  let list = events.filter(FILTERS[filter][1]).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  if (filter === 'past') list.reverse();
  if (!list.length) {
    $('#list').innerHTML = `<p class="empty">${filter === 'all' ? 'Nothing here yet. Tap “+ Add something” and paste a link to a gig you fancy.' : filter === 'new' ? 'You’ve answered everything.' : 'Nothing here yet.'}</p>`;
    return;
  }
  let html = '', month = '';
  for (const e of list) {
    const d = parseD(e.date), m = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (m !== month) { month = m; html += `<h2 class="month">${esc(m)}</h2>`; }
    html += card(e);
  }
  $('#list').innerHTML = html;
}

function card(e) {
  const k = KINDS[kind(e)], d = parseD(e.date), open = openId === e.id, st = mine(e);
  const grp = s => e.people.filter(p => p.status === s).map(p => p.member_id === me.id ? 'you' : nameOf(p.member_id));
  const booked = grp('booked'), keen = grp('in'), maybe = grp('maybe');
  const ppl = [booked.length && `<span><b>Booked:</b> ${esc(booked.join(', '))}</span>`, keen.length && `<span><b>In:</b> ${esc(keen.join(', '))}</span>`, maybe.length && `<span><b>Maybe:</b> ${esc(maybe.join(', '))}</span>`].filter(Boolean).join('');
  const url = httpsUrl(e.url);
  const det = [['Venue', e.venue], ['Address', e.address], ['Doors / arrive', e.doors], ['Starts', e.start_time], ['Ends', e.end_time], ['Notes', e.notes], ['Added by', e.created_by === me.id ? 'you' : nameOf(e.created_by)]].filter(r => r[1]);
  const priv = st === 'booked' ? [['My seats', e.mine.seats], ['Ticket is in', e.mine.platform], ['Booking ref', e.mine.ref], ['Paid', e.mine.price]].filter(r => r[1]) : [];
  const clash = clashFor[e.id];
  return `<article class="ev" id="e-${esc(e.id)}" style="--k:${k[1]}" data-id="${esc(e.id)}">
   <button class="head" data-act="toggle" aria-expanded="${open}">
    <div class="when"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span></div>
    <div class="what"><span class="tag">${k[0]}</span>${e.date >= today ? `<span class="tag" style="background:none;padding:0">${countdown(e.date)}</span>` : ''}<h3>${esc(e.title)}</h3><p>${esc(timeLine(e))}</p></div>
   </button>
   <div class="ppl">${ppl || '<span class="none">No one has answered yet</span>'}</div>
   ${clash ? `<p class="clash">Heads up: you’re also down for ${esc(clash)} that day.</p>` : ''}
   ${e.date >= today ? `<div class="seg" role="group" aria-label="Your answer">${['booked', 'in', 'maybe', 'out'].map(s => `<button data-act="st" data-s="${s}" class="${s}" aria-pressed="${st === s}">${STATUS_LABEL[s]}</button>`).join('')}</div>` : ''}
   ${bookingFor === e.id ? `<div class="book">
     <input data-b="seats" placeholder="Seats / tickets" maxlength="120" value="${esc(e.mine?.seats)}" aria-label="Seats or tickets">
     <input data-b="platform" placeholder="Ticket is in (app)" maxlength="60" value="${esc(e.mine?.platform)}" aria-label="Which app the ticket is in">
     <input data-b="ref" placeholder="Booking ref (only you see it)" maxlength="80" value="${esc(e.mine?.ref)}" aria-label="Booking reference">
     <input data-b="price" placeholder="Price (only you see it)" maxlength="40" value="${esc(e.mine?.price)}" aria-label="Price">
     <div class="row full"><button class="btn pri" data-act="saveBooking">Save ticket details</button><button class="btn" data-act="skipBooking">Skip</button></div></div>` : ''}
   ${open ? `<div class="more">
     <dl>${det.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b).replace(/\n/g, '<br>')}</dd>`).join('')}${url ? `<dt>Link</dt><dd><a href="${esc(url)}" target="_blank" rel="noopener">Open event page</a></dd>` : ''}</dl>
     ${priv.length ? `<dl>${priv.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}</dl><p class="private">Only you can see your booking ref and price.</p>` : ''}
     <div class="row"><a class="btn wa" href="${esc(waLink(e))}" target="_blank" rel="noopener">Share on WhatsApp</a>
     ${st === 'booked' ? `<button class="btn" data-act="editBooking">Ticket details</button>` : ''}
     <button class="btn" data-act="edit">Edit</button></div>
   </div>` : ''}
  </article>`;
}

function waLink(e) {
  const st = mine(e);
  const lead = st === 'booked' ? `I’ve booked ${e.title}` : `Anyone fancy ${e.title}?`;
  const line = [dayLabel(e.date), e.venue].filter(Boolean).join(', ');
  return 'https://wa.me/?text=' + encodeURIComponent(`${lead} ${line}.\n${httpsUrl(e.url) ? e.url + '\n' : ''}Say if you’re in: ${location.origin}/#e-${e.id}`);
}

/* ---------- list actions ---------- */
$('#chips').addEventListener('click', ev => { const b = ev.target.closest('[data-f]'); if (b) { filter = b.dataset.f; render(); } });
$('#next').addEventListener('click', ev => { const s = ev.target.closest('[data-open]'); if (s) openEvent(s.dataset.open); });
$('#next').addEventListener('keydown', ev => { if (ev.key === 'Enter') { const s = ev.target.closest('[data-open]'); if (s) openEvent(s.dataset.open); } });
function openEvent(id) {
  const e = events.find(x => x.id === id); if (!e) return;
  if (!FILTERS[filter][1](e)) filter = e.date < today ? 'past' : mine(e) === 'out' ? 'out' : 'all';
  openId = id; render();
  const el = document.getElementById('e-' + id);
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
}

$('#list').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('.ev').dataset.id, e = events.find(x => x.id === id); if (!e) return;
  const act = b.dataset.act;
  if (act === 'toggle') { openId = openId === id ? null : id; render(); return; }
  if (act === 'edit') { openSheet(e); return; }
  if (act === 'editBooking') { bookingFor = id; render(); return; }
  if (act === 'skipBooking') { bookingFor = null; render(); return; }
  if (act === 'saveBooking') {
    const booking = {}; for (const i of b.closest('.book').querySelectorAll('[data-b]')) booking[i.dataset.b] = i.value;
    b.disabled = true;
    try { await api(`/api/events/${id}/status`, { method: 'POST', body: { status: 'booked', booking } }); bookingFor = null; await refresh(); toast('Ticket details saved.'); }
    catch (err) { toast(err.message); b.disabled = false; }
    return;
  }
  if (act === 'st') {
    const s = b.dataset.s, next = mine(e) === s ? null : s;
    // update instantly, then save
    const prev = e.mine; e.mine = next ? { ...(e.mine || {}), status: next } : null;
    e.people = e.people.filter(p => p.member_id !== me.id).concat(next ? [{ member_id: me.id, status: next }] : []);
    bookingFor = next === 'booked' ? id : null;
    delete clashFor[id];
    render();
    try {
      const r = await api(`/api/events/${id}/status`, { method: 'POST', body: { status: next } });
      if (r.clashes?.length) { clashFor[id] = r.clashes.map(c => c.title).join(' and '); render(); }
      if (next === 'booked') toast('Marked as booked. Anyone interested has been told.');
      else if (next === 'out') toast('Hidden. Find it under “Not for me”.');
    } catch (err) { e.mine = prev; toast(err.message); refresh(); }
  }
});

/* ---------- add / edit sheet ---------- */
const F = ['title', 'kind', 'date', 'doors', 'start', 'end', 'venue', 'address', 'url', 'notes'];
$('#e_kind').innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('');
function setStage(s) { stage = s; for (const b of $('#stage').children) b.setAttribute('aria-pressed', b.dataset.s === s); $('#bookBox').hidden = s !== 'booked'; }
$('#stage').onclick = ev => { const b = ev.target.closest('[data-s]'); if (b) setStage(b.dataset.s); };
function fill(d) {
  for (const f of F) $('#e_' + f).value = d[f] || (f === 'kind' ? 'gig' : '');
  for (const f of ['seats', 'platform', 'ref', 'price']) $('#b_' + f).value = d[f] || '';
}
function showStep(n) { for (const i of [1, 2, 3]) $('#step' + i).hidden = i !== n; }
function openSheet(e) {
  editId = e ? e.id : null; confirmDel = false; shots = [];
  $('#addTitle').textContent = e ? 'Edit plan' : 'Add something';
  $('#paste').value = ''; $('#shots').value = ''; $('#shotMsg').textContent = ''; $('#readMsg').textContent = ''; $('#saveMsg').textContent = '';
  $('#delBtn').hidden = !e; $('#delBtn').textContent = 'Delete';
  $('#stageBox').hidden = !!e;
  if (e) { fill({ ...e, start: e.start_time, end: e.end_time }); showStep(2); $('#step2Sub').textContent = 'Changes are seen by everyone.'; }
  else { fill({}); setStage('in'); showStep(1); }
  $('#addVeil').hidden = false;
  (e ? $('#e_title') : $('#paste')).focus();
}
function closeSheets() { $('#addVeil').hidden = true; $('#meVeil').hidden = true; if (location.hash === '#me') history.replaceState(null, '', location.pathname); }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheets);
for (const v of ['#addVeil', '#meVeil']) $(v).addEventListener('click', ev => { if (ev.target === $(v)) closeSheets(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeSheets(); });
$('#addBtn').onclick = () => openSheet(null);
$('#byHand').onclick = () => { $('#step2Sub').textContent = 'Fill in what you know.'; showStep(2); $('#e_title').focus(); };

async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return null;
  const s = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
function addShots(files) {
  const imgs = [...files].filter(f => f.type.startsWith('image/')).slice(0, 3);
  if (!imgs.length) return false;
  shots = imgs; $('#shotMsg').textContent = `${imgs.length} screenshot${imgs.length > 1 ? 's' : ''} added`;
  return true;
}
$('#shots').onchange = () => addShots($('#shots').files);
$('#paste').addEventListener('paste', ev => { if (addShots(ev.clipboardData?.files || [])) ev.preventDefault(); });

$('#readBtn').onclick = async () => {
  const text = $('#paste').value.trim(), msg = $('#readMsg'); msg.classList.remove('err');
  if (!text && !shots.length) { msg.textContent = 'Paste something or add a screenshot first. Or fill it in by hand.'; return; }
  $('#readBtn').disabled = true; msg.textContent = 'Reading…';
  try {
    const images = (await Promise.all(shots.map(shrink))).filter(Boolean);
    const url = (/(https:\/\/[^\s<>"']+)/.exec(text) || [])[1] || '';
    const d = await api('/api/parse', { method: 'POST', body: { text, url, images } });
    fill(d); setStage(d.is_booking ? 'booked' : 'in');
    $('#step2Sub').textContent = d.unread && !d.title ? 'That site wouldn’t let us read the page. Add the name and date, or try a screenshot.' : 'Check the details, then save.';
    showStep(2); $(d.title ? '#e_date' : '#e_title').focus();
  } catch (e) { msg.classList.add('err'); msg.textContent = e.message; }
  $('#readBtn').disabled = false;
};

$('#addForm').onsubmit = async ev => {
  ev.preventDefault();
  if ($('#step2').hidden) return;
  const d = {}; for (const f of F) d[f] = $('#e_' + f).value.trim();
  const m = $('#saveMsg'); m.classList.add('err');
  if (!d.title) { m.textContent = 'Add a name for the plan.'; $('#e_title').focus(); return; }
  if (!d.date) { m.textContent = 'Add a date.'; $('#e_date').focus(); return; }
  if (d.url && !httpsUrl(d.url)) { m.textContent = 'The link should start with https://'; $('#e_url').focus(); return; }
  const event = { ...d, start_time: d.start, end_time: d.end };
  $('#saveBtn').disabled = true; m.classList.remove('err'); m.textContent = 'Saving…';
  try {
    if (editId) {
      await api('/api/events/' + editId, { method: 'PATCH', body: event });
      closeSheets(); await refresh(); toast('Saved.');
    } else {
      const booking = {}; for (const f of ['seats', 'platform', 'ref', 'price']) booking[f] = $('#b_' + f).value;
      const r = await api('/api/events', { method: 'POST', body: { event, status: stage, booking } });
      await refresh();
      const e = events.find(x => x.id === r.id);
      $('#doneText').textContent = r.existed ? 'That one was already in the diary, so you’ve been added to it.' : stage === 'booked' ? 'Added as booked. Everyone’s been notified.' : 'Added. Everyone’s been asked if they’re in.';
      $('#doneClash').textContent = r.clashes?.length ? `Heads up: you’re also down for ${r.clashes.map(c => c.title).join(' and ')} that day.` : '';
      if (r.clashes?.length) clashFor[r.id] = r.clashes.map(c => c.title).join(' and ');
      $('#waBtn').href = e ? waLink(e) : '#';
      showStep(3); openId = r.id; filter = 'all'; render();
    }
  } catch (e) { m.classList.add('err'); m.textContent = e.message; }
  $('#saveBtn').disabled = false;
};
$('#delBtn').onclick = async () => {
  if (!confirmDel) { confirmDel = true; $('#delBtn').textContent = 'Tap again to delete for everyone'; return; }
  try { await api('/api/events/' + editId, { method: 'DELETE' }); closeSheets(); openId = null; await refresh(); toast('Deleted.'); }
  catch (e) { $('#saveMsg').textContent = e.message; }
};

/* ---------- share target (Android) ---------- */
function handleShare() {
  if (location.pathname !== '/share') return;
  const p = new URLSearchParams(location.search);
  const text = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join('\n');
  history.replaceState(null, '', '/');
  if (!text) return;
  openSheet(null); $('#paste').value = text; $('#readBtn').click();
}

/* ---------- me / settings ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
async function openMe() {
  $('#meName').textContent = me.name;
  $('#meVeil').hidden = false;
  $('#installSec').hidden = standalone;
  $('#installText').textContent = isIOS
    ? 'In Safari, tap the Share button, then “Add to Home Screen”. On iPhone, notifications only work once it’s on your home screen.'
    : 'In Chrome, open the ⋮ menu and choose “Install app” or “Add to Home screen”. Then you can share Dice and RA links straight to the diary from the Share button.';
  try { settings = await api('/api/settings'); } catch (e) { toast(e.message); return; }
  $('#notices').innerHTML = settings.notices.map(n => `<div class="notice">${esc(n.text)}</div>`).join('');
  $('#calSub').href = settings.calendarUrl.replace(/^https?:/, 'webcal:');
  $('#mailSec').hidden = !settings.inboxAddress;
  $('#inbox').textContent = settings.inboxAddress;
  $('#filterQ').textContent = `from:(${SENDERS.join(' OR ')})`;
  $('#inviteWa').href = 'https://wa.me/?text=' + encodeURIComponent(`Join our culture diary, for gigs, theatre and more. Open this on your phone: ${settings.inviteUrl}`);
  updatePushUI();
}
$('#meBtn').onclick = () => { history.replaceState(null, '', '#me'); openMe(); };
async function copy(t, what) { try { await navigator.clipboard.writeText(t); toast(what + ' copied.'); } catch { toast('Couldn’t copy. Press and hold to copy it instead.'); } }
$('#calCopy').onclick = () => copy(settings.calendarUrl, 'Calendar link');
$('#inboxCopy').onclick = () => copy(settings.inboxAddress, 'Address');
$('#inviteCopy').onclick = () => copy(settings.inviteUrl, 'Invite link');
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); closeSheets(); me = null; showJoin(); };

/* ---------- notifications ---------- */
let swReg = null;
async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try { swReg = await navigator.serviceWorker.register('/sw.js'); } catch {}
}
async function updatePushUI() {
  const btn = $('#pushBtn'), m = $('#pushMsg'); m.textContent = ''; btn.hidden = false;
  if (!settings?.vapidKey) { btn.hidden = true; m.textContent = 'Notifications aren’t set up on this diary yet.'; return; }
  if (!('PushManager' in window) || !swReg) { btn.hidden = true; m.textContent = isIOS && !standalone ? 'Add the diary to your home screen first (see above), then open it from there.' : 'This browser can’t do notifications.'; return; }
  const sub = await swReg.pushManager.getSubscription();
  if (sub && Notification.permission === 'granted') { btn.hidden = true; m.textContent = 'Notifications are on for this phone.'; }
  else if (Notification.permission === 'denied') { btn.hidden = true; m.textContent = 'Notifications are blocked. Allow them for this site in your phone’s settings.'; }
}
const b64 = s => { const p = '='.repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
$('#pushBtn').onclick = async () => {
  const m = $('#pushMsg');
  try {
    if (await Notification.requestPermission() !== 'granted') { m.textContent = 'Notifications weren’t allowed.'; return; }
    const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(settings.vapidKey) });
    await api('/api/push', { method: 'POST', body: { subscription: sub.toJSON() } });
    updatePushUI(); toast('Notifications are on.');
  } catch (e) { m.textContent = 'Couldn’t turn on notifications: ' + (e.message || 'unknown error'); }
};

/* ---------- routing ---------- */
function route() {
  const h = location.hash;
  if (h === '#me') openMe();
  else if (h.startsWith('#e-')) openEvent(h.slice(3));
}
addEventListener('hashchange', () => me && route());

/* ---------- start ---------- */
(async () => {
  try { await load(); start(); }
  catch (e) { if (e.status === 401) showJoin(); else { $('#joinView').hidden = false; $('#joinSub').textContent = 'Can’t reach the diary. Check your connection and reload.'; $('#joinForm').hidden = true; } }
})();
}
