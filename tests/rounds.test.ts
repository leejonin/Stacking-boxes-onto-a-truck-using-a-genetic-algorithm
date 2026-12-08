import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordRoundSeeds,ROUND_GENERATIONS,ROUND_ADDITION} from '../src/simulation/rounds';
import {Engine,finishGeneration} from '../src/ga/engine';
import {DEFAULT_SETTINGS,DEFAULT_WEIGHTS,type Box,type Individual} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {simulateLogisticsLoading} from '../src/simulation/logisticsLoading';

function seed():Individual {
 const boxes:Box[]=[{id:1,size:[20,20,20],weight:1,priority:1,grade:0}];
 const engine=new Engine(boxes,{width:500,depth:500,height:200},{...DEFAULT_SETTINGS,population:1},DEFAULT_WEIGHTS);engine.priorityUnloading=true;engine.requireFullAllocation=true;
 return engine.evaluate([[0,400,0]],[],'원본',false,[1])!;
}
test('100점 기록만 보존하며 중복·기준 미달·불완전 개체를 제외하고 원본을 보호한다',()=>{
 const p=seed();assert.equal(p.score,100);const failed={...p,score:99.9};
 const result=recordRoundSeeds([], [p,failed,{...p,unloading:{...p.unloading!,valid:false}}],50);
 assert.equal(result.length,1);assert.equal(recordRoundSeeds(result,[p],50).length,1);p.coords[0][0]=99;assert.equal(result[0].coords[0][0],0);
 assert.equal(ROUND_GENERATIONS,100);assert.equal(ROUND_ADDITION,40);
});
test('다음 회차 첫 세대는 100점 부모의 기존 좌표와 부모 ID를 실제로 계승한다',()=>{
 const p=seed();p.id='r1-g75-i9';
 const boxes:Box[]=Array.from({length:4},(_,i)=>({id:i+1,size:[20,20,20],weight:1,priority:1,grade:0}));
 const e=new Engine(boxes,{width:500,depth:500,height:200},{...DEFAULT_SETTINGS,population:3},DEFAULT_WEIGHTS);e.roundSeeds=[p];e.priorityUnloading=true;e.requireFullAllocation=true;
 const g=finishGeneration(e);assert.equal(g.individuals.length,3);
 for(const child of g.individuals){assert.deepEqual(child.coords[0],p.coords[0]);assert.deepEqual(child.parents,[p.id]);assert.equal(child.evaluation.loaded,4);}
});
test('실제 Worker는 100세대 뒤 100점 기록을 계승하고 40개를 지급한다',async()=>{
 const scope=globalThis as any;scope.self={onmessage:()=>{}};let finish!:()=>void;const done=new Promise<void>(r=>finish=r);let result:any,lastRoundOne=0,error='';
 scope.postMessage=(m:any)=>{if(m.type==='generation'){if(m.generation.round===1)lastRoundOne=m.generation.number;else {result=m.generation;scope.self.onmessage({data:{type:'stop',run:780}});finish();}}if(m.type==='error'||m.type==='capacity'&&m.incomplete){error=m.message;finish();}};
 await import('../src/workers/evolution');
 const boxes:Box[]=[{id:1,size:[20,20,20],weight:1,priority:1,grade:0}];
 scope.self.onmessage({data:{type:'start',run:780,boxes,truck:{width:500,depth:1000,height:500},settings:{...DEFAULT_SETTINGS,population:1,generations:1},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,automatic:true,roundPolicy:true,priorityUnloading:true,requireFullAllocation:true,inputSeed:731,conveyorSeed:731,workspace:{...DEFAULT_WORKSPACE,doorWidth:500,doorHeight:500,maxGap:1000,storageWidth:1000,storageDepth:1000,storageY:-1300}}});
 const timeout=setTimeout(()=>{scope.self.onmessage({data:{type:'stop',run:780}});finish();},15000);await done;clearTimeout(timeout);
 assert.equal(error,'');assert.equal(lastRoundOne,100);assert.ok(result,'다음 회차 첫 세대 응답 없음');assert.equal(result.number,101);assert.equal(result.boxes.length,41);assert.ok(result.individuals.every((p:any)=>p.parents[0]?.startsWith('r1-')&&p.workPlan.conveyor&&p.evaluation.logistics.supplyRemaining===0));
 const child=result.individuals[0];assert.deepEqual(child.coords[0],result.fixed[1]);
 const replay=simulateLogisticsLoading(result.boxes,child.coords,{width:500,depth:1000,height:500},child.loadOrder,result.fixed,true,result.workspace,child.spacePolicy,child.workPlan);
 assert.equal(replay.valid,true,replay.reason);assert.equal(replay.events.filter(e=>e.kind==='spawn').length,40);assert.equal(replay.events.filter(e=>e.kind==='spawn'&&e.boxId===1).length,0);
});
test('실제 Worker는 100세대에서 기준 미달이면 추가 지급 없이 종료한다',async()=>{
 const scope=globalThis as any;let finish!:()=>void;const done=new Promise<void>(r=>finish=r);let count=0,supplies=0,code='',error='';
 scope.postMessage=(m:any)=>{if(m.type==='generation')count++;if(m.type==='supply')supplies++;if(m.type==='roundEnd')code=m.code;if(m.type==='state'&&m.state==='완료')finish();if(m.type==='error'||m.type==='capacity'&&m.incomplete){error=m.message;finish();}};
 const boxes:Box[]=[{id:1,size:[20,20,20],weight:1,priority:1,grade:0}];
 // 전량 하차를 검증하지 않은 비용 개체는 100점 기록 대상이 아니다.
 scope.self.onmessage({data:{type:'start',run:781,boxes,truck:{width:500,depth:1000,height:500},settings:{...DEFAULT_SETTINGS,population:1,generations:1},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,automatic:true,roundPolicy:true,priorityUnloading:false,requireFullAllocation:true,inputSeed:731}});
 const timeout=setTimeout(()=>{scope.self.onmessage({data:{type:'stop',run:781}});finish();},15000);await done;clearTimeout(timeout);
 assert.equal(error,'');assert.equal(count,100);assert.equal(supplies,0);assert.equal(code,'SIM_ROUND_SCORE_BELOW_100');
});
