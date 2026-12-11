create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_granted boolean not null default false,
  access_granted_at timestamptz,
  banned boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.access_codes (
  code_hash text primary key,
  suffix text not null,
  label text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  used_by uuid references auth.users(id),
  used_at timestamptz,
  revoked_at timestamptz,
  use_count integer not null default 0,
  max_uses integer not null default 1 check (max_uses > 0),
  expires_at timestamptz
);
alter table public.access_codes add column if not exists revoked_at timestamptz;
alter table public.access_codes add column if not exists use_count integer not null default 0;
alter table public.access_codes add column if not exists max_uses integer not null default 1;
alter table public.access_codes add column if not exists expires_at timestamptz;
update public.access_codes set use_count=1 where used_at is not null and use_count=0;
do $ begin if not exists(select 1 from pg_constraint where conname='access_codes_max_uses_check') then alter table public.access_codes add constraint access_codes_max_uses_check check(max_uses > 0); end if; end $;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'moderator' check (role in ('owner','admin','moderator')),
  created_at timestamptz not null default now()
);
alter table public.admin_users add column if not exists role text not null default 'moderator';
do $ begin if not exists(select 1 from pg_constraint where conname='admin_users_role_check') then alter table public.admin_users add constraint admin_users_role_check check(role in ('owner','admin','moderator')); end if; end $;
update public.admin_users set role='owner' where user_id=(select user_id from public.admin_users order by created_at asc limit 1) and not exists(select 1 from public.admin_users where role='owner');

create table if not exists public.site_stats (
  id smallint primary key default 1 check (id = 1),
  visits bigint not null default 0,
  unlocks bigint not null default 0,
  codes_created bigint not null default 0,
  bans bigint not null default 0
);
insert into public.site_stats(id) values (1) on conflict do nothing;

create table if not exists public.site_events (
  id bigint generated always as identity primary key,
  action text not null,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.auth_rate_limits (
  key text primary key,
  attempts integer not null default 0,
  lock_until timestamptz,
  updated_at timestamptz not null default now()
);

create or replace function public.luminal_increment_stat(stat_name text, amount bigint default 1)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if stat_name not in ('visits','unlocks','codes_created','bans') then
    raise exception 'Invalid stat name';
  end if;
  insert into public.site_stats(id) values (1) on conflict do nothing;
  execute format('update public.site_stats set %I = greatest(0, %I + $1) where id = 1', stat_name, stat_name) using amount;
end;
$$;

create or replace function public.luminal_redeem_code(p_hash text, p_user uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare c public.access_codes%rowtype; existing public.profiles%rowtype;
begin
  insert into public.profiles(user_id) values (p_user) on conflict (user_id) do nothing;
  select * into existing from public.profiles where user_id = p_user for update;
  if existing.banned then return 'banned'; end if;
  if existing.access_granted then return 'already_granted'; end if;
  select * into c from public.access_codes where code_hash = p_hash for update;
  if not found or c.use_count >= c.max_uses or c.revoked_at is not null or (c.expires_at is not null and c.expires_at <= now()) then return 'invalid'; end if;
  update public.access_codes set used_by = coalesce(used_by,p_user), used_at = coalesce(used_at,now()), use_count = use_count + 1 where code_hash = p_hash;
  update public.profiles set access_granted = true, access_granted_at = now(), last_seen_at = now() where user_id = p_user;
  perform public.luminal_increment_stat('unlocks', 1);
  return 'ok';
end;
$$;

alter table public.profiles enable row level security;
alter table public.access_codes enable row level security;
alter table public.admin_users enable row level security;
alter table public.site_stats enable row level security;
alter table public.site_events enable row level security;
alter table public.auth_rate_limits enable row level security;
revoke all on public.profiles, public.access_codes, public.admin_users, public.site_stats, public.site_events, public.auth_rate_limits from anon, authenticated;
revoke all on function public.luminal_increment_stat(text,bigint) from public, anon, authenticated;
revoke all on function public.luminal_redeem_code(text,uuid) from public, anon, authenticated;
grant execute on function public.luminal_increment_stat(text,bigint) to service_role;
grant execute on function public.luminal_redeem_code(text,uuid) to service_role;

