import type {Box} from './model';
/** 최종 배송은 우선도, 중량, ID를 차례로 오름차순 비교한다. */
export function priorityOrder(boxes:Box[]):Box[]{return [...boxes].sort((a,b)=>a.priority-b.priority||a.weight-b.weight||a.id-b.id);}
export const PRIORITY_RULE = '우선도 1부터 · 같은 우선도는 가벼운 상자부터 · 같은 중량은 ID 오름차순';
/** 1(파랑)→5(빨강)의 고정 우선도 범례. 등급 색상과 구별한다. */
export function priorityColor(priority:number):string {return `hsl(${Math.round(220*(5-Math.max(1,Math.min(5,priority)))/4)}, 68%, 50%)`;}
