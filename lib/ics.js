// Personal calendar feed: everything you're booked for, in or maybe on.
const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const fold = l => { let o = ''; while (l.length > 73) { o += l.slice(0, 73) + '\r\n '; l = l.slice(73); } return o + l; };
const ymd = d => d.replace(/-/g, '');
function addDays(date, n) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

export function calendar(rows, attendance) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Culture Diary//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Culture diary', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const e of rows) {
    const booked = e.status === 'booked';
    const going = attendance.filter(a => a.event_id === e.id && a.status === 'booked').map(a => a.name);
    const keen = attendance.filter(a => a.event_id === e.id && a.status === 'in').map(a => a.name);
    const t = e.start_time || e.doors;
    const L = ['BEGIN:VEVENT', `UID:${e.id}@culture-diary`, `DTSTAMP:${stamp}`];
    if (t) {
      let end = e.end_time, endDate = e.date;
      if (!end) { const [h, m] = t.split(':').map(Number); end = String((h + 3) % 24).padStart(2, '0') + ':' + String(m).padStart(2, '0'); if (h + 3 >= 24) endDate = addDays(e.date, 1); }
      else if (end <= t) endDate = addDays(e.date, 1);
      L.push(`DTSTART:${ymd(e.date)}T${t.replace(':', '')}00`, `DTEND:${ymd(endDate)}T${end.replace(':', '')}00`);
    } else {
      L.push(`DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${ymd(addDays(e.date, 1))}`);
    }
    const desc = [
      booked ? 'You’re booked.' : 'You’re interested. Not booked yet.',
      e.doors && 'Doors / arrive: ' + e.doors, e.start_time && 'Starts: ' + e.start_time,
      booked && e.seats && 'Seats: ' + e.seats, booked && e.ref && 'Booking ref: ' + e.ref, booked && e.platform && 'Ticket in: ' + e.platform,
      going.length && 'Booked: ' + going.join(', '), keen.length && 'Interested: ' + keen.join(', '),
      e.url && 'Link: ' + e.url, e.notes,
    ].filter(Boolean).join('\n');
    L.push(`SUMMARY:${esc((booked ? '' : 'Maybe: ') + e.title)}`, `LOCATION:${esc([e.venue, e.address].filter(Boolean).join(', '))}`, `DESCRIPTION:${esc(desc)}`);
    if (e.url) L.push(`URL:${e.url}`);
    if (!booked) L.push('STATUS:TENTATIVE', 'TRANSP:TRANSPARENT');
    else L.push('STATUS:CONFIRMED', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', `DESCRIPTION:${esc('Tomorrow: ' + e.title)}`, 'END:VALARM');
    L.push('END:VEVENT');
    out.push(...L);
  }
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}
