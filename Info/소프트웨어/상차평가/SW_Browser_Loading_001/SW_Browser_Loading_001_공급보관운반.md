# 개체의 공급 출고·선택적 보관·재투입 계획 실행

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Loading_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 개체의 공급 출고·선택적 보관·재투입 계획 실행 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

기존 내부 상차 평가 후 실제 공급/보관 운반과 출고 순서·최종 재고를 검증함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/simulation/logisticsLoading.ts (1행부터 57행 발췌)

```typescript
import type {Box,Vec,Truck,LoadingEvaluation,MoveEvent} from '../domain/model';
import type {Workspace} from '../domain/workspace';
import {storagePosition} from '../domain/workspace';
import {connectTransport,outsideRoute,supplyLayout,replayLogistics,type WorkPlan,type Zone} from '../domain/logistics';
import type {SpacePolicy} from '../domain/spacePolicy';
import type {Placed} from '../domain/packing';
import {simulateLoading} from './loading';

/** 공급 출고·선택 보관·기존 짐칸 작업을 하나의 원장으로 실행한다. 평가 후보별로 상태를 새로 만든다. */
export function simulateLogisticsLoading(boxes:Box[],coords:Vec[],truck:Truck,order:number[],fixed:Record<number,Vec>,trace:boolean,w:Workspace,policy:SpacePolicy|undefined,plan:WorkPlan):LoadingEvaluation {
 const core=simulateLoading(boxes,coords,truck,order,fixed,true,w,policy);
 if(!core.valid||core.loaded!==boxes.length)return core;
 const ids=new Set(boxes.map(b=>b.id));
 const fail=(reason:string):LoadingEvaluation=>({...core,valid:false,reason,events:[]});
 if(plan.version!==1||plan.pickupOrder.length!==boxes.length||new Set(plan.pickupOrder).size!==ids.size||plan.pickupOrder.some(id=>!ids.has(id))||new Set(plan.bufferIds).size!==plan.bufferIds.length||plan.bufferIds.some(id=>!ids.has(id)||!!fixed[id]))return fail('공급 출고 순서 또는 보관 선택 ID가 올바르지 않습니다.');
 const supply=supplyLayout(boxes,truck,w),source=new Set(boxes.filter(b=>!fixed[b.id]).map(b=>b.id));
 const stored:Placed[]=[],events:MoveEvent[]=[],buffers=new Set(plan.bufferIds),ranks=new Map(plan.pickupOrder.map((id,i)=>[id,i]));
 let peakStorage=0,buffered=0,handlingMoves=0;
 const outside=()=>[...boxes.filter(b=>source.has(b.id)).map(box=>({box,pos:supply.positions[box.id]})),...stored];
 const offsetFor=(b:Box):Vec=>[(b.size[0]-w.workerWidth-2*w.clearance)/2,-w.workerDepth-2*w.clearance,0];
 const push=(e:MoveEvent)=>{handlingMoves++;events.push(e);};
 const stage=(id:number):boolean=>{
  const box=boxes.find(b=>b.id===id)!;if(!source.has(id))return true;
  const from=supply.positions[id],offset=offsetFor(box);let path:Vec[]|null=null;
  const spot=storagePosition(box,stored,w,pos=>!!(path=outsideRoute(box,from,pos,outside(),truck,w,offset,supply)));if(!spot||!path)return false;
  source.delete(id);stored.push({box,pos:spot});peakStorage=Math.max(peakStorage,stored.length);buffered++;
  push({kind:'store',boxId:id,from,to:spot,fromZone:'supply',toZone:'storage',storage:spot,moves:events.at(-1)?.moves??0,mass:events.at(-1)?.mass??0,boxPath:path,workerPath:(path as Vec[]).map(p=>[p[0]+offset[0],p[1]+offset[1],0])});return true;
 };
 for(const event of core.events){
  const box=boxes.find(b=>b.id===event.boxId)!,target=coords[boxes.indexOf(box)];
  if(event.kind==='load'&&source.has(box.id)){
   const earlier=plan.pickupOrder.filter(id=>source.has(id)&&ranks.get(id)!<ranks.get(box.id)!);
   if(earlier.some(id=>!buffers.has(id)))return fail('공급 출고 순서와 직접 적재 순서가 일치하지 않습니다.');
   for(const id of plan.pickupOrder)if(buffers.has(id)&&source.has(id)&&(ranks.get(id)!<=ranks.get(box.id)!))if(!stage(id))return fail(`공급 상자 #${id}: 선택한 보관 자리 또는 외부 운반 경로가 없습니다.`);
  }
  const held=stored.find(p=>p.box.id===box.id),fromZone:Zone=event.kind==='out'?'truck':held?'storage':'supply';
  const from=event.kind==='out'?event.from!:held?.pos??supply.positions[box.id];
  const internal=event.workerPath;if(!internal?.length)return fail(`상자 #${box.id}: 짐칸 운반 경로가 없습니다.`);
  let movement:ReturnType<typeof connectTransport>=null;
  const spot=event.kind==='out'?storagePosition(box,stored,w,pos=>!!(movement=connectTransport(box,pos,target,internal,'out',outside(),truck,w,supply))):null;
  if(event.kind==='out'&&!spot)return fail('상차 임시 보관 구역에 남은 자리가 없습니다.');
  const to=event.kind==='out'?spot!:event.to!,toZone:Zone=event.kind==='out'?'storage':'truck';
  if(event.kind!=='out')movement=connectTransport(box,from,target,internal,'in',outside(),truck,w,supply);
  if(!movement)return fail(`상자 #${box.id}: ${fromZone}→${toZone} 외부 운반 경로가 없습니다.`);
  const paths=movement as {boxPath:Vec[];workerPath:Vec[]};
  if(event.kind==='out'){stored.push({box,pos:to});peakStorage=Math.max(peakStorage,stored.length);}else {
   if(held)stored.splice(stored.indexOf(held),1);else if(!source.delete(box.id))return fail(`상자 #${box.id}: 공급·보관 상태에 없는 상자를 적재했습니다.`);
  }
  push({...event,from,to,fromZone,toZone,storage:spot??held?.pos,...paths});
 }
 const ledger=replayLogistics(boxes,supply,events,fixed);
 const pickups=events.filter(e=>e.fromZone==='supply').map(e=>e.boxId),expected=plan.pickupOrder.filter(id=>!fixed[id]);
 if(pickups.some((id,i)=>id!==expected[i])||pickups.length!==expected.length)return fail('계획한 공급 출고 순서를 모두 실행하지 못했습니다.');
 if(source.size||stored.length||[...ledger.values()].some(s=>s.zone!=='truck'))return fail('공급·보관 잔여 상자가 있어 전량 적재가 완료되지 않았습니다.');
 return {...core,events:trace?events:[],logistics:{supply,plan,supplyRemaining:source.size,storageRemaining:stored.length,handlingMoves,buffered,peakStorage}};
}

```

## 변경 전후·검증·한계

변경 전: 짐칸 내부 목표와 상차 순서만 평가하고 공급 출발점이 없음. 변경 후: 기존 내부 상차 평가 후 실제 공급/보관 운반과 출고 순서·최종 재고를 검증함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/상차평가/SW_Browser_Loading_001/day/2026-12-07_215436_SW_Browser_Loading_001_세공간작업계획구현.md
