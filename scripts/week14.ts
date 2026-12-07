import {mkdirSync,writeFileSync} from 'node:fs';
import {generateBoxes,DEFAULT_TRUCK,DEFAULT_WEIGHTS,DEFAULT_SETTINGS} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {createSpacePolicy} from '../src/domain/spacePolicy';
import {parameterCombinations,parameterExperiments} from '../src/ga/parameterExperiments';
const arg=(name:string,fallback:string)=>process.argv.find(s=>s.startsWith(`--${name}=`))?.split('=').slice(1).join('=')??fallback;
const mode=arg('mode','matrix'),count=Number(arg('count','20')),inputSeed=Number(arg('input','2026')),factor=Number(arg('factor','10')),budget=Number(arg('budget','2000'));
const boxes=generateBoxes(count,inputSeed),rows:unknown[]=[];
const output=`artifacts/week14-${mode}-${count}-${inputSeed}-${factor}.json`;mkdirSync('artifacts',{recursive:true});
const save=()=>writeFileSync(output,JSON.stringify({mode,boxes,truck:DEFAULT_TRUCK,workspace:DEFAULT_WORKSPACE,inputSeed,budget,rows},null,2));
const conditions=mode==='matrix'?parameterCombinations():[{...DEFAULT_SETTINGS,generations:10001}];
const factors=mode==='factor'?[1.5,2,2.5,3,4,5,6,7,8,9,10]:[factor];
for(const f of factors)for(const condition of conditions){
 const result=await parameterExperiments(boxes,DEFAULT_TRUCK,DEFAULT_WEIGHTS,createSpacePolicy(boxes,DEFAULT_TRUCK,f),DEFAULT_WORKSPACE,()=>false,s=>console.log(s),{budget,seeds:mode==='matrix'?[11,29,47]:[2026],conditions:[condition],random:arg('random','false')==='true'});
 rows.push(...result);save();console.log(JSON.stringify(result.map(r=>({factor:f,condition:r.condition,seed:r.seed,status:r.status,budget:r.budget,generations:r.generations,score:r.gaScore,ms:r.elapsed,reason:r.reason}))));
}
console.log(`저장: ${output}`);
