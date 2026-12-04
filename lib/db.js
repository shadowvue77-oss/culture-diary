// Postgres access. In production DATABASE_URL points at a hosted Postgres
// (Neon, Supabase…). Without it (local dev and tests) an in-process Postgres
// (PGlite) is used, so no database server is needed.
const SCHEMA = `
create table if not exists members (
  id text primary key,
  name text not null,
  pin_hash text not null,
  inbox_token text not null unique,
  cal_token text not null unique,
  fails int not null default 0,
  locked_until bigint not null default 0,
  created_at bigint not null
);
create unique index if not exists members_name_lower on members (lower(name));
create table if not exists events (
  id text primary key,
  title text not null,
  kind text not null default 'gig',
  date text not null,
  doors text not null default '',
  start_time text not null default '',
  end_time text not null default '',
  venue text not null default '',
  address text not null default '',
  url text not null default '',
  notes text not null default '',
  created_by text not null,
  created_at bigint not null,
  updated_at bigint not null
);
alter table events add column if not exists image text not null default '';
alter table events add column if not exists art text not null default 'image';
create table if not exists attendance (
  event_id text not null references events(id) on delete cascade,
  member_id text not null references members(id) on delete cascade,
  status text not null,
  seats text not null default '',
  ref text not null default '',
  price text not null default '',
  platform text not null default '',
  updated_at bigint not null,
  primary key (event_id, member_id)
);
create table if not exists push_subs (
  endpoint text primary key,
  member_id text not null references members(id) on delete cascade,
  sub jsonb not null
);
create table if not exists reminders_sent (
  event_id text not null references events(id) on delete cascade,
  member_id text not null references members(id) on delete cascade,
  kind text not null,
  primary key (event_id, member_id, kind)
);
create table if not exists notices (
  id text primary key,
  member_id text not null references members(id) on delete cascade,
  text text not null,
  created_at bigint not null
);
`;

let ready;

async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    const run = async (sql, params) => (await pool.query(sql, params)).rows;
    await pool.query(SCHEMA);
    return run;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(process.env.PGLITE_DIR || undefined);
  await lite.exec(SCHEMA);
  return async (sql, params) => (await lite.query(sql, params)).rows;
}

export async function q(sql, params = []) {
  ready ||= connect();
  const run = await ready;
  return run(sql, params);
}

export async function one(sql, params) {
  return (await q(sql, params))[0] || null;
}
