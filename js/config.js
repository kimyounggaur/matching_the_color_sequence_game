// 설정과 상수. 게임 이름과 Supabase 주소는 이 파일에서만 정한다.

// 게임 이름(가칭). 바꾸려면 이 한 줄만 고친다.
export const GAME_NAME = '색깔 순서왕';

// Supabase 프로젝트 주소와 공개 키(publishable key).
// 공개 키는 브라우저에 드러나도 되는 키다. 비밀 키(secret, service_role)는 이 프로젝트 어디에도 넣지 않는다.
export const SUPABASE_URL = 'https://hzavwddtutukkzdmbres.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_50NUDBNyGUS-plYvo0cQJw_d1KMUuiw';

// 제한시간 선택지(초). 화면 버튼은 이 배열에서 만든다.
export const DURATIONS = [60, 120, 180];
export const DEFAULT_DURATION = 60;

// 상태를 읽는 간격(밀리초)
export const POLL = {
  idleMs: 2000,        // 학생: 대기실, 끝난 뒤
  activeMs: 5000,      // 학생: 카운트다운, 진행 중
  hostMs: 1000,        // 선생님: 평소
  hostFinalMs: 3000,   // 선생님: 최종 순위가 나온 뒤
  nudgeMinMs: 500,     // 실시간 알림으로 앞당겨 읽는 최소 간격
};

// 게임 감각에 관한 값
export const CORRECT_FLASH_MS = 150;   // 정답: 초록 깜빡임 뒤 다음 카드
export const WRONG_LOCK_MS = 500;      // 오답: 흔들림과 입력 잠금
export const RESULTS_DELAY_MS = 2000;  // 끝난 뒤 결과를 묻기까지 기다리는 시간(서버 유예 1.5초보다 길게)
export const RESULTS_RETRY_MS = 500;
export const CLOCK_DRIFT_MS = 500;     // 서버 시각과 이만큼 벌어지면 시계를 다시 맞춘다
export const PRACTICE_COUNTDOWN_MS = 3000;

// 선생님 화면: 큰 글씨로 보이는 순위 줄 수
export const RANK_MAIN_ROWS = 12;
