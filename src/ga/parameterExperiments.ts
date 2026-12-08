import type {ConveyorConfig} from '../domain/conveyor';
import {Engine,EvaluationBudgetExhaustedError} from './engine';
import {accessiblePack} from '../domain/accessiblePacking';
import {Random,type Box,type Truck,type Settings,type Weights,type Individual} from '../domain/model';
import type {Workspace} from '../domain/workspace';
import type {SpacePolicy} from '../domain/spacePolicy';
import type {ExperimentRow} from './experiments';

/** 원문의 36개 전체 조합. 엘리트 1개는 Engine의 공통 정책이다. */
export function parameterCombinations():Settings[] {
 const out:Settings[]=[];
 for(const population of [30,50])for(const crossover of [.6,.9])for(const mutation of [.01,.02,.05])for(const tournament of [2,3,5])out.push({population,crossover,mutation,tournament,generations:10001,seed:2026,mutationMode:'fixed'});
 return out;
}
/** 같은 제출 예산으로 실패 후보·복구·재생성까지 포함해 비교한다. 실패 실행도 결과에 남긴다. */
export async function parameterExperiments(boxes:Box[],truck:Truck,weights:Weights,policy:SpacePolicy,workspace:Workspace|undefined,cancel:()=>boolean,progress:(s:string)=>void,options:{conveyor?:ConveyorConfig;budget?:number;seeds?:number[];conditions?:Settings[];timeoutMs?:number;random?:boolean}={}):Promise<ExperimentRow[]> {
 const rows:ExperimentRow[]=[],budget=options.budget??2000;
 for(const settings of options.conditions??parameterCombinations())for(const seed of options.seeds??[11,29,47]){
  if(cancel())return rows;
  const condition=`집단 ${settings.population} / 교차 ${settings.crossover} / 변이 ${settings.mutation} / k ${settings.tournament}`;
  progress(`${rows.length+1}회 · ${condition} · seed ${seed}`);
  const engine=new Engine(boxes,truck,{...settings,seed},weights,{},false,workspace,policy);
  engine.conveyor=options.conveyor;engine.requireFullAllocation=true;engine.priorityUnloading=true;engine.evaluationLimit=budget;
  let reason='',status='budget',generations=0;const start=performance.now();let chunk=start;
  try{
   while(engine.evaluations<budget){
    const before=engine.evaluations;
    const iterator=engine.next();let step=iterator.next();
    while(!step.done){
     if(cancel())return rows;
     if(performance.now()-start>(options.timeoutMs??300000)){status='timeout';throw Error('5분 실행 제한');}
     if(performance.now()-chunk>12){await new Promise(r=>setTimeout(r,0));chunk=performance.now();}
     step=iterator.next();
    }
    generations++;
    if(engine.evaluations===before){status='stalled';reason='엘리트만 유지하여 후보 평가 횟수가 늘지 않습니다. 집단 크기를 2 이상으로 설정하세요.';break;}
   }
  }catch(error){if(!(error instanceof EvaluationBudgetExhaustedError)){status=status==='timeout'?status:'failed';reason=(error as Error).message;}}
  const ga=engine.population.reduce<Individual|null>((a,b)=>!a||b.score>a.score?b:a,null),elapsed=performance.now()-start;
  const random=new Engine(boxes,truck,settings,weights,{},false,workspace,policy);random.conveyor=options.conveyor;random.priorityUnloading=true;random.requireFullAllocation=true;
  let randomBest:Individual|null=null,randomReason='',randomStatus='skipped';const randomStart=performance.now();
  if(options.random!==false){
   randomStatus='budget';const rng=new Random(seed);
   try{while(random.evaluations<engine.evaluations){
    if(cancel())return rows;
    if(performance.now()-randomStart>(options.timeoutMs??300000)){randomStatus='timeout';break;}
    const p=accessiblePack(boxes,truck,rng,{},workspace,policy),it=random.evaluateSteps(p.coords,[],'무작위 비교',false,p.loadOrder);let step=it.next();
    while(!step.done){if(cancel())return rows;if(performance.now()-chunk>12){await new Promise(r=>setTimeout(r,0));chunk=performance.now();}step=it.next();}
    const individual=step.value;if(individual&&(!randomBest||individual.score>randomBest.score))randomBest=individual;
    if(random.evaluations%20===0)await new Promise(r=>setTimeout(r,0));
   }}catch(error){randomStatus='failed';randomReason=(error as Error).message;}
  }
  const row:ExperimentRow={condition,seed,gaScore:ga?.score??NaN,randomScore:randomBest?.score??NaN,gaMoves:ga?.unloading?.moves??NaN,randomMoves:randomBest?.unloading?.moves??NaN,gaMass:ga?.unloading?.mass??NaN,randomMass:randomBest?.unloading?.mass??NaN,gaLoaded:ga?.evaluation.loaded??0,randomLoaded:randomBest?.evaluation.loaded??0,gaVolume:ga?.evaluation.loadedVolume??0,randomVolume:randomBest?.evaluation.loadedVolume??0,budget:engine.evaluations,randomEvaluations:random.evaluations,validRatio:engine.evaluations?engine.searchMetrics.validCandidates/engine.evaluations:0,status:!ga&&status==='budget'?'failed':status,reason:reason||(!ga?'완료된 유효 집단 없음':''),elapsed,generations,randomStatus,randomReason,randomElapsed:performance.now()-randomStart,requestedBudget:budget,spacePolicy:policy,metrics:{...engine.searchMetrics},coords:ga?.coords,loadOrder:ga?.loadOrder};
  row.conveyor=options.conveyor;rows.push(row);await new Promise(r=>setTimeout(r,0));
 }
 return rows;
}
