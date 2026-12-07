import {Random,type Box,type Truck,type Vec,type Individual} from '../domain/model';
import {inAisle,type Workspace} from '../domain/workspace';
import {workspacePack} from '../domain/workspacePacking';
import {simulateLoading} from './loading';
import {simulateSteps} from './unload';

interface Placement {coords:Vec[];loadOrder:number[]}

/** 묶음을 차례로 추가하며 전량 상차·하차가 가능한 부분을 찾는다. */
export function* prepareWorkspaceSupply(existing:Box[], incoming:Box[], best:Individual, truck:Truck, workspace:Workspace, fixed:Record<number,Vec>, seed:number):Generator<void,{accepted:Box[];placement:Placement},void> {
  const rng=new Random(seed),accepted:Box[]=[];
  let placement:Placement={coords:best.evaluation.finalCoords,loadOrder:best.loadOrder};
  for(const box of incoming){
    const boxes=[...existing,...accepted,box];
    const occupied=Object.fromEntries(boxes.slice(0,-1).map((item,i)=>[item.id,placement.coords[i]]));
    for(let attempt=0;attempt<5;attempt++){
      yield;
      const packed=workspacePack(boxes,truck,workspace,rng,attempt<3?occupied:fixed);
      if(packed.coords.some(pos=>pos[0]<0))continue;
      const order=attempt<3?[...placement.loadOrder,box.id]:packed.loadOrder;
      const central=new Set(boxes.filter((item,i)=>inAisle(item,packed.coords[i],truck,workspace)).map(item=>item.id));
      const loadOrder=order.sort((a,b)=>Number(central.has(a))-Number(central.has(b)));
      const loading=simulateLoading(boxes,packed.coords,truck,loadOrder,fixed,false,workspace);
      if(!loading.valid||loading.loaded!==boxes.length)continue;
      const unloading=yield* simulateSteps(boxes,loading.finalCoords,truck,false,true,workspace);
      if(!unloading.valid||unloading.delivered!==boxes.length)continue;
      accepted.push(box);placement={coords:loading.finalCoords,loadOrder};break;
    }
  }
  return {accepted,placement};
}
