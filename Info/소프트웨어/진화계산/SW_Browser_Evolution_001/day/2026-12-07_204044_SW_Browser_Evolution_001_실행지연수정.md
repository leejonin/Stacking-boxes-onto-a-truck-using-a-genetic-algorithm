# SW_Browser_Evolution_001 — 시뮬레이션 실행 지연 수정

- 버전: v0.0.1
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

- 최근 수정 일시: 2026-12-07 20:46:19 KST


## 원격 반영·공개 UI 재검증 — 2026-12-07 20:46:19 KST

소스 main 커밋 `1fe0de5df5bcbefa749baaab78a99d6f09d2b17b` push 성공과 원격 SHA 일치를 확인했다. 기존 gh-pages 커밋 `6db8f2657672477cedae56f30b07bd6b2ef9a16f`의 Pages build는 built, [GitHub Actions 47812760288](https://github.com/leejonin/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/actions/runs/47812760288)는 completed/success였다. 공개 HTML/JS/CSS/Worker/GLB 6개가 HTTP200이며 로컬 빌드 해시와 일치했다.

공개 브라우저에서 기본값은5세대 준비·전량20개 하차를 확인했다. 24개/seed2026/집단6/2세대/이동 감점3.5는2/2세대,미적재0,하차24개,점수−318.2,점유깊이168cm/한도168.91cm였다. 100개/seed731/집단4는30초 한도·유효0/4·최대90/100개 안내를 표시했다. 그 오류 상태에서 초기화 없이 입력20개/seed2026으로 바꾸고 다시 실행하면2/2세대를 완료했다. 콘솔 error0. 다운로드 재검증은 이번 작업 범위에 포함하지 않았다.

129개 전체 회귀 통과(172210.5204ms), 신규 실행제어2개 최종 재검사 통과(36720.833ms), 빌드 통과. 실행 응답 개선과100개 표본의 해답 생성 성능은 구분하며 후자는 SW_Browser_Packing_Unresolved_004로 남긴다. 원격 범위는 검토한 소스·필수 선행 개선·이번 관련 기록이다. 이전 미커밋 Info·outputs·첨부 자료는 보존했다.

실제 페이지: https://leejonin.github.io/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/
