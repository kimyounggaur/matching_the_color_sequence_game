# 색깔 순서왕 3D 리마스터

## 적용 범위

학생 대기실·게임·개인 연습의 컵 안내와 로켓(세로), 애벌레(가로) 카드를 입체 완구 디자인으로 변경했다. 기존 1~5 순서, 색상 코드, 테마 선택, 문제 순열, 판정, 점수, 서버 동기화 규칙은 그대로 사용한다.

카드 원본의 다섯 슬롯 재질을 각각 지정한 실제 GLB 렌더 결과를 오프라인에서 만들고, 위치별 이미지 조각을 두 장의 WebP 스프라이트 아틀라스로 묶는다. 같은 카드의 120가지 순서는 브라우저의 작은 2D 캔버스에서 실시간으로 조합한다. 학교 PC와 모바일에서 별도 3D 라이브러리나 네트워크 요청이 문제 전환 시간을 지연시키지 않게 한다.

- `assets/remaster/cards.json` — 테마별 크기와 각 색상 조각의 좌표
- `assets/remaster/{rocket,caterpillar}-{base,atlas}.webp` — GLB 기반 렌더
- `assets/remaster/cup_*.webp` — 기존 키 번호의 다섯 컵 렌더
- `assets/remaster/models/` — 재사용 가능한 공통 컵, 로켓, 애벌레 GLB 세 가지
- `js/remaster.js` — 사전 로딩, 캔버스 조합, 유효성 검사
- `tools/cards.html` — 120가지 배색을 확인하는 기존 카드 갤러리

입장 시 미리 이미지 디코딩을 시작한다. 첫 문제가 표시될 시점에 두 카드의 렌더 자원이 모두 준비됐으면 해당 판에서 3D 렌더를 사용한다. 네트워크 또는 이미지 디코딩 실패, Canvas 미지원 등에는 기존 SVG가 대체한다. 기존 색 이름과 키 표시 및 키 처리, ARIA 라벨을 보존한다.

## 다시 생성하는 방법

Blender 4.3+ / Python (Pillow WebP, NumPy, SciPy).

```sh
blender -b -t 7 --python scripts/render-card-atlas.py -- assets/remaster/models /tmp/card-atlas all
python3 scripts/pack-card-atlas.py /tmp/card-atlas assets/remaster
node tests/unit.test.mjs
node tests/remaster.test.mjs
sh scripts/vercel-build.sh
```

렌더링은 원래의 색 코드와 각 슬롯의 GLB 재질을 사용한다. 패킹 후 모든 240가지 조합에서 각 슬롯 내부 픽셀이 지정한 실제 색 렌더와 같은지 검사한다. 추가로 브라우저 렌더러의 모든 조합, 논리적 순서, 접근성 레이블과 SVG 대체 경로를 단위 검사한다.
