// Phone notifications via Web Push.
import webpush from 'web-push';
import { q } from './db.js';

let configured = false;
function setup() {
  if (configured) return true;
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:diary@example.com', pub, priv);
  return (configured = true);
}

export const sent = []; // records notifications in local dev / tests

// Send {title, body, url} to each member in memberIds.
export async function notify(memberIds, msg) {
  const ids = [...new Set(memberIds)].filter(Boolean);
  if (!ids.length) return;
  if (!setup()) { for (const m of ids) sent.push({ to: m, ...msg }); return; }
  const subs = await q('select endpoint, sub from push_subs where member_id = any($1)', [ids]);
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: 86400 });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await q('delete from push_subs where endpoint = $1', [s.endpoint]);
    }
  }));
}
