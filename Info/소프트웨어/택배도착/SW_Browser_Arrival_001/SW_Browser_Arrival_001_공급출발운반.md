# 순차 도착·보관 재검사의 공급/보관 외부 운반 연결

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Arrival_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 순차 도착·보관 재검사의 공급/보관 외부 운반 연결 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

ID별 공급 위치를 보존하고 외부 경로가 검증된 load/store 이벤트를 기록함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/simulation/arrival.ts (21행부터 88행 발췌)

```typescript
}
/** 무작위 도착·40개 대기·확정 적재 좌표를 관리한다. SW_Browser_Arrival_001 */
export class Arrival {
  order:Box[];cursor=0;waiting:Box[]=[];loaded:Box[]=[];fixed:Record<number,Vec>={};log:string[]=[];
  stored:Placed[]=[];events:MoveEvent[]=[];revision=0;private checked=-1;private local=false;private checkedConfig='';
  constructor(boxes:Box[],seed:number) {this.order=new Random(seed).shuffle(boxes);}
  /** 한 상자를 도착시킨다. 공간이 가득 찼으면 원본 순서를 보존하며 보류한다. */
  receive():boolean {
    if(this.cursor>=this.order.length||this.waiting.length>=40)return false;
    const box=this.order[this.cursor++];this.waiting.push(box);this.revision++;this.log.push(`도착 ${this.cursor} · 상자 #${box.id}`);return true;
  }
  /** 현재 알고 있는 물량만 순서 조정/선제 보관한다. 사용자 상차 동작에서 호출하며 전체 GA는 재실행하지 않는다. */
  process(truck:Truck,workspace:Workspace,factor:number):{loaded:number;stored:number;complete:boolean;reason:string} {
    this.local=true;const config=JSON.stringify([truck,workspace,factor]);if(this.checked===this.revision&&config===this.checkedConfig)return {loaded:0,stored:this.stored.length,complete:this.complete(truck,workspace,factor),reason:'상태 변화가 없어 재검사를 중단했습니다.'};
    const policy=createSpacePolicy(this.order,truck,factor),before=structuredClone({waiting:this.waiting,stored:this.stored,loaded:this.loaded,fixed:this.fixed,events:this.events,revision:this.revision,log:this.log});
    const supply=supplyLayout(this.order,truck,workspace);
    const outside=()=>[...this.waiting.map(box=>({box,pos:supply.positions[box.id]})),...this.stored];
    const transport=(box:Box,from:Vec,to:Vec,inner:Vec[])=>connectTransport(box,from,to,inner,'in',outside(),truck,workspace,supply);
    let added=0,reason='';
    try{
      let changed=true;
      while(changed){
        changed=false;
        const pending=[...this.waiting,...this.stored.map(p=>p.box)].sort((a,b)=>b.priority-a.priority||b.weight-a.weight||a.id-b.id);
        for(const box of pending){
          const placed=this.loaded.map(box=>({box,pos:this.fixed[box.id]}));
          const other=pending.filter(b=>b.id!==box.id&&!this.fixed[b.id]);
          const choices=accessiblePositions(box,placed,truck,workspace,policy);
          let movement:{boxPath:Vec[];workerPath:Vec[]}|null=null;let chosen:Vec|undefined;let defer='적재 가능한 위치가 없습니다.';
          for(const pos of choices){
            const next=[...placed,{box,pos}];
            if(gapWitness(next,other,truck,workspace,policy)===null){defer='허용 간격을 채울 알려진 상자가 없습니다.';continue;}
            // 알려진 후순위 상자의 실제 적재 후보가 새 상자의 하차 경로를 막는지 확인한다.
            if(forecastBlocker(box,pos,placed,other,truck,workspace,policy)!==null){defer='알려진 후순위 상자에 의해 하차 경로가 막힐 수 있습니다.';continue;}
            const check=simulate(next.map(p=>p.box),next.map(p=>p.pos),truck,false,true,workspace);
            if(!check.valid){defer=check.reason;continue;}
            const staged=this.stored.find(p=>p.box.id===box.id),inner=workerRoute({box,pos},placed,truck,workspace);
            movement=inner?transport(box,staged?.pos??supply.positions[box.id],pos,inner):null;
            if(!movement){defer='공급 또는 보관 구역에서 짐칸까지 외부 운반 경로가 없습니다.';continue;}
            chosen=pos;break;
          }
          if(chosen){
            const staged=this.stored.find(p=>p.box.id===box.id);
            this.events.push({kind:'load',boxId:box.id,from:staged?.pos??supply.positions[box.id],to:chosen,moves:0,mass:0,...movement,fromZone:staged?'storage':'supply',toZone:'truck',storage:staged?.pos});
            this.fixed[box.id]=[...chosen];this.loaded.push(box);this.waiting=this.waiting.filter(b=>b.id!==box.id);this.stored=this.stored.filter(p=>p.box.id!==box.id);this.revision++;added++;changed=true;
            this.log.push(`로컬 상차 확정 #${box.id}${staged?' · 보관장 자리 해제':''}`);
          }else if(!this.stored.some(p=>p.box.id===box.id)){
            const offset:Vec=[(box.size[0]-workspace.workerWidth-2*workspace.clearance)/2,-workspace.workerDepth-2*workspace.clearance,0],from=supply.positions[box.id];let boxPath:Vec[]|null=null;
            const spot=storagePosition(box,this.stored,workspace,pos=>!!(boxPath=outsideRoute(box,from,pos,outside(),truck,workspace,offset,supply)));
            if(spot){this.stored.push({box,pos:spot});this.waiting=this.waiting.filter(b=>b.id!==box.id);this.events.push({kind:'store',boxId:box.id,from,to:spot,storage:spot,moves:0,mass:0,fromZone:'supply',toZone:'storage',boxPath:boxPath??undefined,workerPath:(boxPath as Vec[]|null)?.map(p=>[p[0]+offset[0],p[1]+offset[1],0])});this.revision++;this.log.push(`임시 보관 #${box.id} · ${defer}`);}
            else reason='임시 보관장이 포화되어 대기 목록에 남겼습니다.';
          }
        }
      }
      // 마지막 도착 후 남은 미적재는 실패 상태로 유지한다. 이미 적재 확정한 좌표는 되돌리지 않는다.
      const placed=this.loaded.map(box=>({box,pos:this.fixed[box.id]}));
      if(this.cursor===this.order.length&&this.loaded.length===this.order.length&&!validGaps(placed,truck,workspace))throw Error('최종 간격 위반으로 이번 상차를 취소했습니다.');
    }catch(error){Object.assign(this,before);reason=String((error as Error).message);added=0;}
    this.checked=this.revision;
    this.checkedConfig=config;
    return {loaded:added,stored:this.stored.length,complete:this.complete(truck,workspace,factor),reason:reason||((this.waiting.length||this.stored.length)?'미적재 물량이 남아 있습니다.':'현재 도착 물량 상차 완료')};
  }
  /** 새 상태가 생긴 경우에만 자동으로 보관 물량을 재검사한다. */
  recheck(truck:Truck,workspace:Workspace,factor:number){if(this.local)return this.process(truck,workspace,factor);return null;}
  /** 전체 도착·대기/보관 해소·전량 하차를 모두 확인한다. */
  complete(truck:Truck,workspace?:Workspace,factor?:number):boolean {
    if(this.cursor!==this.order.length||this.waiting.length||this.stored.length||this.loaded.length!==this.order.length)return false;
    const policy=factor===undefined?undefined:createSpacePolicy(this.order,truck,factor),coords=this.loaded.map(b=>this.fixed[b.id]);
```

## 변경 전후·검증·한계

변경 전: 도착 물량의 공급 좌표와 외부 운반이 기록되지 않음. 변경 후: ID별 공급 위치를 보존하고 외부 경로가 검증된 load/store 이벤트를 기록함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/택배도착/SW_Browser_Arrival_001/day/2026-12-07_215436_SW_Browser_Arrival_001_세공간작업계획구현.md
