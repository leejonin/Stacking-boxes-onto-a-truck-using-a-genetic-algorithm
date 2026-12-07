# 공급 배치·구역 상태·외부 운반 검사와 후보 위치 보완

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Packing_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 공급 배치·구역 상태·외부 운반 검사와 후보 위치 보완 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

상자 ID별 고정 공급 슬롯, 구역 원장, 실제 면 좌표 후보와 경로 검사를 추가함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/domain/logistics.ts (1행부터 93행 발췌)

```typescript
import type {Box,Truck,Vec,MoveEvent} from './model';
import type {Placed} from './packing';
import type {Workspace} from './workspace';

export type Zone='supply'|'storage'|'truck'|'delivered';
export interface WorkPlan {version:1;pickupOrder:number[];bufferIds:number[]}
export interface SupplyLayout {origin:Vec;width:number;depth:number;positions:Record<number,Vec>;aisleX:number;pitchY:number}
export interface LogisticsState {zone:Zone;pos:Vec|null}
export interface TransportPath {boxPath:Vec[];workerPath:Vec[]}

/** 적재 순서가 복구되어도 보관 선택을 유지하고, 보관 출고와 직접 적재의 선후 관계를 정규화한다. */
export function repairWorkPlan(order:number[],plan?:WorkPlan,fixed:Record<number,Vec>={}):WorkPlan {
 const selected=new Set(plan?.bufferIds.filter(id=>order.includes(id)&&!fixed[id])??[]);
 const staged=[...(plan?.pickupOrder??order).filter(id=>selected.has(id)),...order.filter(id=>selected.has(id))];
 const unique=[...new Set(staged)];
 return {version:1,bufferIds:unique,pickupOrder:[...unique,...order.filter(id=>!selected.has(id))]};
}

/** 모든 후보가 공유하는 결정적 바닥 공급 배치. 행 사이와 구역 오른쪽에 운반 통로를 둔다. */
export function supplyLayout(boxes:Box[],truck:Truck,w:Workspace):SupplyLayout {
 // 생성 규격의 최대 변 100cm를 사용하여 순차 도착 때 기존 슬롯이 움직이지 않게 한다.
 const maxW=100,maxD=100;
 const aisle=Math.max(maxW,maxD)+Math.max(w.workerWidth,w.workerDepth)+2*w.clearance;
 const cols=Math.max(1,Math.ceil(Math.sqrt(Math.max(1,...boxes.map((b,i)=>Number.isInteger(b.id)&&b.id>0?b.id:i+1))))),rows=cols;
 const pitchX=maxW+2*aisle,pitchY=maxD+2*aisle;
 const right=Math.min(0,w.storageX)-2*aisle,top=Math.min(w.storageY,0)-2*aisle;
 const x=right-cols*pitchX,y=top-rows*pitchY,positions:Record<number,Vec>={};
 boxes.forEach((b,i)=>{const slot=Number.isInteger(b.id)&&b.id>0?b.id-1:i,layer=Math.floor(Math.sqrt(slot)),k=slot-layer*layer;const col=k<layer?k:layer,row=k<layer?layer:k-layer;positions[b.id]=[right-(col+1)*pitchX,top-(row+1)*pitchY,0];});
 return {origin:[x,y,0],width:cols*pitchX,depth:rows*pitchY,positions,aisleX:right+aisle,pitchY};
}

/** 외부 이동의 작업자·운반 상자 합성 부피를 검사한다. 회전이나 순간 이동은 허용하지 않는다. */
export function outsideRoute(box:Box,from:Vec,to:Vec,obstacles:Placed[],truck:Truck,w:Workspace,offset:Vec,supply?:SupplyLayout):Vec[]|null {
 const worker:Vec=[w.workerWidth+2*w.clearance,w.workerDepth+2*w.clearance,w.workerHeight+w.clearance];
 const low:Vec=[Math.min(0,offset[0]),Math.min(0,offset[1]),0];
 const high:Vec=[Math.max(box.size[0],offset[0]+worker[0]),Math.max(box.size[1],offset[1]+worker[1]),Math.max(from[2]+box.size[2],to[2]+box.size[2],worker[2])];
 const clear=(a:Vec,b:Vec)=>{
  if(a[0]!==b[0]&&a[1]!==b[1])return false;
  const min=[Math.min(a[0],b[0])+low[0],Math.min(a[1],b[1])+low[1],0];
  const max=[Math.max(a[0],b[0])+high[0],Math.max(a[1],b[1])+high[1],high[2]];
  if(max[1]>0)return false;
  return obstacles.every(p=>p.box.id===box.id||[0,1,2].some(k=>max[k]<=p.pos[k]||min[k]>=p.pos[k]+p.box.size[k]));
 };
 const v=(x:number,y:number,z=0):Vec=>[x,y,z],front=-high[1];
 const routes:Vec[][]=[[from,to],[from,v(from[0],to[1]),to],[from,v(to[0],from[1]),to]];
 if(supply){
  for(const rowY of [from[1]+box.size[1]+worker[1],to[1]+box.size[1]+worker[1]]){
   routes.push([from,v(from[0],rowY),v(supply.aisleX,rowY),v(supply.aisleX,front),v(to[0],front),to]);
   routes.push([from,v(from[0],front),v(supply.aisleX,front),v(supply.aisleX,rowY),v(to[0],rowY),to]);
  }
 }
 const xs=new Set([from[0],to[0],...obstacles.flatMap(p=>[p.pos[0]-high[0],p.pos[0]+p.box.size[0]-low[0]])]);
 const ys=new Set([front,from[1],to[1],...obstacles.flatMap(p=>[p.pos[1]-high[1],p.pos[1]+p.box.size[1]-low[1]])]);
 for(const x of xs)routes.push([from,v(x,from[1]),v(x,to[1]),to]);
 for(const y of ys)routes.push([from,v(from[0],y),v(to[0],y),to]);
 for(const candidate of routes){
  const path=[from,v(from[0],from[1]),...candidate.slice(1,-1).map(p=>v(p[0],p[1])),v(to[0],to[1]),to].filter((p,i,a)=>!i||p.some((n,k)=>n!==a[i-1][k]));
  if(path.slice(1).every((p,i)=>clear(path[i],p)))return path;
 }
 return null;
}

/** 출입구 밖에서 작업자가 상자 옆으로 돌아잡는 이동도 검사하여 내부·외부 운반을 연결한다. */
export function connectTransport(box:Box,endpoint:Vec,target:Vec,inner:Vec[],direction:'in'|'out',obstacles:Placed[],truck:Truck,w:Workspace,supply?:SupplyLayout):TransportPath|null {
 if(!inner.length)return null;
 const workerW=w.workerWidth+2*w.clearance,workerD=w.workerDepth+2*w.clearance;
 const atTarget=direction==='in'?inner.at(-1)!:inner[0],atGate=direction==='in'?inner[0]:inner.at(-1)!;
 const innerOffset:Vec=[atTarget[0]-target[0],atTarget[1]-target[1],-target[2]],gate:Vec=[atGate[0]-innerOffset[0],atGate[1]-innerOffset[1],target[2]];
 const offsets:Vec[]=[innerOffset,[(box.size[0]-workerW)/2,-workerD,0],[box.size[0],(box.size[1]-workerD)/2,0],[-workerW,(box.size[1]-workerD)/2,0]];
 for(const offset of offsets){
  const outer=direction==='in'?outsideRoute(box,endpoint,gate,obstacles,truck,w,offset,supply):outsideRoute(box,gate,endpoint,obstacles,truck,w,offset,supply);if(!outer)continue;
  const outsideWorker=outer.map(p=>[p[0]+offset[0],p[1]+offset[1],0] as Vec),other:Vec=[gate[0]+offset[0],gate[1]+offset[1],0];
  const dummy:Box={...box,id:Number.MIN_SAFE_INTEGER,size:[0,0,0]};
  const switchPath=direction==='in'?outsideRoute(dummy,other,atGate,[...obstacles,{box,pos:gate}],truck,w,[0,0,0],supply):outsideRoute(dummy,atGate,other,[...obstacles,{box,pos:gate}],truck,w,[0,0,0],supply);
  if(!switchPath)continue;
  const boxInner=inner.map(p=>[p[0]-innerOffset[0],p[1]-innerOffset[1],target[2]] as Vec);
  return direction==='in'?{boxPath:[...outer,...boxInner.slice(1)],workerPath:[...outsideWorker,...switchPath.slice(1),...inner.slice(1)]}:{boxPath:[...boxInner,...outer.slice(1)],workerPath:[...inner,...switchPath.slice(1),...outsideWorker.slice(1)]};
 }
 return null;
}

/** 이벤트의 단일 상태 원장. 출발 상태가 맞지 않는 기록은 정상 재생으로 인정하지 않는다. */
export function replayLogistics(boxes:Box[],supply:SupplyLayout,events:MoveEvent[],fixed:Record<number,Vec>={},step=events.length):Map<number,LogisticsState> {
 const state=new Map(boxes.map(b=>[b.id,{zone:fixed[b.id]?'truck':'supply',pos:fixed[b.id]??supply.positions[b.id]} as LogisticsState]));
 for(const e of events.slice(0,step)){
  if(!e.fromZone||!e.toZone)continue;
  const current=state.get(e.boxId);if(!current||current.zone!==e.fromZone)throw Error(`상자 #${e.boxId} 출발 구역 불일치`);
  if(e.from&&current.pos&&e.from.some((v,k)=>v!==current.pos![k]))throw Error(`상자 #${e.boxId} 출발 좌표 불일치`);
  state.set(e.boxId,{zone:e.toZone,pos:e.to});
 }
 return state;
}

```

### src/domain/accessiblePacking.ts (1행부터 27행 발췌)

```typescript
import {Random,type Box,type Truck,type Vec} from './model';
import {fits,type Placed} from './packing';
import {freeRegions,occupy,type Region} from './spaces';
import {aisleBounds,inAisle,validGaps,workerRoute,type Workspace} from './workspace';
import type {SpacePolicy} from './spacePolicy';
import {priorityOrder} from './priority';

/** 슬라브 분할선을 가로지르는 바닥 면 좌표도 실제 경계·지지·간격·경로로 검사한다. */
export function floorFacePositions(box:Box,placed:Placed[],truck:Truck,workspace?:Workspace,policy?:SpacePolicy,limit=16,sideOnly=false):Vec[] {
 const [w,d]=box.size,xs=new Set([0,truck.width-w]),ys=new Set([0,truck.depth-d]);
 for(const p of placed){xs.add(p.pos[0]);xs.add(p.pos[0]+p.box.size[0]);xs.add(p.pos[0]-w);xs.add(p.pos[0]+p.box.size[0]-w);ys.add(p.pos[1]);ys.add(p.pos[1]+p.box.size[1]);ys.add(p.pos[1]-d);ys.add(p.pos[1]+p.box.size[1]-d);}
 const out:Vec[]=[],front=placed.reduce((a,p)=>Math.min(a,p.pos[1]),Infinity),back=placed.reduce((a,p)=>Math.max(a,p.pos[1]+p.box.size[1]),-Infinity);
 for(const y of [...ys].filter(y=>y>=0&&y+d<=truck.depth).sort((a,b)=>b-a))for(const x of [...xs].filter(x=>x>=0&&x+w<=truck.width)){
  const pos:Vec=[x,y,0];
  if(sideOnly&&workspace&&inAisle(box,pos,truck,workspace))continue;
  if(policy&&Math.max(back,y+d)-Math.min(front,y)>policy.maxDepth+1e-7||!fits(box,pos,placed,truck))continue;
  if(workspace&&(!validGaps([...placed,{box,pos}],truck,workspace)||!workerRoute({box,pos},placed,truck,workspace)))continue;
  out.push(pos);if(out.length>=limit)return out;
 }
 return out;
}

/** 면/빈 구획의 단순 위치만 열거한다. 새 경로 탐색 없이 작업자 경로를 재사용한다. */
export function accessiblePositions(box:Box,placed:Placed[],truck:Truck,workspace?:Workspace,policy?:SpacePolicy,regions?:Region[],admit?:(pos:Vec)=>boolean,stopAfter=Infinity):Vec[] {
 const [left,right]=workspace?aisleBounds(truck,workspace):[truck.width/2,truck.width/2];
 const floor=policy?Math.max(0,Math.ceil(truck.depth-policy.maxDepth-1e-7)):0;
 const out:Vec[]=[],seen=new Set<string>();
```

## 변경 전후·검증·한계

변경 전: 공급 공간의 상자 출발 위치가 없고 구획 분할선으로 유효 위치가 누락됨. 변경 후: 상자 ID별 고정 공급 슬롯, 구역 원장, 실제 면 좌표 후보와 경로 검사를 추가함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/배치검사/SW_Browser_Packing_001/day/2026-12-07_215436_SW_Browser_Packing_001_세공간작업계획구현.md
