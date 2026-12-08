export interface SimulationError {code:string;stage:string;message:string;details?:string}
/** 사용자 화면·Worker에 같은 오류 식별자를 전달한다. SW_Browser_EvolutionView_001 */
export function simulationError(error:unknown,stage='simulation'):SimulationError {
 const e=error instanceof Error?error:new Error(String(error));
 const code=stage==='input'?'SIM_INPUT_INVALID':stage==='asset'?'SIM_ASSET_LOAD':stage==='worker'?'SIM_WORKER_CRASH':/탐색|유효 집단|예산/.test(e.message)?'SIM_SEARCH_EXHAUSTED':/보관/.test(e.message)?'SIM_STORAGE_BLOCKED':/출발|선두|순서/.test(e.message)?'SIM_LOGISTICS_STATE':'SIM_RUNTIME';
 return {code,stage,message:e.message,details:e.stack};
}
