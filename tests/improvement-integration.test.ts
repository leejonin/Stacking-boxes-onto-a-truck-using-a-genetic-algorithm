import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Engine,finishGeneration} from '../src/ga/engine';
import {DEFAULT_SETTINGS,DEFAULT_TRUCK,DEFAULT_WEIGHTS,generateBoxes,type Generation} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {createSpacePolicy,depthViolation} from '../src/domain/spacePolicy';
import {simulateLoading} from '../src/simulation/loading';
import {simulate} from '../src/simulation/unload';
import {finalizeResult,graphics} from '../src/export/report';

test('20개 seed 2026에서 공간 제약을 켠 집단 50개와 모든 상하차 이벤트를 검증한다',()=>{
 const boxes=generateBoxes(20,2026),policy=createSpacePolicy(boxes,DEFAULT_TRUCK,10),settings={...DEFAULT_SETTINGS,generations:2};
 const engine=new Engine(boxes,DEFAULT_TRUCK,settings,DEFAULT_WEIGHTS,{},false,DEFAULT_WORKSPACE,policy);engine.priorityUnloading=true;
 engine.evaluationLimit=2000;const first=finishGeneration(engine),second=finishGeneration(engine);
 for(const g of [first,second])for(const p of g.individuals){
  assert.equal(depthViolation(boxes,p.coords,policy),null);assert.equal(p.unloading?.delivered,20);
  const load=simulateLoading(boxes,p.coords,DEFAULT_TRUCK,p.loadOrder,{},true,DEFAULT_WORKSPACE,policy);assert.ok(load.valid,load.reason);assert.equal(load.loaded,20);
  const unload=simulate(boxes,load.finalCoords,DEFAULT_TRUCK,true,true,DEFAULT_WORKSPACE);assert.ok(unload.valid,unload.reason);assert.equal(unload.delivered,20);
 }
 assert.ok(second.best>=first.best);console.log(JSON.stringify({newPolicy20:{first:first.best,second:second.best,evaluations:engine.evaluations}}));
 const snapshot=finalizeResult({schema:1,completedAt:'2026-12-02T15:00:00.000Z',objective:'priority-unload',history:[{...second,boxes,workspace:DEFAULT_WORKSPACE}],selected:second.individuals[0],truck:DEFAULT_TRUCK,settings,spacePolicy:policy,weights:{1:DEFAULT_WEIGHTS},inputSeed:2026,batchCount:20,automatic:true,completion:{complete:false,pendingIds:[21]},scene:{image:null,step:0,totalSteps:0,events:[],boxes,fixed:{},assetStatus:'시험',error:''}});
 const svg=graphics(snapshot,snapshot.history,'summary')[0].svg;
 assert.match(svg,/공간 하드 제약 v2/);assert.match(svg,/전체 작업 미완료/);assert.match(svg,/100 − 10/);assert.equal(snapshot.selected!.score,second.individuals[0].score);
});

test('새 공간 제약을 켠 400개 Worker도 일시정지·재개·정지한다',async()=>{
 const scope=globalThis as any;scope.self={onmessage:()=>{}};scope.postMessage=()=>{};await import('../src/workers/evolution');
 const boxes=generateBoxes(400,2026),run=1414;
 const states=await new Promise<string[]>((resolve,reject)=>{
  const found:string[]=[],send=(data:object)=>scope.self.onmessage({data:{run,...data}});
  const timer=setTimeout(()=>{send({type:'stop'});reject(Error('새 공간 Worker 제어 시간 초과'));},10000);
  scope.postMessage=(m:any)=>{if(m.run!==run)return;if(m.type==='error'){clearTimeout(timer);reject(Error(m.message));}if(m.type==='state'){found.push(m.state);if(m.state==='일시정지')setTimeout(()=>send({type:'resume'}),0);if(found.length===3&&m.state==='실행')setTimeout(()=>send({type:'stop'}),10);if(m.state==='정지'){clearTimeout(timer);resolve(found);}}};
  send({type:'start',boxes,allocation:boxes,truck:DEFAULT_TRUCK,settings:{...DEFAULT_SETTINGS,population:4,generations:2},weights:DEFAULT_WEIGHTS,workspace:DEFAULT_WORKSPACE,spacePolicy:createSpacePolicy(boxes,DEFAULT_TRUCK,10),fixed:{},arrival:false,priorityUnloading:true,requireFullAllocation:true});setTimeout(()=>send({type:'pause'}),10);
 });
 assert.deepEqual(states,['실행','일시정지','실행','정지']);
});

test('새 자동 공급의 불가능한 전체 묶음은 직전 완료 회차와 미완료 ID를 보존한다',async()=>{
 const scope=globalThis as any,run=1415,truck={width:50,depth:25,height:50};
 const workspace={...DEFAULT_WORKSPACE,workerWidth:10,workerDepth:10,workerHeight:40,clearance:0,doorWidth:50,doorHeight:50,aisleWidth:20};
 const boxes=[{id:1,size:[20,20,20] as [number,number,number],weight:2,priority:1,grade:0}];
 const events=await new Promise<any[]>((resolve,reject)=>{
  const found:any[]=[],send=(data:object)=>scope.self.onmessage({data:{run,...data}});
  const timer=setTimeout(()=>{send({type:'stop'});reject(Error('불가능한 공급 회차 종료 시간 초과'));},8000);
  scope.postMessage=(m:any)=>{if(m.run!==run)return;found.push(m);if(m.type==='error'){clearTimeout(timer);reject(Error(m.message));}if(m.type==='state'&&m.state==='완료'){clearTimeout(timer);resolve(found);}};
  send({type:'start',boxes,allocation:boxes,truck,workspace,spacePolicy:createSpacePolicy(boxes,truck,10),settings:{...DEFAULT_SETTINGS,population:2,generations:1},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,automatic:true,inputSeed:0,requireFullAllocation:true,priorityUnloading:true});
 });
 const generations=events.filter(m=>m.type==='generation');assert.equal(generations.length,1);assert.equal(generations[0].generation.boxes.length,1);
 const capacity=events.find(m=>m.type==='capacity');assert.equal(capacity.incomplete,true);assert.deepEqual(capacity.pendingIds,[1,2]);assert.match(capacity.message,/짐칸 치수|총부피/);
 assert.equal(events.filter(m=>m.type==='supply').length,0);
});
