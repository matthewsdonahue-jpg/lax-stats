-- Lax Stats: view-only "watch" links for family following from home.
--
-- Each team gets a second code, watch_code. lax_watch(watch_code) returns the
-- schedule, players, and the goal/score taps (with times) for a live scoreboard.
-- It is read-only and never returns the team's editing code.

alter table teams add column if not exists watch_code text unique;

create or replace function lax_random_code(prefix text, n int) returns text
language plpgsql volatile set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  -- no 0/O, 1/I/L
  out text := prefix;
  i int;
begin
  for i in 1..n loop
    out := out || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return out;
end $$;

create or replace function lax_code_prefix(club text, grad_year text) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(upper(left(regexp_replace(initcap(coalesce(club, '')), '[^A-Z]', '', 'g'), 3))
         || right(coalesce(grad_year, ''), 2), ''), 'LAX')
$$;

-- Give existing teams a watch code (and bump rev so phones pick it up on their next sync).
do $$
declare r record; c text;
begin
  for r in select id, club, grad_year from teams where watch_code is null loop
    loop
      c := lax_random_code(lax_code_prefix(r.club, r.grad_year), 7);
      exit when not exists (select 1 from teams where watch_code = c);
    end loop;
    update teams set watch_code = c, rev = nextval('lax_rev') where id = r.id;
  end loop;
end $$;

create or replace function lax_team_json(t teams) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'code', t.code, 'watchCode', t.watch_code, 'club', t.club, 'gradYear', t.grad_year,
    'themeId', t.theme_id, 'customTheme', t.custom_theme, 'logo', t.logo,
    'sources', t.sources, 'rev', t.rev)
$$;

create or replace function lax_create_team(p_team jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  prefix text := lax_code_prefix(p_team->>'club', p_team->>'gradYear');
  new_code text;
  new_watch text;
  t teams;
begin
  loop
    new_code := lax_random_code(prefix, 6);
    exit when not exists (select 1 from teams where code = new_code);
  end loop;
  loop
    new_watch := lax_random_code(prefix, 7);
    exit when not exists (select 1 from teams where watch_code = new_watch);
  end loop;
  insert into teams (code, watch_code, club, grad_year, theme_id, custom_theme, logo)
  values (new_code, new_watch, coalesce(p_team->>'club', ''), coalesce(p_team->>'gradYear', ''),
          p_team->>'themeId', p_team->'customTheme', p_team->>'logo')
  returning * into t;
  return lax_team_json(t);
end $$;

-- Read-only data for the family scoreboard. Returns null for an unknown code.
create or replace function lax_watch(p_watch text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  select * into t from teams where watch_code = lax_norm_code(p_watch);
  if not found then return null; end if;
  return jsonb_build_object(
    'team', jsonb_build_object('club', t.club, 'gradYear', t.grad_year, 'themeId', t.theme_id,
                               'customTheme', t.custom_theme, 'logo', t.logo),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'number', number))
                         from players where team_id = t.id and not deleted), '[]'),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'data', data))
                       from games where team_id = t.id and not deleted), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('gameId', game_id, 'playerId', player_id,
                          'stat', stat, 'delta', delta, 'at', created_at) order by rev)
                        from stat_events where team_id = t.id and stat in ('goals', 'score')), '[]'),
    'serverTime', now());
end $$;

revoke all on function lax_random_code(text, int), lax_code_prefix(text, text), lax_team_json(teams), lax_watch(text) from public;
revoke all on function lax_random_code(text, int), lax_code_prefix(text, text), lax_team_json(teams) from anon, authenticated;
grant execute on function lax_watch(text) to anon, authenticated;
