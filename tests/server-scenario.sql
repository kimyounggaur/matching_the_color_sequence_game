-- 서버 시나리오 시험 (설계 문서 13.1의 1~36번, 39~41번).
-- Supabase SQL 편집기에 통째로 붙여 넣어 실행한다. 결과 표의 ok 칸이 모두 true 여야 한다.
--
-- 동작 방식
--   * 시험용 방은 이름이 "시험"으로 시작하고, 끝나면 모두 지운다. 중간에 오류가 나면 전체가 취소되어 아무것도 남지 않는다.
--   * 시간이 지나야 하는 장면은 판의 시작, 종료 시각을 직접 옮겨 만든다.
--     한 번의 실행 안에서 now() 는 실행을 시작한 시각에 멈춰 있고 clock_timestamp() 만 흐른다는 점을 쓴다.
--   * 37번(같은 제출 30번 동시에), 38번(40명이 20번씩 동시에), 42번(실시간 알림 도착)은 브라우저에서 한다(tools/loadtest.html).

create or replace function pg_temp.cg_scenarios()
returns table (no int, name text, ok boolean, detail text)
language plpgsql as $fn$
declare
  me       text := current_user;
  j        jsonb;
  j2       jsonb;
  room     jsonb;
  rid      uuid;
  host     uuid;
  code     text;
  ta uuid; tb uuid; tc uuid; td uuid; te uuid;      -- 학생 토큰
  pa uuid; pb uuid; pc uuid; pd uuid;                -- 학생 id
  rnd      uuid;
  rnd2     uuid;
  deck     text[];
  n_before int;
  full_room jsonb;
  full_code text;
  i        int;
  blocked_table boolean := false;
  blocked_func  boolean := false;
  r4 jsonb; r5 jsonb; r6 jsonb;
  r_exp jsonb; rnd_exp uuid; t_exp uuid; d_exp text[];
  r_tie jsonb; rnd_tie uuid; t_tie uuid[]; d_tie text[];
  ranks    jsonb;
begin
  -- 0. 설치 상태
  return query select 0, '설치: 표 4개, 공개 함수 13개, 내부 함수 6개',
    (select count(*) from pg_tables where schemaname = 'color_game') = 4
    and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'cg\_%') = 13
    and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'color_game') = 6,
    null::text;

  -- 1, 2. 방 만들기 거절
  j := public.cg_create_room('   ', 60);
  j2 := public.cg_create_room(repeat('가', 21), 60);
  return query select 1, '빈 반 이름, 21자 반 이름 → NAME_INVALID', j->>'error' = 'NAME_INVALID' and j2->>'error' = 'NAME_INVALID', j::text;
  j := public.cg_create_room('시험 시나리오', 10);
  return query select 2, '제한시간 10초 → DURATION_INVALID', j->>'error' = 'DURATION_INVALID', j::text;

  -- 3. 정상 방
  room := public.cg_create_room('시험 시나리오', 60);
  rid := (room->>'room_id')::uuid; host := (room->>'host_token')::uuid; code := room->>'code';
  return query select 3, '방 만들기: 4자리 코드, 방 열쇠, 12시간 뒤 만료',
    code ~ '^[0-9]{4}$' and host is not null and (room->>'duration_sec')::int = 60
    and ((room->>'expires_at_ms')::bigint - public.cg_now()) between 43100000 and 43200000,
    (room - 'host_token')::text;

  -- 4, 5. 입장 거절
  j := public.cg_join('abcd', '가');
  return query select 4, '없는 방 코드 → ROOM_NOT_FOUND', j->>'error' = 'ROOM_NOT_FOUND', j::text;
  j := public.cg_join(code, '  ');
  j2 := public.cg_join(code, '가나다라마바사아자차카');
  return query select 5, '빈 이름, 11자 이름 → NAME_INVALID', j->>'error' = 'NAME_INVALID' and j2->>'error' = 'NAME_INVALID', j::text;

  -- 정상 입장 4명 (10자 이름 포함)
  j := public.cg_join(code, '가');  ta := (j->>'player_token')::uuid; pa := (j->>'player_id')::uuid;
  j := public.cg_join(code, '나');  tb := (j->>'player_token')::uuid; pb := (j->>'player_id')::uuid;
  j := public.cg_join(code, '다');  tc := (j->>'player_token')::uuid; pc := (j->>'player_id')::uuid;
  j := public.cg_join(code, '가나다라마바사아자차');  td := (j->>'player_token')::uuid; pd := (j->>'player_id')::uuid;
  return query select 5, '10자 이름은 입장된다', td is not null and (j->>'resumed')::boolean = false, (j - 'player_token')::text;

  -- 6. 접속 중인 이름으로 또 입장
  j := public.cg_join(code, ' 가 ');
  return query select 6, '접속 중인 이름으로 또 입장 → NAME_TAKEN', j->>'error' = 'NAME_TAKEN', j::text;

  -- 7. 61번째 입장
  full_room := public.cg_create_room('시험 가득', 60);
  full_code := full_room->>'code';
  for i in 1..60 loop
    j := public.cg_join(full_code, '학생' || i);
    if j ? 'error' then raise exception '60명 입장 중 % 번째에서 거절: %', i, j; end if;
  end loop;
  j := public.cg_join(full_code, '학생61');
  return query select 7, '61번째 입장 → ROOM_FULL', j->>'error' = 'ROOM_FULL', j::text;

  -- 8, 9. 대기실
  j := public.cg_state(ta);
  return query select 8, '대기실 상태: lobby, 판 없음, 4명',
    j->>'phase' = 'lobby' and j->'round' = 'null'::jsonb and (j->'room'->>'player_count')::int = 4
    and (j->'me'->>'in_round')::boolean = false,
    (j - 'now_ms')::text;
  j := public.cg_deck(ta);
  return query select 9, '시작 전에 덱 요청 → NOT_IN_ROUND', j->>'error' = 'NOT_IN_ROUND', j::text;

  -- 10. 방 열쇠가 틀림, 학생이 없는 방
  j := public.cg_start(rid, gen_random_uuid());
  r4 := public.cg_create_room('시험 빈방', 60);
  j2 := public.cg_start((r4->>'room_id')::uuid, (r4->>'host_token')::uuid);
  return query select 10, '틀린 방 열쇠로 시작 → NOT_HOST, 학생 없는 방 시작 → NO_PLAYERS',
    j->>'error' = 'NOT_HOST' and j2->>'error' = 'NO_PLAYERS', j::text || ' ' || j2::text;
  j := public.cg_host_state(rid, gen_random_uuid());
  return query select 10, '틀린 방 열쇠로 선생님 상태 → NOT_HOST', j->>'error' = 'NOT_HOST', j::text;

  -- 11, 12. 시작
  j := public.cg_start(rid, host);
  rnd := (j->>'round_id')::uuid;
  return query select 11, '시작: 4.5~5초 뒤 시작, 길이는 제한시간과 같음',
    rnd is not null and (j->>'no')::int = 1
    and ((j->>'starts_at_ms')::bigint - public.cg_now()) between 4500 and 5000
    and (j->>'ends_at_ms')::bigint - (j->>'starts_at_ms')::bigint = 60000,
    ((j->>'starts_at_ms')::bigint - public.cg_now())::text || 'ms 뒤 시작';
  j := public.cg_start(rid, host);
  return query select 12, '시작을 또 누름 → NOT_IN_LOBBY', j->>'error' = 'NOT_IN_LOBBY', j::text;

  -- 13, 14. 카운트다운
  j := public.cg_state(ta);
  j2 := public.cg_deck(ta);
  select array_agg(x) into deck from jsonb_array_elements_text(j2->'deck') x;
  return query select 13, '카운트다운 상태, 덱 120장(모두 다름)',
    j->>'phase' = 'countdown' and (j->'me'->>'in_round')::boolean and (j2->>'round_id')::uuid = rnd
    and array_length(deck, 1) = 120 and (select count(distinct x) from unnest(deck) x) = 120,
    j->>'phase';
  j := public.cg_submit(ta, rnd, 1, deck[1]);
  return query select 14, '시작 전 제출 → not_started', j->>'result' = 'not_started', j::text;

  -- 15. 늦게 들어온 학생
  j := public.cg_join(code, '지각');  te := (j->>'player_token')::uuid;
  j := public.cg_state(te);
  j2 := public.cg_deck(te);
  return query select 15, '늦게 들어온 학생: in_round false, 덱 NOT_IN_ROUND',
    (j->'me'->>'in_round')::boolean = false and j->>'phase' = 'countdown' and j2->>'error' = 'NOT_IN_ROUND',
    j2::text;

  -- 판을 "진행 중"으로 옮긴다
  update color_game.rounds set starts_at = now() - interval '10 seconds', ends_at = now() + interval '50 seconds' where id = rnd;
  j := public.cg_submit(te, rnd, 1, deck[1]);
  return query select 15, '늦게 들어온 학생의 제출 → not_in_round', j->>'result' = 'not_in_round' and public.cg_state(ta)->>'phase' = 'running', j::text;

  -- 16~21. 채점 (10자 이름 학생으로)
  j := public.cg_submit(td, rnd, 1, deck[1]);
  return query select 16, '정답 → correct, 다음 카드로',
    j->>'result' = 'correct' and (j->>'card_index')::int = 1 and (j->>'correct_count')::int = 1 and (j->>'submit_count')::int = 1, j::text;
  j := public.cg_submit(td, rnd, 2, reverse(deck[2]));
  return query select 17, '오답 → wrong, 같은 카드',
    j->>'result' = 'wrong' and (j->>'card_index')::int = 1 and (j->>'correct_count')::int = 1 and (j->>'submit_count')::int = 2, j::text;
  j := public.cg_submit(td, rnd, 2, deck[2]);
  return query select 18, '같은 번호를 다시 보냄 → stale, 변화 없음',
    j->>'result' = 'stale' and (j->>'correct_count')::int = 1 and (j->>'submit_count')::int = 2, j::text;
  j := public.cg_submit(td, rnd, 5, deck[2]);
  return query select 19, '번호를 건너뜀 → gap, 변화 없음',
    j->>'result' = 'gap' and (j->>'correct_count')::int = 1 and (j->>'submit_count')::int = 2, j::text;
  j := public.cg_submit(td, rnd, 3, '1234');
  j2 := public.cg_submit(td, rnd, 3, '12346');
  return query select 20, '형식이 틀린 답 → invalid, 변화 없음',
    j->>'result' = 'invalid' and j2->>'result' = 'invalid' and (j2->>'submit_count')::int = 2
    and public.cg_submit(td, rnd, 3, null)->>'result' = 'invalid', j::text;
  j := public.cg_submit(td, gen_random_uuid(), 3, deck[2]);
  return query select 21, '다른 판 번호로 제출 → closed', j->>'result' = 'closed', j::text;

  -- 22. 순위: 가 3/3, 나 3/3(더 늦게), 다 3/4, 10자 학생 1/2
  for i in 1..3 loop
    perform public.cg_submit(ta, rnd, i, deck[i]);
    perform public.cg_submit(tb, rnd, i, deck[i]);
  end loop;
  perform public.cg_submit(tc, rnd, 1, reverse(deck[1]));
  for i in 1..3 loop perform public.cg_submit(tc, rnd, i + 1, deck[i]); end loop;
  update color_game.round_players set last_correct_at = now() + interval '1 second' where round_id = rnd and player_id = pb;
  j := public.cg_host_state(rid, host);
  select jsonb_object_agg(p->>'nickname', p->'rank') into ranks from jsonb_array_elements(j->'players') p;
  return query select 22, '순위: 정답 수 > 정확도 > 먼저 도달 (1, 2, 3, 4등), 늦게 온 학생은 순위 없음',
    (ranks->>'가')::int = 1 and (ranks->>'나')::int = 2 and (ranks->>'다')::int = 3 and (ranks->>'가나다라마바사아자차')::int = 4
    and ranks->'지각' = 'null'::jsonb and j->>'phase' = 'running' and (j->>'final')::boolean = false
    and (select (p->>'accuracy')::numeric from jsonb_array_elements(j->'players') p where p->>'nickname' = '다') = 0.75,
    ranks::text;
  update color_game.round_players set last_correct_at = (select last_correct_at from color_game.round_players where round_id = rnd and player_id = pa)
   where round_id = rnd and player_id = pb;
  j := public.cg_host_state(rid, host);
  select jsonb_object_agg(p->>'nickname', p->'rank') into ranks from jsonb_array_elements(j->'players') p;
  return query select 22, '동점: 같은 순위를 주고 다음 순위는 건너뜀 (1, 1, 3, 4등)',
    (ranks->>'가')::int = 1 and (ranks->>'나')::int = 1 and (ranks->>'다')::int = 3 and (ranks->>'가나다라마바사아자차')::int = 4,
    ranks::text;
  update color_game.round_players set last_correct_at = now() + interval '1 second' where round_id = rnd and player_id = pb;

  -- 23, 24. 진행 중에는 새 판과 제한시간 변경이 막힌다
  j := public.cg_new_round(rid, host, false);
  return query select 23, '진행 중 새 판 → ROUND_ACTIVE', j->>'error' = 'ROUND_ACTIVE', j::text;
  j := public.cg_set_duration(rid, host, 120);
  j2 := public.cg_set_duration(rid, host, 10);
  return query select 24, '진행 중 제한시간 변경 → NOT_ALLOWED, 10초 → DURATION_INVALID',
    j->>'error' = 'NOT_ALLOWED' and j2->>'error' = 'DURATION_INVALID', j::text;

  -- 25, 26. 끝난 지 1초: 유예 시간 안
  -- (제출과 결과는 now() 를, 선생님 상태는 clock_timestamp() 를 쓰므로 종료 시각을 각각에 맞춰 둔다)
  update color_game.rounds set starts_at = now() - interval '70 seconds', ends_at = now() - interval '1 second' where id = rnd;
  update color_game.players set last_seen_at = now() - interval '10 seconds' where id = pd;
  j := public.cg_submit(td, rnd, 3, deck[2]);
  return query select 25, '끝난 지 1초 뒤 도착한 제출은 받는다 (활동 표시도 갱신)',
    j->>'result' = 'correct' and (j->>'correct_count')::int = 2
    and (select last_seen_at > now() - interval '3 seconds' from color_game.players where id = pd),
    j::text;
  j := public.cg_results(ta);
  update color_game.rounds set ends_at = clock_timestamp() - interval '1 second' where id = rnd;
  j2 := public.cg_host_state(rid, host);
  return query select 26, '유예 시간 안: 결과 NOT_FINISHED, 선생님 화면 final false',
    j->>'error' = 'NOT_FINISHED' and j2->>'phase' = 'finished' and (j2->>'final')::boolean = false, j::text;

  -- 27, 28. 유예 시간이 지난 뒤
  update color_game.rounds set ends_at = now() - interval '2 seconds' where id = rnd;
  j := public.cg_submit(td, rnd, 4, deck[3]);
  return query select 27, '유예 시간이 지난 뒤 제출 → closed', j->>'result' = 'closed', j::text;
  j := public.cg_results(td);
  j2 := public.cg_host_state(rid, host);
  return query select 28, '결과: 시상대 3명, 내 순위, 선생님 화면 final true',
    (j->>'round_no')::int = 1 and (j->>'player_count')::int = 4
    and (select jsonb_agg(p->>'nickname' order by (p->>'rank')::int) from jsonb_array_elements(j->'podium') p) = '["가","나","다"]'::jsonb
    and (j->'me'->>'rank')::int = 4 and (j->'me'->>'correct_count')::int = 2 and (j->'me'->>'submit_count')::int = 3
    and (j2->>'final')::boolean and public.cg_state(ta)->>'phase' = 'finished',
    j::text;

  -- 29. 내보내기
  j := public.cg_kick(rid, gen_random_uuid(), pc);
  j2 := public.cg_kick(rid, host, gen_random_uuid());
  return query select 29, '틀린 방 열쇠로 내보내기 → NOT_HOST, 없는 학생 → PLAYER_NOT_FOUND',
    j->>'error' = 'NOT_HOST' and j2->>'error' = 'PLAYER_NOT_FOUND', j::text || ' ' || j2::text;
  j := public.cg_kick(rid, host, pc);
  return query select 29, '내보내기: 그 학생 상태 KICKED, 제출 BAD_TOKEN, 선생님 목록에서 빠짐',
    (j->>'ok')::boolean and public.cg_state(tc)->>'error' = 'KICKED' and public.cg_submit(tc, rnd, 9, deck[1])->>'error' = 'BAD_TOKEN'
    and not exists (select 1 from jsonb_array_elements(public.cg_host_state(rid, host)->'players') p where p->>'nickname' = '다'),
    public.cg_state(tc)::text;
  j := public.cg_join(code, '다');
  return query select 29, '내보낸 이름은 다시 쓸 수 있다', (j->>'resumed')::boolean = false and (j->>'player_id')::uuid <> pc, (j - 'player_token')::text;

  -- 30. 새 판
  j := public.cg_new_round(rid, host, false);
  j2 := public.cg_state(ta);
  return query select 30, '새 판: 대기실로, 점수 0, 예전 판 번호로 제출하면 closed',
    (j->>'ok')::boolean and j2->>'phase' = 'lobby' and (j2->'me'->>'correct_count')::int = 0
    and public.cg_submit(ta, rnd, 4, deck[4])->>'result' = 'closed'
    and (select count(*) from color_game.round_players where round_id = rnd) = 4,
    (j2 - 'now_ms')::text;

  -- 31. 대기실에서 제한시간을 바꾸고 다시 시작
  j := public.cg_set_duration(rid, host, 180);
  j2 := public.cg_start(rid, host);
  rnd2 := (j2->>'round_id')::uuid;
  return query select 31, '제한시간 3분으로 바꾸고 시작: 2번째 판, 180초, 덱 180장',
    (j->>'ok')::boolean and (j2->>'no')::int = 2 and (j2->>'ends_at_ms')::bigint - (j2->>'starts_at_ms')::bigint = 180000
    and jsonb_array_length(public.cg_deck(ta)->'deck') = 180
    and (select count(*) from color_game.round_players where round_id = rnd2) = 5,
    j2::text;
  j := public.cg_new_round(rid, host, false);
  j2 := public.cg_new_round(rid, host, true);
  return query select 23, '중단하고 새 판: 그냥은 ROUND_ACTIVE, 강제로는 대기실로',
    j->>'error' = 'ROUND_ACTIVE' and (j2->>'ok')::boolean and public.cg_state(ta)->>'phase' = 'lobby', j::text;

  -- 32, 33. 이름 이어받기
  j := public.cg_join(code, '가');
  return query select 32, '접속 중인 학생의 이름 이어받기 → NAME_TAKEN', j->>'error' = 'NAME_TAKEN', j::text;
  update color_game.players set last_seen_at = now() - interval '20 seconds' where id = pa;
  j := public.cg_join(code, '가');
  return query select 33, '20초 끊긴 학생의 이름 이어받기: resumed true, 예전 토큰은 BAD_TOKEN',
    (j->>'resumed')::boolean and (j->>'player_id')::uuid = pa and (j->>'player_token')::uuid <> ta
    and public.cg_state(ta)->>'error' = 'BAD_TOKEN' and public.cg_state((j->>'player_token')::uuid)->>'phase' = 'lobby',
    (j - 'player_token')::text;

  -- 34. 방 닫기
  j := public.cg_close_room(rid, gen_random_uuid());
  j2 := public.cg_close_room(rid, host);
  return query select 34, '방 닫기: 학생 상태 ROOM_CLOSED, 입장 ROOM_NOT_FOUND, 선생님 상태·조작 ROOM_CLOSED',
    j->>'error' = 'NOT_HOST' and (j2->>'ok')::boolean
    and public.cg_state(tb)->>'error' = 'ROOM_CLOSED' and public.cg_join(code, '새학생')->>'error' = 'ROOM_NOT_FOUND'
    and public.cg_host_state(rid, host)->>'error' = 'ROOM_CLOSED' and public.cg_start(rid, host)->>'error' = 'ROOM_CLOSED'
    and public.cg_new_round(rid, host, true)->>'error' = 'ROOM_CLOSED'
    and public.cg_kick(rid, host, pb)->>'error' = 'ROOM_CLOSED'
    and public.cg_set_duration(rid, host, 120)->>'error' = 'NOT_ALLOWED',
    public.cg_state(tb)::text;

  -- 35. 만료된 방
  update color_game.rooms set expires_at = now() - interval '1 minute' where id = (r4->>'room_id')::uuid;
  j := public.cg_join(r4->>'code', '가');
  r_exp := public.cg_create_room('시험 만료판', 60);
  t_exp := (public.cg_join(r_exp->>'code', '가')->>'player_token')::uuid;
  rnd_exp := (public.cg_start((r_exp->>'room_id')::uuid, (r_exp->>'host_token')::uuid)->>'round_id')::uuid;
  select array_agg(x) into d_exp from jsonb_array_elements_text(public.cg_deck(t_exp)->'deck') x;
  update color_game.rounds set starts_at = now() - interval '70 seconds', ends_at = now() - interval '2 seconds' where id = rnd_exp;
  update color_game.rooms set expires_at = now() - interval '1 minute' where id = (r_exp->>'room_id')::uuid;
  return query select 35, '만료된 방의 판 조작·덱·제출·결과 모두 거부',
    public.cg_new_round((r_exp->>'room_id')::uuid, (r_exp->>'host_token')::uuid, true)->>'error' = 'ROOM_CLOSED'
    and public.cg_kick((r_exp->>'room_id')::uuid, (r_exp->>'host_token')::uuid, (select id from color_game.players where token = t_exp))->>'error' = 'ROOM_CLOSED'
    and public.cg_set_duration((r_exp->>'room_id')::uuid, (r_exp->>'host_token')::uuid, 120)->>'error' = 'NOT_ALLOWED'
    and public.cg_deck(t_exp)->>'error' = 'NOT_IN_ROUND'
    and public.cg_submit(t_exp, rnd_exp, 1, d_exp[1])->>'result' = 'closed'
    and public.cg_results(t_exp)->>'error' = 'NO_ROUND',
    null::text;
  -- 36. 닫힌 지 7일이 지난 방 (학생과 판이 딸린 채로)
  r5 := public.cg_create_room('시험 삭제', 60);
  perform public.cg_join(r5->>'code', '가');
  perform public.cg_start((r5->>'room_id')::uuid, (r5->>'host_token')::uuid);
  update color_game.rooms set closed_at = now() - interval '8 days' where id = (r5->>'room_id')::uuid;
  r6 := public.cg_create_room('시험 정리', 60);                    -- 방을 만들 때 정리가 돈다
  return query select 35, '만료된 방: 입장 ROOM_NOT_FOUND, 다음 방 만들기 때 닫힘',
    j->>'error' = 'ROOM_NOT_FOUND' and (select closed_at is not null from color_game.rooms where id = (r4->>'room_id')::uuid), j::text;
  return query select 36, '닫힌 지 7일 지난 방: 다음 방 만들기 때 학생, 판과 함께 지워짐',
    not exists (select 1 from color_game.rooms where id = (r5->>'room_id')::uuid)
    and not exists (select 1 from color_game.players where room_id = (r5->>'room_id')::uuid)
    and not exists (select 1 from color_game.rounds where room_id = (r5->>'room_id')::uuid),
    null::text;

  -- 39. 공개 키 권한(anon)으로는 표와 내부 함수에 닿지 못한다
  begin
    set local role anon;
    perform 1 from color_game.rooms limit 1;
    raise exception 'anon 이 표를 읽었다';
  exception
    when insufficient_privilege then blocked_table := true;
    when others then blocked_table := false;
  end;
  begin
    set local role anon;
    perform color_game.make_deck(5);
    raise exception 'anon 이 내부 함수를 불렀다';
  exception
    when insufficient_privilege then blocked_func := true;
    when others then blocked_func := false;
  end;
  return query select 39, 'anon 권한: 표 직접 조회와 내부 함수 호출은 권한 오류',
    blocked_table and blocked_func and current_user = me
    and not has_schema_privilege('anon', 'color_game', 'usage')
    and not has_table_privilege('anon', 'color_game.rooms', 'select')
    and not has_table_privilege('anon', 'color_game.players', 'select')
    and not has_table_privilege('anon', 'color_game.rounds', 'select')
    and not has_table_privilege('anon', 'color_game.round_players', 'select')
    and not has_function_privilege('authenticated', 'public.cg_now()', 'execute'),
    'table ' || blocked_table || ', function ' || blocked_func;
  begin
    set local role anon;
    j := public.cg_state(tb);
    i := (public.cg_now() > 0)::int;
    raise exception using errcode = 'P0001', message = 'ok';      -- 역할을 되돌리려고 일부러 취소한다
  exception when others then
    return query select 39, 'anon 권한으로 공개 함수는 부를 수 있다', sqlerrm = 'ok', sqlerrm;
  end;

  -- 40. 덱
  return query select 40, '덱: 120장에 120가지, 600장에서 이웃한 같은 카드 0, 모두 형식에 맞음',
    (select count(distinct x) from unnest(color_game.make_deck(120)) x) = 120
    and (select count(*) from (select color_game.make_deck(600) as d) t, generate_series(1, 599) k where t.d[k] = t.d[k + 1]) = 0
    and (select bool_and(x ~ '^[1-5]{5}$') from unnest(color_game.make_deck(240)) x)
    and array_length(color_game.make_deck(600), 1) = 600,
    null::text;

  -- 41. 알림 함수는 실패해도 게임을 막지 않게 만들어져 있다(예외 처리 확인). 위의 시작들이 모두 됐다.
  return query select 41, '알림이 실패해도 시작은 된다(알림 함수의 예외 처리)',
    (select p.prosrc ~* 'exception\s+when\s+others' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'color_game' and p.proname = 'notify'),
    null::text;

  -- 42. 다수 동점 시 학생 시상대(cg_results)와 선생님 시상대(cg_host_state)의 구성·순서 일치
  r_tie := public.cg_create_room('시험 동점', 60);
  t_tie := '{}';
  for i in 1..9 loop
    t_tie := array_append(t_tie, (public.cg_join(r_tie->>'code', '동점' || (10 - i))->>'player_token')::uuid);
  end loop;
  rnd_tie := (public.cg_start((r_tie->>'room_id')::uuid, (r_tie->>'host_token')::uuid)->>'round_id')::uuid;
  select array_agg(x) into d_tie from jsonb_array_elements_text(public.cg_deck(t_tie[1])->'deck') x;
  update color_game.rounds set starts_at = now() - interval '20 seconds', ends_at = now() + interval '40 seconds' where id = rnd_tie;
  perform public.cg_submit(t_tie[1], rnd_tie, 1, d_tie[1]);
  perform public.cg_submit(t_tie[1], rnd_tie, 2, d_tie[2]);
  perform public.cg_submit(t_tie[2], rnd_tie, 1, d_tie[1]);
  update color_game.rounds set starts_at = now() - interval '70 seconds', ends_at = now() - interval '2 seconds' where id = rnd_tie;
  j := public.cg_results(t_tie[1]);
  j2 := public.cg_host_state((r_tie->>'room_id')::uuid, (r_tie->>'host_token')::uuid);
  return query select 42, '동점 3등 7명일 때 학생 시상대와 선생님 목록의 상위 6명 순서가 같다',
    jsonb_array_length(j->'podium') = 8
    and (select jsonb_agg(e.p->>'nickname' order by e.ord)
           from jsonb_array_elements(j->'podium') with ordinality as e(p, ord)
          where (e.p->>'rank')::int = 3)
      = (select jsonb_agg(x.nick order by x.ord) from (
           select e.p->>'nickname' as nick, e.ord
             from jsonb_array_elements(j2->'players') with ordinality as e(p, ord)
            where (e.p->>'rank')::int = 3
            order by e.ord
            limit 6
         ) x),
    (j->'podium')::text;

  -- 정리: 시험용 방을 모두 지운다(학생, 판, 기록도 함께 지워진다)
  delete from color_game.rooms where class_name like '시험%';
  return query select 99, '정리: 시험용 방이 남아 있지 않다',
    not exists (select 1 from color_game.rooms where class_name like '시험%'),
    (select count(*) from color_game.rooms)::text || '개의 방이 남아 있음(시험용이 아닌 방)';
end
$fn$;

select * from pg_temp.cg_scenarios();
