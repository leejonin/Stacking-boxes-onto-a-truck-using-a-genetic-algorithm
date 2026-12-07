import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSpacePolicy,depthViolation,occupiedDepth,impossibleDepth} from '../src/domain/spacePolicy';
import {accessiblePack,gapWitness} from '../src/domain/accessiblePacking';
import {formatScore} from '../src/domain/scoreFormat';
import {Random,DEFAULT_SETTINGS,DEFAULT_WEIGHTS,type Box,type Vec} from '../src/domain/model';
import {DEFAULT_WORKSPACE,workerRoute,storagePosition,validGaps} from '../src/domain/workspace';
import {validateLayout} from '../src/domain/packing';
import {simulateLoading} from '../src/simulation/loading';
import {simulate} from '../src/simulation/unload';
import {Arrival,forecastBlocker} from '../src/simulation/arrival';
import {priorityFitness} from '../src/simulation/objective';
import {partialRepair,repairScope,effectiveMutation} from '../src/ga/partialRepair';
import {Engine,finishGeneration} from '../src/ga/engine';
import {parameterCombinations,parameterExperiments} from '../src/ga/parameterExperiments';
const truck={width:60,depth:100,height:60};
const ws={...DEFAULT_WORKSPACE,workerWidth:10,workerDepth:10,workerHeight:50,clearance:0,doorWidth:60,doorHeight:60,aisleWidth:20,maxGap:10,storageWidth:60,storageDepth:60};
const box=(id:number,size:Vec=[20,20,20],priority=1):Box=>({id,size,priority,weight:2,grade:0});
const boxes=[box(1),box(2)],coords:Vec[]=[[0,80,0],[40,80,0]];
test('TC-01 전체 할당 부피를 합산하고 허용계수 입력을 검증한다',()=>{
 const p=createSpacePolicy(boxes,truck,9);assert.equal(p.totalVolume,16000);assert.equal(p.maxDepth,40);
 for(const f of [0,10.1,NaN,Infinity])assert.throws(()=>createSpacePolicy(boxes,truck,f));
 assert.throws(()=>createSpacePolicy([boxes[0],boxes[0]],truck,3));
});
test('TC-02 점유 깊이의 경계 아래/동일/초과를 구분한다',()=>{
 const p=createSpacePolicy(boxes,truck,9);
 for(const y of [61,60,59])assert.equal(!!depthViolation(boxes,[[0,80,0],[40,y,0]],p),y<60);
 assert.equal(occupiedDepth(boxes,[[-1,-1,-1],[-1,-1,-1]]),0);
});
test('TC-03 형상 때문에 불가능한 계수는 즉시 거부하고 자동 완화하지 않는다',()=>{
 const p=createSpacePolicy(boxes,truck,1),e=new Engine(boxes,truck,DEFAULT_SETTINGS,DEFAULT_WEIGHTS,{},false,ws,p);
 e.priorityUnloading=true;assert.ok(impossibleDepth(boxes,p));assert.throws(()=>finishGeneration(e),/최대 점유 깊이/);assert.equal(e.evaluations,0);assert.equal(p.factor,1);
});
test('TC-04 안쪽부터 적재하고 중앙 이후에도 접근 가능한 측면을 허용한다',()=>{
 const centralFirst:Vec[]=[[20,80,0],[0,80,0]],r=simulateLoading(boxes,centralFirst,truck,[1,2],{},true,ws,createSpacePolicy(boxes,truck,9));
 assert.ok(r.valid,r.reason);assert.equal(r.loaded,2);assert.ok(r.events.every(e=>e.workerPath?.length));
 const p=accessiblePack(boxes,truck,new Random(2),{},ws,createSpacePolicy(boxes,truck,9));assert.equal(Math.max(...p.coords.map(c=>c[1]+20)),100);
});
test('TC-05 운반 상자가 통과하지 못하는 입구 경로를 거부한다',()=>{
 assert.equal(workerRoute({box:box(1),pos:[0,80,0]},[],truck,{...ws,doorWidth:10}),null);
});
test('TC-06 일시적 깊이 간격은 알려진 채움 후보가 있을 때만 허용한다',()=>{
 const placed=[{box:box(1),pos:[0,80,0] as Vec},{box:box(2),pos:[0,40,0] as Vec}];
 const wide={...truck,width:100},work={...ws,doorWidth:100};
 assert.equal(validGaps(placed,wide,work),false);assert.equal(gapWitness(placed,[],wide,work),null);
 assert.equal(gapWitness(placed,[box(3)],wide,work),3);
});
test('TC-07 알려진 후순위 경로 방해를 예측하되 우선도만으로 보관하지 않는다',()=>{
 const later=box(2,[60,20,20],2),p=createSpacePolicy([box(1),later],truck,10);
 assert.equal(forecastBlocker(box(1),[0,80,0],[],[later],truck,ws,p),2);
 assert.equal(forecastBlocker(box(1),[0,80,0],[],[{...later,priority:1,weight:1}],truck,ws,p),null);
 const a=new Arrival([box(1)],1);a.receive();const r=a.process(truck,ws,10);assert.equal(r.loaded,1);assert.equal(a.stored.length,0);
});
test('TC-08 다른 유효 위치가 없으면 실제 면적 보관장으로 이동한다',()=>{
 const a=new Arrival([box(1)],1);a.receive();a.process(truck,ws,1);assert.equal(a.waiting.length,0);assert.equal(a.stored.length,1);assert.equal(a.events[0].kind,'store');assert.equal(a.loaded.length,0);
 const next=box(3,[20,30,20]),b=new Arrival([...boxes,next],1);b.cursor=3;b.loaded=boxes;b.fixed={1:[0,80,0],2:[0,40,0]};b.waiting=[next];
 b.process(truck,ws,10);assert.equal(b.stored.length,1);assert.equal(b.loaded.length,2);assert.ok(b.log.some(s=>s.includes('허용 간격')));
});
test('TC-09 다음 상태에서 보관 상자를 재적재하고 점유를 해제한다',()=>{
 const a=new Arrival(boxes,1);a.order=boxes;a.receive();a.stored=[{box:boxes[0],pos:storagePosition(boxes[0],[],ws)!}];a.waiting=[];a.receive();
 const r=a.process(truck,ws,10);assert.equal(r.loaded,2);assert.equal(a.stored.length,0);assert.equal(a.waiting.length,0);assert.ok(a.complete(truck,ws,10));
});
test('TC-10 보관 포화 시 대기에 보존하고 면적 경계·겹침을 검사한다',()=>{
 const a=new Arrival(boxes,1);a.receive();a.receive();const tiny={...ws,storageWidth:20,storageDepth:20};a.process(truck,tiny,1);
 assert.equal(a.stored.length,1);assert.equal(a.waiting.length,1);assert.equal(a.loaded.length,0);assert.equal(storagePosition(box(3),a.stored,tiny),null);
});
test('TC-11 같은 상태의 보관 검사를 반복하지 않는다',()=>{
 const a=new Arrival(boxes,1);a.receive();a.process(truck,ws,1);const n=a.events.length,rev=a.revision;
 const r=a.process(truck,ws,1);assert.equal(a.events.length,n);assert.equal(a.revision,rev);assert.match(r.reason,/상태 변화/);
});
test('TC-12 마지막 도착 이후 미적재·보관 또는 미도착이 남으면 완료를 거부한다',()=>{
 const a=new Arrival(boxes,1);a.receive();assert.equal(a.complete(truck,ws,10),false);a.receive();a.process(truck,ws,1);assert.equal(a.complete(truck,ws,1),false);
});
test('TC-13 교차 충돌 복구는 영향받지 않은 정상 좌표를 보존한다',()=>{
 const b=[...boxes,box(3)],c:Vec[]=[[0,80,0],[0,80,0],[40,80,0]],p=createSpacePolicy(b,truck,10),scope=repairScope(b,c,truck,{},p);
 assert.deepEqual([...scope].sort(),[1,2]);const result=partialRepair(b,c,truck,{},new Random(1),ws,p,scope)!;
 assert.deepEqual(result.coords[2],c[2]);assert.equal(validateLayout(b,result.coords,truck),null);
});
test('TC-14 복구와 상차 확정은 기존 고정 좌표 변경을 허용하지 않는다',()=>{
 const fixed={1:coords[0]},c:Vec[]=[coords[0],coords[0]],p=createSpacePolicy(boxes,truck,10);
 const result=partialRepair(boxes,c,truck,fixed,new Random(1),ws,p)!;assert.deepEqual(result.coords[0],fixed[1]);
 const a=new Arrival(boxes,1);a.order=boxes;a.receive();a.commit([boxes[0]],[coords[0]],truck,ws,[1]);a.receive();
 assert.throws(()=>a.commit(boxes,[[0,60,0],coords[1]],truck,ws,[1,2]),/고정|변경/);assert.deepEqual(a.fixed[1],coords[0]);
});
test('TC-15 적합도는 손계산 74점이며 공간/적재 보상을 더하지 않는다',()=>{
 const l={valid:true,coverage:1,compactness:.9},u={valid:true,moves:2,mass:6};assert.equal(priorityFitness(l,u,DEFAULT_WEIGHTS),74);
 assert.equal(priorityFitness({...l,coverage:.5},u,DEFAULT_WEIGHTS),-Infinity);assert.equal(priorityFitness(l,{...u,valid:false},DEFAULT_WEIGHTS),-Infinity);
});
test('TC-16 음수·큰 적합도의 표시와 원본, 미고정 변이율을 보존한다',()=>{
 const score=-1234567.89;assert.equal(formatScore(score),'-1.23M');assert.equal(formatScore(1234.56),'1.23k');assert.equal(score,-1234567.89);
 assert.equal(effectiveMutation(.05,20,2,'unfixed'),.5);assert.equal(effectiveMutation(.05,20,0,'unfixed'),0);assert.equal(effectiveMutation(.05,20,2),.05);
});
test('TC-17 같은 우선도의 중량/동점 ID순 배송을 유지한다',()=>{
 const b=[{...box(2),weight:1},{...box(1),weight:1},{...box(3),weight:2}],c:Vec[]=[[0,80,0],[40,80,0],[0,60,0]];
 const r=simulate(b,c,truck,true,true,ws);assert.ok(r.valid,r.reason);assert.deepEqual(r.events.filter(e=>e.kind==='deliver').map(e=>e.boxId),[1,2,3]);
});
test('TC-18 유효 집단과 전량 재생 및 동일 예산 36조합 정의를 검증한다',async()=>{
 const p=createSpacePolicy(boxes,truck,10),settings={...DEFAULT_SETTINGS,population:4,generations:2},e=new Engine(boxes,truck,settings,DEFAULT_WEIGHTS,{},false,ws,p);e.priorityUnloading=true;
 const g=finishGeneration(e);for(const individual of g.individuals){assert.equal(validateLayout(boxes,individual.coords,truck),null);assert.equal(depthViolation(boxes,individual.coords,p),null);assert.equal(individual.unloading?.delivered,2);assert.ok(simulateLoading(boxes,individual.coords,truck,individual.loadOrder,{},true,ws,p).valid);}
 assert.equal(parameterCombinations().length,36);assert.equal(new Set(parameterCombinations().map(s=>JSON.stringify(s))).size,36);
 const rows=await parameterExperiments(boxes,truck,DEFAULT_WEIGHTS,p,ws,()=>false,()=>{}, {budget:20,seeds:[11],conditions:[settings]});assert.equal(rows[0].budget,20);assert.equal(rows[0].randomEvaluations,20);
 const timeout=await parameterExperiments(boxes,truck,DEFAULT_WEIGHTS,p,ws,()=>false,()=>{}, {timeoutMs:-1,budget:20,seeds:[11],conditions:[settings],random:false});assert.equal(timeout[0].status,'timeout');assert.equal(timeout[0].gaLoaded,0);
});
