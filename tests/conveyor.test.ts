import {test} from 'node:test';
import assert from 'node:assert/strict';
import {conveyorConfig,conveyorPlan,conveyorObstacles,conveyorLoadingOrder,eventDuration} from '../src/domain/conveyor';
import {simulateLogisticsLoading} from '../src/simulation/logisticsLoading';
import {replayLogistics} from '../src/domain/logistics';
import {DEFAULT_TRUCK,type Box,type Vec} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {collides} from '../src/domain/packing';
import {simulationError} from '../src/domain/errors';
import {parameterExperiments} from '../src/ga/parameterExperiments';
import {DEFAULT_SETTINGS,DEFAULT_WEIGHTS,gradeOf} from '../src/domain/model';
import {createSpacePolicy} from '../src/domain/spacePolicy';
const boxes:Box[]=[{id:1,size:[70,20,30],weight:2,priority:2,grade:1},{id:2,size:[60,20,20],weight:2,priority:1,grade:1}];
const coords:Vec[]=[[0,0,0],[0,20,0]],truck={...DEFAULT_TRUCK,width:80,depth:40};
const workspace={...DEFAULT_WORKSPACE,doorWidth:80,aisleWidth:60,storageWidth:70,storageDepth:20};
test('동일 seed 공통 순열이며 개체별 출고 순서로 바꿀 수 없다',()=>{
 assert.deepEqual(conveyorConfig(boxes,731),conveyorConfig(boxes,731));
 const config={seed:731,order:[1,2]};const plan=conveyorPlan([2,1],config);
 assert.deepEqual(plan.pickupOrder,[1,2]);assert.deepEqual(plan.bufferIds,[1]);
});
test('받침 미도착은 보관하고 지지가 있으면 즉시 적재하며 선택 보관도 다른 상차 뒤 회수한다',()=>{
 const config={seed:1,order:[1,2]};
 assert.deepEqual(conveyorLoadingOrder(boxes,coords,config),[1,2]);
 assert.deepEqual(conveyorLoadingOrder(boxes,coords,config,{},[1]),[2,1]);
 const stack:Vec[]=[[0,0,20],[0,0,0]];
 assert.deepEqual(conveyorLoadingOrder(boxes.map(b=>({...b,size:[20,20,20]})),stack,config),[2,1]);
});
test('생성·벨트 선두·유한 보관·회수를 실제 경로와 단일 원장으로 실행한다',()=>{
 const plan=conveyorPlan([2,1],{seed:1,order:[1,2]});
 const r=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,workspace,undefined,plan);
 assert.equal(r.valid,true,r.reason);assert.equal(r.logistics!.buffered,1);
 assert.deepEqual(r.events.filter(e=>e.fromZone==='conveyor').map(e=>e.boxId),[1,2]);
 assert.deepEqual(r.events.filter(e=>e.kind==='convey').map(e=>e.boxId),[1,2]);
 const supply=r.logistics!.supply;
 assert.ok([...replayLogistics(boxes,supply,r.events,{},0).values()].every(s=>s.zone==='pending'&&s.pos===null));
 for(let i=0;i<=r.events.length;i++){
  const state=replayLogistics(boxes,supply,r.events,{},i),placed=boxes.flatMap(box=>state.get(box.id)?.pos?[{box,pos:state.get(box.id)!.pos!}]:[]);
  if(placed.length===2)assert.equal(collides(placed[0],placed[1]),false);
  for(const p of placed)for(const o of conveyorObstacles(supply))assert.equal(collides(p,o),false);
 }
 assert.ok([...replayLogistics(boxes,supply,r.events).values()].every(s=>s.zone==='truck'));
 for(const e of r.events.filter(e=>e.fromZone==='conveyor')){assert.deepEqual(e.boxPath![0],e.from);assert.deepEqual(e.boxPath!.at(-1),e.to);assert.equal(e.boxPath![1][2],100);assert.ok(e.boxPath![2][0]>=truck.width);}
 assert.ok(r.events.filter(e=>e.kind==='spawn').every(e=>e.to![1]<supply.conveyor!.origin[1]));
 assert.ok(eventDuration(r.events.find(e=>e.kind==='convey'))>3000);
});
test('후속 상자의 선취와 무제한 보관을 거부한다',()=>{
 const bad={version:1 as const,pickupOrder:[2,1],bufferIds:[],conveyor:{seed:1,order:[1,2]}};
 const r=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,workspace,undefined,bad);assert.equal(r.valid,false);
 const full=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,{...workspace,storageWidth:69},undefined,conveyorPlan([2,1],{seed:1,order:[1,2]}));assert.equal(full.valid,false);assert.match(full.reason,/보관/);
});
test('오류는 입력·탐색·Worker 원인을 구별하는 코드와 상세를 포함한다',()=>{
 assert.equal(simulationError(new Error('입력 실패'),'input').code,'SIM_INPUT_INVALID');
 assert.equal(simulationError(new Error('유효 집단 탐색 한도')).code,'SIM_SEARCH_EXHAUSTED');
 assert.ok(simulationError(new Error('중단'),'worker').details?.includes('중단'));
});
test('비교 실험도 동일한 컨베이어 순서와 후보 평가 예산을 사용한다',async()=>{
 const input=boxes.map(b=>{const size:Vec=[b.size[0],20,60];return {...b,size,grade:gradeOf(size,b.weight)};}),config={seed:1,order:[1,2]};
 const rows=await parameterExperiments(input,truck,DEFAULT_WEIGHTS,createSpacePolicy(input,truck,10),workspace,()=>false,()=>{},{conveyor:config,budget:12,seeds:[11],conditions:[{...DEFAULT_SETTINGS,population:2,generations:2}]});
 assert.equal(rows.length,1);assert.deepEqual(rows[0].conveyor,config);assert.equal(rows[0].gaLoaded,2);assert.equal(rows[0].budget,rows[0].randomEvaluations);
});
test('비교 실험의 집단 1은 평가 예산 정체를 무한 반복하지 않고 종료한다',async()=>{
 const input=boxes.map(b=>{const size:Vec=[b.size[0],20,60];return {...b,size,grade:gradeOf(size,b.weight)};});
 const rows=await parameterExperiments(input,truck,DEFAULT_WEIGHTS,createSpacePolicy(input,truck,10),workspace,()=>false,()=>{},{conveyor:{seed:1,order:[1,2]},budget:12,seeds:[11],conditions:[{...DEFAULT_SETTINGS,population:1,generations:2}],random:false});
 assert.equal(rows[0].status,'stalled');assert.ok(rows[0].budget<12);assert.match(rows[0].reason!,/평가 횟수/);
});
