import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../src/ga/engine';
import {DEFAULT_SETTINGS,DEFAULT_WEIGHTS,type Box,type Vec} from '../src/domain/model';
import {DEFAULT_WORKSPACE} from '../src/domain/workspace';
import {createSpacePolicy} from '../src/domain/spacePolicy';
test('동일 하차 상태만 재사용하고 평가 횟수·속성 변경·창고 경계·결과 독립성을 보존한다',()=>{
 const boxes:Box[]=[{id:1,size:[100,20,20],weight:1,grade:0,priority:2},{id:2,size:[100,20,20],weight:1,grade:0,priority:1}],coords:Vec[]=[[0,80,0],[0,60,0]],truck={width:100,depth:100,height:30},workspace={...DEFAULT_WORKSPACE,workerWidth:10,workerDepth:10,workerHeight:20,clearance:0,doorWidth:100,doorHeight:30,aisleWidth:20,storageWidth:100,storageDepth:100,storageY:-140};
 const e=new Engine(boxes,truck,{...DEFAULT_SETTINGS,population:2},DEFAULT_WEIGHTS,{},true,workspace,createSpacePolicy(boxes,truck));e.priorityUnloading=true;e.requireFullAllocation=true;
 const a=e.evaluate(coords,[],'검사',false,[1,2])!,b=e.evaluate(coords,[],'동일 상태',false,[1,2])!;assert.ok(a&&b);assert.equal(e.evaluations,2);assert.equal(e.searchMetrics.unloadCacheHits,1);assert.equal(b.unloading!.delivered,2);a.unloading!.delivered=0;assert.equal(e.evaluate(coords,[],'독립 결과',false,[1,2])!.unloading!.delivered,2);
 const hits=e.searchMetrics.unloadCacheHits;boxes[0].priority=1;boxes[1].priority=2;const changed=e.evaluate(coords,[],'우선도 변경',false,[1,2])!;assert.ok(changed);assert.ok(changed.unloading!.moves>b.unloading!.moves);assert.equal(e.searchMetrics.unloadCacheHits,hits);
 workspace.storageWidth=19;assert.equal(e.evaluate(coords,[],'창고 부족',false,[1,2]),null);assert.equal(e.searchMetrics.unloadCacheHits,hits);assert.equal(e.evaluations,5);
});
