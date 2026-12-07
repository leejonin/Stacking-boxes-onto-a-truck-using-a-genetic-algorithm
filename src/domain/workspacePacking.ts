import type {Box, Truck, Vec} from './model';
import {Random} from './model';
import {blockers, fits, type Placed} from './packing';
import {freeRegions, occupy} from './spaces';
import {aisleBounds, inAisle, validGaps, workerRoute, type Workspace} from './workspace';
import {accessiblePack} from './accessiblePacking';
import type {SpacePolicy} from './spacePolicy';

/** 작업 공간을 예약한 채 상차할 수 있는 좌표·순서를 함께 탐색한다. */
export function workspacePack(boxes: Box[], truck: Truck, workspace: Workspace, rng: Random, fixed: Record<number,Vec>, policy?:SpacePolicy) {
  if(policy)return accessiblePack(boxes,truck,rng,fixed,workspace,policy);
  const [left,right]=aisleBounds(truck,workspace);
  const placed:Placed[]=boxes.filter(box=>fixed[box.id]).map(box=>({box,pos:fixed[box.id]}));
  const used=[0,0];
  const sideOf=(box:Box,pos:Vec)=>pos[0]+box.size[0]<=left?0:pos[0]>=right?1:-1;
  for(const p of placed){const side=sideOf(p.box,p.pos);if(side>=0)used[side]++;}
  const positions=new Map(placed.map(({box,pos})=>[box.id,pos]));
  const order=placed.map(p=>p.box.id);
  const pending=rng.shuffle(boxes.filter(box=>!positions.has(box.id)));
  const preference=rng.next();
  const straightCandidates=preference<.65;
  if(preference<.55)pending.sort((a,b)=>b.priority-a.priority||b.weight-a.weight);
  else if(preference<.85)pending.sort((a,b)=>b.size[0]-a.size[0]);
  const place=(box:Box,pos:Vec)=>{
    placed.push({box,pos});positions.set(box.id,pos);order.push(box.id);
    const side=sideOf(box,pos);if(side>=0)used[side]++;
  };
  // 좁은 구획 조각만 남는 경우를 줄이기 위해 좌우 벽을 따라 한 줄씩 채우는 후보도 생성한다.
  if(!placed.length&&rng.next()<.6){
    const depth=[truck.depth,truck.depth];
    for(const box of pending){
      const [w,d]=box.size;
      const lanes=used[0]<=used[1]?[0,1]:[1,0];
      for(const lane of lanes){
        if(w>(lane===0?left:truck.width-right)||depth[lane]<d)continue;
        const pos:Vec=[lane===0?0:truck.width-w,depth[lane]-d,0];
        if(!fits(box,pos,placed,truck)||!workerRoute({box,pos},placed,truck,workspace))continue;
        place(box,pos);depth[lane]-=d;break;
      }
    }
  }
  let regions=freeRegions(placed,truck);
  for(const central of [false,true])for(const box of pending){
    if(positions.has(box.id))continue;
    const [w,d,h]=box.size;
    const bounds=central?[[0,truck.width]]:[[0,left],[right,truck.width]];
    if(!central&&rng.next()<.5)bounds.reverse();
    let best:Vec|undefined;
    let score=-Infinity;
    for(const region of regions){
      if(region.d<d||region.h<h)continue;
      for(const [min,max] of bounds){
        const start=Math.max(min,region.x),end=Math.min(max,region.x+region.w);
        if(end-start<w)continue;
        const depths=central&&preference>.65?[region.y+region.d-d,region.y]:[region.y+region.d-d];
        for(const x of new Set([start,end-w,Math.max(start,Math.min(end-w,left)),Math.max(start,Math.min(end-w,right-w))]))for(const y of depths){
          const pos:Vec=[x,y,region.z];
          if(inAisle(box,pos,truck,workspace)!==central)continue;
          const wall=Math.min(x,truck.width-x-w);
          const depthScore=central&&preference>.85?-y:y+d;
          const side=sideOf(box,pos);
          const nextScore=depthScore*1_000-pos[2]-wall-(side<0?0:used[side]*truck.depth*1_000);
          const item={box,pos};
          if(nextScore<=score||!fits(box,pos,placed,truck)||straightCandidates&&blockers(item,placed).length||!validGaps([...placed,item],truck,workspace)||!workerRoute(item,placed,truck,workspace))continue;
          best=pos;score=nextScore;
        }
      }
    }
    if(!best)continue;
    place(box,best);regions=occupy(regions,{box,pos:best});
  }
  return {coords:boxes.map(box=>positions.get(box.id)??[-1,-1,-1] as Vec),loadOrder:order,repaired:false};
}
