# 보관 선택 유전과 첫 세대 부분 복구

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Evolution_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 보관 선택 유전과 첫 세대 부분 복구 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

상자별 보관 선택을 교차·변이/순서 복구에 유지하고 초기 후보도 최대3회 복구함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/ga/engine.ts (71행부터 110행 발췌)

```typescript
    if(mutableOrder.length>1&&this.rng.next()<mutation){const i=mutableOrder[this.rng.int(0,mutableOrder.length-1)],j=mutableOrder[this.rng.int(0,mutableOrder.length-1)];[loadOrder[i],loadOrder[j]]=[loadOrder[j],loadOrder[i]];mutated=true;}
    // 유효한 복제·교차 좌표는 그대로 보존한다. 복구가 필요한 자식만 다시 구획화한다.
    const repair=()=>this.workspace?{...workspacePack(this.boxes,this.truck,this.workspace,this.rng,this.fixed),repaired:true}:this.rescuePack(coords);
    const result=this.spacePolicy?{coords,repaired:false,loadOrder}:useRepair?(validateLayout(this.boxes,coords,this.truck,this.fixed)?repair():{coords,repaired:false,loadOrder:this.boxes.map((b,i)=>({id:b.id,back:coords[i][1]+b.size[1],z:coords[i][2]})).sort((a,b)=>b.back-a.back||a.z-b.z).map(b=>b.id)}):pack(this.boxes,this.truck,this.rng,coords,this.fixed,true,this.requireFullAllocation);
    if(!result)return null;
    const workPlan=this.spacePolicy&&this.workspace?{version:1 as const,pickupOrder:[...loadOrder],bufferIds:this.boxes.filter((box,i)=>{if(this.fixed[box.id])return false;const parent=i<cut?a:b,held=!!parent.workPlan?.bufferIds.includes(box.id),change=this.rng.next()<mutation;if(change)mutated=true;return change?!held:held;}).map(b=>b.id)}:undefined;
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
  *evaluateSteps(coords:Vec[],parents:string[],operation:string,repaired:boolean,loadOrder=this.boxes.map(b=>b.id),workPlan?:WorkPlan):Generator<void,Individual|null,void> {
    if(this.evaluations>=this.evaluationLimit)throw new EvaluationBudgetExhaustedError('후보 평가 예산을 사용했습니다.');
    this.evaluations++;
    if((this.requireFullAllocation||this.priorityUnloading)&&!completeSupportOrder(this.boxes,coords,loadOrder,this.fixed))return null;
    if(this.spacePolicy&&this.workspace)workPlan??={version:1,pickupOrder:[...loadOrder],bufferIds:[]};
    const {events:_,...evaluation}=workPlan&&this.workspace?simulateLogisticsLoading(this.boxes,coords,this.truck,loadOrder,this.fixed,false,this.workspace,this.spacePolicy,workPlan):simulateLoading(this.boxes,coords,this.truck,loadOrder,this.fixed,false,this.workspace,this.spacePolicy);
    if(!evaluation.valid){if(this.workspace)this.constraintReason=evaluation.reason;return null;}
    this.allocationProgress.mostLoaded=Math.max(this.allocationProgress.mostLoaded,evaluation.loaded);
    if((this.requireFullAllocation||this.priorityUnloading)&&evaluation.loaded!==this.boxes.length)return null;
    const extra=this.priorityUnloading?yield* simulateSteps(this.boxes,evaluation.finalCoords,this.truck,false,true,this.workspace):null;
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
```

### src/ga/engine.ts (145행부터 183행 발췌)

```typescript
      if(rescue)this.partitionMode=true;
      const candidate=workspaceCandidate??(hasParents?child:rescue?this.rescuePack():(yield* packSteps(this.boxes,this.truck,this.rng,attempts===1?this.seedLayout:undefined,this.fixed,true,mustLoad,mustLoad)));
      if(candidate) {
        const workPlan=child?.workPlan??(this.spacePolicy&&this.workspace?{version:1 as const,pickupOrder:[...(candidate.loadOrder??this.boxes.map(b=>b.id))],bufferIds:[] as number[]}:undefined);
        if(workPlan&&!child&&attempts%4===0){const id=workPlan.pickupOrder.filter(id=>!this.fixed[id])[1];if(id!==undefined){workPlan.bufferIds=[id];workPlan.pickupOrder=[id,...workPlan.pickupOrder.filter(n=>n!==id)];}}
        this.allocationProgress.mostLoaded=Math.max(this.allocationProgress.mostLoaded,candidate.coords.filter(p=>p[0]>=0).length);
        let p=yield* this.evaluateSteps(candidate.coords,child?.parents??[],child?.operation??(initialReuse?'초기 유효 배치 계승':rescue?'초기 구획 배치':'초기 무작위'),candidate.repaired,child?.loadOrder??candidate.loadOrder??this.rng.shuffle(this.boxes.map(b=>b.id)),workPlan);
        // 완전 적재가 가능한 좌표라면 순서 유전자 복구도 시도한다. 평가기는 주어진 순서를 그대로 실행한다.
        if(!p&&mustLoad&&candidate.coords.every(v=>v[0]>=0)){
          const order=child?.repairOrder??loadingOrder(this.boxes,candidate.coords,this.truck,this.fixed)??(this.priorityUnloading&&!Object.keys(this.fixed).length?dependencyLoadingOrder(this.boxes,candidate.coords):null);
          if(order){
            const aisleById=new Map(this.workspace?this.boxes.map((box,i)=>[box.id,inAisle(box,candidate.coords[i],this.truck,this.workspace!)]):[]);
            const sorted=this.spacePolicy?order.filter(id=>!this.fixed[id]):order.filter(id=>!this.fixed[id]).sort((a,b)=>Number(aisleById.get(a)??false)-Number(aisleById.get(b)??false));
            p=yield* this.evaluateSteps(candidate.coords,child?.parents??[],`${child?.operation??'초기 무작위'}·상차순서 복구`,candidate.repaired,[...this.boxes.filter(b=>this.fixed[b.id]).map(b=>b.id),...sorted],workPlan?repairWorkPlan([...this.boxes.filter(b=>this.fixed[b.id]).map(b=>b.id),...sorted],workPlan,this.fixed):undefined);
          }
        }
        if(!p&&this.spacePolicy){
          this.searchMetrics.repairCandidates++;
          const scope=repairScope(this.boxes,candidate.coords,this.truck,this.fixed,this.spacePolicy,this.workspace,child?.loadOrder??candidate.loadOrder);
          for(let retry=0;retry<3&&!p;retry++){
            const repaired=yield* partialRepairSteps(this.boxes,candidate.coords,this.truck,this.fixed,this.rng,this.workspace,this.spacePolicy,scope);
            if(!repaired)break;
            this.searchMetrics.repairAttempts++;
            p=yield* this.evaluateSteps(repaired.coords,child?.parents??[],(child?.operation??'초기 배치')+'·부분 복구',true,repaired.loadOrder,workPlan?repairWorkPlan(repaired.loadOrder,workPlan,this.fixed):undefined);
            if(p)this.searchMetrics.repairSuccesses++;
            yield;
          }
          if(!p){const fresh=yield* accessiblePackSteps(this.boxes,this.truck,this.rng,this.fixed,this.workspace,this.spacePolicy);p=yield* this.evaluateSteps(fresh.coords,[],'전체 재생성',true,fresh.loadOrder);}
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
```

### src/ga/partialRepair.ts (1행부터 47행 발췌)

```typescript
import type {Box,Truck,Vec} from '../domain/model';
import {Random} from '../domain/model';
import {fits,supported,type Placed} from '../domain/packing';
import {accessiblePackSteps} from '../domain/accessiblePacking';
import {depthViolation,type SpacePolicy} from '../domain/spacePolicy';
import type {Workspace} from '../domain/workspace';
import {validGaps,workerRoute} from '../domain/workspace';
import {dependencyLoadingOrder} from '../domain/supportPacking';

/** 위반과 지지 의존에 속한 미고정 상자만 골라 정상 좌표를 잠근다. */
export function repairScope(boxes:Box[],coords:Vec[],truck:Truck,fixed:Record<number,Vec>,policy?:SpacePolicy,workspace?:Workspace,order=boxes.map(b=>b.id)):Set<number> {
 const all=boxes.map((box,i)=>({box,pos:coords[i]})),affected=new Set<number>();
 for(const p of all)if(!p.pos||!fits(p.box,p.pos,all.filter(q=>q!==p&&q.pos?.[0]>=0),truck))affected.add(p.box.id);
 if(depthViolation(boxes,coords,policy)){
  const front=Math.min(...coords.filter(p=>p[0]>=0).map(p=>p[1]));
  all.filter(p=>p.pos[1]===front).forEach(p=>affected.add(p.box.id));
 }
 if(workspace&&coords.every(p=>p?.[0]>=0)){
  const loaded:Placed[]=all.filter(p=>fixed[p.box.id]);
  for(const id of order){const p=all.find(p=>p.box.id===id);if(!p||fixed[id])continue;const blockers:number[]=[];
   if(!workerRoute(p,loaded,truck,workspace,blockers)){affected.add(id);blockers.forEach(id=>affected.add(id));}
   loaded.push(p);
  }
  if(!validGaps(all,truck,workspace))for(const p of all)if(validGaps(all.filter(q=>q!==p),truck,workspace))affected.add(p.box.id);
 }
 let changed=true;
 while(changed){changed=false;const rest=all.filter(p=>!affected.has(p.box.id));for(const p of rest)if(!supported(p,rest)){affected.add(p.box.id);changed=true;}}
 for(const id of Object.keys(fixed))affected.delete(+id);
 return affected;
}
/** 복구 시도마다 원상태에서 시작한다. 반환 후보도 공통 평가기를 통과해야 한다. */
export function* partialRepairSteps(boxes:Box[],coords:Vec[],truck:Truck,fixed:Record<number,Vec>,rng:Random,workspace?:Workspace,policy?:SpacePolicy,scope=repairScope(boxes,coords,truck,fixed,policy,workspace)) {
 const keep:Record<number,Vec>={...fixed};
 boxes.forEach((b,i)=>{if(!scope.has(b.id)&&coords[i]?.[0]>=0)keep[b.id]=[...coords[i]];});
 if(!scope.size)return null;
 const result=yield* accessiblePackSteps(boxes,truck,rng,keep,workspace,policy),order=dependencyLoadingOrder(boxes,result.coords);
 return {...result,...(order?{loadOrder:[...boxes.filter(b=>fixed[b.id]).map(b=>b.id),...order.filter(id=>!fixed[id])]}:{}),repaired:true};
}
/** 독립 동기 호출은 같은 복구 생성기를 소비한다. Worker는 단계별로 실행해 정지 메시지를 처리한다. */
export function partialRepair(...args:Parameters<typeof partialRepairSteps>){
 const iterator=partialRepairSteps(...args);let step=iterator.next();while(!step.done)step=iterator.next();return step.value;
}
/** 미고정 수가 줄어도 기대 변이 수를 유지한다. 고정 상자 0개는 난수도 소비하지 않는다. */
export function effectiveMutation(base:number,total:number,unfixed:number,mode:'fixed'|'unfixed'='fixed'):number {
 return unfixed===0?0:mode==='unfixed'?Math.min(1,base*total/unfixed):base;
}

```

## 변경 전후·검증·한계

변경 전: 초기 후보에 부분 복구가 적용되지 않고 보관 선택 유전자가 없음. 변경 후: 상자별 보관 선택을 교차·변이/순서 복구에 유지하고 초기 후보도 최대3회 복구함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/진화계산/SW_Browser_Evolution_001/day/2026-12-07_215436_SW_Browser_Evolution_001_세공간작업계획구현.md
