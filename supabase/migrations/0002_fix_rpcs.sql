-- RPC 정합성, 동시성, 만료/닫힘 검증, 활동 갱신 및 시상대 정렬 일치 보강

-- 1. 방 만들기: 300개 상한 동시성 보호 및 오래된 유령 방 정리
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

  perform pg_catalog.pg_advisory_xact_lock(72839104);

  -- 만료된 방 정리: 예약 작업 없이, 방을 만들 때마다 한다
  update color_game.rooms set closed_at = now() where closed_at is null and expires_at < now();
  delete from color_game.rooms where closed_at < now() - interval '7 days';

  if (select count(*) from color_game.rooms where closed_at is null) >= 300 then
    -- 1시간 이상 지났고 시작된 적 없으며 학생도 없는 빈 방을 먼저 닫는다
    update color_game.rooms r
       set closed_at = now()
     where r.closed_at is null
       and r.current_round_id is null
       and r.created_at < now() - interval '1 hour'
       and not exists (
         select 1 from color_game.players p
          where p.room_id = r.id and p.kicked_at is null
       );
    if (select count(*) from color_game.rooms where closed_at is null) >= 300 then
      return jsonb_build_object('error', 'TOO_MANY_ROOMS');
    end if;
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

-- 2. 입장: 방 행을 잠가 60명 정원 초과 및 닫힘 경합을 막는다
create or replace function public.cg_join(p_code text, p_nickname text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_nick    text := btrim(coalesce(p_nickname, ''));
  v_room    color_game.rooms;
  v_player  color_game.players;
  v_resumed boolean := false;
begin
  select * into v_room from color_game.rooms
   where code = btrim(coalesce(p_code, '')) and closed_at is null and expires_at > now()
   for update;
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

-- 3. 덱 받기: 방 만료 시각 검증 추가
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
   where m.id = v_player.room_id and m.closed_at is null and m.expires_at > now();
  if not found then
    return jsonb_build_object('error', 'NOT_IN_ROUND');
  end if;

  return jsonb_build_object('round_id', v_round.id, 'deck', to_jsonb(v_round.deck));
end
$$;

-- 4. 답 제출: 방 만료 시각 검증 및 활동 중인 학생 last_seen_at 갱신(3초 스로틀)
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
   where m.id = v_player.room_id and m.closed_at is null and m.expires_at > v_now and r.id = p_round_id;
  if not found then
    return jsonb_build_object('result', 'closed');
  end if;
  if v_now < v_round.starts_at then
    return jsonb_build_object('result', 'not_started');
  end if;
  if v_now > v_round.ends_at + color_game.grace() then
    return jsonb_build_object('result', 'closed');
  end if;

  -- 활동 중인 학생의 접속 표시를 갱신한다(버스트 시 불필요한 쓰기를 줄이려 3초 간격으로만 갱신).
  update color_game.players
     set last_seen_at = clock_timestamp()
   where id = v_player.id
     and last_seen_at < clock_timestamp() - interval '3 seconds';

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

-- 5. 결과 보기: 방 만료 검증, ranking() 1회 계산(CTE), 등수별 6명 상한으로 통일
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
   where m.id = v_player.room_id and m.closed_at is null and m.expires_at > now();
  if not found then
    return jsonb_build_object('error', 'NO_ROUND');
  end if;
  if now() < v_round.ends_at + color_game.grace() then
    return jsonb_build_object('error', 'NOT_FINISHED');
  end if;

  return (
    with rk as (
      select * from color_game.ranking(v_round.id)
    ),
    pod as (
      select t.rnk, t.nickname, t.correct_count, t.player_id
        from (
          select k.*,
                 row_number() over (partition by k.rnk order by k.nickname, k.player_id) as pos
            from rk k
           where k.rnk <= 3
        ) t
       where t.pos <= 6
    )
    select jsonb_build_object(
      'round_no', v_round.round_no,
      'player_count', (select count(*) from rk),
      'podium', coalesce(
        (select jsonb_agg(
                  jsonb_build_object('rank', p.rnk, 'nickname', p.nickname, 'correct_count', p.correct_count)
                  order by p.rnk, p.nickname, p.player_id)
           from pod p),
        '[]'::jsonb),
      'me', (select jsonb_build_object(
                      'rank', k.rnk, 'correct_count', k.correct_count,
                      'submit_count', k.submit_count, 'accuracy', k.accuracy)
               from rk k where k.player_id = v_player.id))
  );
end
$$;

-- 6. 선생님 화면 상태: 판 내 동점자 정렬을 cg_results 시상대와 일치시킨다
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
               order by k.rnk nulls last,
                        case when k.rnk is not null then p.nickname end,
                        case when k.rnk is not null then p.id end,
                        p.joined_at, p.id), '[]'::jsonb)
        from color_game.players p
        left join color_game.ranking(v_round.id) k on k.player_id = p.id
       where p.room_id = v_room.id and p.kicked_at is null));
end
$$;

-- 7. 새 판: 닫히거나 만료된 방 거부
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
  if v_room.closed_at is not null or v_room.expires_at < now() then
    return jsonb_build_object('error', 'ROOM_CLOSED');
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

-- 8. 제한시간 바꾸기: 만료된 방 차단
create or replace function public.cg_set_duration(p_room_id uuid, p_host_token uuid, p_duration_sec int)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_duration_sec is null or p_duration_sec not between 30 and 600 then
    return jsonb_build_object('error', 'DURATION_INVALID');
  end if;
  update color_game.rooms set duration_sec = p_duration_sec
   where id = p_room_id and host_token = p_host_token
     and current_round_id is null and closed_at is null and expires_at > now();
  if not found then
    return jsonb_build_object('error', 'NOT_ALLOWED');
  end if;
  perform color_game.notify(p_room_id, 'state');
  return jsonb_build_object('ok', true, 'duration_sec', p_duration_sec);
end
$$;

-- 9. 내보내기: 닫히거나 만료된 방 구분 거부
create or replace function public.cg_kick(p_room_id uuid, p_host_token uuid, p_player_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_room color_game.rooms;
begin
  select * into v_room from color_game.rooms
   where id = p_room_id and host_token = p_host_token;
  if not found then
    return jsonb_build_object('error', 'NOT_HOST');
  end if;
  if v_room.closed_at is not null or v_room.expires_at < now() then
    return jsonb_build_object('error', 'ROOM_CLOSED');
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

-- 공개 함수 실행 권한 재확인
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
