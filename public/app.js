{
const LOOKS = { salon: 'Salon', interval: 'Interval' };
const KINDS = { gig: 'Live music', club: 'Club night', theatre: 'Performance', comedy: 'Comedy', gallery: 'Exhibition', dinner: 'Dinner', other: 'Other' };
const STATUS = { booked: 'Booked', in: 'I’m in', maybe: 'Maybe', out: 'Not my vibe' };
const SENDERS = ['dice.fm', 'ra.co', 'residentadvisor.net', 'seetickets.com', 'barbican.org.uk', 'ticketmaster.co.uk', 'eventbrite.com', 'skiddle.com', 'axs.com', 'gigantic.com', 'fatsoma.com', 'nationaltheatre.org.uk', 'atgtickets.com', 'todaytix.com', 'southbankcentre.co.uk', 'sadlerswells.com', 'opentable.com', 'designmynight.com'];
const PALETTES = {
  salon: [['#f0ece4', '#e8432b', '#1a1916', '#c9c2b4'], ['#1a1916', '#f0ece4', '#e8432b'], ['#e8432b', '#fbfaf7', '#1a1916'], ['#d9d3c7', '#1a1916', '#e8432b', '#fbfaf7']],
  interval: [['#4a1f8a', '#ff6a4d', '#ffb3d1', '#7a2fd0', '#ffd36e'], ['#0f4c5c', '#5fd3c6', '#ffe3d6', '#2a8a9b'], ['#ffd36e', '#ff6a4d', '#4a1f8a'], ['#ffe3f1', '#7a2fd0', '#ff6a4d', '#5fd3c6']],
};
const AVATAR = { salon: ['#e8432b', '#1a1916', '#8a8780', '#b8412b', '#4d4a44'], interval: ['#7a2fd0', '#ff6a4d', '#2a8a9b', '#d14d9b', '#2a1d3a'] };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const httpsUrl = u => /^https:\/\//i.test(u || '') ? u : '';
const parseD = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const look = () => document.documentElement.dataset.look || 'salon';

let me = null, members = [], events = [], today = '', tab = 'diary', showOut = false, openId = null, clash = {};
let parsedArt = 'image';
function paintPreview() {
  const box = $('#prevPoster'), sw = $('#artSwitch');
  box.hidden = sw.hidden = !parsedImage;
  if (!parsedImage) return;
  box.innerHTML = parsedArt === 'abstract' ? art($('#e_title').value || 'new', $('#e_kind').value) : `<img src="${esc(parsedImage)}" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.hidden=true;document.getElementById('artSwitch').hidden=true">`;
  sw.textContent = parsedArt === 'abstract' ? 'Use event picture' : 'Use abstract poster instead';
}
let editId = null, stage = 'in', confirmDel = false, shots = [], settings = null, parsedImage = '', seen = null;

async function api(path, opts = {}) {
  const r = await fetch(path, { method: opts.method || 'GET', headers: opts.body ? { 'content-type': 'application/json' } : {}, body: opts.body && JSON.stringify(opts.body), credentials: 'same-origin' });
  let data = {}; try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong. Check your connection.'); e.status = r.status; throw e; }
  return data;
}
function toast(t, avatarId) {
  const el = $('#toast');
  el.innerHTML = (avatarId ? avatar(avatarId) : '') + `<span>${esc(t)}</span>`;
  el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 4500);
}
function confetti() {
  const box = document.createElement('div'); box.className = 'confetti';
  const cols = look() === 'salon' ? ['#e8432b', '#1a1916', '#c9c2b4'] : ['#7a2fd0', '#ff6a4d', '#ffd36e', '#5fd3c6'];
  box.innerHTML = Array.from({ length: 40 }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${cols[i % cols.length]};--dx:${(Math.random() - .5) * 160}px;--rot:${Math.random() * 720}deg;animation-delay:${Math.random() * .3}s;${look() === 'interval' ? 'border-radius:50%;width:10px;height:10px' : ''}"></i>`).join('');
  document.body.append(box); setTimeout(() => box.remove(), 2200);
}

/* ---------- small renderers ---------- */
const nameOf = id => (members.find(m => m.id === id) || {}).name || 'Someone';
const initials = id => nameOf(id).trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const avColor = id => { const p = AVATAR[look()]; return p[hash(id) % p.length]; };
const avatar = id => `<span class="av" style="background:${avColor(id)}" title="${esc(nameOf(id))}">${esc(initials(id))}</span>`;
const dayLabel = d => parseD(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const daysTo = d => Math.round((parseD(d) - parseD(today)) / 864e5);
function countdown(d) { const n = daysTo(d); return n === 0 ? 'Tonight' : n === 1 ? 'Tomorrow' : n < 14 ? `${n} days to go` : n < 60 ? `${Math.round(n / 7)} weeks to go` : `${Math.round(n / 30)} months to go`; }
const mine = e => e.mine?.status || '';
const sortKey = e => e.date + (e.start_time || e.doors || '99');
const byDate = (a, b) => sortKey(a).localeCompare(sortKey(b));
const people = (e, s) => e.people.filter(p => p.status === s).map(p => p.member_id);
const names = ids => ids.map(id => id === me.id ? 'you' : nameOf(id));
const list = arr => arr.length < 3 ? arr.join(' and ') : arr.slice(0, -1).join(', ') + ' and ' + arr.at(-1);
const timeLine = e => [e.doors && 'Doors ' + e.doors, e.start_time && 'Starts ' + e.start_time].filter(Boolean).join(' · ');

function art(seed, kind) {
  let s = hash(seed) || 1; const r = () => ((s = Math.imul(s ^ s >>> 15, 2246822507) ^ Math.imul(s ^ s >>> 13, 3266489909)) >>> 0) / 4294967296;
  const pals = PALETTES[look()], [bg, ...c] = pals[hash(seed + kind) % pals.length];
  const styles = ['rings', 'bars', 'blob', 'grid', 'wave', 'split'], style = styles[hash(seed) % styles.length];
  let g = `<rect width="100" height="100" fill="${bg}"/>`;
  if (style === 'rings') for (let i = 0; i < 7; i++) g += `<circle cx="${30 + r() * 40}" cy="${30 + r() * 40}" r="${8 + i * 9}" fill="none" stroke="${c[i % c.length]}" stroke-width="${1 + r() * 3}"/>`;
  if (style === 'bars') for (let i = 0; i < 14; i++) { const h = 10 + r() * 80; g += `<rect x="${i * 7.2}" y="${100 - h}" width="4" height="${h}" fill="${c[i % c.length]}"/>`; }
  if (style === 'blob') for (let i = 0; i < 4; i++) g += `<circle cx="${r() * 100}" cy="${r() * 100}" r="${25 + r() * 30}" fill="${c[i % c.length]}" opacity=".85"/>`;
  if (style === 'grid') for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) { const v = r(); if (v > .45) g += v > .75 ? `<circle cx="${x * 17 + 8.5}" cy="${y * 17 + 8.5}" r="6.5" fill="${c[(x + y) % c.length]}"/>` : `<rect x="${x * 17 + 2}" y="${y * 17 + 2}" width="13" height="13" fill="${c[(x + y) % c.length]}"/>`; }
  if (style === 'wave') for (let i = 0; i < 9; i++) { let d = `M0 ${15 + i * 10}`; for (let x = 0; x <= 100; x += 10) d += ` Q${x + 5} ${15 + i * 10 + (r() - .5) * 22} ${x + 10} ${15 + i * 10}`; g += `<path d="${d}" fill="none" stroke="${c[i % c.length]}" stroke-width="2.2"/>`; }
  if (style === 'split') g += `<path d="M0 0H100V${40 + r() * 30}L0 ${30 + r() * 40}Z" fill="${c[0]}"/><circle cx="${30 + r() * 40}" cy="${45 + r() * 15}" r="${14 + r() * 10}" fill="${c[1]}"/><rect x="8" y="80" width="${30 + r() * 50}" height="3" fill="${c[2] || c[0]}"/>`;
  return `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${g}</svg>`;
}
const poster = (e, cls = '') => `<div class="poster ${cls}">${art(e.id || e.title || 'x', e.kind)}${httpsUrl(e.image) && e.art !== 'abstract' ? `<img src="${esc(e.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>`;

function whoLine(e) {
  const b = people(e, 'booked'), i = people(e, 'in');
  const ids = [...b, ...i];
  if (!ids.length) return `<div class="who">No one yet. Be the first.</div>`;
  const txt = b.length ? `${list(names(b))} booked${i.length ? ` · ${i.length} interested` : ''}` : `${list(names(i))} ${i.length === 1 && i[0] !== me.id ? 'is' : 'are'} in`;
  return `<div class="who"><span class="stack">${ids.slice(0, 4).map(avatar).join('')}</span>${esc(txt)}</div>`;
}

/* ---------- views ---------- */
function render() {
  document.title = LOOKS[look()];
  document.querySelectorAll('[data-brand]').forEach(b => b.textContent = LOOKS[look()]);
  $('meta[name=theme-color]').content = look() === 'salon' ? '#fbfaf7' : '#f3e6ff';
  $('#meBtn').textContent = initials(me.id); $('#meBtn').style.background = avColor(me.id);
  const up = events.filter(e => e.date >= today);
  const booked = up.filter(e => mine(e) === 'booked'), ideas = up.filter(e => !mine(e) || mine(e) === 'maybe');
  const fresh = up.filter(e => !mine(e)).length;
  $('#ideasN').hidden = !fresh; $('#ideasN').textContent = fresh;
  const month = booked.filter(e => e.date.slice(0, 7) === today.slice(0, 7)).length;
  $('#hi').textContent = [month ? `${month} night${month > 1 ? 's' : ''} booked this month` : booked.length ? `${booked.length} night${booked.length > 1 ? 's' : ''} booked` : 'Nothing booked yet', fresh ? `${fresh} new idea${fresh > 1 ? 's' : ''} waiting` : ''].filter(Boolean).join(', ');
  document.querySelectorAll('[data-tab]').forEach(t => { if (t.dataset.tab === tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  const v = $('#view');
  if (tab === 'diary') v.innerHTML = diaryView(up);
  if (tab === 'ideas') v.innerHTML = ideasView(ideas, up.filter(e => mine(e) === 'out'));
  if (tab === 'been') v.innerHTML = beenView(events.filter(e => e.date < today && ['booked', 'in'].includes(mine(e))).sort(byDate).reverse());
  if (openId) renderDetail();
}

function diaryView(up) {
  const plans = up.filter(e => ['booked', 'in'].includes(mine(e))).sort(byDate);
  if (!plans.length) return `<div class="empty"><h2>Nothing lined up</h2><p>Tap + and paste a link to something you fancy,<br>or say you’re in on one of your friends’ ideas.</p><button class="btn" data-goto="ideas">See ideas</button></div>`;
  const next = plans.find(e => mine(e) === 'booked') || plans[0], rest = plans.filter(e => e !== next), d = parseD(next.date);
  return `<button class="hero" data-open="${esc(next.id)}">
    ${poster(next)}<span class="sticker">${countdown(next.date)}</span>
    <div class="cap"><div class="capRow"><div><h2>${esc(next.title)}</h2><p class="sub">${esc([KINDS[next.kind], next.venue].filter(Boolean).join(' · '))}</p></div>
    <div class="date">${d.toLocaleDateString(undefined, { weekday: 'short' })}<b>${d.getDate()}</b>${d.toLocaleDateString(undefined, { month: 'short' })}</div></div>
    ${whoLine(next)}</div></button>
   ${rest.length ? `<div class="seg-title"><h2>Coming up</h2><span>${rest.length}</span></div><div class="tiles">${rest.map(tile).join('')}</div>` : ''}`;
}
function tile(e) {
  const st = mine(e), bk = people(e, 'booked').filter(id => id !== me.id);
  const pill = st === 'booked' ? 'Booked' : bk.length ? 'Book?' : `${people(e, 'in').length} in`;
  return `<button class="tile" data-open="${esc(e.id)}">${poster(e)}<div class="t"><h3>${esc(e.title)}</h3><p>${esc([dayLabel(e.date), e.venue].filter(Boolean).join(' · '))}</p>${look() === 'interval' ? `<span class="pill ${st !== 'booked' && bk.length ? 'hot' : ''}">${pill}</span>` : ''}</div>${look() === 'salon' ? `<span class="pill ${st !== 'booked' && bk.length ? 'hot' : ''}">${pill}</span>` : ''}</button>`;
}
function ideasView(ideas, outs) {
  ideas.sort((a, b) => (!!mine(a)) - (!!mine(b)) || byDate(a, b));
  let html = `<div class="seg-title"><h2>Ideas</h2><span>${ideas.length ? 'Say if you’re in' : ''}</span></div>`;
  if (!ideas.length) html += `<div class="empty"><p>No new ideas. Spotted something good?<br>Tap + and paste the link.</p></div>`;
  html += ideas.map(e => `<article class="idea">
    <button class="open" data-open="${esc(e.id)}">${poster(e)}<div class="t"><h3>${esc(e.title)}</h3><p class="sub">${esc([dayLabel(e.date), KINDS[e.kind], e.venue].filter(Boolean).join(' · '))}</p>${whoLine(e)}</div></button>
    <div class="acts">${['in', 'maybe', 'out'].map(s => `<button class="choiceBtn ${s}" data-id="${esc(e.id)}" data-st="${s}" aria-pressed="${mine(e) === s}">${STATUS[s]}</button>`).join('')}</div></article>`).join('');
  if (outs.length) html += `<p class="more-out"><button class="link" id="toggleOut">${showOut ? 'Hide' : 'Show'} “not my vibe” (${outs.length})</button></p>` + (showOut ? `<div class="tiles">${outs.sort(byDate).map(tile).join('')}</div>` : '');
  return html;
}
function beenView(past) {
  if (!past.length) return `<div class="empty"><h2>Your year, in posters</h2><p>Everything you go to ends up here.</p></div>`;
  return `<div class="seg-title"><h2>Been there</h2><span>${past.length} night${past.length > 1 ? 's' : ''}</span></div>
   <div class="wall">${past.map(e => `<button data-open="${esc(e.id)}">${poster(e)}<b>${esc(e.title)}</b><span>${esc(dayLabel(e.date))}</span></button>`).join('')}</div>`;
}

/* ---------- detail sheet ---------- */
function renderDetail() {
  const e = events.find(x => x.id === openId);
  if (!e) { closeSheets(); return; }
  const st = mine(e), url = httpsUrl(e.url);
  const groups = [['Booked', 'booked'], ['In', 'in'], ['Maybe', 'maybe']].map(([l, s]) => [l, people(e, s)]).filter(g => g[1].length);
  const det = [['When', [dayLabel(e.date), timeLine(e), e.end_time && 'ends ' + e.end_time].filter(Boolean).join(' · ')], ['Venue', e.venue], ['Address', e.address], ['Notes', e.notes], ['Added by', e.created_by === me.id ? 'you' : nameOf(e.created_by)]].filter(r => r[1]);
  const priv = st === 'booked' ? [['Seats', e.mine.seats], ['Ticket in', e.mine.platform], ['Ref', e.mine.ref], ['Paid', e.mine.price]].filter(r => r[1]) : [];
  $('#evSheet').innerHTML = `${poster(e, 'dposter')}
   <div class="grab"><div><h2>${esc(e.title)}</h2><p class="sub" style="margin:0">${esc(KINDS[e.kind])}${e.date >= today ? ' · ' + countdown(e.date) : ''}</p></div><button class="btn" data-close>Close</button></div>
   ${e.date >= today ? `<div class="status4">${['booked', 'in', 'maybe', 'out'].map(s => `<button class="choiceBtn ${s}" data-id="${esc(e.id)}" data-st="${s}" aria-pressed="${st === s}">${STATUS[s]}</button>`).join('')}</div>` : ''}
   ${clash[e.id] ? `<p class="clash">Heads up: you’re also down for ${esc(clash[e.id])} that day.</p>` : ''}
   ${st === 'booked' ? `<div id="bookBoxD" class="grid" style="margin:10px 0" ${e.mine.seats || e.mine.platform ? 'hidden' : ''}>
     <div class="f h"><label>Seats / tickets</label><input data-b="seats" maxlength="120" value="${esc(e.mine.seats)}" placeholder="1 × standing"></div>
     <div class="f h"><label>Ticket is in</label><input data-b="platform" maxlength="60" value="${esc(e.mine.platform)}" placeholder="DICE, RA app…"></div>
     <div class="f h"><label>Booking ref</label><input data-b="ref" maxlength="80" value="${esc(e.mine.ref)}"></div>
     <div class="f h"><label>Price</label><input data-b="price" maxlength="40" value="${esc(e.mine.price)}"></div>
     <div class="f"><button class="btn pri" data-act="saveBooking" data-id="${esc(e.id)}">Save ticket details</button><span class="private">Only you see your ref and price.</span></div></div>` : ''}
   <div class="people">${groups.length ? groups.map(([l, ids]) => `<div><b>${l}</b><span class="stack">${ids.map(avatar).join('')}</span><span>${esc(list(names(ids)))}</span></div>`).join('') : '<div class="dim">No one has answered yet.</div>'}</div>
   <dl class="dl">${det.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b).replace(/\n/g, '<br>')}</dd>`).join('')}${url ? `<dt>Link</dt><dd><a href="${esc(url)}" target="_blank" rel="noopener">Event page</a></dd>` : ''}</dl>
   ${priv.length ? `<dl class="dl">${priv.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}</dl><p class="private">Only you can see your ref and price.</p>` : ''}
   <div class="row" style="margin-top:12px"><a class="btn wa" href="${esc(waLink(e))}" target="_blank" rel="noopener">Share on WhatsApp</a>
   ${st === 'booked' ? `<button class="btn" data-act="showBooking">Ticket details</button>` : ''}<button class="btn" data-act="edit" data-id="${esc(e.id)}">Edit</button>
   ${httpsUrl(e.image) ? `<button class="btn" data-act="art" data-id="${esc(e.id)}">${e.art === 'abstract' ? 'Use event picture' : 'Use abstract poster instead'}</button>` : ''}</div>`;
}
function waLink(e) {
  const lead = mine(e) === 'booked' ? `I’ve booked ${e.title}` : `Anyone fancy ${e.title}?`;
  return 'https://wa.me/?text=' + encodeURIComponent(`${lead} ${[dayLabel(e.date), e.venue].filter(Boolean).join(', ')}.\n${httpsUrl(e.url) ? e.url + '\n' : ''}Say if you’re in: ${location.origin}/#e-${e.id}`);
}
function openEvent(id) { if (!events.some(e => e.id === id)) return; openId = id; renderDetail(); $('#evVeil').hidden = false; }

/* ---------- interactions ---------- */
document.addEventListener('click', async ev => {
  const t = ev.target;
  const close = t.closest('[data-close]'); if (close) { closeSheets(); return; }
  const go = t.closest('[data-goto]'); if (go) { tab = go.dataset.goto; render(); return; }
  if (t.closest('#toggleOut')) { showOut = !showOut; render(); return; }
  const st = t.closest('[data-st]'); if (st) { setMine(st.dataset.id, st.dataset.st); return; }
  const open = t.closest('[data-open]'); if (open) { openEvent(open.dataset.open); return; }
  const act = t.closest('[data-act]'); if (!act) return;
  if (act.dataset.act === 'edit') openAdd(events.find(e => e.id === act.dataset.id));
  if (act.dataset.act === 'art') {
    const e = events.find(x => x.id === act.dataset.id), art = e.art === 'abstract' ? 'image' : 'abstract';
    e.art = art; render(); act.disabled = true;
    try { await api('/api/events/' + e.id, { method: 'PATCH', body: { art } }); toast(art === 'abstract' ? 'Showing the abstract poster for everyone.' : 'Showing the event picture for everyone.'); }
    catch (err) { toast(err.message); await refresh(); }
    return;
  }
  if (act.dataset.act === 'showBooking') { const b = $('#bookBoxD'); if (b) b.hidden = !b.hidden; }
  if (act.dataset.act === 'saveBooking') {
    const booking = {}; for (const i of document.querySelectorAll('#bookBoxD [data-b]')) booking[i.dataset.b] = i.value;
    act.disabled = true;
    try { await api(`/api/events/${act.dataset.id}/status`, { method: 'POST', body: { status: 'booked', booking } }); await refresh(); toast('Ticket details saved.'); }
    catch (e) { toast(e.message); act.disabled = false; }
  }
});
async function setMine(id, s) {
  const e = events.find(x => x.id === id); if (!e) return;
  const next = mine(e) === s ? null : s, prev = e.mine, prevPeople = e.people;
  e.mine = next ? { ...(e.mine || {}), status: next } : null;
  e.people = e.people.filter(p => p.member_id !== me.id).concat(next ? [{ member_id: me.id, status: next }] : []);
  delete clash[id]; render();
  if (next === 'booked') confetti();
  try {
    const r = await api(`/api/events/${id}/status`, { method: 'POST', body: { status: next } });
    if (r.clashes?.length) { clash[id] = list(r.clashes.map(c => c.title)); render(); }
    if (next === 'booked') toast('Booked! Anyone interested has been told.');
    else if (next === 'in') toast('You’re in. Friends going have been told.');
    else if (next === 'out') toast('Hidden from your ideas.');
    seen = snapshot();
  } catch (err) { e.mine = prev; e.people = prevPeople; render(); toast(err.message); }
}
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  if (b.dataset.tab === 'me') { openMe(); return; }
  tab = b.dataset.tab; showOut = false; render(); scrollTo(0, 0);
});
function closeSheets() {
  for (const v of ['#addVeil', '#meVeil', '#evVeil']) $(v).hidden = true;
  openId = null;
  if (location.hash) history.replaceState(null, '', location.pathname);
}
for (const v of ['#addVeil', '#meVeil', '#evVeil']) $(v).addEventListener('click', ev => { if (ev.target === $(v)) closeSheets(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeSheets(); });

/* ---------- friends' activity toasts ---------- */
function snapshot() { const m = {}; for (const e of events) for (const p of e.people) m[e.id + '|' + p.member_id] = p.status; return m; }
function announceChanges() {
  if (!seen) { seen = snapshot(); return; }
  for (const e of events) {
    if (!['booked', 'in'].includes(mine(e)) && e.created_by !== me.id) continue;
    for (const p of e.people) {
      if (p.member_id === me.id || seen[e.id + '|' + p.member_id] === p.status) continue;
      if (p.status === 'booked') toast(`${nameOf(p.member_id)} booked ${e.title}!`, p.member_id);
      else if (p.status === 'in') toast(`${nameOf(p.member_id)}’s in for ${e.title}!`, p.member_id);
    }
  }
  seen = snapshot();
}

/* ---------- join ---------- */
const params = new URLSearchParams(location.search);
if (params.get('join')) { store.set('cd_code', params.get('join')); history.replaceState(null, '', '/' + location.hash); }
const code = () => store.get('cd_code') || '';
let returning = false;
async function showJoin() {
  $('#appView').hidden = true; $('#joinView').hidden = false;
  document.querySelectorAll('[data-brand]').forEach(b => b.textContent = LOOKS[look()]);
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
  try { await api(returning ? '/api/login' : '/api/join', { method: 'POST', body: { code: code(), name: returning ? $('#jPick').value : $('#jName').value, pin } }); await load(); start(); }
  catch (e) { m.textContent = e.message; }
  $('#jGo').disabled = false;
};

/* ---------- data ---------- */
async function load() { const d = await api('/api/me'); me = d.me; members = d.members; events = d.events; today = d.today; }
let polling;
function start() {
  $('#joinView').hidden = true; $('#appView').hidden = false;
  seen = null; announceChanges(); render(); route();
  clearInterval(polling);
  polling = setInterval(() => { if (document.visibilityState === 'visible' && $('#addVeil').hidden) refresh(); }, 30000);
  registerSW(); handleShare();
}
async function refresh() { try { await load(); announceChanges(); render(); } catch (e) { if (e.status === 401) showJoin(); } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me) refresh(); });

/* ---------- add / edit ---------- */
const F = ['title', 'kind', 'date', 'doors', 'start', 'end', 'venue', 'address', 'url', 'notes'];
$('#e_kind').innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
function setStage(s) { stage = s; for (const b of $('#stage').children) b.setAttribute('aria-pressed', b.dataset.s === s); $('#bookBox').hidden = s !== 'booked'; }
$('#stage').onclick = ev => { const b = ev.target.closest('[data-s]'); if (b) setStage(b.dataset.s); };
function fill(d) {
  for (const f of F) $('#e_' + f).value = d[f] || (f === 'kind' ? 'gig' : '');
  for (const f of ['seats', 'platform', 'ref', 'price']) $('#b_' + f).value = d[f] || '';
  parsedImage = httpsUrl(d.image); parsedArt = d.art === 'abstract' ? 'abstract' : 'image';
  paintPreview();
}
function showStep(n) { for (const i of [1, 2, 3]) $('#step' + i).hidden = i !== n; }
function openAdd(e) {
  $('#evVeil').hidden = true;
  editId = e ? e.id : null; confirmDel = false; shots = [];
  $('#addTitle').textContent = e ? 'Edit' : 'Add something';
  $('#paste').value = ''; $('#shots').value = ''; $('#shotMsg').textContent = ''; $('#readMsg').textContent = ''; $('#saveMsg').textContent = '';
  $('#delBtn').hidden = !e; $('#delBtn').textContent = 'Delete';
  $('#stageBox').hidden = !!e;
  if (e) { fill({ ...e, start: e.start_time, end: e.end_time }); showStep(2); $('#step2Sub').textContent = 'Changes are seen by everyone.'; }
  else { fill({}); setStage('in'); showStep(1); }
  $('#addVeil').hidden = false;
  (e ? $('#e_title') : $('#paste')).focus();
}
$('#addBtn').onclick = () => openAdd(null);
$('#artSwitch').onclick = () => { parsedArt = parsedArt === 'abstract' ? 'image' : 'abstract'; paintPreview(); };
$('#byHand').onclick = () => { $('#step2Sub').textContent = 'Fill in what you know.'; showStep(2); $('#e_title').focus(); };
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => null); if (!img) return null;
  const s = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
function addShots(files) {
  const imgs = [...files].filter(f => f.type.startsWith('image/')).slice(0, 3); if (!imgs.length) return false;
  shots = imgs; $('#shotMsg').textContent = `${imgs.length} screenshot${imgs.length > 1 ? 's' : ''} added`; return true;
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
  ev.preventDefault(); if ($('#step2').hidden) return;
  const d = {}; for (const f of F) d[f] = $('#e_' + f).value.trim();
  const m = $('#saveMsg'); m.classList.add('err');
  if (!d.title) { m.textContent = 'Add a name for the plan.'; $('#e_title').focus(); return; }
  if (!d.date) { m.textContent = 'Add a date.'; $('#e_date').focus(); return; }
  if (d.url && !httpsUrl(d.url)) { m.textContent = 'The link should start with https://'; $('#e_url').focus(); return; }
  const event = { ...d, start_time: d.start, end_time: d.end, image: parsedImage, art: parsedArt };
  $('#saveBtn').disabled = true; m.classList.remove('err'); m.textContent = 'Saving…';
  try {
    if (editId) { await api('/api/events/' + editId, { method: 'PATCH', body: event }); closeSheets(); await refresh(); toast('Saved.'); }
    else {
      const booking = {}; for (const f of ['seats', 'platform', 'ref', 'price']) booking[f] = $('#b_' + f).value;
      const r = await api('/api/events', { method: 'POST', body: { event, status: stage, booking } });
      await refresh(); seen = snapshot();
      const e = events.find(x => x.id === r.id);
      $('#doneText').textContent = r.existed ? 'That one was already in the diary, so you’ve been added to it.' : stage === 'booked' ? 'Added as booked. Everyone’s been told.' : 'Added. Everyone’s been asked if they’re in.';
      $('#doneClash').textContent = r.clashes?.length ? `Heads up: you’re also down for ${list(r.clashes.map(c => c.title))} that day.` : '';
      if (r.clashes?.length) clash[r.id] = list(r.clashes.map(c => c.title));
      $('#waBtn').href = e ? waLink(e) : '#';
      showStep(3); if (stage === 'booked') confetti();
      tab = 'diary'; render();
    }
  } catch (e) { m.classList.add('err'); m.textContent = e.message; }
  $('#saveBtn').disabled = false;
};
$('#delBtn').onclick = async () => {
  if (!confirmDel) { confirmDel = true; $('#delBtn').textContent = 'Tap again to delete for everyone'; return; }
  try { await api('/api/events/' + editId, { method: 'DELETE' }); closeSheets(); await refresh(); toast('Deleted.'); }
  catch (e) { $('#saveMsg').textContent = e.message; }
};
function handleShare() {
  if (location.pathname !== '/share') return;
  const p = new URLSearchParams(location.search);
  const text = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join('\n');
  history.replaceState(null, '', '/'); if (!text) return;
  openAdd(null); $('#paste').value = text; $('#readBtn').click();
}

/* ---------- me ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function paintLooks() { for (const b of $('#looks').children) b.setAttribute('aria-pressed', b.dataset.look === look()); }
$('#looks').onclick = ev => { const b = ev.target.closest('[data-look]'); if (!b) return; document.documentElement.dataset.look = b.dataset.look; store.set('cd_look', b.dataset.look); paintLooks(); render(); };
async function openMe() {
  $('#meName').textContent = me.name; paintLooks();
  $('#meVeil').hidden = false;
  $('#installSec').hidden = standalone;
  $('#installText').textContent = isIOS ? 'In Safari, tap Share, then “Add to Home Screen”. On iPhone, notifications only work once it’s on your home screen.' : 'In Chrome, open the ⋮ menu and choose “Install app”. Then you can share Dice and RA links straight here from the Share button.';
  try { settings = await api('/api/settings'); } catch (e) { toast(e.message); return; }
  $('#notices').innerHTML = settings.notices.map(n => `<div class="notice">${esc(n.text)}</div>`).join('');
  $('#calSub').href = settings.calendarUrl.replace(/^https?:/, 'webcal:');
  $('#mailSec').hidden = !settings.inboxAddress;
  $('#inbox').textContent = settings.inboxAddress;
  $('#filterQ').textContent = `from:(${SENDERS.join(' OR ')})`;
  $('#inviteWa').href = 'https://wa.me/?text=' + encodeURIComponent(`Join our diary for gigs, performances and exhibitions. Open this on your phone: ${settings.inviteUrl}`);
  updatePushUI();
}
$('#meBtn').onclick = openMe;
async function copy(t, what) { try { await navigator.clipboard.writeText(t); toast(what + ' copied.'); } catch { toast('Couldn’t copy. Press and hold to copy it instead.'); } }
$('#calCopy').onclick = () => copy(settings.calendarUrl, 'Calendar link');
$('#inboxCopy').onclick = () => copy(settings.inboxAddress, 'Address');
$('#inviteCopy').onclick = () => copy(settings.inviteUrl, 'Invite link');
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); closeSheets(); me = null; showJoin(); };

/* ---------- notifications ---------- */
let swReg = null;
async function registerSW() { if (!('serviceWorker' in navigator)) return; try { swReg = await navigator.serviceWorker.register('/sw.js'); } catch {} }
async function updatePushUI() {
  const btn = $('#pushBtn'), m = $('#pushMsg'); m.textContent = ''; btn.hidden = false;
  if (!settings?.vapidKey) { btn.hidden = true; m.textContent = 'Notifications aren’t set up on this diary yet.'; return; }
  if (!('PushManager' in window) || !swReg) { btn.hidden = true; m.textContent = isIOS && !standalone ? 'Add the diary to your home screen first, then open it from there.' : 'This browser can’t do notifications.'; return; }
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
function route() { const h = location.hash; if (h === '#me') openMe(); else if (h.startsWith('#e-')) openEvent(h.slice(3)); }
addEventListener('hashchange', () => me && route());

(async () => {
  try { await load(); start(); }
  catch (e) { if (e.status === 401) showJoin(); else { $('#joinView').hidden = false; $('#joinSub').textContent = 'Can’t reach the diary. Check your connection and reload.'; $('#joinForm').hidden = true; } }
})();
}
