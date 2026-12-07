import type {Box,Truck,Vec} from './model';

/** 할당 전체의 부피로 정한 공간 하드 제약. SW_Browser_Packing_001 */
export interface SpacePolicy {version:2;factor:number;totalVolume:number;minimumDepth:number;maxDepth:number}
// 20개 seed 2026/731의 2,000회 실험에서 양쪽 모두 완료 집단을 만든 범위 내 초기값.
export const DEFAULT_DEPTH_FACTOR=10;
/** 미도착·보관 상자도 포함한 할당 목록을 한 번만 합산한다. */
export function createSpacePolicy(boxes:Box[],truck:Truck,factor=DEFAULT_DEPTH_FACTOR):SpacePolicy {
 if(!Number.isFinite(factor)||factor<1||factor>10)throw Error('깊이 허용계수는 1~10의 유한한 숫자여야 합니다.');
 if(new Set(boxes.map(b=>b.id)).size!==boxes.length)throw Error('공간 기준의 할당 ID가 중복됩니다.');
 if(!boxes.length||boxes.some(b=>b.size.some(v=>!Number.isFinite(v)||v<=0))||[truck.width,truck.depth,truck.height].some(v=>!Number.isFinite(v)||v<=0))throw Error('할당 부피와 짐칸 단면은 유한한 양수여야 합니다.');
 const totalVolume=boxes.reduce((n,b)=>n+b.size.reduce((a,v)=>a*v,1),0),minimumDepth=totalVolume/(truck.width*truck.height);
 return {version:2,factor,totalVolume,minimumDepth,maxDepth:minimumDepth*factor};
}
/** 실제 적재 구간의 길이(cm). 빈 상태는 0이다. */
export function occupiedDepth(boxes:Box[],coords:Vec[]):number {
 let front=Infinity,back=-Infinity;
 boxes.forEach((b,i)=>{const p=coords[i];if(p&&p[0]>=0){front=Math.min(front,p[1]);back=Math.max(back,p[1]+b.size[1]);}});
 return front===Infinity?0:back-front;
}
/** 설정값 자체를 검증해 Worker/API에서 NaN이나 조작된 한도를 받지 않는다. */
export function validateSpacePolicy(p:SpacePolicy,truck:Truck):void {
 if(p.version!==2||![p.factor,p.totalVolume,p.minimumDepth,p.maxDepth].every(Number.isFinite)||p.factor<1||p.factor>10||p.totalVolume<=0||Math.abs(p.minimumDepth-p.totalVolume/(truck.width*truck.height))>1e-7||Math.abs(p.maxDepth-p.minimumDepth*p.factor)>1e-7)throw Error('할당 부피와 깊이 하드 제약이 일치하지 않습니다.');
}
/** 최종 좌표와 중간 적재 상태 모두 같은 깊이 한도를 적용한다. */
export function depthViolation(boxes:Box[],coords:Vec[],policy?:SpacePolicy):string|null {
 if(!policy)return null;
 const depth=occupiedDepth(boxes,coords);
 return depth>policy.maxDepth+1e-7?`점유 깊이 ${depth.toFixed(2)}cm가 최대 ${policy.maxDepth.toFixed(2)}cm(허용계수 ${policy.factor})를 초과합니다.`:null;
}
/** 상자 형상만으로 확인되는 불가능 조건과 탐색 실패를 구분한다. */
export function impossibleDepth(boxes:Box[],policy:SpacePolicy):string|null {
 const b=boxes.find(b=>b.size[1]>policy.maxDepth+1e-7);
 return b?`상자 #${b.id} 깊이 ${b.size[1]}cm가 최대 점유 깊이 ${policy.maxDepth.toFixed(2)}cm보다 큽니다. 허용계수 ${policy.factor}에서는 배치할 수 없습니다.`:null;
}
