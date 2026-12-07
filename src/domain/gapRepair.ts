/** 간격 위반의 양 끝과 그 받침에 의존하는 미고정 상자만 함께 이동한다. */
import type {Box,Vec,Truck} from './model';
import {validateLayout,interval,supported,type Placed} from './packing';
import {aisleBounds,inAisle,validGaps,type Workspace} from './workspace';
function badPairs(ps:Placed[],t:Truck,w:Workspace){const [left,right]=aisleBounds(t,w),central=ps.filter(p=>inAisle(p.box,p.pos,t,w)),bad:{a:Placed,b:Placed,axis:number,gap:number}[]=[];
 for(const a of ps)for(const axis of [0,1]){const cross=1-axis,end=a.pos[axis]+a.box.size[axis];let nearest=Infinity,best:Placed|undefined;
 for(const b of ps){if(a.pos[2]!==b.pos[2]||b.pos[axis]<end||!interval(a.pos[cross],a.box.size[cross],b.pos[cross],b.box.size[cross]))continue;
 const rowFront=Math.max(a.pos[1],b.pos[1]),rowBack=Math.min(a.pos[1]+a.box.size[1],b.pos[1]+b.box.size[1]),reserved=axis===0?Math.max(0,Math.min(right,b.pos[0])-Math.max(left,end)):0,open=reserved>0&&!central.some(p=>p.pos[2]===a.pos[2]&&interval(p.pos[1],p.box.size[1],rowFront,rowBack-rowFront)&&interval(p.pos[0],p.box.size[0],Math.max(left,end),reserved));if(open&&axis===0&&end<=left&&b.pos[0]>=right)continue;
 const gap=b.pos[axis]-end-(open?reserved:0);if(gap<nearest){nearest=gap;best=b;}}
 if(best&&nearest>w.maxGap)bad.push({a,b:best,axis,gap:nearest});}
 return bad;
}
export function* repairGapSteps(boxes:Box[],coords:Vec[],t:Truck,w:Workspace,fixed:Record<number,Vec>={}):Generator<void,Vec[]|null,void>{let ps=boxes.map((box,i)=>({box,pos:[...coords[i]] as Vec})),bad=badPairs(ps,t,w);const seen=new Set<string>();
 for(let step=0;step<60&&bad.length;step++){
 yield;
 let best:Placed[]|undefined,bestBad=bad,bestScore=bad.length*1e6+bad.reduce((s,p)=>s+p.gap,0);
 for(const pair of bad)for(const side of [0,1])for(const distance of [pair.gap,pair.gap-w.maxGap]){
 const root=side===0?pair.a:pair.b,delta=side===0?distance:-distance,scope=new Set([root.box.id]);
 let expanded=true;while(expanded){expanded=false;for(const q of ps)if(!scope.has(q.box.id)&&!supported(q,ps.filter(r=>!scope.has(r.box.id)))){scope.add(q.box.id);expanded=true;}}
 if([...scope].some(id=>fixed[id]))continue;
 const next=ps.map(p=>({box:p.box,pos:p.pos.map((v,k)=>v+(scope.has(p.box.id)&&k===pair.axis?delta:0)) as Vec}));const key=next.map(p=>p.pos.join(',')).join(';');if(seen.has(key)||validateLayout(boxes,next.map(p=>p.pos),t))continue;
 const nb=badPairs(next,t,w),score=nb.length*1e6+nb.reduce((s,p)=>s+p.gap,0);if(score<bestScore){best=next;bestBad=nb;bestScore=score;}
 }
 if(!best)break;ps=best;bad=bestBad;seen.add(ps.map(p=>p.pos.join(',')).join(';'));
 }
 return validGaps(ps,t,w)?ps.map(p=>p.pos):null;
}

