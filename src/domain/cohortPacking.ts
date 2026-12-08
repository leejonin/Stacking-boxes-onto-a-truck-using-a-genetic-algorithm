import {Random,type Box,type Truck,type Vec} from './model';
import {validateLayout} from './packing';
import {priorityOrder} from './priority';
import {supportSurfacePack} from './supportPacking';
import {repairGapSteps} from './gapRepair';
import {validGaps,type Workspace} from './workspace';
import {depthViolation,type SpacePolicy} from './spacePolicy';

/** 같은 하드 제약 아래 배송 순서가 가까운 상자의 받침 열을 안쪽부터 배치한다.
 * 입력 치수와 seed로 매번 생성하며 실제 전량 상하차는 Engine이 별도로 검증한다. */
export function* cohortPackSteps(boxes:Box[],truck:Truck,rng:Random,workspace:Workspace,policy:SpacePolicy,maxTrials=64,rankOrder?:number[]):Generator<void,{coords:Vec[];loadOrder:number[];repaired:boolean}|null,void>{
 const rank=new Map((rankOrder??priorityOrder(boxes).map(b=>b.id)).map((id,i)=>[id,i]));
 for(let trial=0;trial<maxTrials;trial++){
  yield;
  const heightLimit=Math.min(truck.height,[workspace.workerHeight-10,workspace.workerHeight+10,workspace.workerHeight+30,truck.height][Math.floor(trial/5)%4]);
 const group=Math.min(boxes.length,[20,25,34,50][trial%4]);const sorted=boxes.map(b=>({b,key:b.size[0]*b.size[1]*(.8+rng.next()*.4)})).sort((a,b)=>b.key-a.key).map(p=>p.b),chains:Box[][]=[];
 for(const box of sorted){yield;const choices=chains.filter(c=>{const top=c.at(-1)!,h=c.reduce((s,b)=>s+b.size[2],0);return Math.floor(rank.get(box.id)!/group)===Math.floor(rank.get(top.id)!/group)&&box.size[0]<=top.size[0]&&box.size[1]<=top.size[1]&&h+box.size[2]<=heightLimit&&h+box.size[2]/2<=workspace.workerHeight&&rank.get(box.id)!<rank.get(top.id)!;});choices.sort((a,b)=>(a.at(-1)!.size[0]*a.at(-1)!.size[1]-b.at(-1)!.size[0]*b.at(-1)!.size[1]));if(choices.length)choices[0].push(box);else chains.push([box]);}
 const positions=new Map<number,Vec>(),order:number[]=[];let back=truck.depth,okay=true;
 const grouped=new Map<number,Box[][]>();for(const c of chains){const k=Math.floor(rank.get(c[0].id)!/group),list=grouped.get(k)??[];list.push(c);grouped.set(k,list);}
 for(const [,list] of [...grouped].sort((a,b)=>b[0]-a[0])){
 yield;
  const roots=list.map(c=>({...c[0],size:[c[0].size[0],c[0].size[1],1] as Vec}));let chosen:ReturnType<typeof supportSurfacePack>|null=null,used=Infinity;
  const start=Math.max(...roots.map(b=>b.size[1]),Math.ceil(roots.reduce((s,b)=>s+b.size[0]*b.size[1],0)/truck.width));
  for(let depth=start;depth<=Math.min(back,Math.max(200,Math.ceil(truck.depth/2)))&&!chosen;depth+=3)for(const mode of [0,4,8,9,10,11]){yield;const floor=supportSurfacePack(roots,{...truck,depth,height:1},rng,mode);if(floor.coords.some(p=>p[0]<0))continue;const min=Math.min(...floor.coords.map(p=>p[1]));chosen=floor;used=depth-min;floor.coords.forEach(p=>p[1]-=min);break;}
  if(!chosen){okay=false;break;}back-=used;
  const byRoot=new Map(list.map((c,i)=>[c[0].id,{c,p:chosen!.coords[i]}]));
  for(const id of chosen.loadOrder){const {c,p}=byRoot.get(id)!;let z=0;for(const b of c){positions.set(b.id,[p[0]+(trial%2?c[0].size[0]-b.size[0]:0),p[1]+back,z]);order.push(b.id);z+=b.size[2];}}
 }
 if(!okay)continue;
 let coords=boxes.map(b=>positions.get(b.id)!);if(validateLayout(boxes,coords,truck))continue;
 if(!validGaps(boxes.map((box,i)=>({box,pos:coords[i]})),truck,workspace)){const repaired=yield* repairGapSteps(boxes,coords,truck,workspace);if(!repaired)continue;coords=repaired;}
 if(depthViolation(boxes,coords,policy))continue;
 return {coords,loadOrder:order,repaired:true};
 }
 return null;
}
