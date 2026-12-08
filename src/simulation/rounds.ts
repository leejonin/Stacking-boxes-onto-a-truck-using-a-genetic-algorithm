import type {Individual} from '../domain/model';
export const ROUND_GENERATIONS=100,ROUND_ADDITION=40,ROUND_THRESHOLD=100;

/** 현재 가중치 버전에서 검증된 100점 개체만 기록한다. 과거 세대의 좌표·부모 ID를 보존한다. */
export function recordRoundSeeds(previous:Individual[],incoming:Individual[],limit:number):Individual[] {
 const unique=new Map<string,Individual>();
 for(const p of [...previous,...incoming])if(p.score>=ROUND_THRESHOLD&&p.evaluation.valid&&p.unloading?.valid&&p.evaluation.coverage===1&&p.unloading.delivered===p.evaluation.loaded){
  const key=JSON.stringify([p.coords,p.loadOrder,p.workPlan]);if(!unique.has(key))unique.set(key,structuredClone(p));
 }
 return [...unique.values()].slice(0,limit);
}
