import {conveyorConfig} from '../domain/conveyor';
import {simulationError} from '../domain/errors';
import {ROUND_GENERATIONS,ROUND_ADDITION,recordRoundSeeds} from '../simulation/rounds';
import {validateWebConfig} from '../domain/ranges';
/// <reference lib="webworker" />
import { Engine,GenerationSearchExhaustedError } from '../ga/engine';
import {MAX_BOXES} from '../domain/model';
import type { Box,Truck,Settings,Weights,Vec,Generation,Individual } from '../domain/model';
import { runExperiments } from '../ga/experiments';
import type {Workspace} from '../domain/workspace';
import {AutomaticSupply} from '../simulation/supply';
import {prepareWorkspaceSupply} from '../simulation/workspaceSupply';
import {createSpacePolicy,type SpacePolicy} from '../domain/spacePolicy';
import {SearchBudget} from './searchBudget';
export type Command = {type:'start';run:number;boxes:Box[];allocation?:Box[];spacePolicy?:SpacePolicy;truck:Truck;settings:Settings;weights:Weights;fixed:Record<number,Vec>;arrival:boolean;automatic?:boolean;roundPolicy?:boolean;conveyorSeed?:number;inputSeed?:number;requireFullAllocation?:boolean;priorityUnloading?:boolean;batchGenerations?:boolean;workspace?:Workspace}|{type:'pause'|'resume'|'stop';run:number}|{type:'weights';run:number;weights:Weights}|{type:'experiment';conveyorSeed?:number;run:number;boxes:Box[];truck:Truck;settings:Settings;weights:Weights;priorityUnloading?:boolean;workspace?:Workspace;spacePolicy?:SpacePolicy};
let engine:Engine|null=null,run=0,paused=false,stopped=false,iterator:Generator<void,Generation,void>|null=null,timer:ReturnType<typeof setTimeout>|undefined;
let lastProgressAt=0;
const searchBudget=new SearchBudget();
let batchGenerations=false,roundPolicy=false,conveyorSeed:number|undefined;
let roundSeeds:Individual[]=[];
let supply:AutomaticSupply|null=null,generationOffset=0,evaluationOffset=0;
let pendingSupply:{boxes:Box[];round:number}|null=null;
let supplyIterator:ReturnType<typeof prepareWorkspaceSupply>|null=null;
/** 공급 회차마다 다른 입력·ID를 구별해 과거 개체와 계보를 보존한다. */
function displayIndividuals(individuals:import('../domain/model').Individual[]) {
  const prefix=supply?`r${supply.round}-`:'';
  return individuals.map(p=>({...p,id:prefix+p.id,parents:p.parents.map(id=>/^r\d+-/.test(id)?id:prefix+id),generation:p.generation+generationOffset}));
}
/** Worker의 최신 실행만 알린다. 메시지마다 실행 ID를 포함한다. */
function send(type:string,data:object={}) {postMessage({type,run,...data});}
function startSupplyRound(previous:Engine,expanded:Box[],best:Individual,workspaceSeed?:Engine['workspaceSeed']) {
  generationOffset+=previous.generation;evaluationOffset+=previous.evaluations;
  // 새 회차에서는 선정한 100점 개체의 기존 상자가 이미 짐칸에 있다. 추가 물량만 벨트로 공급한다.
  const qualifying=roundPolicy?roundSeeds[0]:undefined;
  const fixed=qualifying?Object.fromEntries(previous.boxes.map((box,i)=>[box.id,[...qualifying.evaluation.finalCoords[i]] as Vec])):previous.fixed;
  const next=new Engine(expanded,previous.truck,{...previous.settings,seed:(previous.settings.seed+1)>>>0},previous.weights,fixed,previous.requireLoading,previous.workspace,previous.spacePolicy?createSpacePolicy(expanded,previous.truck,previous.spacePolicy.factor):undefined);
  next.conveyor=conveyorSeed===undefined?undefined:conveyorConfig(expanded,conveyorSeed);
  if(qualifying)next.roundSeeds=[qualifying];roundSeeds=[];
  next.requireFullAllocation=previous.requireFullAllocation;next.priorityUnloading=previous.priorityUnloading;
  next.seedLayout=expanded.map((_,i)=>best.evaluation.finalCoords[i]??[-1,-1,-1]);next.workspaceSeed=workspaceSeed;next.version=previous.version;
  const nextSupply={boxes:expanded,round:supply!.round};
  if(next.workspace||next.spacePolicy)pendingSupply=nextSupply;else send('supply',nextSupply);
  return next;
}
/** 짧은 묶음으로 GA를 진행하고 완성된 세대만 보낸다. */
function tick() {
  timer=undefined;if(!engine||paused||stopped)return;
  const completed:Generation[]=[];
  /** 완성 세대를 빠짐없이 묶어 보내고 공급·완료 알림 전에 확정한다. */
  const flush=()=>{if(completed.length){send('generations',{generations:completed.splice(0)});}};
  try {
    const until=performance.now()+12;
    while(supplyIterator){
      const result=supplyIterator.next();
      if(result.done){
        supplyIterator=null;
        const {accepted,placement}=result.value;
        if(!accepted.length){
          paused=true;send('capacity',{message:`현재 ${engine.boxes.length}개 배치에서 이번 공급 상자를 작업 공간 제약에 맞춰 더 싣고 전량 하차할 수 있는 후보를 찾지 못했습니다.`});
          send('state',{state:'완료'});return;
        }
        const best=engine.population.reduce((a,b)=>a.score>=b.score?a:b);
        engine=startSupplyRound(engine,supply!.accept(accepted),best,placement);
        break;
      }
      if(performance.now()>=until){timer=setTimeout(tick,0);return;}
    }
    if(!iterator)iterator=engine.next();
    do {
      if(engine.spacePolicy&&searchBudget.expired())throw new GenerationSearchExhaustedError(`현재 세대의 ${searchBudget.limitMs/1000}초 탐색 한도에 도달했습니다 (${engine.allocationProgress.ready}/${engine.settings.population}개체, 최대 ${engine.allocationProgress.mostLoaded}/${engine.boxes.length}개 적재). 입력은 반영되었습니다. 유효 집단을 아직 찾지 못했으며 물리적으로 불가능하다는 판정은 아닙니다. 마지막 완료 세대를 유지합니다. 상자 수·작업 공간·허용계수 또는 seed를 조정한 후 다시 시작하세요.`);
      const result=iterator.next();
      if(result.done) {
        searchBudget.reset();
        iterator=null;const g=result.value;
        if(pendingSupply){send('supply',pendingSupply);pendingSupply=null;}
        if(roundPolicy)roundSeeds=recordRoundSeeds(roundSeeds,displayIndividuals(g.individuals),engine.settings.population);
        const generation={...g,number:g.number+generationOffset,evaluations:g.evaluations+evaluationOffset,individuals:displayIndividuals(g.individuals),boxes:engine.boxes,fixed:engine.fixed,round:supply?.round??1,weights:{...engine.weights},settings:{...engine.settings},workspace:engine.workspace};
        if(batchGenerations)completed.push(generation);else send('generation',{generation});
        if(stopped||paused){flush();return;}
        if(engine.generation>=engine.settings.generations) {
          if(supply){
            if(roundPolicy&&!roundSeeds.length){flush();paused=true;send('roundEnd',{code:'SIM_ROUND_SCORE_BELOW_100',message:'100세대 동안 100점 이상 개체가 없어 추가 상자 지급 없이 이번 회차를 종료했습니다.'});send('state',{state:'완료'});return;}
            const best=engine.population.reduce((a,b)=>a.score>=b.score?a:b);
            if(roundPolicy&&engine.boxes.length<MAX_BOXES){flush();engine=startSupplyRound(engine,supply.accept(supply.offer()),best);break;}
            if(engine.spacePolicy&&engine.boxes.length<MAX_BOXES){
              const incoming=supply.offer();
              // 회차에 할당한 물량은 일부만 수용해 나머지를 완료 집계에서 누락하지 않는다.
              flush();engine=startSupplyRound(engine,supply.accept(incoming),best);break;
            }
            if(engine.workspace&&engine.boxes.length<MAX_BOXES){
              supplyIterator=prepareWorkspaceSupply(engine.boxes,supply.offer(),best,engine.truck,engine.workspace,engine.fixed,(engine.settings.seed+1)>>>0);
              flush();break;
            }
            const expanded=engine.workspace?null:supply.expand(best,engine.truck);
            if(expanded){
              flush();
              engine=startSupplyRound(engine,expanded,best);break;
            }
            flush();send('capacity',{message:engine.boxes.length>=MAX_BOXES?'누적 상자 한도 400개에 도달했습니다.':'현재 배치에서 최소 규격 상자를 넣을 추가 공간·상차 경로를 찾지 못했습니다.'});
          }
          flush();paused=true;send('state',{state:'완료'});return;
        }
        if(performance.now()>=until)break;
        iterator=engine.next();
      }
    } while(performance.now()<until);
    flush();
    if(engine.requireFullAllocation&&iterator&&performance.now()-lastProgressAt>250){lastProgressAt=performance.now();send('allocationProgress',{generation:engine.generation+1+generationOffset,boxes:engine.boxes.length,population:engine.settings.population,...engine.allocationProgress,evaluations:engine.evaluations+evaluationOffset,elapsedMs:searchBudget.elapsed()});}
    timer=setTimeout(tick,0);
  } catch(e) {
    flush();stopped=true;iterator=null;supplyIterator=null;
    if(pendingSupply&&e instanceof GenerationSearchExhaustedError){
      send('capacity',{...simulationError(e,'round-allocation'),code:'SIM_NEXT_ROUND_SEARCH_INCOMPLETE',incomplete:true,pendingIds:pendingSupply.boxes.filter(b=>!engine!.fixed[b.id]).map(b=>b.id),message:`자동 공급 ${pendingSupply.round}회차(${pendingSupply.boxes.length}개)에서 공간·작업 제약을 충족하는 집단을 탐색 한도 내에 찾지 못했습니다. 전체 작업 미완료이며 마지막 완료 회차 결과를 표시합니다. ${e.message}`});
      pendingSupply=null;send('state',{state:'완료'});return;
    }
    send('error',simulationError(e));
  }
}
/** 예약된 반복이 중복되지 않게 실행한다. */
function schedule() {if(timer===undefined)timer=setTimeout(tick,0);}
self.onmessage=async(event:MessageEvent<Command>)=>{
  const c=event.data;
  try {
    if(c.type==='start') {
      if(timer!==undefined)clearTimeout(timer);timer=undefined;run=c.run;engine=null;iterator=null;pendingSupply=null;supplyIterator=null;stopped=true;
      if(c.priorityUnloading)validateWebConfig(c.boxes,c.truck,c.settings,c.weights);
      const allocation=c.allocation??c.boxes;
      if(c.conveyorSeed!==undefined&&(!c.workspace||!Number.isInteger(c.conveyorSeed)||c.conveyorSeed<0||c.conveyorSeed>4294967295))throw Error('컨베이어는 작업 공간과 유효한 입력 seed가 필요합니다.');
      if(c.spacePolicy&&c.boxes.some(b=>!allocation.some(a=>a.id===b.id&&a.weight===b.weight&&a.priority===b.priority&&a.size.every((v,k)=>v===b.size[k]))))throw Error('현재 상자가 전체 할당 목록과 일치하지 않습니다.');
      roundPolicy=!!c.roundPolicy&&!!c.automatic;roundSeeds=[];conveyorSeed=c.conveyorSeed;
      const effectiveSettings=roundPolicy?{...c.settings,generations:ROUND_GENERATIONS}:c.settings;
      engine=new Engine(c.boxes,c.truck,effectiveSettings,c.weights,c.fixed,c.arrival,c.workspace,c.spacePolicy?createSpacePolicy(allocation,c.truck,c.spacePolicy.factor):undefined);engine.conveyor=conveyorSeed===undefined?undefined:conveyorConfig(c.boxes,conveyorSeed);engine.requireFullAllocation=!!c.requireFullAllocation;engine.priorityUnloading=!!c.priorityUnloading;batchGenerations=!!c.batchGenerations;lastProgressAt=0;searchBudget.reset();iterator=null;paused=false;stopped=false;send('state',{state:'실행'});schedule();
      supply=c.automatic?new AutomaticSupply(c.boxes,c.inputSeed??c.settings.seed,roundPolicy?ROUND_ADDITION:c.boxes.length):null;generationOffset=0;evaluationOffset=0;
    } else if(c.type==='experiment') {
      run=c.run;stopped=false;if(c.priorityUnloading)validateWebConfig(c.boxes,c.truck,c.settings,c.weights);
      const result=await runExperiments(c.boxes,c.truck,c.settings,c.weights,()=>stopped,(progress)=>send('experimentProgress',{progress}),!!c.priorityUnloading,c.workspace,c.spacePolicy,c.conveyorSeed===undefined?undefined:conveyorConfig(c.boxes,c.conveyorSeed));
      if(!stopped)send('experiments',{result});
    } else if(c.run===run) {
      if(c.type==='pause') {paused=true;searchBudget.pause();send('state',{state:'일시정지'});}
      if(c.type==='stop') {stopped=true;iterator=null;supplyIterator=null;send('state',{state:'정지'});}
      if(c.type==='resume'&&engine&&!stopped&&(supplyIterator||engine.generation<engine.settings.generations)) {paused=false;searchBudget.resume();send('state',{state:'실행'});schedule();}
      if(c.type==='weights'&&engine) {
        if(engine.priorityUnloading)validateWebConfig(engine.boxes,engine.truck,engine.settings,c.weights);
        paused=true;
        // 부분 세대의 혼합 점수를 방지한다. 미완성 세대만 버리고 기존 집단·난수는 유지한다.
        iterator=null;searchBudget.reset();searchBudget.pause();const individuals=engine.reweight(c.weights);if(roundPolicy)roundSeeds=recordRoundSeeds([],displayIndividuals(individuals),engine.settings.population);send('reweighted',{individuals:displayIndividuals(individuals),version:engine.version,weights:{...engine.weights}});send('state',{state:'일시정지'});
      }
    }
  }catch(e){send('error',simulationError(e,'input'));}
};
