# 하차 임시 반출·복귀의 유한 창고와 외부 경로 검사

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Unloading_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 하차 임시 반출·복귀의 유한 창고와 외부 경로 검사 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

반출 때 접근 가능한 슬롯을 예약하고 복귀 때 해제하며 실패 동작을 롤백함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/simulation/priorityUnload.ts (1행부터 107행 발췌)

```typescript
import {connectTransport} from '../domain/logistics';
import {Random,type Box,type Vec,type Truck,type Evaluation,type MoveEvent} from '../domain/model';
import {validateLayout,interval,supported,partitionPack,type Placed} from '../domain/packing';
import {priorityOrder} from '../domain/priority';import {freeRegions,occupy,type Region} from '../domain/spaces';

import {storagePosition,workerRoute,type Workspace} from '../domain/workspace';

/** 하차 동안 현재 위치의 관계만 갱신한다. 활성 비트로 임시 이동을 표현해 전 배열 복제를 줄인다. */
export function* priorityUnloadSteps(boxes:Box[],coords:Vec[],truck:Truck,trace=true,workspace?:Workspace):Generator<void,Evaluation,void>{
 const reason=validateLayout(boxes,coords,truck),result:Evaluation={valid:!reason,reason:reason??'',moves:0,mass:0,delivered:0,events:[]};if(reason)return result;
 if(new Set(boxes.map(b=>b.id)).size!==boxes.length||boxes.some(b=>!Number.isFinite(b.priority)||b.priority<1||b.priority>5)){result.valid=false;result.reason='상자 ID 또는 우선도(1–5)가 올바르지 않습니다.';return result;}
 const n=boxes.length,index=new Map(boxes.map((b,i)=>[b.id,i])),active=new Uint8Array(n).fill(1),delivered=new Uint8Array(n),block=new Uint8Array(n*n),support=new Uint8Array(n*n),full=new Uint8Array(n*n);
 let stored:Placed[]=[];let storageBlocked=false;
 let pos=coords.map(p=>[...p] as Vec),stamp=boxes.map((_,i)=>i),serial=n,activeCount=n;
 const heights=new Map<number,number>();
 const height=(i:number,delta:number)=>{const z=pos[i][2]+boxes[i].size[2],count=(heights.get(z)??0)+delta;if(count)heights.set(z,count);else heights.delete(z);};
 const relation=(i:number,j:number)=>{
  const a=pos[i],b=pos[j],as=boxes[i].size,bs=boxes[j].size,xy=interval(a[0],as[0],b[0],bs[0])&&interval(a[1],as[1],b[1],bs[1]),at=i*n+j;
  block[at]=+(i!==j&&b[1]<a[1]&&interval(a[0],as[0],b[0],bs[0])&&interval(a[2],as[2],b[2],bs[2]));
  support[at]=+(i!==j&&a[2]===b[2]+bs[2]&&xy);full[at]=+(!!support[at]&&b[0]<=a[0]&&b[0]+bs[0]>=a[0]+as[0]&&b[1]<=a[1]&&b[1]+bs[1]>=a[1]+as[1]);
 };
 const rebuild=()=>{heights.clear();activeCount=0;for(let i=0;i<n;i++){if(active[i]){height(i,1);activeCount++;}for(let j=0;j<n;j++)relation(i,j);}};rebuild();
 const object=(i:number):Placed=>({box:boxes[i],pos:pos[i]});
 const isSupported=(i:number,ignore=-1)=>{if(pos[i][2]===0)return true;const parts:Placed[]=[];for(let j=0;j<n;j++)if(j!==ignore&&active[j]&&support[i*n+j]){if(full[i*n+j])return true;parts.push(object(j));}return parts.length>1&&supported(object(i),parts);};
 const canInsert=(i:number,p:Vec)=>{
  const size=boxes[i].size;if(p[0]<0||p[1]<0||p[2]<0||p[0]+size[0]>truck.width||p[1]+size[1]>truck.depth||p[2]+size[2]>truck.height)return false;
  let supportedWhole=p[2]===0;const parts:Placed[]=[];
  for(let j=0;j<n;j++)if(active[j]){
   const b=pos[j],bs=boxes[j].size,overlapX=interval(p[0],size[0],b[0],bs[0]);
   if(overlapX&&interval(p[2],size[2],b[2],bs[2])&&((!workspace&&b[1]<p[1])||interval(p[1],size[1],b[1],bs[1])))return false;
   if(!supportedWhole&&b[2]+bs[2]===p[2]&&overlapX&&interval(p[1],size[1],b[1],bs[1])){if(b[0]<=p[0]&&b[0]+bs[0]>=p[0]+size[0]&&b[1]<=p[1]&&b[1]+bs[1]>=p[1]+size[1])supportedWhole=true;else parts.push(object(j));}
  }
  return (supportedWhole||(parts.length>1&&supported({box:boxes[i],pos:p},parts)))&&(!workspace||!!route(i,p));
 };
 const record=(kind:MoveEvent['kind'],i:number,to:Vec|null,path?:Vec[]|null)=>{if(kind!=='deliver'){result.moves++;result.mass=Math.round((result.mass+boxes[i].weight)*10)/10;}if(trace)result.events.push({kind,boxId:boxes[i].id,from:kind==='return'?(stored.find(p=>p.box.id===boxes[i].id)?.pos??null):[...pos[i]],to:to?[...to]:(kind==='out'?stored.find(p=>p.box.id===boxes[i].id)?.pos??null:null),moves:result.moves,mass:result.mass,...(path?{workerPath:path}:{}),...(workspace&&kind!=='deliver'?{storage:stored.find(p=>p.box.id===boxes[i].id)?.pos}:{}),...(workspace?{fromZone:kind==='return'?'storage' as const:'truck' as const,toZone:kind==='out'?'storage' as const:kind==='return'?'truck' as const:'delivered' as const}:{})});};
 const activate=(i:number,p:Vec)=>{if(p.some((v,k)=>v!==pos[i][k])){pos[i]=[...p];for(let j=0;j<n;j++){relation(i,j);relation(j,i);}}active[i]=1;activeCount++;stamp[i]=serial++;height(i,1);};
 const activeObjects=()=>boxes.map((_,i)=>i).filter(i=>active[i]).sort((a,b)=>stamp[a]-stamp[b]).map(object);
 const route=(i:number,p:Vec,blockedBy?:number[])=>{if(!workspace)return null;const inner=workerRoute({box:boxes[i],pos:p},activeObjects(),truck,workspace,blockedBy);if(!inner)return null;const held=stored.find(q=>q.box.id===boxes[i].id);if(!held)return inner;return connectTransport(boxes[i],held.pos,p,inner,'in',stored,truck,workspace)?.workerPath??null;};
 for(const target of priorityOrder(boxes)){
  const targetIndex=index.get(target.id)!,pending:number[]=[],visiting=new Uint8Array(n);
  const before=workspace?{pos:[...pos],active:active.slice(),stamp:[...stamp],serial,stored:[...stored],events:result.events.length,moves:result.moves,mass:result.mass,delivered:result.delivered}:null;
  const rollback=()=>{
   if(!before)return;
   pos=before.pos; active.set(before.active); stamp=before.stamp; serial=before.serial;stored=before.stored;
   result.events.length=before.events; result.moves=before.moves; result.mass=before.mass;
   result.delivered=before.delivered; delivered[targetIndex]=0; rebuild();
  };
  let pathBlocked=false;
  const extract=(i:number,delivery:boolean):boolean=>{
   if(!active[i]||visiting[i])return false;visiting[i]=1;
   try{let path:Vec[]|null=null;
   while(true){let dep=-1,obstruction=-1;
    for(let j=0;j<n;j++)if(j!==i&&active[j]){
     if(support[j*n+i]&&(dep<0||boxes[j].id<boxes[dep].id)&&!isSupported(j,i))dep=j;
     if(block[i*n+j]&&(!workspace||!visiting[j])&&(obstruction<0||pos[j][1]<pos[obstruction][1]||pos[j][1]===pos[obstruction][1]&&(pos[j][2]>pos[obstruction][2]||pos[j][2]===pos[obstruction][2]&&boxes[j].id<boxes[obstruction].id)))obstruction=j;
    }
    let next=dep>=0?dep:workspace?-1:obstruction;
    if(next<0&&workspace){
     const blockedBy:number[]=[];
     path=route(i,pos[i],blockedBy);
     if(!path){
      next=obstruction>=0&&blockedBy.includes(boxes[obstruction].id)?obstruction:blockedBy.map(id=>index.get(id)!).filter(j=>!visiting[j]).sort((a,b)=>pos[a][1]-pos[b][1]||boxes[a].id-boxes[b].id)[0]??-1;
      if(next<0){pathBlocked=true;return false;}
     }
    }
    if(next<0)break;if(!extract(next,false))return false;
   }
   if(!delivery&&workspace){
    if(!path)return false;
    let movement:ReturnType<typeof connectTransport>=null;
    const spot=storagePosition(boxes[i],stored,workspace,p=>!!(movement=connectTransport(boxes[i],p,pos[i],[...path!].reverse(),'out',stored,truck,workspace)));
    if(!spot||!movement){storageBlocked=true;return false;}
    path=[...(movement as {workerPath:Vec[]}).workerPath].reverse();stored.push({box:boxes[i],pos:spot});
   }
   height(i,-1);active[i]=0;activeCount--;record(delivery?'deliver':'out',i,null,path?.reverse());if(delivery){delivered[i]=1;result.delivered++;}else pending.push(i);return true;
   }finally{visiting[i]=0;}
  };
  if(!extract(targetIndex,true)){rollback();result.valid=false;result.reason=storageBlocked?'하차 임시 보관 구역에 남은 자리가 없습니다.':pathBlocked?'하차에 필요한 작업자·상자 이동 경로가 없습니다.':'직선 인출·지지 의존 순환으로 하차할 수 없습니다.';return result;}
  const snapshot={pos:[...pos],active:active.slice(),stamp:[...stamp],serial,pending:[...pending],stored:[...stored],events:result.events.length,moves:result.moves,mass:result.mass};
  pending.sort((a,b)=>pos[b][1]+boxes[b].size[1]-pos[a][1]-boxes[a].size[1]||pos[a][2]-pos[b][2]);
  let regions:Region[]|null=null,failed=false;
  const replacement=(i:number):Vec|null=>{
   if(canInsert(i,pos[i]))return pos[i];
   for(const z of [...new Set([0,...heights.keys()])].filter(z=>z<pos[i][2]).sort((a,b)=>a-b)){const p:Vec=[pos[i][0],pos[i][1],z];if(canInsert(i,p))return p;}
   if(!regions)regions=freeRegions(activeObjects(),truck);
   for(const r of regions.slice().sort((a,b)=>a.z-b.z||b.y+b.d-a.y-a.d||a.x-b.x)){
    const size=boxes[i].size;if(size[0]>r.w||size[1]>r.d||size[2]>r.h)continue;
    for(const x of [r.x,r.x+r.w-size[0]])for(const y of [r.y+r.d-size[1],r.y]){const p:Vec=[x,y,r.z];if(canInsert(i,p))return p;}
   }return null;
  };
  while(pending.length){let found=false;for(let j=0;j<pending.length;j++){const i=pending[j],p=replacement(i);if(!p)continue;record('return',i,p,trace?route(i,p):null);stored=stored.filter(q=>q.box.id!==boxes[i].id);activate(i,p);if(regions)regions=occupy(regions,object(i));pending.splice(j,1);found=true;break;}if(!found){failed=true;break;}}
  if(failed){
   pos=snapshot.pos;active.set(snapshot.active);stamp=snapshot.stamp;serial=snapshot.serial;stored=[...snapshot.stored];pending.splice(0,pending.length,...snapshot.pending);result.events.length=snapshot.events;result.moves=snapshot.moves;result.mass=snapshot.mass;rebuild();
   const waiting=boxes.filter((_,i)=>!delivered[i]),planner=new Random(Math.imul(target.id,2654435761)>>>0);let plan:ReturnType<typeof partitionPack>|null=null;
   for(let attempt=0;attempt<32;attempt++){const candidate=partitionPack(waiting,truck,planner);if(candidate.coords.every(p=>p[0]>=0)){plan=candidate;break;}}
   if(plan){while(activeCount){let first=-1;for(let i=0;i<n;i++)if(active[i]&&(first<0||pos[i][2]>pos[first][2]||pos[i][2]===pos[first][2]&&(pos[i][1]<pos[first][1]||pos[i][1]===pos[first][1]&&boxes[i].id<boxes[first].id)))first=i;if(!extract(first,false))break;}
    if(!activeCount){failed=false;const places=new Map(waiting.map((b,i)=>[b.id,plan!.coords[i]]));for(const id of plan.loadOrder){const i=index.get(id)!,p=places.get(id)!;if(active[i]||!canInsert(i,p)){failed=true;break;}record('return',i,p,trace?route(i,p):null);stored=stored.filter(q=>q.box.id!==boxes[i].id);activate(i,p);}}
   }
   if(failed){rollback();result.valid=false;result.reason='임시 이동 상자의 안전한 복귀 위치가 없습니다.';return result;}
  }
  yield;
 }
 // 모든 고유 상자의 배송 완료와 짐칸 내부 잔여0을 확인한다. 임시 이동은 배송으로 세지 않는다.
 if(result.delivered!==n||activeCount!==0||delivered.some(value=>!value)){result.valid=false;result.reason='모든 상자의 우선순 하차가 완료되지 않았습니다.';}
 return result;
}

```

## 변경 전후·검증·한계

변경 전: pending 목록만 사용하고 실제 보관 위치/용량을 검사하지 않음. 변경 후: 반출 때 접근 가능한 슬롯을 예약하고 복귀 때 해제하며 실패 동작을 롤백함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/하차평가/SW_Browser_Unloading_001/day/2026-12-07_215436_SW_Browser_Unloading_001_세공간작업계획구현.md
