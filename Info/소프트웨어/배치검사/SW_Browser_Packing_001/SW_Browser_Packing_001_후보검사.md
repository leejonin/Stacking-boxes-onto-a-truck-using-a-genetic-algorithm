# SW_Browser_Packing_001 — 후보검사

- 버전: v0.0.1
- 최초 작성·수정 일시: 2026-12-07 20:40:44 KST
- 지시자: 이종인
- 작업자: GPT-6 (Codex, 세부 모델 식별자 미확인) — 구현·검증·기록
- 대표 기능 ID: SW_Browser_Packing_001
- 관련 기능 ID: SW_Browser_Evolution_001, SW_Browser_Packing_001, SW_Browser_EvolutionView_001, 001
- 상태: 구현·시험 완료, 원격 반영은 아래 계획의 후속 기록 참조

## 목적·목표·변경 전후

기본값/변경 입력 후 시작 상태에서 결과가 오래 나오지 않는 문제를 줄이고 진행·실패 원인을 구분할 수 있게 한다. 이전에는 상자 수에 비례한 시도 횟수만 있었고 실제 시간 상한이 없었다. 기본값의 절대 실행 불능은 재현되지 않았으며 100개에서 긴 첫 집단 탐색을 재현했다.

## 실제 처리·입력·출력·예외

후보마다 빈 구획을 처음부터 만들던 처리 대신 성공한 적재에서 occupy로 갱신한다. 간격 검사와 깊이 구간 검사를 경로 검사보다 먼저 수행하고 증거가 하나 있으면 채움 탐색을 중단한다. 알려진 상자 최대 16개, 적재 후보 최대 16개를 사용한다. 경로 검사의 좌표별 임시 배열과 간격 검사 내 중복 중앙 구역 순회를 줄였다. 최종 경계·비겹침·지지·깊이·전량 상하차 검사는 유지한다.

## 실제 구현

`src/domain/accessiblePacking.ts` (본문 전체)

```typescript
import {Random,type Box,type Truck,type Vec} from './model';
import {fits,type Placed} from './packing';
import {freeRegions,occupy,type Region} from './spaces';
import {aisleBounds,inAisle,validGaps,workerRoute,type Workspace} from './workspace';
import type {SpacePolicy} from './spacePolicy';

/** 면/빈 구획의 단순 위치만 열거한다. 새 경로 탐색 없이 작업자 경로를 재사용한다. */
export function accessiblePositions(box:Box,placed:Placed[],truck:Truck,workspace?:Workspace,policy?:SpacePolicy,regions?:Region[],admit?:(pos:Vec)=>boolean,stopAfter=Infinity):Vec[] {
 const [left,right]=workspace?aisleBounds(truck,workspace):[truck.width/2,truck.width/2];
 const floor=policy?Math.max(0,Math.ceil(truck.depth-policy.maxDepth-1e-7)):0;
 const out:Vec[]=[],seen=new Set<string>();
 const front=placed.reduce((n,p)=>Math.min(n,p.pos[1]),Infinity),back=placed.reduce((n,p)=>Math.max(n,p.pos[1]+p.box.size[1]),-Infinity);
 const accept=(pos:Vec)=>{
  if(out.length>=stopAfter)return;
  const key=pos.join(',');if(seen.has(key)||pos[1]<floor)return;seen.add(key);
  if(!fits(box,pos,placed,truck)||policy&&Math.max(back,pos[1]+box.size[1])-Math.min(front,pos[1])>policy.maxDepth+1e-7)return;
  if(admit&&!admit(pos))return;
  if(workspace&&!workerRoute({box,pos},placed,truck,workspace))return;out.push(pos);
 };
 for(const r of regions??freeRegions(placed,truck)){
  if(r.w<box.size[0]||r.d<box.size[1]||r.h<box.size[2])continue;
  const xs=[r.x,r.x+r.w-box.size[0],Math.min(r.x+r.w-box.size[0],Math.max(r.x,left-box.size[0])),Math.min(r.x+r.w-box.size[0],Math.max(r.x,right))];
  const ys=[r.y+r.d-box.size[1],Math.max(r.y,floor)];
  for(const x of xs)for(const y of ys){
   accept([Math.floor(x),Math.floor(y),r.z]);
  }
 }
 // 공간 슬라브 분할로 잘린 윗면도 실제 상자 전체의 지지면으로 다시 검사한다.
 for(const p of placed){
  if(p.box.size[0]<box.size[0]||p.box.size[1]<box.size[1])continue;
  for(const x of [p.pos[0],p.pos[0]+p.box.size[0]-box.size[0]])for(const y of [p.pos[1],p.pos[1]+p.box.size[1]-box.size[1]])accept([x,y,p.pos[2]+p.box.size[2]]);
 }
 // 빈 공간 분할선은 실제 벽이 아니다. 조각보다 넓은 상자의 바닥 배치를 면 좌표로 재검사한다.
 if(!out.length){
  const xs=[0,truck.width-box.size[0]],ys=new Set([truck.depth-box.size[1],floor]);
  for(const p of placed){ys.add(p.pos[1]-box.size[1]);ys.add(p.pos[1]+p.box.size[1]);}
  const depths=[...ys].sort((a,b)=>b-a);
  const boundedDepths=[...new Set([...depths.slice(0,8),...depths.slice(-8)])];
  for(const y of boundedDepths)for(const x of xs)accept([x,y,0]);
 }
 return out.sort((a,b)=>(b[1]+box.size[1])-(a[1]+box.size[1])||a[2]-b[2]||Math.min(a[0],truck.width-a[0]-box.size[0])-Math.min(b[0],truck.width-b[0]-box.size[0]));
}

/** 일시적 틈은 이미 알려진 상자가 실제로 채울 수 있을 때만 허용한다. */
export function gapWitness(placed:Placed[],known:Box[],truck:Truck,workspace:Workspace,policy?:SpacePolicy):number|null {
 if(validGaps(placed,truck,workspace))return 0;
 const regions=freeRegions(placed,truck);
 for(const box of known.slice(0,16))if(accessiblePositions(box,placed,truck,workspace,policy,regions,pos=>validGaps([...placed,{box,pos}],truck,workspace),1).length)return box.id;
 return null;
}

/** 안쪽 좌우 선호 후 중앙과 좌우/상부를 다시 채운다. fixed는 절대 이동하지 않는다. */
export function* accessiblePackSteps(boxes:Box[],truck:Truck,rng:Random,fixed:Record<number,Vec>={},workspace?:Workspace,policy?:SpacePolicy):Generator<void,{coords:Vec[];loadOrder:number[];repaired:boolean},void> {
 const placed:Placed[]=boxes.filter(b=>fixed[b.id]).map(box=>({box,pos:[...fixed[box.id]] as Vec}));
 const coords=new Map(placed.map(p=>[p.box.id,p.pos])),loadOrder=placed.map(p=>p.box.id);
 let regions=freeRegions(placed,truck);
 const pending=rng.shuffle(boxes.filter(b=>!fixed[b.id]));
 const mode=rng.next();
 if(mode<.25)pending.sort((a,b)=>b.priority-a.priority||b.weight-a.weight);
 else if(mode<.5)pending.sort((a,b)=>b.size[0]*b.size[1]-a.size[0]*a.size[1]||b.size[2]-a.size[2]);
 else if(mode<.65)pending.sort((a,b)=>b.size[1]-a.size[1]||b.size[0]-a.size[0]);
 // 나머지는 shuffle을 유지하여 같은 세 가지 배치만 반복 생성하지 않는다.
 // 성공할 때마다 미적재가 하나 줄어든다. 중앙 적재 후에도 동일 검사로 측면을 재방문한다.
 for(let pass=0;pass<boxes.length;pass++){
  let added=0;
  for(const sideOnly of workspace?[true,false]:[false])for(const box of pending){
   yield;
   if(coords.has(box.id))continue;
   // 간격에서 제외되는 위치에는 비싼 작업자 경로 검사를 반복하지 않는다.
   let choices=accessiblePositions(box,placed,truck,workspace,policy,regions,workspace?pos=>validGaps([...placed,{box,pos}],truck,workspace):undefined,16);
   if(workspace&&!choices.length)choices=accessiblePositions(box,placed,truck,workspace,policy,regions,undefined,16).filter(pos=>gapWitness([...placed,{box,pos}],pending.filter(b=>b.id!==box.id&&!coords.has(b.id)),truck,workspace,policy)!==null);
   if(workspace&&sideOnly)choices=choices.filter(p=>!inAisle(box,p,truck,workspace));
   if(!choices.length)continue;
   if(workspace&&sideOnly){
    const [l,r]=aisleBounds(truck,workspace),left=placed.filter(p=>p.pos[0]+p.box.size[0]<=l).length,right=placed.filter(p=>p.pos[0]>=r).length;
    const preferred=choices.filter(p=>left<=right?p[0]+box.size[0]<=l:p[0]>=r);
    if(preferred.length)choices=preferred;
   }
   const pos=choices.length>1&&rng.next()<.2?choices[rng.int(0,Math.min(2,choices.length-1))]:choices[0];coords.set(box.id,pos);placed.push({box,pos});regions=occupy(regions,{box,pos});loadOrder.push(box.id);added++;
  }
  if(!added)break;
 }
 return {coords:boxes.map(b=>coords.get(b.id)??[-1,-1,-1] as Vec),loadOrder:[...loadOrder,...boxes.filter(b=>!coords.has(b.id)).map(b=>b.id)],repaired:false};
}

/** 동기 호출도 같은 배치 절차를 끝까지 소비한다. */
export function accessiblePack(boxes:Box[],truck:Truck,rng:Random,fixed:Record<number,Vec>={},workspace?:Workspace,policy?:SpacePolicy) {
 const iterator=accessiblePackSteps(boxes,truck,rng,fixed,workspace,policy);let step=iterator.next();while(!step.done)step=iterator.next();return step.value;
}
```

## 검증·한계·참조

전체 129개 통과, 실패/취소/스킵 0, 172210.5204ms. 관련 33개와 새 실행제어 2개 시험도 통과했다. 로컬 실제 UI에서 기본값 진행, 24개/seed2026/집단6/2세대/감점3.5 완료, 일시정지·재개, 100개/seed731/집단4의 30초 한도, 불가능한 계수1 안내와 계수10 재시작 완료를 확인했다.

100개 표본의 전량 배치는 아직 보장하지 않는다. SW_Browser_Packing_Unresolved_004의 실제 책임 ID는 SW_Browser_Packing_001이다. 탐색 한도는 물리적 불가능 확정이 아니다. 계획 `Info/plan/2026-12-07/202635_시뮬레이션실행지연수정과배포_plan.md`, 작업 기록 `Info/소프트웨어/배치검사/SW_Browser_Packing_001/day/2026-12-07_204044_SW_Browser_Packing_001_실행지연수정.md`. 기술은 Info/기술환경.md의 TypeScript5.9.3/React19.2.0/Vite7.2.2/Node24.18.0/npm11.16.0이며 의존성 변경은 없다.

- 최근 수정 일시: 2026-12-07 20:46:19 KST


## 원격 반영·공개 UI 재검증 — 2026-12-07 20:46:19 KST

소스 main 커밋 `1fe0de5df5bcbefa749baaab78a99d6f09d2b17b` push 성공과 원격 SHA 일치를 확인했다. 기존 gh-pages 커밋 `6db8f2657672477cedae56f30b07bd6b2ef9a16f`의 Pages build는 built, [GitHub Actions 47812760288](https://github.com/leejonin/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/actions/runs/47812760288)는 completed/success였다. 공개 HTML/JS/CSS/Worker/GLB 6개가 HTTP200이며 로컬 빌드 해시와 일치했다.

공개 브라우저에서 기본값은5세대 준비·전량20개 하차를 확인했다. 24개/seed2026/집단6/2세대/이동 감점3.5는2/2세대,미적재0,하차24개,점수−318.2,점유깊이168cm/한도168.91cm였다. 100개/seed731/집단4는30초 한도·유효0/4·최대90/100개 안내를 표시했다. 그 오류 상태에서 초기화 없이 입력20개/seed2026으로 바꾸고 다시 실행하면2/2세대를 완료했다. 콘솔 error0. 다운로드 재검증은 이번 작업 범위에 포함하지 않았다.

129개 전체 회귀 통과(172210.5204ms), 신규 실행제어2개 최종 재검사 통과(36720.833ms), 빌드 통과. 실행 응답 개선과100개 표본의 해답 생성 성능은 구분하며 후자는 SW_Browser_Packing_Unresolved_004로 남긴다. 원격 범위는 검토한 소스·필수 선행 개선·이번 관련 기록이다. 이전 미커밋 Info·outputs·첨부 자료는 보존했다.

실제 페이지: https://leejonin.github.io/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/
