# SW_Browser_Evolution_001 — 시뮬레이션 실행 지연 수정

- 버전: v0.0.0
- 최초 작성·수정 일시: 2026-12-07 20:40:44 KST
- 지시자: 이종인
- 작업자: GPT-6 (Codex, 세부 모델 식별자 미확인) — 구현·검증·기록
- 대표 기능 ID: SW_Browser_Evolution_001
- 관련 기능 ID: 001 및 Evolution/Packing/EvolutionView
- 계획: `Info/plan/2026-12-07/202635_시뮬레이션실행지연수정과배포_plan.md`
- 상세 구현: `Info/소프트웨어/진화계산/SW_Browser_Evolution_001/SW_Browser_Evolution_001_실행탐색제어.md`

## 목적·변경 전후·실제 조치

한 세대의 탐색을 30초로 제한하고 사용자 일시정지를 제외한다. 새 세대·재시작·가중치 변경 시 예산을 초기화한다. 한도를 넘겨도 직전 완료 집단은 보존하고 초기 실패는 error로, 자동 공급 실패는 미완료 ID를 남긴 capacity로 알린다. 부분 복구와 전체 재생성을 yield 단위로 수행해 Worker 제어 메시지를 처리한다.

## 실제 검증

격리 src/tests 복사본에서 129개 전체 회귀 통과(실패·취소·스킵0,172210.5204ms), 관련33개 통과, 신규 실행제어2개 통과. production빌드 통과. 기본값의 세대 진행, 24개 변경 입력 완료, 정지/재시작 및 30초 미완료 원인을 실제 UI에서 확인했다. 로그는 artifacts/runfix-20261207/regression.log, targeted.log, run-start.log, build.log에 보존했다. 입력 데이터는 생성한 가상 상자이며 메인 데이터·외부 저장소 쓰기는 없다.

## 남은 한계·환경·Git

100개/seed731/집단4는 최대90개 적재에서 한도에 도달했다. 해당 조건이 물리적으로 불가능한지는 확정하지 않는다. 관련 문제는 SW_Browser_Packing_Unresolved_004와 SW_Browser_Evolution_Bug_009로 구분한다. Windows/Node24.18.0/npm11.16.0/TypeScript5.9.3/tsx4.20.6/React19.2.0/Vite7.2.2. Git push와 Pages 배포는 사용자 승인 범위이며 실제 원격 결과는 계획에 추가한다.
