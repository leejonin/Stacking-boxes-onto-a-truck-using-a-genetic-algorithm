/** 완료되지 않은 한 세대의 탐색 시간. 사용자 일시정지 시간은 제외한다. SW_Browser_Evolution_001 */
export class SearchBudget {
 private start=0;private pausedAt:number|undefined;private pausedMs=0;
 constructor(readonly limitMs=30000,private now=()=>performance.now()){this.reset();}
 reset(){this.start=this.now();this.pausedAt=undefined;this.pausedMs=0;}
 pause(){if(this.pausedAt===undefined)this.pausedAt=this.now();}
 resume(){if(this.pausedAt!==undefined){this.pausedMs+=this.now()-this.pausedAt;this.pausedAt=undefined;}}
 elapsed(){return Math.max(0,(this.pausedAt??this.now())-this.start-this.pausedMs);}
 expired(){return this.elapsed()>=this.limitMs;}
}
