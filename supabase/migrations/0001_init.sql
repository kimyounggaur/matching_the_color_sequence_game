-- 색 순서 맞추기 게임: 초기 마이그레이션 (초안)
-- 테이블은 API에 노출되지 않는 color_game 스키마에 두고,
-- 브라우저는 public 스키마의 cg_* 함수만 부른다.

create schema if not exists color_game;

-- ---------------------------------------------------------------------------
-- 1. 테이블
-- ---------------------------------------------------------------------------

-- 방: 한 반이 한 번 모이는 단위
create table color_game.rooms (
  id               uuid primary key default gen_random_uuid(),
  code             text        not null check (code ~ '^[0-9]{4}$'),
  class_name       text        not null check (char_length(class_name) between 1 and 20),
  duration_sec     int         not null check (duration_sec between 30 and 600),
  host_token       uuid        not null default gen_random_uuid(),
  current_round_id uuid,                                   -- null이면 대기실
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '12 hours',
  closed_at        timestamptz
);
-- 열려 있는 방끼리만 코드가 겹치지 않으면 된다
create unique index rooms_code_active on color_game.rooms (code) where closed_at is null;

-- 참가자: 방 안의 학생 한 명
create table color_game.players (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid        not null references color_game.rooms (id) on delete cascade,
  nickname     text        not null check (char_length(nickname) between 1 and 10),
  token        uuid        not null default gen_random_uuid(),
  joined_at    timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  kicked_at    timestamptz
);
create unique index players_token on color_game.players (token);
create unique index players_room_nick on color_game.players (room_id, lower(nickname)) where kicked_at is null;

-- 판: 시작 버튼 한 번에 해당
create table color_game.rounds (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid        not null references color_game.rooms (id) on delete cascade,
  round_no     int         not null,
  duration_sec int         not null,
  deck         text[]      not null,                        -- 카드 순서. 각 원소는 '31452' 같은 정답 문자열
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  created_at   timestamptz not null default now(),
  unique (room_id, round_no)
);
alter table color_game.rooms
  add constraint rooms_current_round_fk
  foreign key (current_round_id) references color_game.rounds (id) on delete set null;

-- 판별 참가자 기록: 점수는 여기에만 쌓인다
create table color_game.round_players (
  round_id        uuid not null references color_game.rounds (id) on delete cascade,
  player_id       uuid not null references color_game.players (id) on delete cascade,
  card_index      int  not null default 0,                  -- 지금 풀고 있는 카드의 번호(0부터)
  correct_count   int  not null default 0,
  submit_count    int  not null default 0,
  last_correct_at timestamptz,
  primary key (round_id, player_id)
);
create index round_players_player on color_game.round_players (player_id);
create index players_room on color_game.players (room_id);
create index rounds_room on color_game.rounds (room_id);

-- ---------------------------------------------------------------------------
-- 2. 접근 차단: 표는 누구도 직접 읽거나 쓰지 못한다
-- ---------------------------------------------------------------------------
alter table color_game.rooms         enable row level security;
alter table color_game.players       enable row level security;
alter table color_game.rounds        enable row level security;
alter table color_game.round_players enable row level security;

revoke all on schema color_game from public, anon, authenticated;
revoke all on all tables in schema color_game from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. 내부 도우미 함수 (API로 노출하지 않음)
-- ---------------------------------------------------------------------------

-- 시각을 밀리초 숫자로
create or replace function color_game.ms(p_ts timestamptz)
returns bigint language sql immutable set search_path = '' as $$
  select (extract(epoch from p_ts) * 1000)::bigint
$$;

-- 종료 뒤에도 전송 중이던 제출을 받아 주는 시간
create or replace function color_game.grace()
returns interval language sql immutable set search_path = '' as $$
  select interval '1.5 seconds'
$$;

-- 판의 단계는 저장하지 않고 시각으로 계산한다
create or replace function color_game.phase(p_starts timestamptz, p_ends timestamptz, p_now timestamptz)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_starts is null then 'lobby'
    when p_now < p_starts then 'countdown'
    when p_now < p_ends   then 'running'
    else 'finished'
  end
$$;

-- 덱 만들기: 다섯 색의 순열 120가지를 섞어 필요한 길이만큼 이어 붙인다
create or replace function color_game.make_deck(p_len int)
returns text[] language plpgsql volatile set search_path = '' as $$
declare
  v_deck  text[] := '{}';
  v_block text[];
  v_tmp   text;
  v_n     int;
begin
  loop
    v_n := coalesce(array_length(v_deck, 1), 0);
    exit when v_n >= p_len;
    select array_agg(s.p order by random()) into v_block
    from (
      select a::text || b::text || c::text || d::text || e::text as p
      from generate_series(1, 5) a, generate_series(1, 5) b, generate_series(1, 5) c,
           generate_series(1, 5) d, generate_series(1, 5) e
      where a not in (b, c, d, e) and b not in (c, d, e) and c not in (d, e) and d <> e
    ) s;
    -- 블록이 이어지는 자리에서 같은 카드가 연달아 나오지 않게 한다
    if v_n > 0 and v_deck[v_n] = v_block[1] then
      v_tmp := v_block[1]; v_block[1] := v_block[2]; v_block[2] := v_tmp;
    end if;
    v_deck := v_deck || v_block;
  end loop;
  return v_deck[1:p_len];
end
$$;

-- 순위 계산: 정답 수 > 정확도 > 그 점수에 먼저 도달한 순
create or replace function color_game.ranking(p_round_id uuid)
returns table (player_id uuid, nickname text, correct_count int, submit_count int, accuracy numeric, rnk int)
language sql stable set search_path = '' as $$
  select s.player_id, s.nickname, s.correct_count, s.submit_count, s.accuracy,
         (rank() over (order by s.correct_count desc, s.accuracy desc, s.last_correct_at asc nulls last))::int
  from (
    select rp.player_id, p.nickname, rp.correct_count, rp.submit_count, rp.last_correct_at,
           case when rp.submit_count = 0 then 0::numeric
                else round(rp.correct_count::numeric / rp.submit_count, 3) end as accuracy
    from color_game.round_players rp
    join color_game.players p on p.id = rp.player_id
    where rp.round_id = p_round_id and p.kicked_at is null
  ) s
$$;

-- 학생 화면에 "상태가 바뀌었으니 다시 읽어라"는 알림을 보낸다.
-- 알림이 실패해도 게임은 돌아간다(클라이언트가 주기적으로 상태를 다시 읽는다).
create or replace function color_game.notify(p_room_id uuid, p_event text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('event', p_event),
    p_event,
    'cg:room:' || p_room_id::text,
    false                               -- 공개 채널
  );
exception when others then
  null;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. API 함수 (브라우저가 부르는 것은 이것뿐)
--    모든 함수는 jsonb를 돌려주고, 업무상 오류는 {"error":"코드"}로 알린다.
-- ---------------------------------------------------------------------------

-- 4.1 서버 시각(밀리초). 시계 맞추기에 쓴다.
create or replace function public.cg_now()
returns bigint language sql volatile security definer set search_path = '' as $$
  select color_game.ms(clock_timestamp())
$$;

-- 4.2 방 만들기 (선생님)
create or replace function public.cg_create_room(p_class_name text, p_duration_sec int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_class_name, ''));
  v_code text;
  v_room color_game.rooms;
  v_try  int := 0;
begin
  if char_length(v_name) not between 1 and 20 then
    return jsonb_build_object('error', 'NAME_INVALID');
  end if;
  if p_duration_sec is null or p_duration_sec not between 30 and 600 then
    return jsonb_build_object('error', 'DURATION_INVALID');
  end if;

  -- 만료된 방 정리: 예약 작업 없이, 방을 만들 때마다 한다
  update color_game.rooms set closed_at = now() where closed_at is null and expires_at < now();
  delete from color_game.rooms where closed_at < now() - interval '7 days';

  if (select count(*) from color_game.rooms where closed_at is null) >= 300 then
    return jsonb_build_object('error', 'TOO_MANY_ROOMS');
  end if;

  loop
    v_try  := v_try + 1;
    v_code := lpad(floor(random() * 10000)::int::text, 4, '0');
    begin
      insert into color_game.rooms (code, class_name, duration_sec)
      values (v_code, v_name, p_duration_sec)
      returning * into v_room;
      exit;
    exception when unique_violation then
      if v_try >= 30 then
        return jsonb_build_object('error', 'CODE_EXHAUSTED');
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'room_id', v_room.id, 'code', v_room.code, 'host_token', v_room.host_token,
    'class_name', v_room.class_name, 'duration_sec', v_room.duration_sec,
    'expires_at_ms', color_game.ms(v_room.expires_at));
end
$$;

-- 4.3 입장 (학생)
create or replace function public.cg_join(p_code text, p_nickname text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_nick    text := btrim(coalesce(p_nickname, ''));
  v_room    color_game.rooms;
  v_player  color_game.players;
  v_resumed boolean := false;
begin
  select * into v_room from color_game.rooms
   where code = btrim(coalesce(p_code, '')) and closed_at is null and expires_at > now();
  if not found then
    return jsonb_build_object('error', 'ROOM_NOT_FOUND');
  end if;
  if char_length(v_nick) not between 1 and 10 then
    return jsonb_build_object('error', 'NAME_INVALID');
  end if;

  select * into v_player from color_game.players
   where room_id = v_room.id and lower(nickname) = lower(v_nick) and kicked_at is null
   for update;
  if found then
    -- 같은 이름이 이미 있다. 그 참가자가 15초 넘게 응답이 없을 때만 이어받는다.
    if v_player.last_seen_at > now() - interval '15 seconds' then
      return jsonb_build_object('error', 'NAME_TAKEN');
    end if;
    update color_game.players set token = gen_random_uuid(), last_seen_at = now()
     where id = v_player.id returning * into v_player;
    v_resumed := true;
  else
    if (select count(*) from color_game.players where room_id = v_room.id and kicked_at is null) >= 60 then
      return jsonb_build_object('error', 'ROOM_FULL');
    end if;
    begin
      insert into color_game.players (room_id, nickname) values (v_room.id, v_nick)
      returning * into v_player;
    exception when unique_violation then
      return jsonb_build_object('error', 'NAME_TAKEN');
    end;
  end if;

  return jsonb_build_object(
    'room_id', v_room.id, 'code', v_room.code, 'class_name', v_room.class_name,
    'player_id', v_player.id, 'player_token', v_player.token, 'nickname', v_player.nickname,
    'resumed', v_resumed);
end
$$;

-- 4.4 학생 상태 읽기. 접속 표시(last_seen_at)도 여기서 갱신한다.
create or replace function public.cg_state(p_player_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_player color_game.players;
  v_room   color_game.rooms;
  v_round  color_game.rounds;
  v_rp     color_game.round_players;
  v_now    timestamptz := clock_timestamp();
begin
  update color_game.players set last_seen_at = v_now
   where token = p_player_token returning * into v_player;
  if not found then
    return jsonb_build_object('error', 'BAD_TOKEN');
  end if;
  if v_player.kicked_at is not null then
    return jsonb_build_object('error', 'KICKED');
  end if;

  select * into v_room from color_game.rooms where id = v_player.room_id;
  if v_room.closed_at is not null or v_room.expires_at < v_now then
    return jsonb_build_object('error', 'ROOM_CLOSED');
  end if;

  if v_room.current_round_id is not null then
    select * into v_round from color_game.rounds where id = v_room.current_round_id;
    select * into v_rp from color_game.round_players
     where round_id = v_round.id and player_id = v_player.id;
  end if;

  return jsonb_build_object(
    'now_ms', color_game.ms(v_now),
    'phase',  color_game.phase(v_round.starts_at, v_round.ends_at, v_now),
    'room',   jsonb_build_object(
                'id', v_room.id, 'code', v_room.code, 'class_name', v_room.class_name,
                'duration_sec', v_room.duration_sec,
                'player_count', (select count(*) from color_game.players
                                  where room_id = v_room.id and kicked_at is null)),
    'round',  case when v_round.id is null then null else jsonb_build_object(
                'id', v_round.id, 'no', v_round.round_no, 'duration_sec', v_round.duration_sec,
                'starts_at_ms', color_game.ms(v_round.starts_at),
                'ends_at_ms',   color_game.ms(v_round.ends_at)) end,
    'me',     jsonb_build_object(
                'id', v_player.id, 'nickname', v_player.nickname,
                'in_round', v_rp.round_id is not null,
                'card_index',    coalesce(v_rp.card_index, 0),
                'correct_count', coalesce(v_rp.correct_count, 0),
                'submit_count',  coalesce(v_rp.submit_count, 0)));
end
$$;

-- 4.5 덱 받기 (학생). 시작 버튼이 눌린 뒤, 그 판에 들어 있는 학생에게만 준다.
create or replace function public.cg_deck(p_player_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_player color_game.players;
  v_round  color_game.rounds;
begin
  select * into v_player from color_game.players
   where token = p_player_token and kicked_at is null;
  if not found then
    return jsonb_build_object('error', 'BAD_TOKEN');
  end if;

  select r.* into v_round
    from color_game.rooms m
    join color_game.rounds r on r.id = m.current_round_id
    join color_game.round_players rp on rp.round_id = r.id and rp.player_id = v_player.id
   where m.id = v_player.room_id and m.closed_at is null;
  if not found then
    return jsonb_build_object('error', 'NOT_IN_ROUND');
  end if;

  return jsonb_build_object('round_id', v_round.id, 'deck', to_jsonb(v_round.deck));
end
$$;

-- 4.6 답 제출 (학생). 점수는 여기서만 오른다.
create or replace function public.cg_submit(
  p_player_token uuid, p_round_id uuid, p_attempt_no int, p_answer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_player color_game.players;
  v_round  color_game.rounds;
  v_rp     color_game.round_players;
  v_now    timestamptz := now();          -- 요청이 서버에 도착한 시각
  v_card   text;
  v_ok     boolean;
  v_result text;
begin
  select * into v_player from color_game.players
   where token = p_player_token and kicked_at is null;
  if not found then
    return jsonb_build_object('error', 'BAD_TOKEN');
  end if;

  select r.* into v_round
    from color_game.rooms m
    join color_game.rounds r on r.id = m.current_round_id
   where m.id = v_player.room_id and m.closed_at is null and r.id = p_round_id;
  if not found then
    return jsonb_build_object('result', 'closed');
  end if;
  if v_now < v_round.starts_at then
    return jsonb_build_object('result', 'not_started');
  end if;
  if v_now > v_round.ends_at + color_game.grace() then
    return jsonb_build_object('result', 'closed');
  end if;

  -- 이 학생의 기록 줄을 잠근다. 같은 학생의 제출은 한 번에 하나씩만 처리된다.
  select * into v_rp from color_game.round_players
   where round_id = v_round.id and player_id = v_player.id
   for update;
  if not found then
    return jsonb_build_object('result', 'not_in_round');
  end if;

  if p_answer is null or p_answer !~ '^[1-5]{5}$' or p_attempt_no is null then
    v_result := 'invalid';
  elsif p_attempt_no <= v_rp.submit_count then
    v_result := 'stale';                  -- 이미 처리한 제출이 다시 왔다(재전송)
  elsif p_attempt_no > v_rp.submit_count + 1 then
    v_result := 'gap';                    -- 중간 제출이 빠졌다. 클라이언트가 상태를 다시 맞춰야 한다
  else
    v_card := v_round.deck[(v_rp.card_index % array_length(v_round.deck, 1)) + 1];
    v_ok   := (p_answer = v_card);
    update color_game.round_players set
      submit_count    = submit_count + 1,
      correct_count   = correct_count + v_ok::int,
      card_index      = card_index + v_ok::int,
      last_correct_at = case when v_ok then v_now else last_correct_at end
    where round_id = v_round.id and player_id = v_player.id
    returning * into v_rp;
    v_result := case when v_ok then 'correct' else 'wrong' end;
  end if;

  return jsonb_build_object(
    'result', v_result,
    'card_index', v_rp.card_index,
    'correct_count', v_rp.correct_count,
    'submit_count', v_rp.submit_count);
end
$$;

-- 4.7 결과 보기 (학생). 판이 끝나고 유예 시간이 지난 뒤에만 준다.
create or replace function public.cg_results(p_player_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_player color_game.players;
  v_round  color_game.rounds;
begin
  select * into v_player from color_game.players
   where token = p_player_token and kicked_at is null;
  if not found then
    return jsonb_build_object('error', 'BAD_TOKEN');
  end if;

  select r.* into v_round
    from color_game.rooms m
    join color_game.rounds r on r.id = m.current_round_id
   where m.id = v_player.room_id and m.closed_at is null;
  if not found then
    return jsonb_build_object('error', 'NO_ROUND');
  end if;
  if now() < v_round.ends_at + color_game.grace() then
    return jsonb_build_object('error', 'NOT_FINISHED');
  end if;

  return jsonb_build_object(
    'round_no', v_round.round_no,
    'player_count', (select count(*) from color_game.ranking(v_round.id)),
    'podium', (select coalesce(jsonb_agg(jsonb_build_object(
                 'rank', t.rnk, 'nickname', t.nickname, 'correct_count', t.correct_count)
                 order by t.rnk, t.nickname), '[]'::jsonb)
               from (select * from color_game.ranking(v_round.id) k
                      where k.rnk <= 3 order by k.rnk, k.nickname limit 6) t),
    'me', (select jsonb_build_object(
                 'rank', k.rnk, 'correct_count', k.correct_count,
                 'submit_count', k.submit_count, 'accuracy', k.accuracy)
             from color_game.ranking(v_round.id) k where k.player_id = v_player.id));
end
$$;

-- 4.8 선생님 화면 상태: 대기실 명단, 진행 중 순위, 최종 순위를 한 함수로 준다.
create or replace function public.cg_host_state(p_room_id uuid, p_host_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_room  color_game.rooms;
  v_round color_game.rounds;
  v_now   timestamptz := clock_timestamp();
begin
  select * into v_room from color_game.rooms
   where id = p_room_id and host_token = p_host_token;
  if not found then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  if v_room.closed_at is not null or v_room.expires_at < v_now then
    return jsonb_build_object('error', 'ROOM_CLOSED');
  end if;
  if v_room.current_round_id is not null then
    select * into v_round from color_game.rounds where id = v_room.current_round_id;
  end if;

  return jsonb_build_object(
    'now_ms', color_game.ms(v_now),
    'phase',  color_game.phase(v_round.starts_at, v_round.ends_at, v_now),
    'final',  v_round.id is not null and v_now >= v_round.ends_at + color_game.grace(),
    'room',   jsonb_build_object(
                'id', v_room.id, 'code', v_room.code, 'class_name', v_room.class_name,
                'duration_sec', v_room.duration_sec,
                'expires_at_ms', color_game.ms(v_room.expires_at)),
    'round',  case when v_round.id is null then null else jsonb_build_object(
                'id', v_round.id, 'no', v_round.round_no, 'duration_sec', v_round.duration_sec,
                'starts_at_ms', color_game.ms(v_round.starts_at),
                'ends_at_ms',   color_game.ms(v_round.ends_at)) end,
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'nickname', p.nickname,
               'online', p.last_seen_at > v_now - interval '12 seconds',
               'in_round', k.player_id is not null,
               'rank', k.rnk,
               'correct_count', coalesce(k.correct_count, 0),
               'submit_count',  coalesce(k.submit_count, 0),
               'accuracy',      coalesce(k.accuracy, 0))
               order by k.rnk nulls last, p.joined_at, p.id), '[]'::jsonb)
        from color_game.players p
        left join color_game.ranking(v_round.id) k on k.player_id = p.id
       where p.room_id = v_room.id and p.kicked_at is null));
end
$$;

-- 4.9 시작 (선생님). 시작 시각을 5초 뒤로 예약한다.
create or replace function public.cg_start(p_room_id uuid, p_host_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_room  color_game.rooms;
  v_round color_game.rounds;
  v_no    int;
  v_start timestamptz;
begin
  select * into v_room from color_game.rooms
   where id = p_room_id and host_token = p_host_token
   for update;
  if not found then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  if v_room.closed_at is not null or v_room.expires_at < now() then
    return jsonb_build_object('error', 'ROOM_CLOSED');
  end if;
  if v_room.current_round_id is not null then
    return jsonb_build_object('error', 'NOT_IN_LOBBY');
  end if;
  if not exists (select 1 from color_game.players where room_id = v_room.id and kicked_at is null) then
    return jsonb_build_object('error', 'NO_PLAYERS');
  end if;

  select coalesce(max(round_no), 0) + 1 into v_no from color_game.rounds where room_id = v_room.id;
  v_start := clock_timestamp() + interval '5 seconds';

  insert into color_game.rounds (room_id, round_no, duration_sec, deck, starts_at, ends_at)
  values (v_room.id, v_no, v_room.duration_sec,
          color_game.make_deck(greatest(120, v_room.duration_sec)),
          v_start, v_start + make_interval(secs => v_room.duration_sec))
  returning * into v_round;

  insert into color_game.round_players (round_id, player_id)
  select v_round.id, p.id from color_game.players p
   where p.room_id = v_room.id and p.kicked_at is null;

  update color_game.rooms set current_round_id = v_round.id where id = v_room.id;
  perform color_game.notify(v_room.id, 'state');

  return jsonb_build_object(
    'round_id', v_round.id, 'no', v_round.round_no,
    'starts_at_ms', color_game.ms(v_round.starts_at),
    'ends_at_ms',   color_game.ms(v_round.ends_at));
end
$$;

-- 4.10 새 판 (선생님). 대기실로 되돌린다. 지난 판 기록은 지우지 않는다.
--      진행 중인 판을 끊으려면 p_force를 true로 준다.
create or replace function public.cg_new_round(p_room_id uuid, p_host_token uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_room  color_game.rooms;
  v_round color_game.rounds;
begin
  select * into v_room from color_game.rooms
   where id = p_room_id and host_token = p_host_token
   for update;
  if not found then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  if v_room.current_round_id is not null then
    select * into v_round from color_game.rounds where id = v_room.current_round_id;
    if now() < v_round.ends_at + color_game.grace() and not coalesce(p_force, false) then
      return jsonb_build_object('error', 'ROUND_ACTIVE');
    end if;
    update color_game.rooms set current_round_id = null where id = v_room.id;
    perform color_game.notify(v_room.id, 'state');
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- 4.11 제한시간 바꾸기 (선생님, 대기실에서만)
create or replace function public.cg_set_duration(p_room_id uuid, p_host_token uuid, p_duration_sec int)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_duration_sec is null or p_duration_sec not between 30 and 600 then
    return jsonb_build_object('error', 'DURATION_INVALID');
  end if;
  update color_game.rooms set duration_sec = p_duration_sec
   where id = p_room_id and host_token = p_host_token
     and current_round_id is null and closed_at is null;
  if not found then
    return jsonb_build_object('error', 'NOT_ALLOWED');
  end if;
  perform color_game.notify(p_room_id, 'state');
  return jsonb_build_object('ok', true, 'duration_sec', p_duration_sec);
end
$$;

-- 4.12 내보내기 (선생님)
create or replace function public.cg_kick(p_room_id uuid, p_host_token uuid, p_player_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from color_game.rooms where id = p_room_id and host_token = p_host_token) then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  update color_game.players set kicked_at = now()
   where id = p_player_id and room_id = p_room_id and kicked_at is null;
  if not found then
    return jsonb_build_object('error', 'PLAYER_NOT_FOUND');
  end if;
  perform color_game.notify(p_room_id, 'state');
  return jsonb_build_object('ok', true);
end
$$;

-- 4.13 방 닫기 (선생님)
create or replace function public.cg_close_room(p_room_id uuid, p_host_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update color_game.rooms set closed_at = now()
   where id = p_room_id and host_token = p_host_token and closed_at is null;
  if not found then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  perform color_game.notify(p_room_id, 'state');
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------------
-- 5. 실행 권한: 내부 함수는 막고, cg_* 함수는 공개 키(anon 역할)에만 연다
--    기존 Supabase 프로젝트는 public 스키마에 만든 함수에 anon, authenticated 실행 권한을
--    자동으로 주므로, 먼저 모두 거둔 다음 anon에만 다시 준다.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema color_game from public, anon, authenticated;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'cg\_%'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to anon', f.sig);
  end loop;
end
$$;
