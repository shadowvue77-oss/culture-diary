import crypto from 'node:crypto';

export const KINDS = ['gig', 'club', 'theatre', 'comedy', 'gallery', 'dinner', 'other'];
export const STATUSES = ['in', 'maybe', 'booked', 'out'];
export const TZ = process.env.APP_TIMEZONE || 'Europe/London';

export const id = (n = 12) => crypto.randomBytes(n).toString('base64url');
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
export const time = s => (/^([01]\d|2[0-3]):[0-5]\d$/.test(s || '') ? s : '');
export const httpsUrl = s => (/^https:\/\/[^\s]+$/i.test(s || '') ? s : '');
export const str = (s, max = 300) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

// Today's date in the group's timezone, as YYYY-MM-DD.
export function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
}
export function niceDate(d) {
  return new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// PINs: scrypt with a per-member salt.
export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('base64url');
  return salt + '.' + crypto.scryptSync(pin, salt, 32).toString('base64url');
}
export function checkPin(pin, stored) {
  const [salt, h] = stored.split('.');
  const a = crypto.scryptSync(pin, salt, 32);
  const b = Buffer.from(h, 'base64url');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Session cookie: memberId.hmac
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.DATABASE_URL) throw new Error('SESSION_SECRET is not set');
  return s || 'local-dev-secret';
}
const sign = v => crypto.createHmac('sha256', secret()).update(v).digest('base64url');
export function sessionCookie(memberId, secure) {
  const v = memberId + '.' + sign(memberId);
  return `cd_s=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`;
}
export function clearCookie() {
  return 'cd_s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
}
export function readSession(cookieHeader = '') {
  const m = /(?:^|;\s*)cd_s=([^;]+)/.exec(cookieHeader);
  if (!m) return null;
  const [mid, sig] = m[1].split('.');
  if (!mid || !sig) return null;
  const good = sign(mid);
  return good.length === sig.length && crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig)) ? mid : null;
}
export function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
