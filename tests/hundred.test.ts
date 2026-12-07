import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Engine,finishGeneration} from '../src/ga/engine';
import {generateBoxes,DEFAULT_TRUCK as truck,DEFAULT_SETTINGS,DEFAULT_WEIGHTS,type Box,type Vec} from '../src/domain/model';
import {DEFAULT_WORKSPACE as workspace,storageRows,validGaps} from '../src/domain/workspace';
import {createSpacePolicy} from '../src/domain/spacePolicy';
import {outsideRoute,replayLogistics} from '../src/domain/logistics';
import {repairGapSteps} from '../src/domain/gapRepair';
import {simulateLogisticsLoading} from '../src/simulation/logisticsLoading';
import {simulate} from '../src/simulation/unload';
import {validateLayout,interval} from '../src/domain/packing';

function drain<T>(it:Generator<void,T,void>):T {let r=it.next();while(!r.done)r=it.next();return r.value;}
const box=(id:number,size:Vec):Box=>({id,size,weight:1,priority:id,grade:0});

test('100개 seed731은 저장 답안 없이 첫 집단과 다음 두 세대를 전량 상하차로 생성한다',()=>{
 const boxes=generateBoxes(100,731),policy=createSpacePolicy(boxes,truck),engine=new Engine(boxes,truck,{...DEFAULT_SETTINGS,population:4,generations:3},DEFAULT_WEIGHTS,{},true,workspace,policy);
 engine.requireFullAllocation=true;engine.priorityUnloading=true;
 const generations=Array.from({length:3},()=>finishGeneration(engine));
 for(const [i,g] of generations.entries()){
  assert.equal(g.number,i+1);assert.equal(g.individuals.length,4);
  for(const p of g.individuals){assert.equal(p.evaluation.loaded,100);assert.equal(p.unloading?.delivered,100);assert.equal(p.unloading?.valid,true);assert.equal(p.evaluation.logistics?.supplyRemaining,0);assert.equal(p.evaluation.logistics?.storageRemaining,0);assert.equal(validateLayout(boxes,p.coords,truck),null);assert.equal(validGaps(boxes.map((box,i)=>({box,pos:p.coords[i]})),truck,workspace),true);}
 }
 assert.ok(generations[1].individuals.some(p=>p.parents.length>0&&p.operation!=='엘리트'));
 assert.ok(generations[2].best>=generations[0].best);
 const p=generations[0].individuals[0],load=simulateLogisticsLoading(boxes,p.coords,truck,p.loadOrder,{},true,workspace,policy,p.workPlan!),unload=simulate(boxes,p.coords,truck,true,true,workspace);
 assert.equal(load.valid,true);assert.equal(unload.valid,true);
 const all=[...load.events,...unload.events];const ledger=replayLogistics(boxes,load.logistics!.supply,all);
 assert.equal([...ledger.values()].filter(p=>p.zone==='delivered').length,100);
 for(let step=1;step<=all.length;step++){
  const state=replayLogistics(boxes,load.logistics!.supply,all,{},step),inside=boxes.filter(b=>state.get(b.id)!.zone==='truck'),held=boxes.filter(b=>state.get(b.id)!.zone==='storage');
  assert.equal(validateLayout(inside,inside.map(b=>state.get(b.id)!.pos!),truck),null,`동작 ${step}`);
  for(const b of held){const pos=state.get(b.id)!.pos!;assert.ok(pos[0]>=workspace.storageX&&pos[0]+b.size[0]<=workspace.storageX+workspace.storageWidth&&pos[1]>=workspace.storageY&&pos[1]+b.size[1]<=workspace.storageY+workspace.storageDepth&&pos[2]===0);for(const c of held)if(c.id>b.id){const q=state.get(c.id)!.pos!;assert.equal(interval(pos[0],b.size[0],q[0],c.size[0])&&interval(pos[1],b.size[1],q[1],c.size[1]),false);}}
 }
});

test('외부 운반의 작업자와 상자 사이 빈 모서리는 충돌로 처리하지 않는다',()=>{
 const moving=box(1,[13,16,74]),other={box:box(2,[64,12,43]),pos:[0,-329,0] as Vec};
 assert.ok(outsideRoute(moving,[64,-100,0],[64,-333,0],[other],truck,workspace,[-23.5,16,0]));
 assert.equal(outsideRoute(moving,[64,-100,0],[64,-333,0],[{...other,pos:[64,-333,0]}],truck,workspace,[-23.5,16,0]),null);
});

test('반출 순서의 줄 배정은 경계와 겹침을 지키며 역순 회수에 필요한 앞면을 맞춘다',()=>{
 const boxes=[box(1,[76,14,20]),box(2,[94,15,20]),box(3,[23,12,20]),box(4,[64,12,20]),box(5,[13,16,20])];const slots=storageRows(boxes,workspace)!;
 assert.equal(slots.size,5);
 const occupied:{box:Box,pos:Vec}[]=[];
 for(const b of boxes){const pos=slots.get(b.id)!;assert.ok(outsideRoute(b,[280,-100,0],pos,occupied,truck,workspace,[(b.size[0]-60)/2,b.size[1],0]));occupied.push({box:b,pos});}
 for(const b of [...boxes].reverse()){const pos=slots.get(b.id)!;assert.ok(outsideRoute(b,pos,[280,-100,0],occupied,truck,workspace,[(b.size[0]-60)/2,b.size[1],0]));occupied.splice(occupied.findIndex(p=>p.box.id===b.id),1);}
 assert.equal(storageRows([box(1,[221,10,10])],workspace),null);
 assert.equal(storageRows([box(1,[100,201,10])],workspace),null);
});

test('간격 복구는 받침과 의존 상자를 함께 이동하고 고정 좌표를 보존한다',()=>{
 const boxes=[box(1,[20,40,20]),box(2,[20,40,20]),box(3,[20,20,10])],coords:Vec[]=[[0,480,0],[0,400,0],[0,400,20]],original=structuredClone(coords);
 const fixed={1:coords[0]},repaired=drain(repairGapSteps(boxes,coords,truck,workspace,fixed));assert.ok(repaired);assert.deepEqual(repaired[0],coords[0]);assert.equal(repaired[1][1]-coords[1][1],repaired[2][1]-coords[2][1]);assert.deepEqual(coords,original);
 assert.equal(drain(repairGapSteps(boxes,coords,truck,workspace,{1:coords[0],2:coords[1],3:coords[2]})),null);
});

