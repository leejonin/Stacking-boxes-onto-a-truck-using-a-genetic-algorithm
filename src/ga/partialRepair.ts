import type {Box,Truck,Vec} from '../domain/model';
import {Random} from '../domain/model';
import {fits,supported,type Placed} from '../domain/packing';
import {accessiblePackSteps} from '../domain/accessiblePacking';
import {depthViolation,type SpacePolicy} from '../domain/spacePolicy';
import type {Workspace} from '../domain/workspace';
import {validGaps,workerRoute} from '../domain/workspace';
import {dependencyLoadingOrder} from '../domain/supportPacking';

/** 위반과 지지 의존에 속한 미고정 상자만 골라 정상 좌표를 잠근다. */
export function repairScope(boxes:Box[],coords:Vec[],truck:Truck,fixed:Record<number,Vec>,policy?:SpacePolicy,workspace?:Workspace,order=boxes.map(b=>b.id)):Set<number> {
 const all=boxes.map((box,i)=>({box,pos:coords[i]})),affected=new Set<number>();
 for(const p of all)if(!p.pos||!fits(p.box,p.pos,all.filter(q=>q!==p&&q.pos?.[0]>=0),truck))affected.add(p.box.id);
 if(depthViolation(boxes,coords,policy)){
  const front=Math.min(...coords.filter(p=>p[0]>=0).map(p=>p[1]));
  all.filter(p=>p.pos[1]===front).forEach(p=>affected.add(p.box.id));
 }
 if(workspace&&coords.every(p=>p?.[0]>=0)){
  const loaded:Placed[]=all.filter(p=>fixed[p.box.id]);
  for(const id of order){const p=all.find(p=>p.box.id===id);if(!p||fixed[id])continue;const blockers:number[]=[];
   if(!workerRoute(p,loaded,truck,workspace,blockers)){affected.add(id);blockers.forEach(id=>affected.add(id));}
   loaded.push(p);
  }
  if(!validGaps(all,truck,workspace))for(const p of all)if(validGaps(all.filter(q=>q!==p),truck,workspace))affected.add(p.box.id);
 }
 let changed=true;
 while(changed){changed=false;const rest=all.filter(p=>!affected.has(p.box.id));for(const p of rest)if(!supported(p,rest)){affected.add(p.box.id);changed=true;}}
 for(const id of Object.keys(fixed))affected.delete(+id);
 return affected;
}
/** 복구 시도마다 원상태에서 시작한다. 반환 후보도 공통 평가기를 통과해야 한다. */
export function* partialRepairSteps(boxes:Box[],coords:Vec[],truck:Truck,fixed:Record<number,Vec>,rng:Random,workspace?:Workspace,policy?:SpacePolicy,scope=repairScope(boxes,coords,truck,fixed,policy,workspace),maxSteps=Infinity) {
 const keep:Record<number,Vec>={...fixed};
 boxes.forEach((b,i)=>{if(!scope.has(b.id)&&coords[i]?.[0]>=0)keep[b.id]=[...coords[i]];});
 if(!scope.size)return null;
 const iterator=accessiblePackSteps(boxes,truck,rng,keep,workspace,policy);let step=iterator.next(),steps=0;
 // 결정적인 단계 수로 제한하여 같은 seed의 난수 소비와 결과를 재현한다.
 while(!step.done){if(++steps>=maxSteps)return null;yield;step=iterator.next();}
 const result=step.value,order=dependencyLoadingOrder(boxes,result.coords);
 return {...result,...(order?{loadOrder:[...boxes.filter(b=>fixed[b.id]).map(b=>b.id),...order.filter(id=>!fixed[id])]}:{}),repaired:true};
}
/** 독립 동기 호출은 같은 복구 생성기를 소비한다. Worker는 단계별로 실행해 정지 메시지를 처리한다. */
export function partialRepair(...args:Parameters<typeof partialRepairSteps>){
 const iterator=partialRepairSteps(...args);let step=iterator.next();while(!step.done)step=iterator.next();return step.value;
}
/** 미고정 수가 줄어도 기대 변이 수를 유지한다. 고정 상자 0개는 난수도 소비하지 않는다. */
export function effectiveMutation(base:number,total:number,unfixed:number,mode:'fixed'|'unfixed'='fixed'):number {
 return unfixed===0?0:mode==='unfixed'?Math.min(1,base*total/unfixed):base;
}
