import type {Box,Vec,Truck,LoadingEvaluation,MoveEvent} from '../domain/model';
import type {Workspace} from '../domain/workspace';
import {storagePosition} from '../domain/workspace';
import {connectTransport,outsideRoute,supplyLayout,replayLogistics,type WorkPlan,type Zone} from '../domain/logistics';
import type {SpacePolicy} from '../domain/spacePolicy';
import type {Placed} from '../domain/packing';
import {simulateLoading} from './loading';
import {conveyorSupply,conveyorObstacles,conveyorExit,joinConveyorExit} from '../domain/conveyor';

/** 공급 출고·선택 보관·기존 짐칸 작업을 하나의 원장으로 실행한다. 평가 후보별로 상태를 새로 만든다. */
export function simulateLogisticsLoading(boxes:Box[],coords:Vec[],truck:Truck,order:number[],fixed:Record<number,Vec>,trace:boolean,w:Workspace,policy:SpacePolicy|undefined,plan:WorkPlan):LoadingEvaluation {
 const core=simulateLoading(boxes,coords,truck,order,fixed,true,w,policy);
 if(!core.valid||core.loaded!==boxes.length)return core;
 const ids=new Set(boxes.map(b=>b.id));
 const fail=(reason:string):LoadingEvaluation=>({...core,valid:false,reason,events:[]});
 if(plan.version!==1||plan.pickupOrder.length!==boxes.length||new Set(plan.pickupOrder).size!==ids.size||plan.pickupOrder.some(id=>!ids.has(id))||new Set(plan.bufferIds).size!==plan.bufferIds.length||plan.bufferIds.some(id=>!ids.has(id)||!!fixed[id]))return fail('공급 출고 순서 또는 보관 선택 ID가 올바르지 않습니다.');
 const supply=plan.conveyor?conveyorSupply(boxes,w,plan.conveyor):supplyLayout(boxes,truck,w),source=new Set(boxes.filter(b=>!fixed[b.id]).map(b=>b.id));
 if(plan.conveyor&&(plan.conveyor.order.length!==plan.pickupOrder.length||plan.conveyor.order.some((id,i)=>id!==plan.pickupOrder[i])))return fail('컨베이어 선두 순서와 공급 계획이 일치하지 않습니다.');
 const feed=plan.pickupOrder.filter(id=>!fixed[id]);let cursor=0,head:number|undefined;
 const stored:Placed[]=[],events:MoveEvent[]=[],buffers=new Set(plan.bufferIds),ranks=new Map(plan.pickupOrder.map((id,i)=>[id,i]));
 let peakStorage=0,buffered=0,handlingMoves=0;
 const outside=()=>[...(!supply.conveyor?boxes.filter(b=>source.has(b.id)).map(box=>({box,pos:supply.positions[box.id]})):conveyorObstacles(supply)),...stored];
 const arrive=(id:number)=>{
  if(!supply.conveyor)return true;
  if(head===id)return true;if(head!==undefined||feed[cursor]!==id)return false;
  const from=supply.conveyor.start[id],to=supply.conveyor.head[id];
  const costs={moves:events.at(-1)?.moves??0,mass:events.at(-1)?.mass??0};
  events.push({kind:'spawn',boxId:id,from:null,to:from,fromZone:'pending',toZone:'supply',...costs});
  events.push({kind:'convey',boxId:id,from,to,fromZone:'supply',toZone:'conveyor',boxPath:[from,to],...costs});head=id;cursor++;return true;
 };
 const depart=(id:number)=>{source.delete(id);if(supply.conveyor)head=undefined;};
 const pickup=(box:Box)=>supply.conveyor?conveyorExit(box,supply,truck,w,outside()):null;
 const offsetFor=(b:Box):Vec=>[(b.size[0]-w.workerWidth-2*w.clearance)/2,-w.workerDepth-2*w.clearance,0];
 const push=(e:MoveEvent)=>{handlingMoves++;events.push(e);};
 const stage=(id:number):boolean=>{
  const box=boxes.find(b=>b.id===id)!;if(!source.has(id))return true;
  if(!arrive(id))return false;
  const prefix=pickup(box);if(supply.conveyor&&!prefix)return false;
  const from=supply.conveyor?.head[id]??supply.positions[id],endpoint=prefix?.boxPath.at(-1)??from,offset=offsetFor(box);let movement:ReturnType<typeof connectTransport>=null;
  const spot=storagePosition(box,stored,w,pos=>{
   const path=outsideRoute(box,endpoint,pos,outside(),truck,w,offset,supply);if(!path)return false;
   const route={boxPath:path,workerPath:path.map(p=>[p[0]+offset[0],p[1]+offset[1],0] as Vec)};
   movement=prefix?joinConveyorExit(box,prefix,route,outside(),truck,w,supply):route;return !!movement;
  });if(!spot||!movement)return false;
  depart(id);stored.push({box,pos:spot});peakStorage=Math.max(peakStorage,stored.length);buffered++;
  push({kind:'store',boxId:id,from,to:spot,fromZone:supply.conveyor?'conveyor':'supply',toZone:'storage',storage:spot,moves:events.at(-1)?.moves??0,mass:events.at(-1)?.mass??0,...movement as {boxPath:Vec[];workerPath:Vec[]}});return true;
 };
 for(const event of core.events){
  const box=boxes.find(b=>b.id===event.boxId)!,target=coords[boxes.indexOf(box)];
  if(event.kind==='load'&&source.has(box.id)){
   const earlier=plan.pickupOrder.filter(id=>source.has(id)&&ranks.get(id)!<ranks.get(box.id)!);
   if(earlier.some(id=>!buffers.has(id)))return fail('공급 출고 순서와 직접 적재 순서가 일치하지 않습니다.');
   for(const id of plan.pickupOrder)if(buffers.has(id)&&source.has(id)&&(ranks.get(id)!<=ranks.get(box.id)!))if(!stage(id))return fail(`공급 상자 #${id}: 선택한 보관 자리 또는 외부 운반 경로가 없습니다.`);
  }
  const held=stored.find(p=>p.box.id===box.id),fromZone:Zone=event.kind==='out'?'truck':held?'storage':supply.conveyor?'conveyor':'supply';
  if(event.kind==='load'&&!held&&!arrive(box.id))return fail(`상자 #${box.id}: 컨베이어 선두 순서가 일치하지 않습니다.`);
  const prefix=fromZone==='conveyor'?pickup(box):null;if(fromZone==='conveyor'&&!prefix)return fail(`상자 #${box.id}: 벨트 인출 경로가 없습니다.`);
  const from=event.kind==='out'?event.from!:held?.pos??supply.conveyor?.head[box.id]??supply.positions[box.id];
  const internal=event.workerPath;if(!internal?.length)return fail(`상자 #${box.id}: 짐칸 운반 경로가 없습니다.`);
  let movement:ReturnType<typeof connectTransport>=null;
  const spot=event.kind==='out'?storagePosition(box,stored,w,pos=>!!(movement=connectTransport(box,pos,target,internal,'out',outside(),truck,w,supply))):null;
  if(event.kind==='out'&&!spot)return fail('상차 임시 보관 구역에 남은 자리가 없습니다.');
  const to=event.kind==='out'?spot!:event.to!,toZone:Zone=event.kind==='out'?'storage':'truck';
  if(event.kind!=='out'){
   movement=connectTransport(box,prefix?.boxPath.at(-1)??from,target,internal,'in',outside(),truck,w,supply);
   if(movement&&prefix)movement=joinConveyorExit(box,prefix,movement,outside(),truck,w,supply);
  }
  if(!movement)return fail(`상자 #${box.id}: ${fromZone}→${toZone} 외부 운반 경로가 없습니다.`);
  const paths=movement as {boxPath:Vec[];workerPath:Vec[]};
  if(event.kind==='out'){stored.push({box,pos:to});peakStorage=Math.max(peakStorage,stored.length);}else {
   if(held)stored.splice(stored.indexOf(held),1);else if(!source.has(box.id))return fail(`상자 #${box.id}: 공급·보관 상태에 없는 상자를 적재했습니다.`);else depart(box.id);
  }
  push({...event,from,to,fromZone,toZone,storage:spot??held?.pos,...paths});
 }
 const ledger=replayLogistics(boxes,supply,events,fixed);
 const pickups=events.filter(e=>supply.conveyor?e.fromZone==='conveyor':e.fromZone==='supply').map(e=>e.boxId),expected=plan.pickupOrder.filter(id=>!fixed[id]);
 if(pickups.some((id,i)=>id!==expected[i])||pickups.length!==expected.length)return fail('계획한 공급 출고 순서를 모두 실행하지 못했습니다.');
 if(source.size||stored.length||[...ledger.values()].some(s=>s.zone!=='truck'))return fail('공급·보관 잔여 상자가 있어 전량 적재가 완료되지 않았습니다.');
 return {...core,events:trace?events:[],logistics:{supply,plan,supplyRemaining:source.size,storageRemaining:stored.length,handlingMoves,buffered,peakStorage}};
}
