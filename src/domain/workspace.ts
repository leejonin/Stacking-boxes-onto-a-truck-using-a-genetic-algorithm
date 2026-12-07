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
export function workerRoute(target: Placed, obstacles: Placed[], truck: Truck, workspace: Workspace, blockedBy?:number[],blockerCost?:(ids:number[])=>number): Vec[]|null {
  const {workerWidth,workerDepth,workerHeight,clearance,doorWidth,doorHeight}=workspace;
  const dims:Vec=[workerWidth+2*clearance,workerDepth+2*clearance,workerHeight+clearance];
  const {pos,box}=target;
  if(pos[2]+box.size[2]/2>workerHeight)return null;
  const left=Math.max(0,Math.min(truck.width-dims[0],pos[0]+(box.size[0]-dims[0])/2));
  const doorLeft=(truck.width-doorWidth)/2;
  const entryY=-Math.max(box.size[1],dims[1]);
  const clear=(from:Vec,to:Vec,offset:Vec,size:Vec,hits:Set<number>)=>{
    const x=Math.min(from[0],to[0])+offset[0],y=Math.min(from[1],to[1])+offset[1],z=Math.min(from[2],to[2])+offset[2];
    const xx=Math.max(from[0],to[0])+offset[0]+size[0],yy=Math.max(from[1],to[1])+offset[1]+size[1],zz=Math.max(from[2],to[2])+offset[2]+size[2];
    if(yy<=0)return true;
    if(x<0||xx>truck.width||z<0||zz>truck.height||yy>truck.depth)return false;
    if(y<=0&&(x<doorLeft||xx>doorLeft+doorWidth||zz>doorHeight))return false;
    for(const {box:other,pos:p} of obstacles){
      if(other.id!==box.id&&p[0]<xx&&p[0]+other.size[0]>x&&p[1]<yy&&p[1]+other.size[1]>y&&p[2]<zz&&p[2]+other.size[2]>z){
        if(!blockedBy)return false;
        hits.add(other.id);
      }
    }
    return true;
  };
  const sideY=(box.size[1]-dims[1])/2;
  const offsets:Vec[]=[[left-pos[0],-dims[1],-pos[2]],[box.size[0],sideY,-pos[2]],[-dims[0],sideY,-pos[2]]];
  let nearest:Set<number>|undefined,nearestCost=Infinity;
  for(const offset of offsets){
    const spanLeft=Math.min(0,offset[0]),spanRight=Math.max(box.size[0],offset[0]+dims[0]);
    const center=Math.floor((truck.width-spanLeft-spanRight)/2);
    const routes:Vec[][]=[[[pos[0],entryY,pos[2]],pos],[[center,entryY,pos[2]],[center,pos[1],pos[2]],pos]];
    for(const route of routes){
      const hits=new Set<number>();
      if(!route.slice(1).every((point,i)=>clear(route[i],point,offset,dims,hits)&&clear(route[i],point,[0,0,0],box.size,hits)))continue;
      if(!hits.size)return route.map(point=>[point[0]+offset[0],point[1]+offset[1],0]);
      const cost=blockerCost?blockerCost([...hits]):hits.size;
      if(cost<nearestCost){nearest=hits;nearestCost=cost;}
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
  const central=placed.filter(p=>inAisle(p.box,p.pos,truck,workspace));
  return placed.every(a=>[0,1].every(axis=>{
    const across=1-axis,end=a.pos[axis]+a.box.size[axis];
    let nearest=Infinity;
    for(const b of placed){
      if(a.pos[2]!==b.pos[2]||b.pos[axis]<end||!interval(a.pos[across],a.box.size[across],b.pos[across],b.box.size[across]))continue;
      // 중앙 통로로 분리된 두 측면의 상자는 같은 가로 줄의 이웃이 아니다.
      // 이 두 상자와 같은 높이·깊이 구간에서 실제 비어 있는 중앙 폭만 작업 구역으로 본다.
      const rowFront=Math.max(a.pos[1],b.pos[1]),rowBack=Math.min(a.pos[1]+a.box.size[1],b.pos[1]+b.box.size[1]);
      const reservedWidth=axis===0?Math.max(0,Math.min(right,b.pos[0])-Math.max(left,end)):0;
      const openAisle=reservedWidth>0&&!central.some(p=>p.pos[2]===a.pos[2]&&interval(p.pos[1],p.box.size[1],rowFront,rowBack-rowFront)&&interval(p.pos[0],p.box.size[0],Math.max(left,end),reservedWidth));
      if(openAisle&&axis===0&&end<=left&&b.pos[0]>=right)continue;
      const reserved=openAisle&&axis===0?Math.max(0,Math.min(right,b.pos[0])-Math.max(left,end)):0;
      nearest=Math.min(nearest,b.pos[axis]-end-reserved);
      if(nearest<=workspace.maxGap)return true;
    }
    return nearest===Infinity||nearest<=workspace.maxGap;
  }));
}

/** 분리된 외부 보관장의 바닥에 빈 직사각형을 찾는다. */
export function storagePosition(box: Box, occupied: Placed[], workspace: Workspace,admit?:(pos:Vec)=>boolean): Vec|null {
  const {storageX:x,storageY:y,storageWidth:width,storageDepth:depth}=workspace;
  const xs=[x,...occupied.map(p=>p.pos[0]+p.box.size[0])];
  const ys=[y,...occupied.map(p=>p.pos[1]+p.box.size[1])];
  // 붙여 놓은 자리까지 운반할 수 없으면 빈 바닥이 남아 있어도 실패할 수 있다.
  // 작업자 여유를 둔 면 좌표와 반대쪽 벽 정렬도 실제 경로 검사에 제공한다.
  if(admit){
    const wx=workspace.workerWidth+2*workspace.clearance,wy=workspace.workerDepth+2*workspace.clearance;
    xs.push(x+width-box.size[0]);ys.push(y+depth-box.size[1]);
    for(const p of occupied){
      xs.push(p.pos[0]-box.size[0],p.pos[0]+p.box.size[0]+wx,p.pos[0]-box.size[0]-wx);
      ys.push(p.pos[1]-box.size[1],p.pos[1]+p.box.size[1]+wy,p.pos[1]-box.size[1]-wy);
    }
  }
  for(const py of ys)for(const px of xs){
    if(px<x||py<y||px+box.size[0]>x+width||py+box.size[1]>y+depth)continue;
    if(occupied.every(p=>!interval(px,box.size[0],p.pos[0],p.box.size[0])||!interval(py,box.size[1],p.pos[1],p.box.size[1]))&&(!admit||admit([px,py,0])))return [px,py,0];
  }
  return null;
}

/** 반출 순서의 연속 구간을 앞면이 같은 줄로 묶는다. 마지막 줄부터 회수할 수 있다. */
export function storageRows(boxes:Box[],workspace:Workspace):Map<number,Vec>|null {
 const n=boxes.length,cost=new Array<number>(n+1).fill(Infinity),previous=new Int32Array(n+1).fill(-1);cost[0]=0;
 for(let end=1;end<=n;end++){let width=0,depth=0;for(let start=end-1;start>=0;start--){width+=boxes[start].size[0];depth=Math.max(depth,boxes[start].size[1]);if(width>workspace.storageWidth)break;if(cost[start]+depth<cost[end]){cost[end]=cost[start]+depth;previous[end]=start;}}}
 if(cost[n]>workspace.storageDepth)return null;
 const rows:number[][]=[];for(let end=n;end>0;){const start=previous[end];rows.push([start,end]);end=start;}rows.reverse();
 const positions=new Map<number,Vec>();let y=workspace.storageY;
 for(const [start,end] of rows){const depth=Math.max(...boxes.slice(start,end).map(b=>b.size[1]));let x=workspace.storageX;for(let i=start;i<end;i++){positions.set(boxes[i].id,[x,y+depth-boxes[i].size[1],0]);x+=boxes[i].size[0];}y+=depth;}
 return positions;
}
