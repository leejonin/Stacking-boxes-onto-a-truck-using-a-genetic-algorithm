import {Random,type Box,type Truck,type Vec,type MoveEvent} from './model';
import type {Workspace} from './workspace';
import {workerRoute} from './workspace';
import {outsideRoute,type SupplyLayout,type TransportPath,type WorkPlan} from './logistics';
import {supported,type Placed} from './packing';

export interface ConveyorConfig {seed:number;order:number[]}
export interface ConveyorLayout {origin:Vec;width:number;beltWidth:number;length:number;height:number;start:Record<number,Vec>;head:Record<number,Vec>;order:number[]}

/** 개체별 난수 소비와 무관한 공통 도착 순서. SW_Browser_Arrival_001 */
export function conveyorConfig(boxes:Box[],seed:number):ConveyorConfig {
 return {seed,order:new Random(seed^0xC07E).shuffle(boxes.map(b=>b.id))};
}

/** 보관 구역 뒤 벨트와 뒤쪽 생성 플랫폼. 한 번에 한 상자만 생성하여 추월·겹침을 금지한다. */
export function conveyorSupply(boxes:Box[],w:Workspace,config:ConveyorConfig):SupplyLayout {
 const beltWidth=Math.max(100,...boxes.map(b=>b.size[0]))+20,width=Math.ceil(beltWidth*2.2),length=610,height=85;
 const x=Math.round(w.storageX+(w.storageWidth-width)/2),end=w.storageY-w.workerDepth-2*w.clearance-10;
 const origin:Vec=[x,end-length,0],start:Record<number,Vec>={},head:Record<number,Vec>={};
 for(const b of boxes){start[b.id]=[x+Math.floor((width-b.size[0])/2),origin[1]-110,height];head[b.id]=[start[b.id][0],end-b.size[1],height];}
 return {origin:[x,origin[1]-120,0],width,depth:length+120,positions:start,aisleX:x+width+100,pitchY:0,conveyor:{origin,width,beltWidth,length,height,start,head,order:[...config.order]}};
}

/** 공통 도착 순서를 유지하고 먼저 집는 상자를 유한 보관 구역으로 보내는 계획으로 정규화한다. */
export function conveyorPlan(order:number[],config:ConveyorConfig,plan?:WorkPlan,fixed:Record<number,Vec>={}):WorkPlan {
 const optional=plan?.optionalBufferIds??(plan?.conveyor?[]:plan?.bufferIds??[]);
 const pending=new Set(order.filter(id=>!fixed[id])),buffers=new Set(optional);
 for(const target of order){if(!pending.has(target))continue;for(const id of config.order){if(id===target)break;if(pending.has(id)){buffers.add(id);pending.delete(id);}}pending.delete(target);}
 return {version:1,pickupOrder:[...config.order],bufferIds:[...buffers].filter(id=>!fixed[id]),optionalBufferIds:optional.filter(id=>!fixed[id]),conveyor:config};
}

/** 도착한 상자를 가능한 즉시 적재하고, 받침이 아직 없는 상자만 보관 후 재검사한다. */
export function conveyorLoadingOrder(boxes:Box[],coords:Vec[],config:ConveyorConfig,fixed:Record<number,Vec>={},optional:number[]=[]):number[] {
 const placed:Placed[]=boxes.filter(b=>fixed[b.id]).map(box=>({box,pos:fixed[box.id]})),waiting:Placed[]=[],order=placed.map(p=>p.box.id);
 const drain=()=>{let changed=true;while(changed){changed=false;for(let i=0;i<waiting.length;i++)if(supported(waiting[i],placed)){const [p]=waiting.splice(i--,1);placed.push(p);order.push(p.box.id);changed=true;}}};
 for(const id of config.order){if(fixed[id])continue;const i=boxes.findIndex(b=>b.id===id);if(i<0)continue;const target={box:boxes[i],pos:coords[i]};if(optional.includes(id)){waiting.push(target);continue;}if(supported(target,placed)){placed.push(target);order.push(id);drain();}else {waiting.push(target);drain();}}
 drain();
 return [...order,...waiting.map(p=>p.box.id)];
}

/** 최종 배치에서 안전하게 꺼낼 수 있는 역순을 구하고, 늦은 도착부터 꺼내 선제 보관을 줄인다. */
export function conveyorSpatialOrder(boxes:Box[],coords:Vec[],config:ConveyorConfig,truck:Truck,w:Workspace,fixed:Record<number,Vec>={}):number[]|null {
 let remaining=boxes.map((box,i)=>({box,pos:coords[i]}));const removed:number[]=[],rank=new Map(config.order.map((id,i)=>[id,i]));
 while(remaining.some(p=>!fixed[p.box.id])){
  const choices=remaining.filter(p=>!fixed[p.box.id]).sort((a,b)=>rank.get(b.box.id)!-rank.get(a.box.id)!);
  const target=choices.find(p=>{const rest=remaining.filter(a=>a!==p);return rest.every(a=>supported(a,rest))&&!!workerRoute(p,rest,truck,w);});
  if(!target)return null;remaining=remaining.filter(p=>p!==target);removed.push(target.box.id);
 }
 return [...remaining.map(p=>p.box.id),...removed.reverse()];
}

/** 벨트·생성 플랫폼은 작업자와 운반 경로의 실제 장애물이다. */
export function conveyorObstacles(supply:SupplyLayout):Placed[] {
 const c=supply.conveyor;if(!c)return [];
 return [{box:{id:-9001,size:[c.width,c.length,c.height],weight:0,priority:0,grade:0},pos:c.origin},
 {box:{id:-9002,size:[c.width,120,c.height],weight:0,priority:0,grade:0},pos:supply.origin}];
}

/** 벨트 위에서 옆으로 인출한 뒤 바닥으로 내린다. 벨트를 관통하는 하강을 허용하지 않는다. */
export function conveyorExit(box:Box,supply:SupplyLayout,truck:Truck,w:Workspace,obstacles:Placed[]):TransportPath|null {
 const c=supply.conveyor!;const from=c.head[box.id],ww=w.workerWidth+2*w.clearance,wd=w.workerDepth+2*w.clearance;
 const offset:Vec=[(box.size[0]-ww)/2,box.size[1],0];
 const side:Vec=[Math.max(truck.width,w.storageX+w.storageWidth,c.origin[0]+c.width)+ww,from[1],from[2]],floor:Vec=[side[0],side[1],0];
 const lifted:Vec=[from[0],from[1],100];side[2]=100;
 const path=[from,lifted,side,floor];
 for(let i=1;i<path.length;i++)for(const body of [{offset:[0,0,0],size:box.size},{offset:[offset[0],offset[1],-path[i-1][2]],size:[ww,wd,w.workerHeight+w.clearance]}]){
  const a=path[i-1],b=path[i],min=[Math.min(a[0],b[0])+body.offset[0],Math.min(a[1],b[1])+body.offset[1],0];
  // 작업자는 바닥에 서며, 상자만 벨트 높이에서 수평 이동한 뒤 하강한다.
  const isWorker=body.size!==box.size;min[2]=isWorker?0:Math.min(a[2],b[2]);
  const max=[Math.max(a[0],b[0])+body.offset[0]+body.size[0],Math.max(a[1],b[1])+body.offset[1]+body.size[1],isWorker?body.size[2]:Math.max(a[2],b[2])+body.size[2]];
  if(obstacles.some(p=>p.box.id!==box.id&&[0,1,2].every(k=>min[k]<p.pos[k]+p.box.size[k]&&max[k]>p.pos[k])))return null;
 }
 return {boxPath:path,workerPath:path.map(p=>[p[0]+offset[0],p[1]+offset[1],0])};
}

/** 인출 지점에서 돌아잡는 작업자 경로까지 연결한다. */
export function joinConveyorExit(box:Box,prefix:TransportPath,movement:TransportPath,obstacles:Placed[],truck:Truck,w:Workspace,supply:SupplyLayout):TransportPath|null {
 const endpoint=prefix.boxPath.at(-1)!,dummy:Box={...box,id:-9003,size:[0,0,0]};
 const walk=outsideRoute(dummy,prefix.workerPath.at(-1)!,movement.workerPath[0],[...obstacles,{box,pos:endpoint}],truck,w,[0,0,0],supply);
 return walk?{boxPath:[...prefix.boxPath,...movement.boxPath.slice(1)],workerPath:[...prefix.workerPath,...walk.slice(1),...movement.workerPath.slice(1)]}:null;
}

/** 재생은 실제 운송 경로를 사용하며 벨트 속도를 일정하게 유지한다. */
export function eventDuration(event?:MoveEvent):number {
 if(!event)return 650;if(event.kind==='spawn')return 400;
 if(event.kind==='convey')return Math.max(800,Math.hypot(...event.to!.map((v,k)=>v-event.from![k]))/150*1000);
 return 650;
}
