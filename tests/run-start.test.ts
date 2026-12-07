import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SearchBudget} from '../src/workers/searchBudget';
import {generateBoxes,DEFAULT_SETTINGS,DEFAULT_TRUCK,DEFAULT_WEIGHTS} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {createSpacePolicy} from '../src/domain/spacePolicy';

test('세대 탐색 한도는 일시정지 시간을 제외하고 새 세대에서 초기화한다',()=>{
 let now=100;const budget=new SearchBudget(30000,()=>now);
 now+=29999;assert.equal(budget.expired(),false);budget.pause();now+=90000;
 budget.pause();assert.equal(budget.elapsed(),29999);budget.resume();budget.resume();now++;
 assert.equal(budget.expired(),true);budget.reset();assert.equal(budget.elapsed(),0);
 now+=100;assert.equal(budget.elapsed(),100);
});

test('새 정책 Worker의 변경 입력·시간 제한·실패 후 재시작이 상태를 남긴다',async()=>{
 const scope=globalThis as any;scope.self={onmessage:()=>{}};scope.postMessage=()=>{};await import('../src/workers/evolution');
 async function run(run:number,count:number,inputSeed:number,population:number,deadline=12000){
  const boxes=generateBoxes(count,inputSeed),messages:any[]=[];
  return await new Promise<any[]>((resolve,reject)=>{
   const send=(data:object)=>scope.self.onmessage({data:{run,...data}});
   const timer=setTimeout(()=>{send({type:'stop'});reject(Error('입력 변경 Worker 검증 시간 초과'));},deadline);
   scope.postMessage=(m:any)=>{if(m.run!==run)return;messages.push(m);if(m.type==='error'||m.type==='state'&&m.state==='완료'){clearTimeout(timer);resolve(messages);}};
   send({type:'start',boxes,allocation:boxes,truck:DEFAULT_TRUCK,workspace:DEFAULT_WORKSPACE,spacePolicy:createSpacePolicy(boxes,DEFAULT_TRUCK,10),settings:{...DEFAULT_SETTINGS,population,generations:2},weights:{...DEFAULT_WEIGHTS,moves:3.5},fixed:{},arrival:false,requireFullAllocation:true,priorityUnloading:true});
  });
 }
 for(const [id,count,seed,pop] of [[710,20,731,50],[711,24,2026,6]]){
  const messages=await run(id,count,seed,pop);assert.equal(messages.some(m=>m.type==='error'),false,JSON.stringify(messages.at(-1)));
  const generations=messages.filter(m=>m.type==='generation');assert.equal(generations.length,2);
  assert.ok(generations.every(m=>m.generation.boxes.length===count&&m.generation.individuals.length===pop));
 }
 const limited=await run(712,100,731,4,45000);
 assert.equal(limited.some(m=>m.type==='error'),false,JSON.stringify(limited.at(-1)));
 const hundred=limited.filter(m=>m.type==='generation');assert.equal(hundred.length,2);
 assert.ok(hundred.every(m=>m.generation.individuals.every((p:any)=>p.evaluation.loaded===100&&p.unloading?.valid&&p.unloading.delivered===100)));
 assert.ok(limited.some(m=>m.type==='allocationProgress'&&m.elapsedMs>0&&m.attempts>0));
 const restarted=await run(713,20,2026,4);assert.equal(restarted.some(m=>m.type==='error'),false);assert.equal(restarted.filter(m=>m.type==='generation').length,2);
 const defaults=await run(714,100,731,50,70000);assert.equal(defaults.some(m=>m.type==='error'),false,JSON.stringify(defaults.at(-1)));
 const defaultGenerations=defaults.filter(m=>m.type==='generation').map(m=>m.generation);assert.equal(defaultGenerations.length,2);
 assert.ok(defaultGenerations.every(g=>g.individuals.length===50&&g.individuals.every((p:any)=>p.evaluation.loaded===100&&p.unloading?.valid&&p.unloading.delivered===100)));
 assert.ok(defaultGenerations.every(g=>new Set(g.individuals.map((p:any)=>JSON.stringify(p.coords))).size>1));
 assert.ok(defaultGenerations[1].best>=defaultGenerations[0].best);
 console.log(JSON.stringify({hundredDefaultPopulation:50,elapsed:defaultGenerations.map(g=>g.elapsed),best:defaultGenerations.map(g=>g.best)}));
});
