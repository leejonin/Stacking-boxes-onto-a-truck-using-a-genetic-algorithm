import {simulateLogisticsLoading} from '../simulation/logisticsLoading';
import {repairWorkPlan,type WorkPlan} from '../domain/logistics';
import {effectiveCrossover} from '../domain/ranges';
import {supportSurfacePack,dependencyLoadingOrder} from '../domain/supportPacking';
import {priorityOrder} from '../domain/priority';
import {simulateSteps} from '../simulation/unload';
import {priorityFitness} from '../simulation/objective';
import { Random,validateConfig,type Box,type Vec,type Truck,type Weights,type Settings,type Individual,type Generation } from '../domain/model';
import { pack,packSteps,randomPosition,loadingOrder,partitionPack,validateLayout } from '../domain/packing';
import {inAisle,validateWorkspace,type Workspace} from '../domain/workspace';
import {workspacePack} from '../domain/workspacePacking';
import { simulateLoading,loadingFitness,completeSupportOrder } from '../simulation/loading';
import {accessiblePackSteps} from '../domain/accessiblePacking';
import {cohortPackSteps} from '../domain/cohortPacking';
import {depthViolation,impossibleDepth,validateSpacePolicy,type SpacePolicy} from '../domain/spacePolicy';
import {partialRepairSteps,repairScope,effectiveMutation} from './partialRepair';
import {conveyorPlan,conveyorLoadingOrder,conveyorSpatialOrder,type ConveyorConfig} from '../domain/conveyor';

/** 후보 탐색 한도 내에서 전체 집단을 구성하지 못한 경우. */
export class GenerationSearchExhaustedError extends Error {}
export class EvaluationBudgetExhaustedError extends Error {}

/** 좌표 기반 GA의 집단·난수·평가 예산을 관리한다. SW_Browser_Evolution_001 */
export class Engine {
  rng:Random; generation=0; population:Individual[]=[]; evaluations=0; version=1;
  private serial=0;
  private partitionMode=false;
  private diverseFailures=0;
  private unloadCache=new Map<string,NonNullable<Individual['unloading']>>();
  private *allocationCandidate():Generator<void,ReturnType<typeof workspacePack>,void>{
    if(this.workspace&&this.spacePolicy&&this.boxes.length>=50&&!Object.keys(this.fixed).length){
      const candidate=yield* cohortPackSteps(this.boxes,this.truck,this.rng,this.workspace,this.spacePolicy,64,this.conveyor?.order.slice().reverse());
      if(candidate)return candidate;
    }
    return yield* accessiblePackSteps(this.boxes,this.truck,this.rng,this.fixed,this.workspace,this.spacePolicy);
  }
  private *regenerationCandidate():Generator<void,ReturnType<typeof workspacePack>|null,void>{
    if(this.population.length&&this.workspace&&this.spacePolicy&&this.boxes.length>=50&&this.settings.population>8&&!Object.keys(this.fixed).length)
      return yield* cohortPackSteps(this.boxes,this.truck,this.rng,this.workspace,this.spacePolicy,8,this.conveyor?.order.slice().reverse());
    return yield* this.allocationCandidate();
  }
  seedLayout:Vec[]|undefined;
  conveyor?:ConveyorConfig;
  roundSeeds:Individual[]=[];
  workspaceSeed?:{coords:Vec[];loadOrder:number[]};
  requireFullAllocation=false;
  priorityUnloading=false;
  private constraintReason='';
  allocationProgress={ready:0,attempts:0,mostLoaded:0};
  evaluationLimit=Infinity;
  searchMetrics={repairCandidates:0,repairAttempts:0,repairSuccesses:0,validCandidates:0,seedCopies:0,unloadCacheHits:0,inheritance:null as number|null};
  private inheritanceSum=0;private inheritanceSamples=0;
  constructor(public boxes:Box[],public truck:Truck,public settings:Settings,public weights:Weights,public fixed:Record<number,Vec>={},public requireLoading=false,public workspace?:Workspace,public spacePolicy?:SpacePolicy) {
    validateConfig(boxes,truck,settings,weights);if(workspace)validateWorkspace(workspace,truck); this.rng=new Random(settings.seed);
    if(spacePolicy)validateSpacePolicy(spacePolicy,truck);
  }
  /** 주어진 부모 풀(생략하면 현재 집단)에서 토너먼트로 선택한다. 음수 점수도 그대로 비교한다. */
  select(pool=this.population):Individual {
    let best=pool[this.rng.int(0,pool.length-1)];
    for(let k=1;k<this.settings.tournament;k++) {const p=pool[this.rng.int(0,pool.length-1)];if(p.score>best.score)best=p;}
    return best;
  }
  /** 지정한 완료 부모 풀의 좌표를 1점 교차·변이하고 물리 조건을 복구한다. */
  offspring(pool=this.population): {coords:Vec[];loadOrder:number[];repairOrder?:number[];parents:string[];operation:string;repaired:boolean;workPlan?:WorkPlan}|null {
    const useRepair=this.partitionMode||this.priorityUnloading;
    const a=this.select(pool),b=this.select(pool);const cross=this.rng.next()<effectiveCrossover(this.settings.crossover) && this.boxes.length>1;
    const cut=cross?this.rng.int(1,this.boxes.length-1):this.boxes.length;
    const coords=this.boxes.map((box,i)=>[...(this.fixed[box.id]??(i<cut?a.coords[i]:b.coords[i]))] as Vec);let mutated=false;
    const mutable=this.boxes.filter(b=>!this.fixed[b.id]).length;
    const mutation=effectiveMutation(this.settings.mutation,this.boxes.length,mutable,this.settings.mutationMode);
    for(let i=0;i<coords.length;i++) {
      if(this.fixed[this.boxes[i].id] || !mutable || this.rng.next()>=mutation)continue;
      // 우선도 하차 또는 구획 복구에서는 변이율1도 전수 위치 탐색 대신 공통 복구기로 충돌·지지를 검사한다.
      if(useRepair){const size=this.boxes[i].size;coords[i]=[this.rng.int(0,this.truck.width-size[0]),this.rng.int(0,this.truck.depth-size[1]),this.rng.int(0,this.truck.height-size[2])];mutated=true;continue;}
      // 위 지지 관계까지 고정하는 대신 변이 후 pack에서 후속 검사를 수행한다.
      const placed=this.boxes.flatMap((box,j)=>j===i||coords[j][0]<0?[]:[{box,pos:coords[j]}]);
      const p=randomPosition(this.boxes[i],placed,this.truck,this.rng);
      if(p&&p.some((v,k)=>v!==coords[i][k])) {coords[i]=p;mutated=true;}
      else {
        // 빈 공간이 없는 배치도 탐색하도록 두 미고정 상자의 좌표를 교환한 뒤 유효성을 복구한다.
        const alternatives=coords.map((_,j)=>j).filter(j=>j!==i&&!this.fixed[this.boxes[j].id]);
        if(alternatives.length){const j=alternatives[this.rng.int(0,alternatives.length-1)];[coords[i],coords[j]]=[coords[j],coords[i]];mutated=true;}
      }
    }
    const prefix=a.loadOrder.slice(0,cut);
    const loadOrder=cross?[...prefix,...b.loadOrder.filter(id=>!prefix.includes(id))]:[...a.loadOrder];
    const mutableOrder=loadOrder.map((id,i)=>!this.fixed[id]?i:-1).filter(i=>i>=0);
    if(mutableOrder.length>1&&this.rng.next()<mutation){const i=mutableOrder[this.rng.int(0,mutableOrder.length-1)],j=mutableOrder[this.rng.int(0,mutableOrder.length-1)];[loadOrder[i],loadOrder[j]]=[loadOrder[j],loadOrder[i]];mutated=true;}
    // 유효한 복제·교차 좌표는 그대로 보존한다. 복구가 필요한 자식만 다시 구획화한다.
    const repair=()=>this.workspace?{...workspacePack(this.boxes,this.truck,this.workspace,this.rng,this.fixed),repaired:true}:this.rescuePack(coords);
    const result=this.spacePolicy?{coords,repaired:false,loadOrder}:useRepair?(validateLayout(this.boxes,coords,this.truck,this.fixed)?repair():{coords,repaired:false,loadOrder:this.boxes.map((b,i)=>({id:b.id,back:coords[i][1]+b.size[1],z:coords[i][2]})).sort((a,b)=>b.back-a.back||a.z-b.z).map(b=>b.id)}):pack(this.boxes,this.truck,this.rng,coords,this.fixed,true,this.requireFullAllocation);
    if(!result)return null;
    const workPlan=this.spacePolicy&&this.workspace?{version:1 as const,pickupOrder:[...loadOrder],bufferIds:this.boxes.filter((box,i)=>{if(this.fixed[box.id])return false;const parent=i<cut?a:b,held=!!(parent.workPlan?.optionalBufferIds??parent.workPlan?.bufferIds)?.includes(box.id),change=this.rng.next()<mutation;if(change)mutated=true;return change?!held:held;}).map(b=>b.id)}:undefined;
    if(workPlan){const staged=workPlan.bufferIds;workPlan.pickupOrder=[...staged,...loadOrder.filter(id=>!staged.includes(id))];}
    return {...result,loadOrder,workPlan,...(useRepair?{repairOrder:result.loadOrder}:{}),parents:cross?[a.id,b.id]:[a.id],operation:(cross?(mutated?'교차·변이':'교차'):(mutated?'변이':'선택 복제'))+(useRepair&&result.repaired?'·구획 복구':'')};
  }
  /** 기존 구획 후보가 부분 배치이면 최대 지지면 전략으로 복구한다. 성공 경로의 난수·후보는 보존한다. */
  private rescuePack(preferred?:Vec[]):ReturnType<typeof partitionPack> {
    const original=partitionPack(this.boxes,this.truck,this.rng,preferred);
    if(!this.priorityUnloading||original.coords.every(p=>p[0]>=0))return original;
    // 새 전략도 성공을 보장하지 않는다. 같은 실패에 수천 번 비싼 재계산을 하지 않는다.
    if(++this.diverseFailures>32)throw Error('다양한 전량 배치 전략으로 유효 집단을 생성하지 못했습니다. 전량 배치 가능성이 확인된 것은 아닙니다. 입력·짐칸·seed를 확인하세요. 현재 세대는 유지됩니다.');
    const alternative=supportSurfacePack(this.boxes,this.truck,this.rng,this.diverseFailures%2?0:4);
    if(alternative.coords.filter(p=>p[0]>=0).length>original.coords.filter(p=>p[0]>=0).length){return alternative;}return original;
  }
  /** 전량 상차를 검증한 뒤 웹 목적에서는 고정 우선도 순 하차 비용으로 평가한다. */
  *evaluateSteps(coords:Vec[],parents:string[],operation:string,repaired:boolean,loadOrder=this.boxes.map(b=>b.id),workPlan?:WorkPlan,preferArrival=true):Generator<void,Individual|null,void> {
    if(this.evaluations>=this.evaluationLimit)throw new EvaluationBudgetExhaustedError('후보 평가 예산을 사용했습니다.');
    this.evaluations++;
    const preferredOrder=loadOrder,preferredPlan=workPlan;
    if(this.conveyor&&this.workspace){const optional=workPlan?.optionalBufferIds??(workPlan?.conveyor?[]:workPlan?.bufferIds??[]);if(preferArrival)loadOrder=conveyorLoadingOrder(this.boxes,coords,this.conveyor,this.fixed,optional);workPlan=conveyorPlan(loadOrder,this.conveyor,workPlan,this.fixed);}
    if((this.requireFullAllocation||this.priorityUnloading)&&!completeSupportOrder(this.boxes,coords,loadOrder,this.fixed))return null;
    if(this.spacePolicy&&this.workspace)workPlan??={version:1,pickupOrder:[...loadOrder],bufferIds:[]};
    const {events:_,...evaluation}=workPlan&&this.workspace?simulateLogisticsLoading(this.boxes,coords,this.truck,loadOrder,this.fixed,false,this.workspace,this.spacePolicy,workPlan):simulateLoading(this.boxes,coords,this.truck,loadOrder,this.fixed,false,this.workspace,this.spacePolicy);
    if(!evaluation.valid){if(this.workspace)this.constraintReason=evaluation.reason;
      // 즉시 적재가 뒤쪽 접근을 막으면 부모의 공간 순서를 보관 작업으로 실현해 본다. 별도 후보 평가로 집계한다.
      if(this.conveyor&&this.workspace&&preferArrival){
        if(loadOrder.some((id,i)=>id!==preferredOrder[i])){const candidate=yield* this.evaluateSteps(coords,parents,operation+'·보관 순서 복구',repaired,preferredOrder,preferredPlan,false);if(candidate)return candidate;}
        const restored=conveyorSpatialOrder(this.boxes,coords,this.conveyor,this.truck,this.workspace,this.fixed);
        if(restored&&restored.some((id,i)=>id!==loadOrder[i])&&restored.some((id,i)=>id!==preferredOrder[i]))return yield* this.evaluateSteps(coords,parents,operation+'·접근 순서 복구',repaired,restored,preferredPlan,false);
      }
      return null;}
    this.allocationProgress.mostLoaded=Math.max(this.allocationProgress.mostLoaded,evaluation.loaded);
    if((this.requireFullAllocation||this.priorityUnloading)&&evaluation.loaded!==this.boxes.length)return null;
    // 보관 선택이 달라도 최종 좌표·상자 속성·작업 공간이 같으면 하차 물리는 같다.
    // 상차 작업은 매번 실행하고, 전량 하차로 검증한 동일 상태의 결과만 재사용한다.
    const key=this.priorityUnloading&&this.workspace&&this.spacePolicy?JSON.stringify([this.boxes,this.truck,this.workspace,evaluation.finalCoords]):null;
    let extra=key?this.unloadCache.get(key):undefined;
    if(extra){extra={...extra};this.searchMetrics.unloadCacheHits++;yield;}
    else if(this.priorityUnloading){
      const checked=yield* simulateSteps(this.boxes,evaluation.finalCoords,this.truck,false,true,this.workspace);
      const {events:_,...summary}=checked;extra=summary;
      if(key&&checked.valid&&checked.delivered===this.boxes.length){if(this.unloadCache.size>=64)this.unloadCache.delete(this.unloadCache.keys().next().value!);this.unloadCache.set(key,{...summary});}
    }
    if(extra&&(!extra.valid||extra.delivered!==this.boxes.length)){if(this.workspace)this.constraintReason=extra.reason;return null;}
    const unloading=extra?{valid:extra.valid,reason:extra.reason,moves:extra.moves,mass:extra.mass,delivered:extra.delivered}:undefined;
    this.searchMetrics.validCandidates++;
    const sources=this.population.filter(p=>parents.includes(p.id));
    const mutable=this.boxes.map((b,i)=>this.fixed[b.id]?-1:i).filter(i=>i>=0);
    const inheritance=this.spacePolicy&&sources.length&&mutable.length?mutable.filter(i=>sources.some(p=>p.coords[i].every((v,k)=>v===coords[i][k]))).length/mutable.length:undefined;
    if(inheritance!==undefined){this.inheritanceSum+=inheritance;this.searchMetrics.inheritance=this.inheritanceSum/++this.inheritanceSamples;}
    return {workPlan,...(unloading?{unloading,fitnessVersion:2 as const,unloadOrder:priorityOrder(this.boxes).map(b=>b.id)}:{}),id:`g${this.generation+1}-i${++this.serial}`,generation:this.generation+1,parents,operation,repaired,coords,loadOrder,evaluation,score:unloading?priorityFitness(evaluation,unloading,this.weights):loadingFitness(evaluation,this.weights),version:this.version,spacePolicy:this.spacePolicy,inheritance};
  }
  /** 독립 동기 호출도 동일 평가 경로를 사용한다. */
  evaluate(coords:Vec[],parents:string[],operation:string,repaired:boolean,loadOrder=this.boxes.map(b=>b.id)):Individual|null {const it=this.evaluateSteps(coords,parents,operation,repaired,loadOrder);let r=it.next();while(!r.done)r=it.next();return r.value;}
  /** 현재 할당의 전량 상차·우선순 전량 하차를 마친 개체만 세대와 부모 풀에 허용한다. */
  private completedUnloading(p:Individual,order:number[]):boolean {
    return (!p.workPlan||!!p.evaluation.logistics&&p.evaluation.logistics.supplyRemaining===0&&p.evaluation.logistics.storageRemaining===0)&&!depthViolation(this.boxes,p.coords,this.spacePolicy)&&Object.entries(this.fixed).every(([id,pos])=>p.coords[this.boxes.findIndex(b=>b.id===+id)]?.every((v,k)=>v===pos[k]))&&p.evaluation.valid&&p.evaluation.loaded===order.length&&p.evaluation.unloadedIds.length===0&&!!p.unloading?.valid&&p.unloading.delivered===order.length&&p.unloadOrder?.length===order.length&&order.every((id,i)=>p.unloadOrder![i]===id);
  }
  /** 개체 한 번 시도마다 양보하여 Worker가 정지·취소 메시지를 처리하게 한다. */
  *next():Generator<void,Generation,void> {
    const start=performance.now(),next:Individual[]=[],mustLoad=this.requireFullAllocation||this.priorityUnloading,order=this.priorityUnloading?priorityOrder(this.boxes).map(b=>b.id):[];let attempts=0,accepted=0,rescueInitial=false;
    this.allocationProgress={ready:0,attempts:0,mostLoaded:0};
    if(this.spacePolicy){const reason=impossibleDepth(this.boxes,this.spacePolicy);if(reason)throw new GenerationSearchExhaustedError(reason);}
    if(mustLoad){
      if(this.boxes.some(b=>b.size.some((v,i)=>v>[this.truck.width,this.truck.depth,this.truck.height][i])))throw new GenerationSearchExhaustedError('할당 상자 중 짐칸 치수를 넘는 상자가 있어 전부 배치할 수 없습니다. 초기화 후 입력을 조정하세요.');
      if(this.boxes.reduce((n,b)=>n+b.size[0]*b.size[1]*b.size[2],0)>this.truck.width*this.truck.depth*this.truck.height)throw new GenerationSearchExhaustedError('할당 상자의 총부피가 짐칸보다 큽니다. 다음 세대로 넘어가지 않습니다. 초기화 후 할당 개수를 줄이세요.');
    }
    const eligible=this.priorityUnloading?this.population.filter(p=>this.completedUnloading(p,order)):this.requireFullAllocation?this.population.filter(p=>p.evaluation.loaded===this.boxes.length):this.population;
    const parents=this.priorityUnloading?eligible:this.population,hasParents=parents.length>0;
    rescueInitial=this.priorityUnloading&&!!this.seedLayout&&!hasParents&&!Object.keys(this.fixed).length;
    if(eligible.length) {
      const best=eligible.reduce((a,b)=>a.score>=b.score?a:b);
      next.push({...best,id:`g${this.generation+1}-i${++this.serial}`,generation:this.generation+1,parents:[best.id],operation:'엘리트',coords:best.coords.map(p=>[...p] as Vec)});
      this.allocationProgress.ready=next.length;this.allocationProgress.mostLoaded=best.evaluation.loaded;
    }
    while(next.length<this.settings.population) {
      if(++attempts>this.settings.population*120) throw new GenerationSearchExhaustedError(`${this.priorityUnloading?'전량 상차·우선순 전량 하차':'할당'} 조건을 만족하는 유효 집단을 생성하지 못했습니다 (${next.length}/${this.settings.population}). 현재 세대는 유지됩니다. 초기화 후 입력·적재함·고정 배치를 확인하세요.${this.constraintReason?' 최근 제약 위반: '+this.constraintReason:''}`);
      this.allocationProgress.attempts=attempts;
      const largePopulation=this.boxes.length>=50&&this.settings.population>8;
      const initialReuse=!!this.spacePolicy&&!hasParents&&next.length>0&&(attempts%3===0||largePopulation&&next.length>=4);
      const initialSeed=initialReuse?next[(attempts-1)%next.length]:undefined;
      if(initialReuse)this.searchMetrics.seedCopies++;
      const roundSeed=!hasParents?this.roundSeeds[(attempts-1)%this.roundSeeds.length]:undefined;
      // 계승 좌표부터 추가 상자를 배치한다. 반복 실패 시 미확정 부모 좌표 일부만 변이하고 실제 확정 좌표는 유지한다.
      const mutable=roundSeed?this.rng.shuffle(this.boxes.slice(0,roundSeed.coords.length).filter(b=>!this.fixed[b.id])):[];
      const released=new Set(attempts>8?mutable.slice(0,Math.min(mutable.length,1+Math.floor((attempts-9)/4))).map(b=>b.id):[]);
      const inherited=roundSeed?(initialSeed?{coords:initialSeed.coords.map(p=>[...p] as Vec),loadOrder:[...initialSeed.loadOrder],repaired:false}:yield* accessiblePackSteps(this.boxes,this.truck,this.rng,{...Object.fromEntries(this.boxes.slice(0,roundSeed.coords.length).filter(b=>!released.has(b.id)).map(b=>[b.id,roundSeed.coords[this.boxes.indexOf(b)]])),...this.fixed},this.workspace,this.spacePolicy,this.conveyor?.order)):null;
      const workspaceCandidate=roundSeed?inherited:this.spacePolicy&&(!hasParents||attempts%(largePopulation?25:3)===0)?(initialSeed?{coords:initialSeed.coords.map(p=>[...p] as Vec),loadOrder:[...initialSeed.loadOrder],repaired:false}:yield* this.regenerationCandidate()):this.workspace&&(!hasParents||attempts%3===0)
        ? (!hasParents&&this.workspaceSeed&&attempts%2===1?{...this.workspaceSeed,repaired:false}:workspacePack(this.boxes,this.truck,this.workspace,this.rng,this.fixed))
        : null;
      const child=hasParents&&!workspaceCandidate?this.offspring(parents):null;
      // 최초 시도가 실패해 완전 후보가 하나도 없을 때만 초기화 전략을 전환한다.
      // 기존 초기 집단이 바로 생성되는 입력은 후보·난수 순서를 그대로 유지한다.
      rescueInitial ||= !hasParents&&mustLoad&&attempts>1&&!next.length&&!Object.keys(this.fixed).length;
      const rescue=rescueInitial;
      if(rescue)this.partitionMode=true;
      const candidate=workspaceCandidate??(hasParents?child:rescue?this.rescuePack():(yield* packSteps(this.boxes,this.truck,this.rng,attempts===1?this.seedLayout:undefined,this.fixed,true,mustLoad,mustLoad)));
      if(candidate) {
        const workPlan=roundSeed?.workPlan?repairWorkPlan(candidate.loadOrder??this.boxes.map(b=>b.id),roundSeed.workPlan,this.fixed):child?.workPlan??(this.spacePolicy&&this.workspace?{version:1 as const,pickupOrder:[...(candidate.loadOrder??this.boxes.map(b=>b.id))],bufferIds:[] as number[]}:undefined);
        if(workPlan&&!child&&(attempts%4===0||largePopulation&&initialReuse&&attempts%2===0)){const mutable=workPlan.pickupOrder.filter(id=>!this.fixed[id]),id=mutable[largePopulation&&initialReuse?(attempts*7)%mutable.length:1];if(id!==undefined){workPlan.bufferIds=[id];workPlan.pickupOrder=[id,...workPlan.pickupOrder.filter(n=>n!==id)];}}
        this.allocationProgress.mostLoaded=Math.max(this.allocationProgress.mostLoaded,candidate.coords.filter(p=>p[0]>=0).length);
        let p=yield* this.evaluateSteps(candidate.coords,roundSeed?[roundSeed.id]:child?.parents??[],roundSeed?'100점 회차 계승·40개 추가':child?.operation??(initialReuse?'초기 유효 배치 계승':rescue?'초기 구획 배치':'초기 무작위'),candidate.repaired,child?.loadOrder??candidate.loadOrder??this.rng.shuffle(this.boxes.map(b=>b.id)),workPlan);
        // 완전 적재가 가능한 좌표라면 순서 유전자 복구도 시도한다. 평가기는 주어진 순서를 그대로 실행한다.
        if(!p&&mustLoad&&candidate.coords.every(v=>v[0]>=0)){
          const order=child?.repairOrder??loadingOrder(this.boxes,candidate.coords,this.truck,this.fixed)??(this.priorityUnloading&&!Object.keys(this.fixed).length?dependencyLoadingOrder(this.boxes,candidate.coords):null);
          if(order){
            const aisleById=new Map(this.workspace?this.boxes.map((box,i)=>[box.id,inAisle(box,candidate.coords[i],this.truck,this.workspace!)]):[]);
            const sorted=this.spacePolicy?order.filter(id=>!this.fixed[id]):order.filter(id=>!this.fixed[id]).sort((a,b)=>Number(aisleById.get(a)??false)-Number(aisleById.get(b)??false));
            p=yield* this.evaluateSteps(candidate.coords,roundSeed?[roundSeed.id]:child?.parents??[],`${roundSeed?'100점 회차 계승':child?.operation??'초기 무작위'}·상차순서 복구`,candidate.repaired,[...this.boxes.filter(b=>this.fixed[b.id]).map(b=>b.id),...sorted],workPlan?repairWorkPlan([...this.boxes.filter(b=>this.fixed[b.id]).map(b=>b.id),...sorted],workPlan,this.fixed):undefined);
          }
        }
        if(!p&&!roundSeed&&this.spacePolicy&&!(!hasParents&&next.length>0&&this.boxes.length>=50&&this.settings.population>8)&&(!hasParents||!!child)){
          this.searchMetrics.repairCandidates++;
          const scope=repairScope(this.boxes,candidate.coords,this.truck,this.fixed,this.spacePolicy,this.workspace,child?.loadOrder??candidate.loadOrder);
          // 위반 범위에 해당하는 부모의 실제 유효 좌표를 먼저 복원한다.
          // 무관한 자식 좌표와 확정 좌표는 유지하며 공통 전량 평가를 다시 거친다.
          for(const source of parents.filter(parent=>child?.parents.includes(parent.id))){
            if(p)break;
            const restored=candidate.coords.map((pos,i)=>[...(scope.has(this.boxes[i].id)?source.coords[i]:pos)] as Vec);
            if(validateLayout(this.boxes,restored,this.truck,this.fixed)||depthViolation(this.boxes,restored,this.spacePolicy))continue;
            this.searchMetrics.repairAttempts++;
            p=yield* this.evaluateSteps(restored,child!.parents,child!.operation+'·부모 좌표 부분 복구',true,source.loadOrder,workPlan?repairWorkPlan(source.loadOrder,workPlan,this.fixed):undefined);
            if(p)this.searchMetrics.repairSuccesses++;
          }
          for(let retry=0;retry<3&&!p;retry++){
            const repaired=yield* partialRepairSteps(this.boxes,candidate.coords,this.truck,this.fixed,this.rng,this.workspace,this.spacePolicy,scope,this.boxes.length>=50?8:Infinity);
            if(!repaired)break;
            this.searchMetrics.repairAttempts++;
            p=yield* this.evaluateSteps(repaired.coords,child?.parents??[],(child?.operation??'초기 배치')+'·부분 복구',true,repaired.loadOrder,workPlan?repairWorkPlan(repaired.loadOrder,workPlan,this.fixed):undefined);
            if(p)this.searchMetrics.repairSuccesses++;
            yield;
          }
          if(!p){const fresh=yield* this.regenerationCandidate();if(fresh)p=yield* this.evaluateSteps(fresh.coords,[],'전체 재생성',true,fresh.loadOrder);}
        }
        if(!p&&largePopulation&&hasParents&&workspaceCandidate&&this.spacePolicy){
          const fresh=yield* this.regenerationCandidate();
          if(fresh)p=yield* this.evaluateSteps(fresh.coords,[],'전체 재생성',true,fresh.loadOrder);
        }
        if(p&&(!this.priorityUnloading||this.completedUnloading(p,order))) {this.diverseFailures=0;next.push(p);accepted++;this.allocationProgress.ready=next.length;}
      }else {if(this.evaluations>=this.evaluationLimit)throw new EvaluationBudgetExhaustedError('후보 평가 예산 소진');this.evaluations++;}
      yield;
    }
    // 모든 후보 수집 후에도 전량 하차 조건을 재검사한 다음에만 집단·세대 번호를 함께 확정한다.
    if(this.priorityUnloading&&!next.every(p=>this.completedUnloading(p,order)))throw Error('전량 하차를 완료하지 못한 개체가 있어 다음 세대를 확정할 수 없습니다.');
    this.population=next;this.generation++;
    return {...(this.priorityUnloading?{objective:'priority-unload' as const}:{}),number:this.generation,individuals:next,best:Math.max(...next.map(p=>p.score)),mean:next.reduce((a,b)=>a+b.score,0)/next.length,version:this.version,attempts,accepted,evaluations:this.evaluations,elapsed:performance.now()-start,...(this.spacePolicy?{spacePolicy:this.spacePolicy,searchMetrics:{...this.searchMetrics}}:{})};
  }
  /** 현재 집단만 새 가중치로 평가한다. 이전 세대 스냅샷은 수정하지 않는다. */
  reweight(weights:Weights):Individual[] {
    validateConfig(this.boxes,this.truck,this.settings,weights);this.weights={...weights};this.version++;
    this.population=this.population.map(p=>({...p,score:this.priorityUnloading&&p.unloading?priorityFitness(p.evaluation,p.unloading,weights):loadingFitness(p.evaluation,weights),version:this.version}));return this.population;
  }
}
/** 동기 테스트·실험에서 세대 생성기를 끝까지 진행한다. */
export function finishGeneration(engine:Engine):Generation { const iter=engine.next();let r=iter.next();while(!r.done)r=iter.next();return r.value; }
