import {connectTransport} from '../domain/logistics';
import {Random,type Box,type Vec,type Truck,type Evaluation,type MoveEvent} from '../domain/model';
import {validateLayout,interval,supported,partitionPack,type Placed} from '../domain/packing';
import {priorityOrder} from '../domain/priority';import {freeRegions,occupy,type Region} from '../domain/spaces';

import {storagePosition,storageRows,workerRoute,type Workspace} from '../domain/workspace';
import {floorFacePositions} from '../domain/accessiblePacking';

/** 하차 동안 현재 위치의 관계만 갱신한다. 활성 비트로 임시 이동을 표현해 전 배열 복제를 줄인다. */
export function* priorityUnloadSteps(boxes:Box[],coords:Vec[],truck:Truck,trace=true,workspace?:Workspace):Generator<void,Evaluation,void>{
 const reason=validateLayout(boxes,coords,truck),result:Evaluation={valid:!reason,reason:reason??'',moves:0,mass:0,delivered:0,events:[]};if(reason)return result;
 if(new Set(boxes.map(b=>b.id)).size!==boxes.length||boxes.some(b=>!Number.isFinite(b.priority)||b.priority<1||b.priority>5)){result.valid=false;result.reason='상자 ID 또는 우선도(1–5)가 올바르지 않습니다.';return result;}
 const n=boxes.length,index=new Map(boxes.map((b,i)=>[b.id,i])),active=new Uint8Array(n).fill(1),delivered=new Uint8Array(n),block=new Uint8Array(n*n),support=new Uint8Array(n*n),full=new Uint8Array(n*n);
 let stored:Placed[]=[];let storageBlocked=false;
 let pos=coords.map(p=>[...p] as Vec),stamp=boxes.map((_,i)=>i),serial=n,activeCount=n;
 const heights=new Map<number,number>();
 const height=(i:number,delta:number)=>{const z=pos[i][2]+boxes[i].size[2],count=(heights.get(z)??0)+delta;if(count)heights.set(z,count);else heights.delete(z);};
 const relation=(i:number,j:number)=>{
  const a=pos[i],b=pos[j],as=boxes[i].size,bs=boxes[j].size,xy=interval(a[0],as[0],b[0],bs[0])&&interval(a[1],as[1],b[1],bs[1]),at=i*n+j;
  block[at]=+(i!==j&&b[1]<a[1]&&interval(a[0],as[0],b[0],bs[0])&&interval(a[2],as[2],b[2],bs[2]));
  support[at]=+(i!==j&&a[2]===b[2]+bs[2]&&xy);full[at]=+(!!support[at]&&b[0]<=a[0]&&b[0]+bs[0]>=a[0]+as[0]&&b[1]<=a[1]&&b[1]+bs[1]>=a[1]+as[1]);
 };
 const rebuild=()=>{heights.clear();activeCount=0;for(let i=0;i<n;i++){if(active[i]){height(i,1);activeCount++;}for(let j=0;j<n;j++)relation(i,j);}};rebuild();
 const object=(i:number):Placed=>({box:boxes[i],pos:pos[i]});
 const isSupported=(i:number,ignore=-1)=>{if(pos[i][2]===0)return true;const parts:Placed[]=[];for(let j=0;j<n;j++)if(j!==ignore&&active[j]&&support[i*n+j]){if(full[i*n+j])return true;parts.push(object(j));}return parts.length>1&&supported(object(i),parts);};
 const canInsert=(i:number,p:Vec)=>{
  const size=boxes[i].size;if(p[0]<0||p[1]<0||p[2]<0||p[0]+size[0]>truck.width||p[1]+size[1]>truck.depth||p[2]+size[2]>truck.height)return false;
  let supportedWhole=p[2]===0;const parts:Placed[]=[];
  for(let j=0;j<n;j++)if(active[j]){
   const b=pos[j],bs=boxes[j].size,overlapX=interval(p[0],size[0],b[0],bs[0]);
   if(overlapX&&interval(p[2],size[2],b[2],bs[2])&&((!workspace&&b[1]<p[1])||interval(p[1],size[1],b[1],bs[1])))return false;
   if(!supportedWhole&&b[2]+bs[2]===p[2]&&overlapX&&interval(p[1],size[1],b[1],bs[1])){if(b[0]<=p[0]&&b[0]+bs[0]>=p[0]+size[0]&&b[1]<=p[1]&&b[1]+bs[1]>=p[1]+size[1])supportedWhole=true;else parts.push(object(j));}
  }
  return (supportedWhole||(parts.length>1&&supported({box:boxes[i],pos:p},parts)))&&(!workspace||!!route(i,p));
 };
 const record=(kind:MoveEvent['kind'],i:number,to:Vec|null,path?:Vec[]|null)=>{if(kind!=='deliver'){result.moves++;result.mass=Math.round((result.mass+boxes[i].weight)*10)/10;}if(trace)result.events.push({kind,boxId:boxes[i].id,from:kind==='return'?(stored.find(p=>p.box.id===boxes[i].id)?.pos??null):[...pos[i]],to:to?[...to]:(kind==='out'?stored.find(p=>p.box.id===boxes[i].id)?.pos??null:null),moves:result.moves,mass:result.mass,...(path?{workerPath:path}:{}),...(workspace&&kind!=='deliver'?{storage:stored.find(p=>p.box.id===boxes[i].id)?.pos}:{}),...(workspace?{fromZone:kind==='return'?'storage' as const:'truck' as const,toZone:kind==='out'?'storage' as const:kind==='return'?'truck' as const:'delivered' as const}:{})});};
 const activate=(i:number,p:Vec)=>{if(p.some((v,k)=>v!==pos[i][k])){pos[i]=[...p];for(let j=0;j<n;j++){relation(i,j);relation(j,i);}}active[i]=1;activeCount++;stamp[i]=serial++;height(i,1);};
 const activeObjects=()=>boxes.map((_,i)=>i).filter(i=>active[i]).sort((a,b)=>stamp[a]-stamp[b]).map(object);
 let extracting:Uint8Array|undefined;
 const blockerCost=(ids:number[])=>{
  const required=new Set(ids.map(id=>index.get(id)!));
  for(const j of required){
   if(extracting?.[j])return Infinity;
   for(let k=0;k<n;k++)if(active[k]&&support[k*n+j]&&!isSupported(k,j))required.add(k);
   if(workspace){const hits:number[]=[];const rest=activeObjects().filter(p=>!required.has(index.get(p.box.id)!));
    if(!workerRoute(object(j),rest,truck,workspace,hits)&&!hits.length)return Infinity;
    for(const id of hits)required.add(index.get(id)!);
   }
  }
  return [...required].reduce((sum,j)=>sum+boxes[j].size[0]*boxes[j].size[1]+100,0);
 };
 const route=(i:number,p:Vec,blockedBy?:number[])=>{if(!workspace)return null;const inner=workerRoute({box:boxes[i],pos:p},activeObjects(),truck,workspace,blockedBy,blockedBy?blockerCost:undefined);if(!inner)return null;const held=stored.find(q=>q.box.id===boxes[i].id);if(!held)return inner;return connectTransport(boxes[i],held.pos,p,inner,'in',stored,truck,workspace)?.workerPath??null;};
 for(const target of priorityOrder(boxes)){
  const targetIndex=index.get(target.id)!,pending:number[]=[],visiting=new Uint8Array(n);
  extracting=visiting;
  let reserved:Map<number,Vec>|null=null,plannedSequence:Box[]|null=null;
  if(workspace){
   const saved=active.slice(),checking=new Uint8Array(n),sequence:Box[]=[];extracting=checking;
   const plan=(i:number,delivery:boolean):boolean=>{
    if(!active[i]||checking[i])return false;checking[i]=1;
    try{while(true){let next=-1;for(let j=0;j<n;j++)if(active[j]&&j!==i&&support[j*n+i]&&!isSupported(j,i)&&(next<0||boxes[j].id<boxes[next].id))next=j;
     if(next<0){const hits:number[]=[];if(route(i,pos[i],hits))break;next=hits.map(id=>index.get(id)!).filter(j=>!checking[j]).sort((a,b)=>pos[a][1]-pos[b][1]||boxes[a].id-boxes[b].id)[0]??-1;if(next<0)return false;}
     if(!plan(next,false))return false;
    }active[i]=0;if(!delivery)sequence.push(boxes[i]);return true;}finally{checking[i]=0;}
   };
   if(plan(targetIndex,true)){reserved=storageRows(sequence,workspace);if(reserved)plannedSequence=[...sequence];}
   active.set(saved);extracting=visiting;
   if(!reserved){
    const alternative:Box[]=[];let found=false;
    for(let step=0;step<n;step++){
     const required=new Set<number>([targetIndex]);
     for(const j of required){for(let k=0;k<n;k++)if(active[k]&&support[k*n+j]&&!isSupported(k,j))required.add(k);const hits:number[]=[];workerRoute(object(j),activeObjects(),truck,workspace,hits);for(const id of hits)required.add(index.get(id)!);}
     const available=boxes.map((_,i)=>i).filter(i=>active[i]&&boxes.every((_,j)=>!active[j]||j===i||!support[j*n+i]||isSupported(j,i))&&workerRoute(object(i),activeObjects(),truck,workspace));
     const chosen=available.includes(targetIndex)?targetIndex:available.filter(i=>required.has(i)).sort((a,b)=>pos[a][1]-pos[b][1]||boxes[a].id-boxes[b].id)[0]??-1;
     if(chosen<0)break;if(chosen===targetIndex){found=true;break;}active[chosen]=0;alternative.push(boxes[chosen]);
    }
    if(found){reserved=storageRows(alternative,workspace);if(reserved)plannedSequence=alternative;}
    active.set(saved);
   }
  }
  const before=workspace?{pos:[...pos],active:active.slice(),stamp:[...stamp],serial,stored:[...stored],events:result.events.length,moves:result.moves,mass:result.mass,delivered:result.delivered}:null;
  const rollback=()=>{
   if(!before)return;
   pos=before.pos; active.set(before.active); stamp=before.stamp; serial=before.serial;stored=before.stored;
   result.events.length=before.events; result.moves=before.moves; result.mass=before.mass;
   result.delivered=before.delivered; delivered[targetIndex]=0; rebuild();
  };
  let pathBlocked=false;
  const extract=(i:number,delivery:boolean):boolean=>{
   if(!active[i]||visiting[i])return false;visiting[i]=1;
   try{let path:Vec[]|null=null;
   while(true){let dep=-1,obstruction=-1;
    for(let j=0;j<n;j++)if(j!==i&&active[j]){
     if(support[j*n+i]&&(dep<0||boxes[j].id<boxes[dep].id)&&!isSupported(j,i))dep=j;
     if(block[i*n+j]&&(!workspace||!visiting[j])&&(obstruction<0||pos[j][1]<pos[obstruction][1]||pos[j][1]===pos[obstruction][1]&&(pos[j][2]>pos[obstruction][2]||pos[j][2]===pos[obstruction][2]&&boxes[j].id<boxes[obstruction].id)))obstruction=j;
    }
    let next=dep>=0?dep:workspace?-1:obstruction;
    if(next<0&&workspace){
     const blockedBy:number[]=[];
     path=route(i,pos[i],blockedBy);
     if(!path){
      next=obstruction>=0&&blockedBy.includes(boxes[obstruction].id)?obstruction:blockedBy.map(id=>index.get(id)!).filter(j=>!visiting[j]).sort((a,b)=>pos[a][1]-pos[b][1]||boxes[a].id-boxes[b].id)[0]??-1;
      if(next<0){pathBlocked=true;return false;}
     }
    }
    if(next<0)break;if(!extract(next,false))return false;
   }
   if(!delivery&&workspace){
    if(!path)return false;
    let movement:ReturnType<typeof connectTransport>=null;
    const preferred=reserved?.get(boxes[i].id);
    const spot=preferred?(movement=connectTransport(boxes[i],preferred,pos[i],[...path!].reverse(),'out',stored,truck,workspace),movement?preferred:null):storagePosition(boxes[i],stored,workspace,p=>!!(movement=connectTransport(boxes[i],p,pos[i],[...path!].reverse(),'out',stored,truck,workspace)));
    if(!spot||!movement){storageBlocked=true;return false;}
    path=[...(movement as {workerPath:Vec[]}).workerPath].reverse();stored.push({box:boxes[i],pos:spot});
   }
   height(i,-1);active[i]=0;activeCount--;record(delivery?'deliver':'out',i,null,path?.reverse());if(delivery){delivered[i]=1;result.delivered++;}else pending.push(i);return true;
   }finally{visiting[i]=0;}
  };
  let extracted=true;if(plannedSequence)for(const box of plannedSequence)if(!extract(index.get(box.id)!,false)){extracted=false;break;}
  if(!extracted||!extract(targetIndex,true)){rollback();result.valid=false;result.reason=storageBlocked?'하차 임시 보관 구역에 남은 자리가 없습니다.':pathBlocked?'하차에 필요한 작업자·상자 이동 경로가 없습니다.':'직선 인출·지지 의존 순환으로 하차할 수 없습니다.';return result;}
  const snapshot={pos:[...pos],active:active.slice(),stamp:[...stamp],serial,pending:[...pending],stored:[...stored],events:result.events.length,moves:result.moves,mass:result.mass};
  if(workspace)pending.reverse();
  else pending.sort((a,b)=>pos[b][1]+boxes[b].size[1]-pos[a][1]-boxes[a].size[1]||pos[a][2]-pos[b][2]);
  let regions:Region[]|null=null,failed=false;
  const replacement=(i:number):Vec|null=>{
   if(canInsert(i,pos[i]))return pos[i];
   for(const z of [...new Set([0,...heights.keys()])].filter(z=>z<pos[i][2]).sort((a,b)=>a-b)){const p:Vec=[pos[i][0],pos[i][1],z];if(canInsert(i,p))return p;}
   if(!regions)regions=freeRegions(activeObjects(),truck);
   for(const r of regions.slice().sort((a,b)=>a.z-b.z||b.y+b.d-a.y-a.d||a.x-b.x)){
    const size=boxes[i].size;if(size[0]>r.w||size[1]>r.d||size[2]>r.h)continue;
    for(const x of [r.x,r.x+r.w-size[0]])for(const y of [r.y+r.d-size[1],r.y]){const p:Vec=[x,y,r.z];if(canInsert(i,p))return p;}
   }
   if(workspace)for(const p of floorFacePositions(boxes[i],activeObjects(),truck,undefined,undefined,Infinity))if(canInsert(i,p))return p;
   return null;
  };
  while(pending.length){let found=false;for(const originalOnly of workspace?[true,false]:[false]){for(let j=0;j<pending.length;j++){const i=pending[j],p=originalOnly?(canInsert(i,pos[i])?pos[i]:null):replacement(i);if(!p)continue;record('return',i,p,trace?route(i,p):null);stored=stored.filter(q=>q.box.id!==boxes[i].id);activate(i,p);if(regions)regions=occupy(regions,object(i));pending.splice(j,1);found=true;break;}if(found)break;}if(!found){failed=true;break;}}
  if(failed){
   pos=snapshot.pos;active.set(snapshot.active);stamp=snapshot.stamp;serial=snapshot.serial;stored=[...snapshot.stored];pending.splice(0,pending.length,...snapshot.pending);result.events.length=snapshot.events;result.moves=snapshot.moves;result.mass=snapshot.mass;rebuild();
   const waiting=boxes.filter((_,i)=>!delivered[i]),planner=new Random(Math.imul(target.id,2654435761)>>>0);let plan:ReturnType<typeof partitionPack>|null=null;
   for(let attempt=0;attempt<32;attempt++){const candidate=partitionPack(waiting,truck,planner);if(candidate.coords.every(p=>p[0]>=0)){plan=candidate;break;}}
   if(plan){while(activeCount){let first=-1;for(let i=0;i<n;i++)if(active[i]&&(first<0||pos[i][2]>pos[first][2]||pos[i][2]===pos[first][2]&&(pos[i][1]<pos[first][1]||pos[i][1]===pos[first][1]&&boxes[i].id<boxes[first].id)))first=i;if(!extract(first,false))break;}
    if(!activeCount){failed=false;const places=new Map(waiting.map((b,i)=>[b.id,plan!.coords[i]]));for(const id of plan.loadOrder){const i=index.get(id)!,p=places.get(id)!;if(active[i]||!canInsert(i,p)){failed=true;break;}record('return',i,p,trace?route(i,p):null);stored=stored.filter(q=>q.box.id!==boxes[i].id);activate(i,p);}}
   }
   if(failed){rollback();result.valid=false;result.reason='임시 이동 상자의 안전한 복귀 위치가 없습니다.';return result;}
  }
  yield;
 }
 // 모든 고유 상자의 배송 완료와 짐칸 내부 잔여0을 확인한다. 임시 이동은 배송으로 세지 않는다.
 if(result.delivered!==n||activeCount!==0||delivered.some(value=>!value)){result.valid=false;result.reason='모든 상자의 우선순 하차가 완료되지 않았습니다.';}
 return result;
}
