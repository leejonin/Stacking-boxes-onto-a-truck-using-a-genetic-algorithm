# 개체 작업 선택·초기 공급 배치·구역 이벤트 내보내기

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_ResultExport_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 개체 작업 선택·초기 공급 배치·구역 이벤트 내보내기 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

Individual.workPlan/evaluation.logistics와 scene.supply·실제 이벤트를 JSON에 보존함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/export/report.ts (1행부터 23행 발췌)

```typescript
import type {SupplyLayout} from '../domain/logistics';
import {effectiveCrossover} from '../domain/ranges';
import {priorityColor} from '../domain/priority';
import type {Workspace} from '../domain/workspace';
import type {Generation,Individual,Settings,Truck,Weights,MoveEvent,Box,Vec} from '../domain/model';
import {occupiedDepth,type SpacePolicy} from '../domain/spacePolicy';
import {formatScore} from '../domain/scoreFormat';

/** 완료 버튼 시점에만 생성하는 불변 내보내기 자료. SW_Browser_ResultExport_001 */
export interface ResultSnapshot {
 schema:1; objective?:'priority-unload'; unloadRule?:string; completedAt:string; history:Generation[]; selected:Individual|null;
 truck:Truck; settings:Settings; workspace?:Workspace; inputSeed:number; batchCount:number; automatic:boolean;
 spacePolicy?:SpacePolicy;fitnessVersion?:2;completion?:{complete:boolean;pendingIds:number[]};
 weights:Record<number,Weights>; scene:{supply?:SupplyLayout;mode?:'loading'|'unloading';priorityColors?:boolean;initialCoords?:Vec[];image:string|null;step:number;totalSteps:number;events:MoveEvent[];boxes:Box[];fixed:Record<number,Vec>;assetStatus:string;error:string};
}
export interface Graphic {name:string;svg:string;width:number;height:number}
/** 라이브 실행 객체와 참조를 끊고 미완성 세대가 없는 완료 자료만 확정한다. */
export function finalizeResult(input:ResultSnapshot):ResultSnapshot {
 if(!input.history.length)throw Error('완료된 세대가 있어야 결과를 확정할 수 있습니다.');
 if(input.selected&&!input.history.some(g=>g.individuals.some(p=>p.id===input.selected!.id)))throw Error('선택 개체가 완료 세대에 없습니다.');
 return structuredClone(input);
}
export type GraphicKind='roadmap'|'scores'|'movement'|'loading'|'summary'|'priorities';
```

### src/ui/App.tsx (110행부터 122행 발췌)

```tsx
  function complete() {
    if(!history.length||snapshot)return;
    if(sequential&&arrival&&!arrival.complete(truck,useWorkspace?workspace:undefined,depthFactor)){setMessage('전체 도착·전량 적재가 끝나지 않았거나 대기/보관 물량이 남아 있어 전체 완료를 확정할 수 없습니다.');return;}
    let image:string|null=null,assetStatus='',captureError='',priorityColors=true;
    try{if(!captureRef.current)throw Error('3D 캡처를 사용할 수 없습니다.');const c=captureRef.current();image=c.image;assetStatus=c.assetStatus;priorityColors=c.priorityColors;}catch(e){captureError=(e as Error).message;}
    const final=finalizeResult({schema:1,objective:'priority-unload',unloadRule:PRIORITY_RULE,completedAt:new Date().toISOString(),history,selected,truck,settings,inputSeed,batchCount:count,automatic,workspace:viewWorkspace,spacePolicy:selected?.spacePolicy,completion:{complete:!pendingIds.length,pendingIds},
      weights:{...weightVersions.current,...Object.fromEntries(history.filter(g=>g.weights).map(g=>[g.version,g.weights]))},
      scene:{image,supply,mode:replayMode,priorityColors,initialCoords,step,totalSteps:events.length,events,boxes:viewBoxes,fixed:viewFixed,assetStatus,error:captureError}} satisfies ResultSnapshot);
    worker.current?.terminate();worker.current=null;run.current++;setPlaying(false);setAllocationProgress(null);setState('결과 확정');setSnapshot(final);
    setMessage(`완료 시점의 ${history.length}개 세대를 확정했습니다. 준비 중 세대는 제외하며 다운로드가 가능합니다.${captureError?' 3D 캡처 제외: '+captureError:''}`);
  }
  /** 입력은 유지하고 계산·선택·재생 기록을 비운다. */
  function clear() {setLiveBest(null);if(!sequential&&initialInput.current)setBoxes(initialInput.current.boxes);setSnapshot(null);worker.current?.terminate();worker.current=null;run.current++;setHistory([]);setSelected(null);setAllocationProgress(null);setStep(0);setPlaying(false);setState('준비');setSupplyRound(1);setMessage('');}
```

## 변경 전후·검증·한계

변경 전: 결과에 공급 출발 상태/보관 선택이 없음. 변경 후: Individual.workPlan/evaluation.logistics와 scene.supply·실제 이벤트를 JSON에 보존함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/결과내보내기/SW_Browser_ResultExport_001/day/2026-12-07_215436_SW_Browser_ResultExport_001_세공간작업계획구현.md
