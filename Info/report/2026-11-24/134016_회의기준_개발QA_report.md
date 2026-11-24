# 3차원 택배 상차·하차 개발 QA 보고서

- 버전 v0.0.1
- 최초 작성 2026-11-24 13:40:16 KST
- 수정 2026-11-24 13:58:41 KST
- 지시자 이종인
- 작업자 GPT-6 (Codex), 코드 대조·재현·보고서 작성
- 검토 버전 main a19b8f4ab425cf16266c9780e6288a6c500d7ff3
- 관련 기능 ID 001, SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_EvolutionView_001, SW_Browser_ResultExport_001, SW_Browser_StackLoad_001

## 1. 목적과 범위

개발자가 두 회의록의 요구사항과 현재 프로그램 동작의 차이를 판단할 수 있도록, 웹 앱에서 적용되는 상차·하차 계산을 추적하고 기존 동작과 회의 기준을 같은 입력에서 비교했다. 판정은 **구현**, **부분 구현**, **미구현**, **검증 보류**로 표시한다. 회의에서 방안을 정한 항목의 구현 여부는 코드와 실측으로 판단했다. 회의록 본문은 채팅에 공유된 두 문서를 기준으로 삼았다.

하차는 배송을 위한 최종 반출을 뜻한다. 재이동은 경로나 받침을 확보하려고 상자를 임시로 꺼내거나 다시 싣는 동작이다. 공간 집중도는 상자가 차지하는 깊이 구간을 기준으로 계산한 부피 비율이다. 좌표 (x, y, z)는 폭·깊이·높이(cm)이며 출입구는 y=0이다.

## 2. 핵심 결과

- **하차 순서는 회의 기준과 불일치한다.** 코드는 우선도 5부터, 동점은 ID 오름차순이다. 회의는 우선도 1부터, 같은 우선도에서는 가벼운 상자부터 최종 하차하는 순서다. 9kg 상자가 위에 놓인 같은 배치의 재이동 비용이 규칙에 따라 **0회·0kg → 2회·18kg**으로 달라졌다.
- **상차 중 경계·겹침·받침 검사와 상자 직선 경로 검사는 구현되어 있다.** 작업자의 몸과 작업 공간은 계산에 들어가지 않는다. 폭 40cm 통로 너머 5m 위치의 상자를 현재 평가기가 재이동 없이 싣고 꺼냈다.
- **벽·상자 사이 최대 간격, 중앙 작업 구역, 면적 기반 상차 임시 보관은 구현되어 있지 않다.** 20개 상자 GA 비교에서 회의 순서로 탐색한 쪽의 재이동 비용은 세 seed 모두 감소했다. 양쪽의 최고 점수 배치 여섯 건은 모두 바닥 한 층이었다.
- **기존 자동 테스트 97개 통과, 빌드 성공.** 재시도에서 로컬 브라우저로 우선도 편집·GA 2세대·하차 재생·우선도 SVG 다운로드를 검증했다.

## 3. 항목별 상세 결과

### 3.1 하차 순서와 재이동 감점 — 부분 구현

**SW_Browser_Unloading_Unresolved_001**. 상자 우선도는 입력값으로 유지된다. 공통 정렬 함수는 우선도 내림차순과 ID 오름차순을 적용한다. GA는 현재 순서대로 전량 하차 가능한 개체만 세대에 포함한다. 화면의 순위와 재생, 내보낸 우선도 표도 현재 규칙을 사용한다. 동일 중량일 때 ID를 사용할지는 회의에서 정해지지 않아 이번 비교에서만 ID 오름차순을 적용했다. [정렬 함수](../../../src/domain/priority.ts#L1-L5) · [세대 검사](../../../src/ga/engine.ts#L67-L85) · [화면 순위와 재생](../../../src/ui/App.tsx#L49-L55) · [내보내기](../../../src/export/report.ts#L131-L138)

현재 웹 경로는 최종 적재 좌표로 하차를 시뮬레이션한다. 방해 상자와 받침을 잃는 상자를 우선 임시 반출하며, 복귀는 원래 위치·아래쪽 지지면·빈 구획에서 시도한다. 복귀 후보가 없으면 남은 상자를 추가 정리해 재적재하고 그 이동도 합산한다. 배송 반출은 0회다. 임시 반출과 복귀는 각각 1회·상자 중량 한 번을 더한다. 9kg 상자 왕복은 2회·18kg이다. 재이동 중량은 동작마다 소수 첫째 자리로 반올림한다. [하차 처리와 비용](../../../src/simulation/priorityUnload.ts#L20-L74)

기본 점수는 **100 × 적재율 + 20 × 공간 집중도 − 10 × 하차 재이동 횟수 − 1 × 재이동 kg**이다. 전량 적재 후보의 적재율은 1이다. 상차 재배치 비용은 웹의 하차 목적 점수와 별도로 관리된다. 기존 97개 시험에는 하차 감점과 같은 배치의 우선도 변경이 점수를 바꾸는 사례, 실제 GA가 비용이 낮은 배치를 고르는 사례, 220개 하차 이벤트 검사가 포함되어 있다. [점수 계산](../../../src/simulation/objective.ts#L1-L5) · [GA의 점수 선택](../../../src/ga/engine.ts#L67-L77) · [우선도 시험](../../../tests/priority.test.ts#L7-L32)

### 3.2 벽 기준 간격과 바닥 한 층 — 미구현

**SW_Browser_Packing_Unresolved_001**. 짐칸 경계와 상자끼리의 겹침을 검사하고 벽·상자 면 좌표를 배치 후보로 활용한다. 벽에서 상자까지의 최대 거리나 인접 상자 간 최대 틈을 검사하는 규칙은 없다. 공간 집중도의 분모는 짐칸 폭 × 높이 × 적재물이 차지한 깊이이므로, 단순히 같은 깊이 구간 안에서 상자를 옆으로 펼치거나 위로 쌓는 차이는 반영되지 않는다. 같은 20cm 큐브 두 개를 60cm 떨어뜨려 놓은 바닥 배치와 두 층 배치에서 공간 집중도는 모두 8%였다. 간격을 제한해도 상자가 바닥에 모두 들어가는 조건에서는 한 층 배치가 가능하다. [배치 검사와 후보 좌표](../../../src/domain/packing.ts#L26-L59) · [공간 집중도](../../../src/simulation/loading.ts#L63-L69)

### 3.3 상차·하차 경로와 작업자 접근 — 부분 구현

**SW_Browser_Loading_Unresolved_001**. 상차는 출입구부터 목표 좌표까지 상자 폭·높이가 기존 상자와 겹치는지를 검사한다. 하차는 같은 방향으로 방해물과 받침 의존을 해소하고, 복귀 위치에서도 경계·경로·지지를 검사한다. 따라서 해당 직선 이동에서 상자가 다른 상자를 통과하는 것은 방지한다. 검사 대상은 상자 부피다. 작업자의 신체 폭·높이, 손이 닿는 위치, 상자와 같이 이동하는 데 필요한 공간, 회전과 방향 전환은 계산하지 않는다. 3D는 이벤트에 따라 상자 위치를 표시한다. 작업자 크기를 가진 투명 오브젝트나 그 오브젝트의 접근 검사, 통과 가능한 별도 출입구 치수도 없다. [경로 검사](../../../src/domain/packing.ts#L45-L49) · [상차 적용](../../../src/simulation/loading.ts#L29-L61) · [하차 적용](../../../src/simulation/priorityUnload.ts#L12-L45) · [3D 재생](../../../src/scene/TruckView.tsx#L45-L69)

**SW_Browser_Loading_Unresolved_002**. 중앙 구역의 폭과 예약 상태를 두고 안쪽 좌우부터 채운 후 중앙에 적재하는 단계는 없다. 일부 후보에서 후방부터 배치 순서를 만드는 기존 휴리스틱은 좌우 구역이나 중앙 통로를 유지하는 제약과 별개다. [후보 상차 순서](../../../src/ga/engine.ts#L48-L65) · [받침·경로 의존 순서](../../../src/domain/supportPacking.ts#L26-L39)

### 3.4 상차 임시 보관 — 부분 구현

**SW_Browser_Loading_Unresolved_003**. 상차 도중 앞을 막는 상자를 잠시 꺼내고, 목표 상자가 들어간 뒤 복귀시키는 로직과 이동 기록은 있다. 순차 도착 모드에는 별도의 최대 40개 대기 목록이 있다. 이 두 기능에는 임시 보관 구역의 면적, 상자별 바닥 점유, 우선도에 따른 보관 선택, 물리적 공간이 찼을 때의 처리 규칙이 없다. 하차의 임시 반출 목록도 바깥 보관 공간의 면적을 검사하지 않는다. [상차 임시 반출](../../../src/simulation/loading.ts#L33-L61) · [순차 도착 대기](../../../src/simulation/arrival.ts#L3-L21) · [하차 임시 반출](../../../src/simulation/priorityUnload.ts#L31-L69)

### 3.5 하드 제약 검사 시점 — 현행 제약 구현

상차 시작 전에 목표 배치와 기존 적재 상태를 검사한다. 개별 상차 단계에서는 현재 받침이 있는지 확인하며, 실제 배치와 복귀 직전에도 경계·겹침·받침·상자 직선 경로를 검사한다. 임시 반출 뒤 복귀할 수 없는 시도는 적재 상태·이벤트·비용을 이전 값으로 되돌린다. 마지막에는 전체 상태를 다시 검사한다. 위 상자를 먼저 넣으려 하면 현재 받침이 없어 미적재로 남으며, 웹의 전량 상차 조건에서 후보가 탈락한다. 현재 검사는 기하학적 지지 범위에 적용된다. 포장별 허용 하중이나 차량 이동 중 안정성을 점수 또는 하드 제약으로 적용하는 경로는 이 웹 평가에서 확인되지 않았다. [상차 단계 및 최종 검사](../../../src/simulation/loading.ts#L13-L65) · [전량 상차 조건](../../../src/ga/engine.ts#L67-L85) · [중간 상태 시험](../../../tests/loading.test.ts#L26-L42)

### 3.6 직접 실행 결과

환경은 Windows, Node.js v24.18.0, npm 11.16.0이다. 기존 회귀 시험은 PowerShell에서 **npm.cmd test**로 실행해 97개 통과, 실패·건너뜀 0을 확인했다. **npm.cmd run build**는 TypeScript 검사와 Vite 빌드에 성공했다. Vite의 500kB 초과 청크 경고 1건이 있었다. 아래 재현은 저장소의 실제 모듈을 Node에서 호출했다. 좁은 통로 항목을 제외한 두 상자 예제는 100×100×100cm 짐칸에서 실행했다.

- **우선도 방향** · 동일 크기 20cm 큐브. #1은 P1·2kg, 좌표 (0,40,0), #2는 P5·3kg, 좌표 (0,0,0). 현재는 #2→#1, 0회·0kg, 100.53점. 회의 순서로 강제하면 #1→#2, 2회·6kg, 74.53점이다.
- **동일 우선도와 중량** · 두 상자 모두 P3으로 #1은 9kg, #2는 2kg. 상자 크기는 20cm 큐브, 버팀 상자 먼저 상차. #1이 위에 있을 때 현재는 #1→#2, 0회·0kg, 101.60점. 회의 순서에서는 #1 임시 반출 → #2 배송 → #1 복귀 → #1 배송으로 2회·18kg, 63.60점이다. 회의 순서에서 #1을 아래에 놓으면 0회·0kg, 101.60점이다. #1과 #2를 x=0, 80에 놓은 바닥 배치 역시 0회·0kg, 101.60점이었다.
- **좁은 통로** · 짐칸 100×520×220cm, 장애물 60×490×200cm를 (0,0,0)에 설치. 30×20×20cm 목표 상자를 (60,500,0)에 배치했다. 출입구부터 장애물 끝까지 옆에 폭 40cm가 남는다. 장애물 먼저 상차 후 목표 상자를 넣고, 현재 최종 하차 순서는 목표가 먼저였다. 상차·하차 각각 2개 완료, 재이동 0회였다. 이 사례는 계산에 사용한 형상 사례다.
- **중간 받침** · 최종적으로 겹침·지지를 충족하는 두 층 좌표에 위→아래 순서만 주면 위 상자는 생략되어 1개만 실렸다. 아래→위로 실행하면 2개가 먼저부터 순서대로 실렸다. 단독 상차 함수의 유효 플래그는 부분 적재에서도 참일 수 있어, 웹의 전량 조건과 함께 판단해야 한다.

별도의 GA 비교에서는 기본 짐칸 220×520×220cm, 상자 20개, 상자 생성 seed 2026, 집단 10, 8세대, 기본 가중치를 사용했다. 현행 순서와 회의 순서로 각각 탐색한 최종 세대 최고 개체를 뽑은 뒤 **두 개체 모두 회의 순서로 다시 하차**시켰다. 좌표 생성과 평가 로직은 유지하고, 회의 순서로 실행할 때만 복제한 상자의 우선도 값을 1~5 사이의 고유 순위로 임시 변환했다. 동일 중량은 재현을 위해 ID 오름차순을 사용했다.

- **GA seed 11** · 기존 순서 탐색 46회·190.6kg → 회의 순서 탐색 20회·49.6kg. 평가 횟수 109 → 111.
- **GA seed 29** · 32회·225.4kg → 20회·44.8kg. 평가 횟수 113 → 111.
- **GA seed 47** · 40회·259.0kg → 24회·69.2kg. 평가 횟수 106 → 113.
- 여섯 결과가 모두 20개를 배송했다. 바닥이 아닌 곳에 놓인 상자는 각각 0개였고, 배치 최고 높이는 모두 92cm였다. 동일한 세대 수로 비교했으며 후보 평가 횟수는 위처럼 달랐다.

[회귀 실행 명령](../../../package.json#L6-L13) · [사용 기술 환경](../../기술환경.md) · [이전 구현 조사](../2026-11-17/151740_현재구현기법종합_report.md)

### 3.7 로컬 브라우저 조작 재검증

2026-11-24 KST에 로컬 Vite 서버(127.0.0.1:5173)에서 실제 웹 화면을 조작했다. 최초 검사에서는 루프백 연결이 시간 초과됐으며, 재시도에서 접속에 성공했다. 탑차 3D 에셋 적용 표시를 확인했다.

- **입력과 순위** · 자동 공급을 끄고 상자 3개, 집단 4, 총 2세대로 설정했다. 입력 seed와 GA seed는 모두 2026이다. #1(2.9kg)과 #2(0.9kg)를 P5, #3(14.5kg)을 P1로 바꿨다. 실행한 개체의 하차 순서는 #1(P5) → #2(P5) → #3(P1)이었다. 동점에서 더 무거운 #1이 먼저 배송되는 현행 ID순을 확인했다.
- **실행과 재생** · 2세대 선택 개체 g2-i5에서 미적재 0개와 전량 하차 3개를 확인했다. 하차 재생은 3/3까지 진행됐고 마지막 이벤트는 #3 배송 하차, 누적 0회·0kg이었다.
- **결과 출력** · 완료 버튼을 눌러 2개 세대를 확정하고 선택 개체의 우선도 SVG를 다운로드했다. 내려받은 파일의 순위 1–3과 ID·우선도·중량을 화면과 대조했다. SVG도 #1·P5·2.9kg → #2·P5·0.9kg → #3·P1·14.5kg이었다.

## 4. 결론

현재 구현에는 회의 개선안을 붙일 수 있는 하차 평가, 동작별 비용 기록, 개별 상차 검사, 상자 직선 충돌 검사가 있다. 가장 분명한 차이는 **최종 하차 순서를 정하는 공통 함수**에 있다. 소규모 실행에서는 재이동 비용이 회의 기준에 맞는 배치를 고르는 데 작용했으며, 같은 조건에서 다층 적재는 나타나지 않았다. 작업 가능성을 판정하려면 상자 경로에 더해 작업자의 접근 조건을 별도로 구체화해야 한다.

## 5. 미확인 사항과 추가 검증

1. **SW_Browser_Unloading_Unverified_001 · 하차 순서의 회귀 검사.** 우선도 1→5, 같은 우선도에서 중량 오름차순, 동일 중량에서 합의한 순서를 검증한다. 소수 우선도의 정렬, 범위 밖 값, 우선도 수정·자동 공급, GA 개체의 배송 ID 순서와 화면 순위·재생·내보내기가 일치해야 한다. 기존 시험의 일부는 5 먼저·동점 ID순을 명시하므로 새 규칙 승인 시 기대값을 함께 바꿔야 한다.
2. **SW_Browser_Evolution_Unverified_002 · 감점이 일반적으로 충분한지.** 여러 상자 생성 seed와 GA seed, 소량·대량, 다양한 치수·중량 조합에서 순서 변경만 적용한 조건과 감점 변경 조건을 각각 비교한다. 같은 배치를 공통 하차 순서로 평가하고 후보 평가 예산을 동일하게 맞춰 재이동 횟수·kg, 전량 처리율, 공간 활용, 바닥 위 상자 비율, 무거운 상자 아래의 받침 상태와 실행 시간을 확인한다.
3. **SW_Browser_Packing_Unresolved_001 · 간격.** n(cm), 측정 축·구간, 벽에서의 거리와 상자 간 틈의 적용 대상을 확정한다. n−1, n, n+1과 의도적으로 확보한 중앙 통로를 검사한다. 바닥에 전량이 들어가는 조건과 다층이 필요한 조건을 각각 실행한다.
4. **SW_Browser_Loading_Unresolved_001 / SW_Browser_Loading_Unresolved_002 · 접근·통로.** 작업자 치수와 작업 여유, 출입구 폭·높이, 상자 운반 자세, 중앙 구역 폭·해제 시점, 상차와 하차에서 허용할 동작을 정한다. 폭 40cm·5m 깊이 재현, 작업자만 통과할 수 있는 경로, 작업자와 상자가 함께 이동할 수 있는 경로, 중앙 구역이 채워진 뒤 하차 가능한지를 검사한다.
5. **SW_Browser_Loading_Unresolved_003 · 임시 보관.** 구역 치수와 점유 방식, 쌓기 허용 여부, 우선도별 보관·복귀 정책을 정한다. 같은 개수라도 필요한 면적이 다른 경우, 정확히 맞는 경우, 초과와 롤백, 같은 상자를 여러 번 옮길 때의 비용을 검사한다. 현행은 재이동을 동작별로 세므로 회의의 집계 기준으로 채택할지도 확인한다.
6. **SW_Browser_Loading_Unverified_001 · 새 제약의 검사 시점.** 현행 지지·겹침 검사처럼 확정 이벤트마다 적용할 규칙과 최종 배치에만 적용할 규칙을 정한다. 특히 최종 상태는 합법이지만 과정에서 통로가 차단되거나 받침을 잃는 사례, 단계 실패 뒤 좌표·이벤트·비용 복구를 시험한다.
7. **SW_Browser_EvolutionView_Unverified_001 · 브라우저 조작 재검증 완료.** 기존 화면의 입력 수정 → GA 실행 → 하차 재생 → SVG 다운로드가 3개 고정 입력에서 통과했다. 회의 기준으로 순서를 변경한 뒤의 화면 회귀 검증은 1번에 포함한다.

## 부록 — 재현 환경과 실행 코드

프로젝트 루트의 PowerShell에서 아래 두 코드 블록을 각각 실행한다. 보고서 작성과 재현에는 앱 소스 수정이 없었다. 작업 기록과 하차 정책 차이는 별도 문서에 남겼다. [작업 기록](../../메인프로젝트/전체구조/001/day/2026-11-24_134016_001_회의기준개발QA.md) · [하차 문제 기록](../../소프트웨어/하차평가/SW_Browser_Unloading_001/problem/문제_목록.md)

```powershell
@'
import {simulate} from './src/simulation/unload.ts';
import {simulateLoading} from './src/simulation/loading.ts';
import {priorityFitness} from './src/simulation/objective.ts';
import {priorityOrder} from './src/domain/priority.ts';
import {DEFAULT_WEIGHTS} from './src/domain/model.ts';
import {validateLayout} from './src/domain/packing.ts';
const b=(id,p,w,size=[20,20,20])=>({id,priority:p,weight:w,size,grade:0});
const truck={width:100,depth:100,height:100};
function trial(label,boxes,coords,order,t=truck,policy='current'){
 const l=simulateLoading(boxes,coords,t,order);
 const meeting=[...boxes].sort((a,b)=>a.priority-b.priority||a.weight-b.weight||a.id-b.id);
 const ranked=policy==='meeting'?boxes.map(x=>({...x,priority:5-meeting.indexOf(x)})):boxes;
 const u=simulate(ranked,coords,t,true,true);
 console.log(JSON.stringify({label,layout:validateLayout(boxes,coords,t),loaded:l.loaded,loadingValid:l.valid,loadMoves:l.moves,loadEvents:l.events.map(e=>e.kind+':'+e.boxId),priority:priorityOrder(ranked).map(b=>b.id),unloadValid:u.valid,moves:u.moves,mass:u.mass,delivered:u.delivered,events:u.events.map(e=>e.kind+':'+e.boxId),compactness:l.compactness,score:priorityFitness(l,u,DEFAULT_WEIGHTS)}));
}
const stack=[b(1,3,9),b(2,3,2)];
trial('stack/current',stack,[[0,0,20],[0,0,0]],[2,1]);
trial('stack/meeting',stack,[[0,0,20],[0,0,0]],[2,1],truck,'meeting');
trial('heavy-bottom/meeting',stack,[[0,0,0],[0,0,20]],[1,2],truck,'meeting');
trial('flat/current',stack,[[0,0,0],[80,0,0]],[1,2]);
trial('flat/meeting',stack,[[0,0,0],[80,0,0]],[1,2],truck,'meeting');
trial('top-first',stack,[[0,0,20],[0,0,0]],[1,2]);
const corridor={width:100,depth:520,height:220};
trial('40cm-corridor', [b(1,5,2,[30,20,20]),b(2,1,10,[60,490,200])],[[60,500,0],[0,0,0]],[2,1],corridor);
trial('priority-current',[b(1,1,2),b(2,5,3)],[[0,40,0],[0,0,0]],[1,2]);
trial('priority-meeting',[b(1,1,2),b(2,5,3)],[[0,40,0],[0,0,0]],[1,2],truck,'meeting');
'@ | node --import tsx --input-type=module
```

```powershell
@'
import {Engine} from './src/ga/engine.ts';
import {generateBoxes,DEFAULT_SETTINGS,DEFAULT_TRUCK,DEFAULT_WEIGHTS} from './src/domain/model.ts';
import {simulate} from './src/simulation/unload.ts';
import {priorityFitness} from './src/simulation/objective.ts';
for (const seed of [11,29,47]) {
 const boxes=generateBoxes(20,2026);
 const sorted=[...boxes].sort((a,b)=>a.priority-b.priority||a.weight-b.weight||a.id-b.id);
 const meeting=boxes.map(b=>({...b,priority:5-4*sorted.indexOf(b)/(boxes.length-1)}));
 const run=(input)=>{
  const e=new Engine(input,DEFAULT_TRUCK,{...DEFAULT_SETTINGS,population:10,generations:8,seed},DEFAULT_WEIGHTS);
  e.requireFullAllocation=true;e.priorityUnloading=true;
  let g;
  for(let i=0;i<8;i++){const it=e.next();let r=it.next();while(!r.done)r=it.next();g=r.value;}
  const best=g.individuals.reduce((a,b)=>a.score>=b.score?a:b);
  const check=simulate(meeting,best.evaluation.finalCoords,DEFAULT_TRUCK,false,true);
  return {valid:check.valid,delivered:check.delivered,moves:check.moves,mass:check.mass,score:priorityFitness(best.evaluation,check,DEFAULT_WEIGHTS),aboveFloor:best.coords.filter(p=>p[2]>0).length,maxHeight:Math.max(...best.coords.map((p,i)=>p[2]+boxes[i].size[2])),evaluations:g.evaluations};
 };
 console.log(JSON.stringify({seed,current:run(boxes),meeting:run(meeting)}));
}
'@ | node --import tsx --input-type=module
```
