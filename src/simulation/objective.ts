import type {LoadingEvaluation,Evaluation,Weights} from '../domain/model';
/** 전량 적재·공간 기준을 통과한 후보에서 우선순 하차 재이동 비용을 감점한다. */
export function priorityFitness(loading:Pick<LoadingEvaluation,'valid'|'coverage'|'compactness'>,unloading:Pick<Evaluation,'valid'|'moves'|'mass'>,w:Weights):number {
 return loading.valid&&unloading.valid&&loading.coverage===1?Math.round((100-w.moves*unloading.moves-w.mass*unloading.mass)*100)/100:-Infinity;
}
