# 같은 이벤트 원장으로 구역별 개수·보관 작업량 표시

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_EvolutionView_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 같은 이벤트 원장으로 구역별 개수·보관 작업량 표시 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

재생 단계의 구역 개수와 운반/선제보관/최대점유를 표시함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/ui/App.tsx (62행부터 78행 발췌)

```tsx
  const previewWorkspace=useMemo(()=>{
    if(!useWorkspace)return undefined;
    try {validateWorkspace(workspace,truck);return workspace;}catch {return undefined;}
  },[useWorkspace,workspace,truck]);
  const loadingReplay=useMemo(()=>selected&&replayMode==='loading'?(selected.workPlan&&viewWorkspace?simulateLogisticsLoading(viewBoxes,selected.coords,truck,selected.loadOrder,viewFixed,true,viewWorkspace,selected.spacePolicy,selected.workPlan):simulateLoading(viewBoxes,selected.coords,truck,selected.loadOrder,viewFixed,true,viewWorkspace,selected.spacePolicy)):null,[selected,viewBoxes,truck,viewFixed,viewWorkspace,replayMode]);
  const unloadingReplay=useMemo(()=>selected&&replayMode==='unloading'?simulateUnloading(viewBoxes,selected.evaluation.finalCoords,truck,true,true,viewWorkspace):null,[selected,viewBoxes,truck,viewWorkspace,replayMode]);
  const events=(replayMode==='unloading'?unloadingReplay?.events:loadingReplay?.events)??[];
  const initialCoords=replayMode==='unloading'?selected?.evaluation.finalCoords:undefined;
  const priorityStale=initialInput.current.count!==count||initialInput.current.seed!==inputSeed;
  const priorityLocked=locked||priorityStale||!!(sequential&&arrival?.cursor);
  const ranks=useMemo(()=>new Map(priorityOrder(boxes).map((b,i)=>[b.id,i+1])),[boxes]);
  const currentEvent=step?events[step-1]:null;
  const supply=useMemo(()=>loadingReplay?.logistics?.supply??selected?.evaluation.logistics?.supply??(!selected&&previewWorkspace?supplyLayout(arrival?.order??viewBoxes,truck,previewWorkspace):undefined),[loadingReplay,selected,previewWorkspace,viewBoxes,truck,arrival]);
  const zoneCounts=useMemo(()=>{if(!supply)return null;const replayFixed=initialCoords?Object.fromEntries(viewBoxes.map((b,i)=>[b.id,initialCoords[i]])):viewFixed;const state=replayLogistics(viewBoxes,supply,events,replayFixed,step);if(!selected)for(const p of arrival?.stored??[])state.set(p.box.id,{zone:'storage',pos:p.pos});return {supply:[...state.values()].filter(s=>s.zone==='supply').length,storage:[...state.values()].filter(s=>s.zone==='storage').length,truck:[...state.values()].filter(s=>s.zone==='truck').length,delivered:[...state.values()].filter(s=>s.zone==='delivered').length};},[supply,viewBoxes,events,viewFixed,initialCoords,step,selected,arrival,arrivalTick]);
  const latest=history.at(-1),roundHistory=history.filter(g=>(g.round??1)===(latest?.round??1)),first=roundHistory[0];
  /** 새 Worker를 만들고 이전 실행의 응답은 무시한다. */
  function createWorker() {
```

## 변경 전후·검증·한계

변경 전: 공급·보관·짐칸·배송 개수와 공급 운반 통계가 구분되지 않음. 변경 후: 재생 단계의 구역 개수와 운반/선제보관/최대점유를 표시함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/진화화면/SW_Browser_EvolutionView_001/day/2026-12-07_215436_SW_Browser_EvolutionView_001_세공간작업계획구현.md
