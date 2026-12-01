import type {Box, Truck, Vec} from './model';
import {interval, type Placed} from './packing';

export interface Workspace {
  workerWidth:number; workerDepth:number; workerHeight:number; clearance:number;
  doorWidth:number; doorHeight:number; aisleWidth:number; maxGap:number;
  storageX:number; storageY:number; storageWidth:number; storageDepth:number;
}

export const DEFAULT_WORKSPACE: Workspace = {
  workerWidth:50, workerDepth:35, workerHeight:170, clearance:5,
  doorWidth:220, doorHeight:220, aisleWidth:80, maxGap:10,
  storageX:0, storageY:-350, storageWidth:220, storageDepth:200,
};

export function validateWorkspace(workspace: Workspace, truck: Truck) {
  if(Object.values(workspace).some(value=>!Number.isInteger(value)))throw Error('작업 공간 치수와 위치는 정수 cm로 입력하세요.');
  const {workerWidth,workerDepth,workerHeight,clearance,doorWidth,doorHeight,aisleWidth,maxGap,storageWidth,storageDepth,storageY}=workspace;
  const width=workerWidth+2*clearance,height=workerHeight+clearance;
  if(workerWidth<=0||workerDepth<=0||workerHeight<=0||clearance<0||maxGap<0)throw Error('작업자 치수는 양수, 작업 여유와 허용 간격은 0 이상이어야 합니다.');
  if(width>aisleWidth||aisleWidth>=truck.width||width>doorWidth||doorWidth>truck.width||height>doorHeight||doorHeight>truck.height)throw Error('작업자와 여유를 수용하도록 출입구·통로·짐칸 치수를 조정하세요.');
  // 출입구 바로 앞에는 작업자가 상자를 들고 선회할 공간을 남긴다.
  if(storageWidth<=0||storageDepth<=0||storageY+storageDepth>-(workerDepth+2*clearance))throw Error('임시 보관 구역은 양수 치수이며 출입구 앞 작업 여유 바깥에 있어야 합니다.');
}

export function aisleBounds(truck: Truck, workspace: Workspace): [number,number] {
  const left=Math.floor((truck.width-workspace.aisleWidth)/2);
  return [left,left+workspace.aisleWidth];
}

export function inAisle(box: Box, pos: Vec, truck: Truck, workspace: Workspace): boolean {
  const [left,right]=aisleBounds(truck,workspace);
  return interval(pos[0],box.size[0],left,right-left);
}

/** 입구에서 상차 위치까지 회전 없는 직교 이동을 검사하고 작업자 기준점을 반환한다. */
export function workerRoute(target: Placed, obstacles: Placed[], truck: Truck, workspace: Workspace, blockedBy?:number[]): Vec[]|null {
  const {workerWidth,workerDepth,workerHeight,clearance,doorWidth,doorHeight}=workspace;
  const dims:Vec=[workerWidth+2*clearance,workerDepth+2*clearance,workerHeight+clearance];
  const {pos,box}=target;
  if(pos[2]+box.size[2]/2>workerHeight)return null;
  const left=Math.max(0,Math.min(truck.width-dims[0],pos[0]+(box.size[0]-dims[0])/2));
  const doorLeft=(truck.width-doorWidth)/2;
  const entryY=-Math.max(box.size[1],dims[1]);
  const clear=(from:Vec,to:Vec,offset:Vec,size:Vec,hits:Set<number>)=>{
    const min=from.map((v,i)=>Math.min(v,to[i])+offset[i]);
    const max=from.map((v,i)=>Math.max(v,to[i])+offset[i]+size[i]);
    if(max[1]<=0)return true;
    if(min[0]<0||max[0]>truck.width||min[2]<0||max[2]>truck.height||max[1]>truck.depth)return false;
    if(min[1]<=0&&(min[0]<doorLeft||max[0]>doorLeft+doorWidth||max[2]>doorHeight))return false;
    for(const {box:other,pos:p} of obstacles){
      if(other.id!==box.id&&p.every((v,i)=>interval(v,other.size[i],min[i],max[i]-min[i]))){
        if(!blockedBy)return false;
        hits.add(other.id);
      }
    }
    return true;
  };
  const sideY=(box.size[1]-dims[1])/2;
  const offsets:Vec[]=[[left-pos[0],-dims[1],-pos[2]],[box.size[0],sideY,-pos[2]],[-dims[0],sideY,-pos[2]]];
  let nearest:Set<number>|undefined;
  for(const offset of offsets){
    const spanLeft=Math.min(0,offset[0]),spanRight=Math.max(box.size[0],offset[0]+dims[0]);
    const center=Math.floor((truck.width-spanLeft-spanRight)/2);
    const routes:Vec[][]=[[[pos[0],entryY,pos[2]],pos],[[center,entryY,pos[2]],[center,pos[1],pos[2]],pos]];
    for(const route of routes){
      const hits=new Set<number>();
      if(!route.slice(1).every((point,i)=>clear(route[i],point,offset,dims,hits)&&clear(route[i],point,[0,0,0],box.size,hits)))continue;
      if(!hits.size)return route.map(point=>[point[0]+offset[0],point[1]+offset[1],0]);
      if(!nearest||hits.size<nearest.size)nearest=hits;
    }
  }
  if(nearest&&blockedBy)blockedBy.push(...nearest);
  return null;
}

/** 같은 높이에서 마주 보는 이웃의 틈과 각 측면 구역의 기준 벽 간격을 검사한다. */
export function validGaps(placed: Placed[], truck: Truck, workspace: Workspace): boolean {
  const [left,right]=aisleBounds(truck,workspace);
  if(placed.length&&!placed.some(p=>truck.depth-p.pos[1]-p.box.size[1]<=workspace.maxGap))return false;
  const sides=[placed.filter(p=>p.pos[0]+p.box.size[0]<=left),placed.filter(p=>p.pos[0]>=right)];
  for(const [i,side] of sides.entries()){
    if(side.length&&!side.some(p=>(i===0?p.pos[0]:truck.width-p.pos[0]-p.box.size[0])<=workspace.maxGap))return false;
  }
  return placed.every(a=>[0,1].every(axis=>{
    const across=1-axis,end=a.pos[axis]+a.box.size[axis];
    let nearest=Infinity;
    for(const b of placed){
      if(a.pos[2]!==b.pos[2]||b.pos[axis]<end||!interval(a.pos[across],a.box.size[across],b.pos[across],b.box.size[across]))continue;
      const reserved=axis===0?Math.max(0,Math.min(right,b.pos[0])-Math.max(left,end)):0;
      nearest=Math.min(nearest,b.pos[axis]-end-reserved);
    }
    return nearest===Infinity||nearest<=workspace.maxGap;
  }));
}

/** 분리된 외부 보관장의 바닥에 빈 직사각형을 찾는다. */
export function storagePosition(box: Box, occupied: Placed[], workspace: Workspace): Vec|null {
  const {storageX:x,storageY:y,storageWidth:width,storageDepth:depth}=workspace;
  const xs=[x,...occupied.map(p=>p.pos[0]+p.box.size[0])];
  const ys=[y,...occupied.map(p=>p.pos[1]+p.box.size[1])];
  for(const px of xs)for(const py of ys){
    if(px+box.size[0]>x+width||py+box.size[1]>y+depth)continue;
    if(occupied.every(p=>!interval(px,box.size[0],p.pos[0],p.box.size[0])||!interval(py,box.size[1],p.pos[1],p.box.size[1])))return [px,py,0];
  }
  return null;
}
