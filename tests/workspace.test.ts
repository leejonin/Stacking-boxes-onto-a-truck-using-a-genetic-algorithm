import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULT_BOX_INPUT,DEFAULT_SETTINGS,DEFAULT_TRUCK,DEFAULT_WEIGHTS,generateBoxes,type Box,type Generation,type Vec} from '../src/domain/model';
import {aisleBounds,DEFAULT_WORKSPACE,inAisle,storagePosition,validGaps,workerRoute} from '../src/domain/workspace';
import {Engine,finishGeneration} from '../src/ga/engine';
import {simulateLoading} from '../src/simulation/loading';
import {simulate} from '../src/simulation/unload';
import {Arrival} from '../src/simulation/arrival';

const workspace={...DEFAULT_WORKSPACE};
const truck=DEFAULT_TRUCK;
const box=(id:number,size:Vec=[20,20,20]):Box=>({id,size,weight:2,priority:id,grade:0});

test('폭 40cm 통로에서 작업자 경로가 막히며 하차 가능 배치는 경로를 기록한다',()=>{
  const narrow={width:100,depth:520,height:220};
  const settings={...workspace,aisleWidth:60,doorWidth:100};
  const obstacle={box:box(2,[60,490,200]),pos:[0,0,0] as Vec};
  const target={box:box(1,[30,20,20]),pos:[60,500,0] as Vec};
  assert.equal(workerRoute(target,[obstacle],narrow,settings),null);
  assert.ok(workerRoute(target,[],narrow,settings));
  assert.equal(workerRoute(target,[],narrow,{...settings,doorHeight:165}),null);
  assert.equal(workerRoute({box:box(1,[70,20,20]),pos:[0,100,0]},[],truck,{...workspace,doorWidth:60}),null);
  const loaded=simulateLoading([target.box,obstacle.box],[target.pos,obstacle.pos],narrow,[2,1],{2:obstacle.pos},true,settings);
  assert.equal(loaded.valid,false);
  assert.match(loaded.reason,/작업자 경로/);
  assert.deepEqual(loaded.events,[]);
  const unloaded=simulate([target.box],[target.pos],narrow,true,true,settings);
  assert.equal(unloaded.delivered,1);
  assert.ok(unloaded.events[0].workerPath?.length);
});

test('중앙 통로 예약과 최종 간격 경계는 각각 검사한다',()=>{
  const boxes=[box(1),box(2)],coords:Vec[]=[[0,500,0],[100,500,0]];
  assert.equal(simulateLoading(boxes,coords,truck,[1,2],{},true,workspace).loaded,2);
  const wrongOrder=simulateLoading(boxes,coords,truck,[2,1],{},true,workspace);
  assert.equal(wrongOrder.valid,false);
  assert.match(wrongOrder.reason,/간격/);
  for(const gap of [9,10,11]){
    const placed=[{box:boxes[0],pos:[0,0,0] as Vec},{box:boxes[1],pos:[20+gap,0,0] as Vec}];
    assert.equal(validGaps(placed,{...truck,depth:20},workspace),gap<=10);
  }
  const openAisle=[{box:boxes[0],pos:[30,20,0] as Vec},{box:boxes[1],pos:[170,20,0] as Vec}];
  assert.equal(validGaps(openAisle,{...truck,depth:40},{...workspace,maxGap:40}),true);
  assert.equal(validGaps(openAisle,{...truck,depth:81},{...workspace,maxGap:40}),false);
  const floating=simulateLoading(boxes,[[0,500,0],[0,500,20]],truck,[2,1],{},true,workspace);
  assert.ok(!floating.events.some(event=>event.boxId===2));
});

test('상차 임시 보관은 실제 바닥 점유를 기록하고 만석이면 시도를 복구한다',()=>{
  const boxes=[box(1,[70,20,30]),box(2,[60,20,20])],coords:Vec[]=[[0,0,0],[0,20,0]];
  const shortTruck={...truck,width:80,depth:40};
  const exact={...workspace,doorWidth:80,aisleWidth:60,storageWidth:70,storageDepth:20};
  const result=simulateLoading(boxes,coords,shortTruck,[1,2],{},true,exact);
  assert.equal(result.valid,true,result.reason);
  assert.deepEqual(result.events.map(event=>event.kind),['load','out','load','return']);
  const spot:[number,number,number]=[exact.storageX,exact.storageY,0];
  assert.deepEqual(result.events[1].storage,spot);
  assert.deepEqual(result.events[3].storage,spot);
  assert.equal(result.moves,2);
  assert.equal(result.mass,4);
  assert.equal(storagePosition(box(3,[71,10,20]),[],exact),null);
  assert.equal(storagePosition(box(3),[{box:boxes[0],pos:spot}],exact),null);
  assert.deepEqual(storagePosition(box(3),[],exact),spot);
  const rejected=simulateLoading(boxes,coords,shortTruck,[1,2],{},true,{...exact,storageWidth:69});
  assert.equal(rejected.valid,false);
  assert.match(rejected.reason,/보관 구역/);
  assert.deepEqual(rejected.events.map(event=>event.kind),['load']);
  assert.equal(rejected.moves,0);
  assert.equal(rejected.mass,0);
  assert.deepEqual(rejected.finalCoords,[coords[0],[-1,-1,-1]]);
});

test('직선에 방해 상자가 있어도 중앙으로 우회 가능하면 재이동하지 않는다',()=>{
  const target=box(1,[20,40,20]),obstacle={...box(2),priority:5,weight:3};
  const coords:Vec[]=[[0,475,0],[0,455,0]];
  const loading=simulateLoading([target,obstacle],coords,truck,[2,1],{2:coords[1]},true,workspace);
  assert.equal(loading.valid,true,loading.reason);
  assert.equal(loading.loaded,2);
  assert.equal(loading.events[0].workerPath?.length,3);
  const unloading=simulate([target,obstacle],coords,truck,true,true,workspace);
  assert.equal(unloading.valid,true,unloading.reason);
  assert.deepEqual(unloading.events.map(event=>[event.kind,event.boxId]),[['deliver',1],['deliver',2]]);
  assert.equal(unloading.moves,0);
});

test('작업 공간을 사용하는 GA 후보와 재생이 같은 단계 제약을 적용한다',()=>{
  const boxes=generateBoxes(6,2026),settings={...DEFAULT_SETTINGS,population:4,generations:2};
  const engine=new Engine(boxes,truck,settings,DEFAULT_WEIGHTS,{},false,workspace);
  engine.priorityUnloading=true;
  finishGeneration(engine);
  const generation=finishGeneration(engine);
  for(const individual of generation.individuals){
    const loading=simulateLoading(boxes,individual.coords,truck,individual.loadOrder,{},true,workspace);
    const unloading=simulate(boxes,loading.finalCoords,truck,true,true,workspace);
    assert.ok(loading.valid,loading.reason);
    assert.ok(unloading.valid,unloading.reason);
    assert.equal(unloading.delivered,boxes.length);
    assert.deepEqual(unloading.events.filter(event=>event.kind==='deliver').map(event=>event.boxId),individual.unloadOrder);
    assert.ok(loading.events.concat(unloading.events).every(event=>event.workerPath?.length));
    const central=loading.events.filter(event=>event.kind==='load').map(event=>inAisle(boxes.find(b=>b.id===event.boxId)!,event.to!,truck,workspace));
    assert.deepEqual(central,[...central].sort());
  }
});

test('순차 도착 확정이 작업 공간과 이전 확정 좌표를 재검사한다',()=>{
  const boxes=[box(1),box(2)],arrival=new Arrival(boxes,2026);
  assert.ok(arrival.receive());
  const first=arrival.waiting[0];
  assert.deepEqual(arrival.commit([first],[[0,500,0]],truck,workspace,[first.id]),[first.id]);
  assert.ok(arrival.receive());
  const second=arrival.waiting[0];
  assert.throws(()=>arrival.commit([first,second],[[0,500,0],[0,0,0]],truck,workspace,[first.id,second.id]),/간격/);
  assert.deepEqual(arrival.waiting,[second]);
  assert.deepEqual(arrival.commit([first,second],[[0,500,0],[0,480,0]],truck,workspace,[first.id,second.id]),[second.id]);
  assert.deepEqual(arrival.fixed[first.id],[0,500,0]);
  assert.deepEqual(arrival.waiting,[]);
});

const scope=globalThis as any;
scope.self={onmessage:()=>{}};
scope.postMessage=()=>{};
await import('../src/workers/evolution');

test('자동 공급이 다음 작업 공간 설정과 전량 하차 순서를 보존한다',async()=>{
  const run=4101;
  const generation=await new Promise<any>((resolve,reject)=>{
    const send=(data:object)=>scope.self.onmessage({data:{run,...data}});
    const timer=setTimeout(()=>{send({type:'stop'});reject(Error('다음 작업 공간 세대 대기 시간 초과'));},8000);
    scope.postMessage=(message:any)=>{
      if(message.run!==run)return;
      if(message.type==='error'){clearTimeout(timer);reject(Error(message.message));}
      if(message.type==='generation'&&message.generation.round===2){
        clearTimeout(timer);resolve(message.generation);setTimeout(()=>send({type:'stop'}),0);
      }
    };
    send({type:'start',boxes:generateBoxes(1,2026),truck,workspace,settings:{...DEFAULT_SETTINGS,population:2,generations:1},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,automatic:true,requireFullAllocation:true,priorityUnloading:true,inputSeed:2026});
  });
  assert.deepEqual(generation.workspace,workspace);
  assert.equal(generation.boxes.length,2);
  assert.ok(generation.individuals.every((p:any)=>p.evaluation.loaded===2&&p.unloading.delivered===2));
});

test('기본 작업 공간을 안쪽 좌우부터 채우고 자동 공급에서 들어가는 상자를 이어서 추가한다',async()=>{
  const run=4103,history:Generation[]=[];
  const {count,seed}=DEFAULT_BOX_INPUT;
  const suppliedRounds:number[]=[];
  const message=await new Promise<string>((resolve,reject)=>{
    const send=(data:object)=>scope.self.onmessage({data:{run,...data}});
    const timer=setTimeout(()=>{send({type:'stop'});reject(Error('기본 작업 공간 자동 공급 시험 시간 초과'));},45000);
    let reason='';
    scope.postMessage=(event:any)=>{
      if(event.run!==run)return;
      if(event.type==='error'){clearTimeout(timer);reject(Error(event.message));}
      if(event.type==='generations')history.push(...event.generations);
      if(event.type==='supply')suppliedRounds.push(event.round);
      if(event.type==='capacity')reason=event.message;
      if(event.type==='state'&&event.state==='완료'){clearTimeout(timer);resolve(reason);}
    };
    send({type:'start',boxes:generateBoxes(count,seed),truck,workspace,settings:{...DEFAULT_SETTINGS,population:6,generations:2},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,automatic:true,requireFullAllocation:true,priorityUnloading:true,inputSeed:seed,batchGenerations:true});
  });
  assert.match(message,/더 싣고 전량 하차할 수 있는 후보를 찾지 못했습니다/);
  const first=history[0];
  assert.equal(first.boxes?.length,count);
  assert.deepEqual(first.workspace,workspace);
  const best=first.individuals.reduce((a,b)=>a.score>=b.score?a:b);
  const [left,right]=aisleBounds(truck,workspace);
  const sideOrder=best.loadOrder.map(id=>{
    const index=first.boxes!.findIndex(box=>box.id===id),[x]=best.coords[index];
    return x+first.boxes![index].size[0]<=left?'L':x>=right?'R':'C';
  });
  assert.deepEqual(sideOrder.slice(0,4),['L','R','L','R']);
  for(const id of best.loadOrder.slice(0,2)){
    const index=first.boxes!.findIndex(box=>box.id===id);
    assert.equal(best.coords[index][1]+first.boxes![index].size[1],truck.depth);
  }
  const expanded=history.find(generation=>generation.round===2)!;
  assert.ok(expanded.boxes!.length>count&&expanded.boxes!.length<count*2);
  const final=history.at(-1)!;
  // 실제 유한 창고 검사로 더 이른 회차에 포화될 수 있다. 빈 회차를 만들지 않고 확장한 완료 회차를 보존한다.
  assert.ok(final.boxes!.length>=expanded.boxes!.length);
  assert.equal(suppliedRounds.at(-1),final.round);
  for(const generation of history){
    assert.equal(new Set(generation.boxes!.map(box=>box.id)).size,generation.boxes!.length);
    assert.ok(generation.individuals.every(individual=>individual.unloading?.delivered===generation.boxes!.length));
  }
});

test('작업 공간을 켠 400개 탐색에서 Worker를 일시정지·재개·정지할 수 있다',async()=>{
  const run=4102,start=performance.now();
  const states=await new Promise<string[]>((resolve,reject)=>{
    const received:string[]=[];
    const send=(data:object)=>scope.self.onmessage({data:{run,...data}});
    const timer=setTimeout(()=>{send({type:'stop'});reject(Error('작업 공간 Worker 제어 대기 시간 초과'));},8000);
    scope.postMessage=(message:any)=>{
      if(message.run!==run)return;
      if(message.type==='error'){clearTimeout(timer);reject(Error(message.message));}
      if(message.type!=='state')return;
      received.push(message.state);
      if(message.state==='일시정지')setTimeout(()=>send({type:'resume'}),10);
      if(received.length===3&&message.state==='실행')setTimeout(()=>send({type:'stop'}),50);
      if(message.state==='정지'){clearTimeout(timer);resolve(received);}
    };
    send({type:'start',boxes:generateBoxes(400,2026),truck,workspace,settings:{...DEFAULT_SETTINGS,population:4,generations:2},weights:DEFAULT_WEIGHTS,fixed:{},arrival:false,requireFullAllocation:true,priorityUnloading:true});
    setTimeout(()=>send({type:'pause'}),20);
  });
  assert.deepEqual(states,['실행','일시정지','실행','정지']);
  console.log(JSON.stringify({workspaceWorkerBoxes:400,pauseResumeStopMs:Math.round(performance.now()-start)}));
});
