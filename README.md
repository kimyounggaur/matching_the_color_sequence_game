# 색깔 순서왕

교실에서 반 전체가 함께 하는 색 순서 맞추기 게임이다. 카드에 그려진 다섯 색의 순서를 보고 숫자 키 1~5를 그 순서대로 누른 뒤 Enter로 제출한다. 제한시간 안에 가장 많이 맞힌 학생이 1등이다.

- 학생 화면: `index.html`
- 선생님 화면: `teacher.html`
- 설계 문서: 프로젝트 파일의 `design/색순서게임-설계문서.md`

원작 보드게임의 그림, 이름, 카드 구성은 쓰지 않았다. 카드 그림은 이 저장소의 코드가 그린다.

## 하는 법

| 키 | 색 |
|---|---|
| 1 | 빨강 |
| 2 | 초록 |
| 3 | 파랑 |
| 4 | 검정 |
| 5 | 노랑 |

- 카드 그림을 **머리 쪽부터** 읽는다. 로켓은 뾰족한 코부터 아래로, 애벌레는 얼굴부터 꼬리로.
- 숫자 다섯 개를 누르고 Enter. Backspace는 한 칸 지우기, Esc는 모두 지우기.
- 맞으면 다음 카드, 틀리면 0.5초 뒤 같은 카드를 다시 푼다.
- 순위: 정답 수가 많은 순, 같으면 정확도가 높은 순, 그래도 같으면 먼저 도달한 순.

수업에서 쓰는 순서:

1. 선생님이 `teacher.html`에서 반 이름과 제한시간(1분, 2분, 3분)을 골라 방을 만든다. 4자리 방 코드가 나온다.
2. 학생은 `index.html`에서 방 코드와 이름을 넣고 입장한다. 선생님 화면에 이름이 뜬다.
3. 선생님이 [시작]을 누르면 모든 화면이 3, 2, 1을 세고 같은 카드를 같은 순서로 푼다.
4. 판이 진행되는 동안 선생님 화면에는 실시간 순위가, 끝나면 시상대가 나온다. [새 판]으로 다시 한다.

방은 만든 뒤 12시간이 지나면 닫힌다. 혼자 연습은 학생 화면의 [혼자 연습하기]로 한다(서버를 쓰지 않는다).

## 파일 구조

```
index.html, teacher.html   학생, 선생님 화면
css/                       base(공통), game(게임 화면), teacher(선생님 화면)
js/config.js               게임 이름, Supabase 주소와 공개 키, 제한시간, 간격 값
js/card.js                 다섯 색(COLORS)과 카드 그리기. 색은 여기에서만 정한다
js/themes/                 카드 테마: rocket(세로), caterpillar(가로), blocks(시험용 임시)
js/input.js                키 입력 처리
js/clock.js                서버 시계 맞추기
js/submit-queue.js         제출 대기열(순서 보장, 재전송)
js/state-loop.js           상태 읽기 고리와 실시간 알림 구독
js/api.js                  서버 함수 호출
js/board.js, js/game.js    게임 화면과 한 판의 진행
js/practice.js             혼자 연습
js/student.js, teacher.js  학생, 선생님 화면의 흐름
vendor/supabase.js         supabase-js 2.120.0 (빌드 없이 쓰려고 넣어 둔 파일)
supabase/migrations/       데이터베이스 설치 SQL
tests/                     단위 시험, 서버 시나리오 시험, 부하 시험
tools/                     카드 모아 보기, 여러 화면 나란히 보기, 브라우저 부하 시험
docs/                      수업 전 점검표
```

빌드 과정이 없다. 파일을 그대로 올리면 된다.

## 내 PC에서 열어 보기

```
python3 -m http.server 8000
```

그다음 `http://localhost:8000/`을 연다. 파일을 더블클릭해서 열면(`file://`) 모듈을 읽지 못해 동작하지 않는다.

## 설정을 바꾸려면

- **게임 이름**: `js/config.js`의 `GAME_NAME`. 두 HTML 파일의 `<title>`도 함께 바꾼다.
- **제한시간 선택지**: `js/config.js`의 `DURATIONS`(초). 서버는 30초에서 600초까지 받는다.
- **색**: `js/card.js`의 `COLORS`. 숫자와 색의 짝은 서버와 무관하므로 여기만 바꾸면 된다.
- **카드 테마**: `js/themes/`에 파일을 추가하고 `js/card.js`의 `THEMES`에 넣는다. 카드 번호에 따라 테마가 번갈아 나온다.
- **Supabase 프로젝트**: `js/config.js`의 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`. 공개 키만 넣는다. 비밀 키(service_role, secret)는 어디에도 넣지 않는다.

## 데이터베이스

Supabase(PostgreSQL)에 `supabase/migrations/0001_init.sql`과 `supabase/migrations/0002_fix_rpcs.sql`을 순서대로 실행하면 설치된다. 이미 `0001_init.sql`이 적용된 DB에는 `0002_fix_rpcs.sql`만 추가로 실행하면 된다.

- 표 4개는 API에 노출되지 않는 `color_game` 스키마에 있다. 줄 단위 보안(RLS)을 켜고 정책을 두지 않아서 직접 읽고 쓸 수 없다.
- 브라우저는 `public.cg_*` 함수 13개만 부른다. 출제와 채점은 모두 이 함수들이 한다.
- 로그인(Supabase Auth)을 쓰지 않는다. 서버가 내준 무작위 토큰으로 학생과 선생님을 구분한다.
- 실시간 알림(Realtime Broadcast)은 "상태를 다시 읽어라"는 신호로만 쓴다. 알림이 오지 않아도 주기적으로 상태를 읽으므로 게임은 된다.

Supabase 보안 점검에서 `cg_*` 함수 13개에 "로그인 없이 실행할 수 있는 SECURITY DEFINER 함수"(0028) 경고가, 표 4개에 "RLS는 켜졌지만 정책이 없음"(0008) 안내가 나온다. 둘 다 의도한 구조다.

지우려면:

```sql
drop schema color_game cascade;
drop function public.cg_now, public.cg_create_room, public.cg_join, public.cg_state, public.cg_deck,
  public.cg_submit, public.cg_results, public.cg_host_state, public.cg_start, public.cg_new_round,
  public.cg_set_duration, public.cg_kick, public.cg_close_room;
```

무료 요금제의 Supabase 프로젝트는 일주일쯤 쓰지 않으면 일시정지된다. 방이 만들어지지 않으면 Supabase 대시보드에서 프로젝트를 다시 켠다.

## 시험

| 무엇 | 어떻게 |
|---|---|
| 단위 시험(키 입력, 시계, 제출 대기열, 카드, 덱, 한 판의 진행) | `node tests/unit.test.mjs` |
| 서버 시나리오(설계 문서 13.1의 1~36, 39~41번) | `tests/server-scenario.sql`을 Supabase SQL 편집기에 붙여 실행. 모든 줄의 `ok`가 true여야 한다 |
| 부하 시험(터미널) | `node tests/load.mjs <방 코드> [인원]` |
| 부하 시험과 동시 제출(브라우저) | `tools/loadtest.html` |
| 여러 화면 나란히 보기 | `tools/sidebyside.html` |
| 카드 120장 모아 보기 | `tools/cards.html` |

시험용 방은 반 이름을 "시험"으로 시작하게 만들고, 끝나면 닫는다.

주소 뒤에 붙이는 시험용 옵션:

- `?debug=1`: 화면 구석에 상태(시계 차이, 알림 수 등)와 [통신 끊기(시험)] 단추가 나온다.
- `?rt=0`: 실시간 알림을 끄고 주기적 읽기만으로 동작시킨다.
- `?p=이름`: 한 브라우저에서 여러 학생인 척할 때 저장 공간을 나눈다.
- `?join=방코드&name=이름`: 자동으로 입장한다.

## 배포

정적 파일이라 어떤 정적 호스팅에도 올릴 수 있다.

지금은 Vercel 프로젝트 `color-order-game`에 파일을 직접 올려 배포했다. 주소는 `https://color-order-game.vercel.app`이다. GitHub 저장소와는 연결되어 있지 않아서, 코드를 고친 뒤에는 다시 올려야 반영된다.

- 빌드 명령: `sh scripts/vercel-build.sh`
- 출력 폴더: `public`
- 프레임워크: 없음

`scripts/vercel-build.sh`는 화면 파일을 `public` 폴더로 복사한다. `vendor/supabase.js`가 없으면 npm에서 supabase-js 2.120.0을 받아 지문(sha256)을 확인한 뒤 넣는다. 직접 올릴 때 이 큰 파일을 함께 보내지 않으려고 둔 과정이다.

다른 호스팅에 올리거나 GitHub 저장소를 연결해 쓸 때는 `vendor/supabase.js`를 저장소에 넣고 빌드 명령 없이 폴더를 그대로 올려도 된다. `tests`, `tools`, `supabase`, `docs`, `README.md`는 올리지 않아도 된다.
