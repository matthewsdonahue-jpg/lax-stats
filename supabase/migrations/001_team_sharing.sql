-- Lax Stats: shared team data.
--
-- Security model: every table has Row Level Security on with NO policies, so the
-- public (anon) key cannot read or write tables directly. All access goes through
-- the lax_* functions below, which require the team's join code. Knowing a code
-- gives access to that one team only.

create sequence if not exists lax_rev;

create table if not exists teams (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,          -- normalized: uppercase letters/digits only
  club         text not null default '',
  grad_year    text not null default '',
  theme_id     text,
  custom_theme jsonb,
  logo         text,
  sources      jsonb not null default '[]',   -- saved Tourney Machine schedule links
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  rev          bigint not null default nextval('lax_rev')
);

create table if not exists players (
  team_id    uuid not null references teams(id) on delete cascade,
  id         text not null,
  name       text not null default '',
  number     text not null default '',
  position   text not null default '',
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  rev        bigint not null default nextval('lax_rev'),
  primary key (team_id, id)
);

create table if not exists games (
  team_id    uuid not null references teams(id) on delete cascade,
  id         text not null,
  source_key text,                            -- Tourney Machine game key, for de-duplication
  data       jsonb not null default '{}',     -- date, time, opponent, location, scores, notes...
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  rev        bigint not null default nextval('lax_rev'),
  primary key (team_id, id)
);
create unique index if not exists games_source_key on games (team_id, source_key)
  where source_key is not null and not deleted;

-- Every +/- tap is one row; totals are the sum. Taps made offline merge cleanly.
create table if not exists stat_events (
  team_id    uuid not null references teams(id) on delete cascade,
  id         text not null,                   -- created on the phone, so retries are idempotent
  game_id    text not null,
  player_id  text not null,
  stat       text not null,
  delta      integer not null check (delta between -50 and 50),
  device_id  text not null default '',
  created_at timestamptz not null default now(),
  rev        bigint not null default nextval('lax_rev'),
  primary key (team_id, id)
);
create index if not exists stat_events_rev on stat_events (team_id, rev);

-- Which phone is tracking a player in a game (so two parents don't double count).
create table if not exists trackers (
  team_id     uuid not null references teams(id) on delete cascade,
  game_id     text not null,
  player_id   text not null,
  device_id   text not null,
  device_name text not null default '',
  claimed_at  timestamptz not null default now(),
  rev         bigint not null default nextval('lax_rev'),
  primary key (team_id, game_id, player_id)
);

create index if not exists players_rev on players (team_id, rev);
create index if not exists games_rev on games (team_id, rev);
create index if not exists trackers_rev on trackers (team_id, rev);

alter table teams       enable row level security;
alter table players     enable row level security;
alter table games       enable row level security;
alter table stat_events enable row level security;
alter table trackers    enable row level security;
revoke all on teams, players, games, stat_events, trackers from anon, authenticated;
revoke all on sequence lax_rev from anon, authenticated;

-- ---------------------------------------------------------------------------

create or replace function lax_norm_code(p text) returns text
language sql immutable set search_path = public as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

create or replace function lax_team_json(t teams) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'code', t.code, 'club', t.club, 'gradYear', t.grad_year,
    'themeId', t.theme_id, 'customTheme', t.custom_theme, 'logo', t.logo,
    'sources', t.sources, 'rev', t.rev)
$$;

-- Create a shared team. Returns the team, including its new join code.
create or replace function lax_create_team(p_team jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  -- no 0/O, 1/I/L
  prefix text;
  new_code text;
  t teams;
  i int;
begin
  -- Readable prefix from the club initials + last two digits of the grad year, e.g. MD32
  prefix := upper(left(regexp_replace(initcap(coalesce(p_team->>'club', '')), '[^A-Z]', '', 'g'), 3))
            || right(coalesce(p_team->>'gradYear', ''), 2);
  if prefix = '' then prefix := 'LAX'; end if;
  loop
    new_code := prefix;
    for i in 1..6 loop
      new_code := new_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from teams where teams.code = new_code);
  end loop;
  insert into teams (code, club, grad_year, theme_id, custom_theme, logo)
  values (new_code, coalesce(p_team->>'club', ''), coalesce(p_team->>'gradYear', ''),
          p_team->>'themeId', p_team->'customTheme', p_team->>'logo')
  returning * into t;
  return lax_team_json(t);
end $$;

-- Look up a team by code. Returns null if the code is wrong.
create or replace function lax_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  select * into t from teams where code = lax_norm_code(p_code);
  if not found then return null; end if;
  return lax_team_json(t);
end $$;

-- Everything that changed since revision p_since.
create or replace function lax_pull(p_code text, p_since bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t teams; since bigint := coalesce(p_since, 0);
begin
  select * into t from teams where code = lax_norm_code(p_code);
  if not found then raise exception 'team not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'team', case when t.rev > since then lax_team_json(t) end,
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'number', number,
        'position', position, 'deleted', deleted) order by rev) from players where team_id = t.id and rev > since), '[]'),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'sourceKey', source_key, 'data', data,
        'deleted', deleted) order by rev) from games where team_id = t.id and rev > since), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'gameId', game_id, 'playerId', player_id,
        'stat', stat, 'delta', delta, 'deviceId', device_id) order by rev) from stat_events where team_id = t.id and rev > since), '[]'),
    'trackers', coalesce((select jsonb_agg(jsonb_build_object('gameId', game_id, 'playerId', player_id,
        'deviceId', device_id, 'deviceName', device_name) order by rev) from trackers where team_id = t.id and rev > since), '[]'),
    'rev', greatest(since,
      t.rev,
      coalesce((select max(rev) from players where team_id = t.id), 0),
      coalesce((select max(rev) from games where team_id = t.id), 0),
      coalesce((select max(rev) from stat_events where team_id = t.id), 0),
      coalesce((select max(rev) from trackers where team_id = t.id), 0)));
end $$;

-- Send local changes. Payload:
--   { team: {club, gradYear, themeId, customTheme, logo, sources},
--     players: [{id, name, number, position, deleted}],
--     games:   [{id, sourceKey, patch: {...fields}, deleted}],
--     events:  [{id, gameId, playerId, stat, delta, deviceId}],
--     claims:  [{gameId, playerId, deviceId, deviceName}] }
-- Returns { gameIds: {localId: sharedId} } for games another parent already imported.
create or replace function lax_push(p_code text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t teams;
  g jsonb;
  e jsonb;
  existing_id text;
  id_map jsonb := '{}';
begin
  select * into t from teams where code = lax_norm_code(p_code);
  if not found then raise exception 'team not found' using errcode = 'P0002'; end if;
  if pg_column_size(p) > 2000000 then raise exception 'payload too large'; end if;

  if p ? 'team' and jsonb_typeof(p->'team') = 'object' then
    update teams set
      club         = coalesce(p->'team'->>'club', club),
      grad_year    = coalesce(p->'team'->>'gradYear', grad_year),
      theme_id     = case when p->'team' ? 'themeId' then p->'team'->>'themeId' else theme_id end,
      custom_theme = case when p->'team' ? 'customTheme' then p->'team'->'customTheme' else custom_theme end,
      logo         = case when p->'team' ? 'logo' then p->'team'->>'logo' else logo end,
      sources      = case when p->'team' ? 'sources' then p->'team'->'sources' else sources end,
      updated_at = now(), rev = nextval('lax_rev')
    where id = t.id;
  end if;

  for g in select * from jsonb_array_elements(coalesce(p->'players', '[]')) loop
    insert into players (team_id, id, name, number, position, deleted)
    values (t.id, g->>'id', coalesce(g->>'name', ''), coalesce(g->>'number', ''),
            coalesce(g->>'position', ''), coalesce((g->>'deleted')::boolean, false))
    on conflict (team_id, id) do update set
      name = excluded.name, number = excluded.number, position = excluded.position,
      deleted = excluded.deleted, updated_at = now(), rev = nextval('lax_rev');
  end loop;

  for g in select * from jsonb_array_elements(coalesce(p->'games', '[]')) loop
    existing_id := null;
    -- Same Tourney Machine game already shared under another id? Use that one.
    if nullif(g->>'sourceKey', '') is not null then
      select id into existing_id from games
       where team_id = t.id and source_key = g->>'sourceKey' and not deleted and id <> g->>'id';
    end if;
    if existing_id is not null then
      id_map := id_map || jsonb_build_object(g->>'id', existing_id);
      update games set data = data || coalesce(g->'patch', '{}'), updated_at = now(), rev = nextval('lax_rev')
       where team_id = t.id and id = existing_id;
    else
      insert into games (team_id, id, source_key, data, deleted)
      values (t.id, g->>'id', nullif(g->>'sourceKey', ''), coalesce(g->'patch', '{}'),
              coalesce((g->>'deleted')::boolean, false))
      on conflict (team_id, id) do update set
        data = games.data || coalesce(excluded.data, '{}'),
        source_key = coalesce(excluded.source_key, games.source_key),
        deleted = games.deleted or excluded.deleted,
        updated_at = now(), rev = nextval('lax_rev');
    end if;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p->'events', '[]')) loop
    insert into stat_events (team_id, id, game_id, player_id, stat, delta, device_id)
    values (t.id, e->>'id', coalesce(id_map->>(e->>'gameId'), e->>'gameId'), e->>'playerId',
            e->>'stat', (e->>'delta')::int, coalesce(e->>'deviceId', ''))
    on conflict (team_id, id) do nothing;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p->'claims', '[]')) loop
    insert into trackers (team_id, game_id, player_id, device_id, device_name)
    values (t.id, coalesce(id_map->>(e->>'gameId'), e->>'gameId'), e->>'playerId',
            e->>'deviceId', coalesce(e->>'deviceName', ''))
    on conflict (team_id, game_id, player_id) do update set
      device_id = excluded.device_id, device_name = excluded.device_name,
      claimed_at = now(), rev = nextval('lax_rev');
  end loop;

  return jsonb_build_object('gameIds', id_map);
end $$;

-- Tiny query used by the scheduled keep-awake job so the free project doesn't pause.
create or replace function lax_ping() returns text
language sql security definer set search_path = public as $$
  select 'ok ' || count(*)::text from teams
$$;

revoke all on function lax_norm_code(text), lax_team_json(teams), lax_create_team(jsonb), lax_join(text),
  lax_pull(text, bigint), lax_push(text, jsonb), lax_ping() from public;
-- Supabase grants new functions to anon/authenticated by default; internal helpers stay private.
revoke all on function lax_norm_code(text), lax_team_json(teams) from anon, authenticated;
grant execute on function lax_create_team(jsonb), lax_join(text), lax_pull(text, bigint),
  lax_push(text, jsonb), lax_ping() to anon, authenticated;
