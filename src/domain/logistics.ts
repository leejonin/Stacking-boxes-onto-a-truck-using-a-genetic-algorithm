import type {Box,Truck,Vec,MoveEvent} from './model';
import type {Placed} from './packing';
import type {Workspace} from './workspace';
import type {ConveyorConfig,ConveyorLayout} from './conveyor';

export type Zone='pending'|'supply'|'conveyor'|'storage'|'truck'|'delivered';
export interface WorkPlan {version:1;pickupOrder:number[];bufferIds:number[];optionalBufferIds?:number[];conveyor?:ConveyorConfig}
export interface SupplyLayout {origin:Vec;width:number;depth:number;positions:Record<number,Vec>;aisleX:number;pitchY:number;conveyor?:ConveyorLayout}
export interface LogisticsState {zone:Zone;pos:Vec|null}
export interface TransportPath {boxPath:Vec[];workerPath:Vec[]}

/** 적재 순서가 복구되어도 보관 선택을 유지하고, 보관 출고와 직접 적재의 선후 관계를 정규화한다. */
export function repairWorkPlan(order:number[],plan?:WorkPlan,fixed:Record<number,Vec>={}):WorkPlan {
 const selected=new Set(plan?.bufferIds.filter(id=>order.includes(id)&&!fixed[id])??[]);
 const staged=[...(plan?.pickupOrder??order).filter(id=>selected.has(id)),...order.filter(id=>selected.has(id))];
 const unique=[...new Set(staged)];
 return {version:1,...(plan?.conveyor?{conveyor:plan.conveyor,optionalBufferIds:plan.optionalBufferIds}:{}),bufferIds:unique,pickupOrder:[...unique,...order.filter(id=>!selected.has(id))]};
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
  // 작업자와 상자 사이 빈 모서리를 고체로 채운 합성 직사각형은 실제 충돌이 아니다.
  // 내부 workerRoute와 같이 두 물체의 실제 직교 이동 부피를 각각 검사한다.
  return [{offset:[0,0,Math.min(a[2],b[2])],size:[box.size[0],box.size[1],box.size[2]+Math.abs(a[2]-b[2])]},
   {offset:[offset[0],offset[1],0],size:worker}].every(body=>{
    const min=[Math.min(a[0],b[0])+body.offset[0],Math.min(a[1],b[1])+body.offset[1],body.offset[2]];
    const max=[Math.max(a[0],b[0])+body.offset[0]+body.size[0],Math.max(a[1],b[1])+body.offset[1]+body.size[1],body.offset[2]+body.size[2]];
    return max[1]<=0&&obstacles.every(p=>p.box.id===box.id||[0,1,2].some(k=>max[k]<=p.pos[k]||min[k]>=p.pos[k]+p.box.size[k]));
   });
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
 const atTarget=direction==='in'?inner.at(-1)!:inner[0];let atGate=direction==='in'?inner[0]:inner.at(-1)!;
 const innerOffset:Vec=[atTarget[0]-target[0],atTarget[1]-target[1],-target[2]];let gate:Vec=[atGate[0]-innerOffset[0],atGate[1]-innerOffset[1],target[2]];
 // 창고 쪽으로 밀어 넣는 자세로 돌아잡을 때도 작업자 전체가 출입구 밖에 있어야 한다.
 const turnGate:Vec=[Math.max(truck.width, w.storageX+w.storageWidth)+workerW,Math.min(gate[1],-box.size[1]-workerD),gate[2]];
 if(turnGate[1]!==gate[1]){
  const extension=outsideRoute(box,gate,turnGate,obstacles,truck,w,innerOffset,supply);if(!extension)return null;
  const walk=extension.map(p=>[p[0]+innerOffset[0],p[1]+innerOffset[1],0] as Vec);
  inner=direction==='out'?[...inner,...walk.slice(1)]:[...walk.slice().reverse(),...inner.slice(1)];gate=turnGate;atGate=walk.at(-1)!;
 }
 const offsets:Vec[]=[innerOffset,[(box.size[0]-workerW)/2,-workerD,0],[box.size[0],(box.size[1]-workerD)/2,0],[-workerW,(box.size[1]-workerD)/2,0],[(box.size[0]-workerW)/2,box.size[1],0]];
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
 const state=new Map(boxes.map(b=>[b.id,{zone:fixed[b.id]?'truck':supply.conveyor?'pending':'supply',pos:fixed[b.id]??(supply.conveyor?null:supply.positions[b.id])} as LogisticsState]));
 for(const e of events.slice(0,step)){
  if(!e.fromZone||!e.toZone)continue;
  const current=state.get(e.boxId);if(!current||current.zone!==e.fromZone)throw Error(`상자 #${e.boxId} 출발 구역 불일치`);
  if(e.from&&current.pos&&e.from.some((v,k)=>v!==current.pos![k]))throw Error(`상자 #${e.boxId} 출발 좌표 불일치`);
  state.set(e.boxId,{zone:e.toZone,pos:e.to});
 }
 return state;
}
