import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_TRUCK,DEFAULT_SETTINGS,DEFAULT_WEIGHTS,generateBoxes,type Box,type Vec} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {supplyLayout,replayLogistics,outsideRoute} from '../src/domain/logistics';
import {Engine,finishGeneration,EvaluationBudgetExhaustedError} from '../src/ga/engine';
import {createSpacePolicy} from '../src/domain/spacePolicy';
import {simulateLogisticsLoading} from '../src/simulation/logisticsLoading';
import {simulate} from '../src/simulation/unload';
import {collides} from '../src/domain/packing';
import {floorFacePositions} from '../src/domain/accessiblePacking';
import {readFileSync} from 'node:fs';
const boxes:Box[]=[{id:1,size:[70,20,30],weight:2,priority:2,grade:1},{id:2,size:[60,20,20],weight:2,priority:1,grade:1}];
const coords:Vec[]=[[0,0,0],[0,20,0]],truck={...DEFAULT_TRUCK,width:80,depth:40};
const workspace={...DEFAULT_WORKSPACE,doorWidth:80,aisleWidth:60,storageWidth:70,storageDepth:20};
test('공급 출발·선택 보관·다른 상차 뒤 재투입을 같은 원장과 실제 경로로 실행한다',()=>{
 const r=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,workspace,undefined,{version:1,pickupOrder:[1,2],bufferIds:[1]});
 assert.equal(r.valid,true,r.reason);assert.equal(r.loaded,2);
 assert.deepEqual(r.events.map(e=>[e.boxId,e.fromZone,e.toZone]),[[1,'supply','storage'],[2,'supply','truck'],[1,'storage','truck']]);
 assert.equal(r.logistics!.buffered,1);assert.equal(r.logistics!.handlingMoves,3);
 for(let i=0;i<=r.events.length;i++){
  const state=replayLogistics(boxes,r.logistics!.supply,r.events,{},i);assert.equal(state.size,2);
  const all=boxes.map(box=>({box,pos:state.get(box.id)!.pos!}));assert.equal(collides(all[0],all[1]),false);
 }
 for(const e of r.events){assert.deepEqual(e.boxPath![0],e.from);assert.deepEqual(e.boxPath!.at(-1),e.to);assert.ok(e.workerPath!.length>2);}
 assert.equal(r.logistics!.supplyRemaining+r.logistics!.storageRemaining,0);
});
test('보관하지 않는 개체는 작은 창고에서도 완료하고 보관 선택은 실제 포화에서 실패한다',()=>{
 const small={...workspace,storageWidth:69};
 const direct=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,small,undefined,{version:1,pickupOrder:[2,1],bufferIds:[]});
 assert.equal(direct.valid,true,direct.reason);assert.equal(direct.logistics!.buffered,0);assert.equal(direct.logistics!.handlingMoves,2);
 const buffered=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,small,undefined,{version:1,pickupOrder:[1,2],bufferIds:[1]});assert.equal(buffered.valid,false);assert.match(buffered.reason,/보관/);
 const bad=simulateLogisticsLoading(boxes,coords,truck,[2,1],{},true,workspace,undefined,{version:1,pickupOrder:[1,1],bufferIds:[]});assert.equal(bad.valid,false);
});
test('하차도 보관 자리를 점유·해제하며 창고 포화에서 전체 동작을 되돌린다',()=>{
 const ok=simulate(boxes,coords,truck,true,true,workspace);assert.equal(ok.valid,true,ok.reason);assert.equal(ok.delivered,2);assert.deepEqual(ok.events.map(e=>e.kind),['out','deliver','return','deliver']);assert.ok(ok.events[0].storage);assert.deepEqual(ok.events[0].storage,ok.events[2].storage);
 const bad=simulate(boxes,coords,truck,true,true,{...workspace,storageWidth:69});assert.equal(bad.valid,false);assert.equal(bad.delivered,0);assert.equal(bad.moves,0);assert.deepEqual(bad.events,[]);assert.match(bad.reason,/보관/);
});
test('공급 400개는 같은 입력의 독립 배치이며 짐칸·창고와 겹치지 않는다',()=>{
 const input=generateBoxes(400,731),a=supplyLayout(input,DEFAULT_TRUCK,DEFAULT_WORKSPACE),b=supplyLayout(input,DEFAULT_TRUCK,DEFAULT_WORKSPACE);assert.deepEqual(a,b);
 for(let i=0;i<input.length;i++)for(let j=0;j<i;j++)assert.equal(collides({box:input[i],pos:a.positions[input[i].id]},{box:input[j],pos:a.positions[input[j].id]}),false);
 assert.ok(input.every(box=>a.positions[box.id][0]+box.size[0]<0&&a.positions[box.id][1]+box.size[1]<DEFAULT_WORKSPACE.storageY));
 const first=input[0],p=a.positions[first.id],copy=[...p];p[0]--;assert.deepEqual(b.positions[first.id],copy);
});
test('외부 운반 경로는 막힌 출발 위치를 통과시키지 않는다',()=>{
 const obstacle={box:{...boxes[1],id:3},pos:[-150,-80,0] as Vec};
 assert.equal(outsideRoute(boxes[0],[-150,-80,0],[0,-50,0],[obstacle],truck,workspace,[0,-45,0]),null);
});
test('GA가 보관을 선택한 유효 개체를 평가하고 복제 자식에게 작업 선택을 상속한다',()=>{
 const t={...truck,height:200},ww={...workspace,doorHeight:200},engine=new Engine(boxes,t,{...DEFAULT_SETTINGS,population:1,crossover:0,mutation:0},DEFAULT_WEIGHTS,{},false,ww,createSpacePolicy(boxes,t,10));engine.requireFullAllocation=true;engine.priorityUnloading=true;
 const plan={version:1 as const,pickupOrder:[1,2],bufferIds:[1]},it=engine.evaluateSteps(coords,[],'보관 선택',false,[2,1],plan);let r;do{r=it.next();}while(!r.done);const p=r.value;assert.ok(p);assert.equal(p.evaluation.logistics!.buffered,1);assert.deepEqual(p.workPlan,plan);assert.equal(p.unloading!.delivered,2);
 engine.population=[p];const child=engine.offspring()!;assert.deepEqual(child.workPlan,plan);
 const again=simulateLogisticsLoading(boxes,child.coords,t,child.loadOrder,{},true,ww,createSpacePolicy(boxes,t,10),child.workPlan!);assert.equal(again.valid,true,again.reason);assert.deepEqual(again.logistics!.supply,p.evaluation.logistics!.supply);
 p.evaluation.logistics!.storageRemaining=1;engine.evaluationLimit=engine.evaluations;
 assert.throws(()=>finishGeneration(engine),EvaluationBudgetExhaustedError);assert.equal(engine.generation,0);
});
test('순차 도착으로 공급 목록이 커져도 기존 상자의 출발 좌표가 바뀌지 않는다',()=>{
 const input=generateBoxes(100,731),first=supplyLayout(input.slice(0,3),DEFAULT_TRUCK,DEFAULT_WORKSPACE),full=supplyLayout(input,DEFAULT_TRUCK,DEFAULT_WORKSPACE);
 for(const box of input.slice(0,3))assert.deepEqual(first.positions[box.id],full.positions[box.id]);
});
test('실제 97개 배치에서 분할 구획을 가로지르는 #52의 유효 바닥 위치를 찾는다',()=>{
 const f=JSON.parse(readFileSync(new URL('./fixtures/week14-100-731-near97.json',import.meta.url),'utf8')),input=generateBoxes(f.count,f.inputSeed),placed=input.flatMap((box,i)=>f.coords[i][0]>=0?[{box,pos:f.coords[i]}]:[]);
 assert.equal(placed.length,97);const box=input.find(b=>b.id===52)!;
 const positions=floorFacePositions(box,placed,DEFAULT_TRUCK,DEFAULT_WORKSPACE,createSpacePolicy(input,DEFAULT_TRUCK,10),Infinity);
 assert.ok(positions.some(p=>p[1]===147&&p[2]===0&&(p[0]===187||p[0]===172)),JSON.stringify(positions));
});
