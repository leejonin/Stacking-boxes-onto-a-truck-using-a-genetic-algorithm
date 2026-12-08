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
 const front=placed.reduce((n,p)=>Math.min(n,p.pos[1]),Infinity),back=placed.reduce((n,p)=>Math.max(n,p.pos[1]+p.box.size[1]),-Infinity);
 const accept=(pos:Vec)=>{
  if(out.length>=stopAfter)return;
  const key=pos.join(',');if(seen.has(key)||pos[1]<floor)return;seen.add(key);
  if(!fits(box,pos,placed,truck)||policy&&Math.max(back,pos[1]+box.size[1])-Math.min(front,pos[1])>policy.maxDepth+1e-7)return;
  if(admit&&!admit(pos))return;
  if(workspace&&!workerRoute({box,pos},placed,truck,workspace))return;out.push(pos);
 };
 for(const r of regions??freeRegions(placed,truck)){
  if(r.w<box.size[0]||r.d<box.size[1]||r.h<box.size[2])continue;
  const xs=[r.x,r.x+r.w-box.size[0],Math.min(r.x+r.w-box.size[0],Math.max(r.x,left-box.size[0])),Math.min(r.x+r.w-box.size[0],Math.max(r.x,right))];
  const ys=[r.y+r.d-box.size[1],Math.max(r.y,floor)];
  for(const x of xs)for(const y of ys){
   accept([Math.floor(x),Math.floor(y),r.z]);
  }
 }
 // 공간 슬라브 분할로 잘린 윗면도 실제 상자 전체의 지지면으로 다시 검사한다.
 for(const p of placed){
  if(p.box.size[0]<box.size[0]||p.box.size[1]<box.size[1])continue;
  for(const x of [p.pos[0],p.pos[0]+p.box.size[0]-box.size[0]])for(const y of [p.pos[1],p.pos[1]+p.box.size[1]-box.size[1]])accept([x,y,p.pos[2]+p.box.size[2]]);
 }
 // 빈 공간 분할선은 실제 벽이 아니다. 조각보다 넓은 상자의 바닥 배치를 면 좌표로 재검사한다.
 if(!out.length){
  const xs=[0,truck.width-box.size[0]],ys=new Set([truck.depth-box.size[1],floor]);
  for(const p of placed){ys.add(p.pos[1]-box.size[1]);ys.add(p.pos[1]+p.box.size[1]);}
  const depths=[...ys].sort((a,b)=>b-a);
  const boundedDepths=[...new Set([...depths.slice(0,8),...depths.slice(-8)])];
  for(const y of boundedDepths)for(const x of xs)accept([x,y,0]);
 }
 return out.sort((a,b)=>(b[1]+box.size[1])-(a[1]+box.size[1])||a[2]-b[2]||Math.min(a[0],truck.width-a[0]-box.size[0])-Math.min(b[0],truck.width-b[0]-box.size[0]));
}

/** 일시적 틈은 이미 알려진 상자가 실제로 채울 수 있을 때만 허용한다. */
export function gapWitness(placed:Placed[],known:Box[],truck:Truck,workspace:Workspace,policy?:SpacePolicy):number|null {
 if(validGaps(placed,truck,workspace))return 0;
 const regions=freeRegions(placed,truck);
 for(const box of known.slice(0,16))if(accessiblePositions(box,placed,truck,workspace,policy,regions,pos=>validGaps([...placed,{box,pos}],truck,workspace),1).length)return box.id;
 return null;
}

/** 안쪽 좌우 선호 후 중앙과 좌우/상부를 다시 채운다. fixed는 절대 이동하지 않는다. */
export function* accessiblePackSteps(boxes:Box[],truck:Truck,rng:Random,fixed:Record<number,Vec>={},workspace?:Workspace,policy?:SpacePolicy,arrivalOrder?:number[]):Generator<void,{coords:Vec[];loadOrder:number[];repaired:boolean},void> {
 const placed:Placed[]=boxes.filter(b=>fixed[b.id]).map(box=>({box,pos:[...fixed[box.id]] as Vec}));
 const coords=new Map(placed.map(p=>[p.box.id,p.pos])),loadOrder=placed.map(p=>p.box.id);
 let regions=freeRegions(placed,truck);
 const pending=rng.shuffle(boxes.filter(b=>!fixed[b.id]));
 const mode=rng.next();
 if(mode<.25){if(policy&&boxes.length>=50){const rank=new Map(priorityOrder(boxes).reverse().map((b,i)=>[b.id,i]));pending.sort((a,b)=>rank.get(a.id)!-rank.get(b.id)!);}else pending.sort((a,b)=>b.priority-a.priority||b.weight-a.weight);}
 else if(mode<.5)pending.sort((a,b)=>b.size[0]*b.size[1]-a.size[0]*a.size[1]||b.size[2]-a.size[2]);
 else if(mode<.65)pending.sort((a,b)=>b.size[1]-a.size[1]||b.size[0]-a.size[0]);
 if(arrivalOrder){const rank=new Map(arrivalOrder.map((id,i)=>[id,i]));pending.sort((a,b)=>rank.get(a.id)!-rank.get(b.id)!);}
 // 나머지는 shuffle을 유지하여 같은 세 가지 배치만 반복 생성하지 않는다.
 // 성공할 때마다 미적재가 하나 줄어든다. 중앙 적재 후에도 동일 검사로 측면을 재방문한다.
 for(let pass=0;pass<boxes.length;pass++){
  let added=0;
  for(const sideOnly of workspace?[true,false]:[false])for(const box of pending){
   yield;
   if(coords.has(box.id))continue;
   // 간격에서 제외되는 위치에는 비싼 작업자 경로 검사를 반복하지 않는다.
   let choices=accessiblePositions(box,placed,truck,workspace,policy,regions,workspace?pos=>(!policy||!sideOnly||!inAisle(box,pos,truck,workspace))&&validGaps([...placed,{box,pos}],truck,workspace):undefined,16);
   if(policy&&!choices.length&&(pass>0||boxes.length>=50))choices=floorFacePositions(box,placed,truck,workspace,policy,16,sideOnly);
   if(workspace&&!choices.length)choices=accessiblePositions(box,placed,truck,workspace,policy,regions,undefined,16).filter(pos=>gapWitness([...placed,{box,pos}],pending.filter(b=>b.id!==box.id&&!coords.has(b.id)),truck,workspace,policy)!==null);
   if(workspace&&sideOnly)choices=choices.filter(p=>!inAisle(box,p,truck,workspace));
   if(!choices.length)continue;
   if(workspace&&sideOnly){
    const [l,r]=aisleBounds(truck,workspace),left=placed.filter(p=>p.pos[0]+p.box.size[0]<=l).length,right=placed.filter(p=>p.pos[0]>=r).length;
    const preferred=choices.filter(p=>left<=right?p[0]+box.size[0]<=l:p[0]>=r);
    if(preferred.length)choices=preferred;
   }
   const pos=choices.length>1&&rng.next()<.2?choices[rng.int(0,Math.min(2,choices.length-1))]:choices[0];coords.set(box.id,pos);placed.push({box,pos});regions=occupy(regions,{box,pos});loadOrder.push(box.id);added++;
  }
  if(!added)break;
 }
 return {coords:boxes.map(b=>coords.get(b.id)??[-1,-1,-1] as Vec),loadOrder:[...loadOrder,...boxes.filter(b=>!coords.has(b.id)).map(b=>b.id)],repaired:false};
}

/** 동기 호출도 같은 배치 절차를 끝까지 소비한다. */
export function accessiblePack(boxes:Box[],truck:Truck,rng:Random,fixed:Record<number,Vec>={},workspace?:Workspace,policy?:SpacePolicy) {
 const iterator=accessiblePackSteps(boxes,truck,rng,fixed,workspace,policy);let step=iterator.next();while(!step.done)step=iterator.next();return step.value;
}
