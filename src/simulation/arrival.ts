import {supplyLayout,outsideRoute,connectTransport} from '../domain/logistics';
import { Random,type Box,type Vec,type Truck } from '../domain/model';
import {simulateLoading} from './loading';
import type {Workspace} from '../domain/workspace';
import { loadingOrder } from '../domain/packing';
import type {Placed} from '../domain/packing';
import type {MoveEvent} from '../domain/model';
import {accessiblePositions,gapWitness} from '../domain/accessiblePacking';
import {storagePosition,validGaps,workerRoute} from '../domain/workspace';
import {createSpacePolicy,type SpacePolicy} from '../domain/spacePolicy';
import {simulate} from './unload';
import {priorityOrder} from '../domain/priority';
/** 현재 알려진 후순위 물량의 실제 후보 한 곳을 내다본다. 미도착 좌표는 사용하지 않는다. */
export function forecastBlocker(box:Box,pos:Vec,placed:Placed[],known:Box[],truck:Truck,workspace:Workspace,policy:SpacePolicy):number|null {
  const ranked=priorityOrder([box,...known]),index=ranked.findIndex(b=>b.id===box.id);
  for(const later of ranked.slice(index+1)){
    const future=accessiblePositions(later,[...placed,{box,pos}],truck,workspace,policy)[0];
    if(future&&!workerRoute({box,pos},[...placed,{box:later,pos:future}],truck,workspace))return later.id;
  }
  return null;
}
/** 무작위 도착·40개 대기·확정 적재 좌표를 관리한다. SW_Browser_Arrival_001 */
export class Arrival {
  order:Box[];cursor=0;waiting:Box[]=[];loaded:Box[]=[];fixed:Record<number,Vec>={};log:string[]=[];
  stored:Placed[]=[];events:MoveEvent[]=[];revision=0;private checked=-1;private local=false;private checkedConfig='';
  constructor(boxes:Box[],seed:number) {this.order=new Random(seed).shuffle(boxes);}
  /** 한 상자를 도착시킨다. 공간이 가득 찼으면 원본 순서를 보존하며 보류한다. */
  receive():boolean {
    if(this.cursor>=this.order.length||this.waiting.length>=40)return false;
    const box=this.order[this.cursor++];this.waiting.push(box);this.revision++;this.log.push(`도착 ${this.cursor} · 상자 #${box.id}`);return true;
  }
  /** 현재 알고 있는 물량만 순서 조정/선제 보관한다. 사용자 상차 동작에서 호출하며 전체 GA는 재실행하지 않는다. */
  process(truck:Truck,workspace:Workspace,factor:number):{loaded:number;stored:number;complete:boolean;reason:string} {
    this.local=true;const config=JSON.stringify([truck,workspace,factor]);if(this.checked===this.revision&&config===this.checkedConfig)return {loaded:0,stored:this.stored.length,complete:this.complete(truck,workspace,factor),reason:'상태 변화가 없어 재검사를 중단했습니다.'};
    const policy=createSpacePolicy(this.order,truck,factor),before=structuredClone({waiting:this.waiting,stored:this.stored,loaded:this.loaded,fixed:this.fixed,events:this.events,revision:this.revision,log:this.log});
    const supply=supplyLayout(this.order,truck,workspace);
    const outside=()=>[...this.waiting.map(box=>({box,pos:supply.positions[box.id]})),...this.stored];
    const transport=(box:Box,from:Vec,to:Vec,inner:Vec[])=>connectTransport(box,from,to,inner,'in',outside(),truck,workspace,supply);
    let added=0,reason='';
    try{
      let changed=true;
      while(changed){
        changed=false;
        const pending=[...this.waiting,...this.stored.map(p=>p.box)].sort((a,b)=>b.priority-a.priority||b.weight-a.weight||a.id-b.id);
        for(const box of pending){
          const placed=this.loaded.map(box=>({box,pos:this.fixed[box.id]}));
          const other=pending.filter(b=>b.id!==box.id&&!this.fixed[b.id]);
          const choices=accessiblePositions(box,placed,truck,workspace,policy);
          let movement:{boxPath:Vec[];workerPath:Vec[]}|null=null;let chosen:Vec|undefined;let defer='적재 가능한 위치가 없습니다.';
          for(const pos of choices){
            const next=[...placed,{box,pos}];
            if(gapWitness(next,other,truck,workspace,policy)===null){defer='허용 간격을 채울 알려진 상자가 없습니다.';continue;}
            // 알려진 후순위 상자의 실제 적재 후보가 새 상자의 하차 경로를 막는지 확인한다.
            if(forecastBlocker(box,pos,placed,other,truck,workspace,policy)!==null){defer='알려진 후순위 상자에 의해 하차 경로가 막힐 수 있습니다.';continue;}
            const check=simulate(next.map(p=>p.box),next.map(p=>p.pos),truck,false,true,workspace);
            if(!check.valid){defer=check.reason;continue;}
            const staged=this.stored.find(p=>p.box.id===box.id),inner=workerRoute({box,pos},placed,truck,workspace);
            movement=inner?transport(box,staged?.pos??supply.positions[box.id],pos,inner):null;
            if(!movement){defer='공급 또는 보관 구역에서 짐칸까지 외부 운반 경로가 없습니다.';continue;}
            chosen=pos;break;
          }
          if(chosen){
            const staged=this.stored.find(p=>p.box.id===box.id);
            this.events.push({kind:'load',boxId:box.id,from:staged?.pos??supply.positions[box.id],to:chosen,moves:0,mass:0,...movement,fromZone:staged?'storage':'supply',toZone:'truck',storage:staged?.pos});
            this.fixed[box.id]=[...chosen];this.loaded.push(box);this.waiting=this.waiting.filter(b=>b.id!==box.id);this.stored=this.stored.filter(p=>p.box.id!==box.id);this.revision++;added++;changed=true;
            this.log.push(`로컬 상차 확정 #${box.id}${staged?' · 보관장 자리 해제':''}`);
          }else if(!this.stored.some(p=>p.box.id===box.id)){
            const offset:Vec=[(box.size[0]-workspace.workerWidth-2*workspace.clearance)/2,-workspace.workerDepth-2*workspace.clearance,0],from=supply.positions[box.id];let boxPath:Vec[]|null=null;
            const spot=storagePosition(box,this.stored,workspace,pos=>!!(boxPath=outsideRoute(box,from,pos,outside(),truck,workspace,offset,supply)));
            if(spot){this.stored.push({box,pos:spot});this.waiting=this.waiting.filter(b=>b.id!==box.id);this.events.push({kind:'store',boxId:box.id,from,to:spot,storage:spot,moves:0,mass:0,fromZone:'supply',toZone:'storage',boxPath:boxPath??undefined,workerPath:(boxPath as Vec[]|null)?.map(p=>[p[0]+offset[0],p[1]+offset[1],0])});this.revision++;this.log.push(`임시 보관 #${box.id} · ${defer}`);}
            else reason='임시 보관장이 포화되어 대기 목록에 남겼습니다.';
          }
        }
      }
      // 마지막 도착 후 남은 미적재는 실패 상태로 유지한다. 이미 적재 확정한 좌표는 되돌리지 않는다.
      const placed=this.loaded.map(box=>({box,pos:this.fixed[box.id]}));
      if(this.cursor===this.order.length&&this.loaded.length===this.order.length&&!validGaps(placed,truck,workspace))throw Error('최종 간격 위반으로 이번 상차를 취소했습니다.');
    }catch(error){Object.assign(this,before);reason=String((error as Error).message);added=0;}
    this.checked=this.revision;
    this.checkedConfig=config;
    return {loaded:added,stored:this.stored.length,complete:this.complete(truck,workspace,factor),reason:reason||((this.waiting.length||this.stored.length)?'미적재 물량이 남아 있습니다.':'현재 도착 물량 상차 완료')};
  }
  /** 새 상태가 생긴 경우에만 자동으로 보관 물량을 재검사한다. */
  recheck(truck:Truck,workspace:Workspace,factor:number){if(this.local)return this.process(truck,workspace,factor);return null;}
  /** 전체 도착·대기/보관 해소·전량 하차를 모두 확인한다. */
  complete(truck:Truck,workspace?:Workspace,factor?:number):boolean {
    if(this.cursor!==this.order.length||this.waiting.length||this.stored.length||this.loaded.length!==this.order.length)return false;
    const policy=factor===undefined?undefined:createSpacePolicy(this.order,truck,factor),coords=this.loaded.map(b=>this.fixed[b.id]);
    if(!simulateLoading(this.loaded,coords,truck,this.loaded.map(b=>b.id),this.fixed,false,workspace,policy).valid)return false;
    const check=simulate(this.loaded,coords,truck,false,true,workspace);return check.valid&&check.delivered===this.order.length;
  }
  /** 선택 해답을 실제 상차 가능한 순서로 확정하고 기존 적재 좌표를 보존한다. */
  commit(boxes:Box[],coords:Vec[],truck:Truck,workspace?:Workspace,loadOrder?:number[],spacePolicy?:SpacePolicy):number[] {
    const expected=[...this.loaded,...this.waiting,...this.stored.map(p=>p.box)].map(b=>b.id).sort((a,b)=>a-b);
    if(expected.join(',')!==boxes.map(b=>b.id).sort((a,b)=>a-b).join(','))throw Error('현재 도착 목록과 선택 배치가 일치하지 않습니다.');
    const placed=boxes.flatMap((box,i)=>coords[i][0]>=0?[{box,pos:coords[i]}]:[]);
    if(Object.keys(this.fixed).some(id=>!placed.some(p=>p.box.id===+id)))throw Error('기존 적재물을 누락할 수 없습니다.');
    const sequence=workspace?loadOrder?.filter(id=>!this.fixed[id]):loadingOrder(placed.map(p=>p.box),placed.map(p=>p.pos),truck,this.fixed);
    if(workspace){
      const result=simulateLoading(boxes,coords,truck,loadOrder??[],this.fixed,false,workspace,spacePolicy);
      if(!result.valid||result.loaded!==boxes.length)throw Error(result.reason||'작업 공간 제약에서 전량 상차할 수 없습니다.');
    }
    if(!sequence)throw Error('기존 적재물을 움직이지 않는 직선 상차 경로가 없습니다.');
    if(spacePolicy){const result=simulateLoading(boxes,coords,truck,loadOrder??[],this.fixed,false,workspace,spacePolicy);const unload=simulate(boxes,coords,truck,false,true,workspace);if(!result.valid||!unload.valid||unload.delivered!==boxes.length)throw Error(result.reason||unload.reason||'전량 하차 검증 실패');}
    placed.forEach(p=>{this.fixed[p.box.id]=[...p.pos];});
    this.loaded=placed.map(p=>p.box);this.waiting=boxes.filter(b=>!this.fixed[b.id]);this.stored=this.stored.filter(p=>!this.fixed[p.box.id]);this.revision++;this.log.push(`상차 확정 · ${sequence.map(id=>'#'+id).join(' → ')} · 잔여 ${this.waiting.length}개`);return sequence;
  }
}
