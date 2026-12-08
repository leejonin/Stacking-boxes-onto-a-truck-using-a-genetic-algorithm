import {eventDuration} from '../domain/conveyor';
import {simulationError,type SimulationError} from '../domain/errors';
import conveyorUrl from '../../Asset/belt-conveyor-straight.glb?url';
import type {SupplyLayout} from '../domain/logistics';
import { useEffect,useRef,useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {aisleBounds,type Workspace} from '../domain/workspace';
import {priorityColor} from '../domain/priority';
import type { Box,Vec,Truck,MoveEvent } from '../domain/model';
import type {Placed} from '../domain/packing';
import { truckFrame,boxScenePosition,TRUCK_FRAME } from './truckFrame';
import truckUrl from '../../Asset/7-5-t-class-box-truck-with-roll-up-door.glb?url';
import palletUrl from '../../Asset/aws-warehouse/ClutteringC_01.glb?url';
const COLORS=['#d4aa74','#94bb9b','#c4ae82','#8babb0','#c28a65'];
export type SceneCapture=()=>{image:string;assetStatus:string;priorityColors:boolean};
interface Props {playing?:boolean;onError?:(e:SimulationError)=>void;supply?:SupplyLayout;workspace?:Workspace;stored?:Placed[];initialCoords?:Vec[];captureRef?:{current:SceneCapture|null};boxes:Box[];coords:Vec[];truck:Truck;events:MoveEvent[];step:number;fixed:Record<number,Vec>}
/** 빈 적재함 또는 고정 적재 상태에서 실제 상차 이벤트를 차례로 렌더링한다. SW_Browser_Scene_001 */
export function TruckView({boxes,coords,truck,events,step,fixed,captureRef,initialCoords,workspace,stored,supply,playing=false,onError}:Props) {
  const host=useRef<HTMLDivElement>(null),api=useRef<{update:()=>void;home:()=>void;truck:()=>void}|null>(null);
  const current=useRef({boxes,coords,truck,events,step,fixed,initialCoords,workspace,stored,supply,playing,onError,priorityColors:true,exterior:false});
  const assetRef=useRef('탑차 에셋 로딩 중');
  const [priorityColors,setPriorityColors]=useState(true);
  const [exterior,setExterior]=useState(false),[assetStatus,setAssetStatus]=useState('탑차 에셋 로딩 중'),[error,setError]=useState('');
  current.current={boxes,coords,truck,events,step,fixed,initialCoords,workspace,stored,supply,playing,onError,priorityColors,exterior};assetRef.current=assetStatus;
  useEffect(()=>{
    const el=host.current!;let alive=true;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch(cause){const e={...simulationError(cause,'scene'),code:'SIM_WEBGL_INIT',message:'WebGL을 사용할 수 없습니다. 브라우저의 하드웨어 가속을 확인하세요.'};setError(`[${e.code}] ${e.message}`);current.current.onError?.(e);return;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor('#e9eee7');renderer.outputColorSpace=THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);renderer.domElement.setAttribute('aria-label','선택 개체의 탑차 적재 배치 3D');
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(36,1,.1,1000);
    const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.maxDistance=300;controls.minDistance=3;controls.maxPolarAngle=Math.PI*.49;
    // 조작·데이터 변경 시에만 그린다. 감쇠 중 change 이벤트는 다음 프레임을 예약한다.
    let pendingFrame:number|null=null,animationEvent:MoveEvent|undefined,animationStart=0,animationElapsed=0,wasPlaying=false;
    let animateBoxes:()=>void=()=>{};
    function renderFrame(){pendingFrame=null;if(!alive)return;animateBoxes();controls.update();renderer.render(scene,camera);if(current.current.playing&&current.current.events[current.current.step])invalidate();}
    const invalidate=()=>{if(alive&&pendingFrame===null)pendingFrame=requestAnimationFrame(renderFrame);};
    controls.addEventListener('change',invalidate);
    /** 보관 구역을 표시할 때는 차체 뒤쪽까지 화면에 담는다. */
    const home=()=>{
      const supply=current.current.supply;if(supply){
       const frame=truckFrame(current.current.truck),bounds=new THREE.Box3();
       bounds.union(new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...boxScenePosition(frame,supply.origin,[supply.width,supply.depth,0])),new THREE.Vector3(supply.depth/100,.1,supply.width/100)));
       bounds.union(new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...boxScenePosition(frame,[0,0,0],[current.current.truck.width,current.current.truck.depth,current.current.truck.height])),new THREE.Vector3(frame.depth,frame.height,frame.width)));
       const center=bounds.getCenter(new THREE.Vector3()),radius=bounds.getSize(new THREE.Vector3()).length()/2,dist=radius/Math.sin(camera.fov*Math.PI/360)/Math.min(1,camera.aspect)*1.1;
       controls.target.copy(center);camera.position.copy(center).add(new THREE.Vector3(.8,1,.8).normalize().multiplyScalar(dist));controls.update();invalidate();return;
      }
      if(current.current.workspace){camera.position.set(10.8,9.5,11);controls.target.set(2,1.4,0);}
      else {camera.position.set(9,8,9);controls.target.set(.2,1.5,0);}
      controls.update();invalidate();
    };home();
    scene.add(new THREE.HemisphereLight(0xffffff,0x6b776d,3));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(2,8,4);scene.add(light);
    const grid=new THREE.GridHelper(24,48,0xc5cec3,0xdce2d8);grid.position.y=-.015;scene.add(grid);
    const cargo=new THREE.Group(),vehicle=new THREE.Group();scene.add(cargo,vehicle);
    let belt:THREE.Group|null=null;
    let model:THREE.Group|null=null,boxTexture:THREE.Texture|null=null;
    const resources=new Set<THREE.Material|THREE.BufferGeometry|THREE.Texture>();
    /** 지오메트리·재질·텍스처를 수집해 언마운트 시 해제한다. */
    const retain=(o:THREE.Object3D)=>{o.traverse(n=>{if(n instanceof THREE.Mesh){resources.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:[n.material]){resources.add(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)resources.add(v);}}});};
    const cube=new THREE.BoxGeometry(1,1,1),edges=new THREE.EdgesGeometry(cube);resources.add(cube);resources.add(edges);
    const priorityMaterials=new Map<number,THREE.MeshStandardMaterial>();
    const baseMaterials=COLORS.map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.9}));baseMaterials.forEach(m=>resources.add(m));
    // 적재함 바닥은 상자 재질과 분리한 단색 큐브다. 팔레트 텍스처를 적용하지 않는다.
    const floorMaterial=new THREE.MeshStandardMaterial({color:0x818c85,roughness:.95});resources.add(floorMaterial);
    const lineMat=new THREE.LineBasicMaterial({color:0x4c574a,transparent:true,opacity:.4});resources.add(lineMat);
    const activeMaterial=new THREE.LineBasicMaterial({color:0xe36e32}),fixedMaterial=new THREE.LineBasicMaterial({color:0x147c59});resources.add(activeMaterial);resources.add(fixedMaterial);
    const workerMat=new THREE.MeshBasicMaterial({color:0x3274aa,transparent:true,opacity:.34,depthWrite:false});
    const zoneMat=new THREE.MeshBasicMaterial({color:0x2c9d84,transparent:true,opacity:.25,depthWrite:false});
    const storageMat=new THREE.MeshBasicMaterial({color:0xca803e,transparent:true,opacity:.42,depthWrite:false});
    const pathMat=new THREE.LineBasicMaterial({color:0x2269a8});
    const pathGeometry=new THREE.BufferGeometry();
    pathGeometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(9),3));
    resources.add(workerMat);resources.add(zoneMat);resources.add(storageMat);resources.add(pathMat);resources.add(pathGeometry);
    /** 좌표 변경만 반영하며 GLB를 다시 다운로드하지 않는다. */
    const update=()=>{
      cargo.clear();const c=current.current,frame=truckFrame(c.truck),{width:w,depth:d,height:h}=frame;
      // 기존 5.2m 가정은 앞단이 운전석까지 침범했다. 실제 내부 4.26m를 기준으로 모두 변환한다.
      if(belt){belt.visible=!!c.supply?.conveyor;const cv=c.supply?.conveyor;if(cv){const bounds=belt.userData.bounds as THREE.Box3,sz=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());belt.scale.set(cv.length/100/sz.x,cv.height/100/.85,cv.beltWidth/100/.6);const target=boxScenePosition(frame,cv.origin,[cv.width,cv.length,0]);belt.position.set(target[0]-center.x*belt.scale.x,frame.floor-bounds.min.y*belt.scale.y,target[2]);}}
      if(model){model.scale.set(...frame.scale);model.traverse(n=>{if(n instanceof THREE.Mesh){const center=n.userData.originalCenter as THREE.Vector3|undefined;n.visible=c.exterior||!center||!(center.x>TRUCK_FRAME.front-.08&&center.y>TRUCK_FRAME.floor+.08);}});}
      const floor=new THREE.Mesh(cube,floorMaterial);floor.scale.set(d,.07,w);floor.position.set((frame.front+frame.rear)/2,frame.floor-.035,0);cargo.add(floor);
      const outline=new THREE.LineSegments(edges,lineMat);outline.scale.set(d,h,w);outline.position.set((frame.front+frame.rear)/2,frame.floor+h/2,0);cargo.add(outline);
      const positions=new Map<number,Vec|null>(c.boxes.map((b,i)=>[b.id,c.initialCoords?.[i]??c.fixed[b.id]??(c.supply?.conveyor?null:c.supply?.positions[b.id])??null]));
      const staged=new Set<number>(c.supply?c.boxes.filter(b=>!c.fixed[b.id]).map(b=>b.id):[]);
      for(const p of c.stored??[]){positions.set(p.box.id,p.pos);staged.add(p.box.id);}
      for(const e of c.events.slice(0,c.step)){
        if((e.kind==='out'||e.kind==='store')&&e.storage){positions.set(e.boxId,e.storage);staged.add(e.boxId);}
        else {positions.set(e.boxId,e.to);staged.delete(e.boxId);}
      }
      const event=c.events[c.step-1],active=event?.boxId;
      const next=c.events[c.step];
      if(next!==animationEvent){animationEvent=next;animationElapsed=0;animationStart=performance.now();}
      else if(wasPlaying&&!c.playing)animationElapsed+=performance.now()-animationStart;
      if(c.playing&&!wasPlaying)animationStart=performance.now();wasPlaying=c.playing;
      if((c.playing||animationElapsed>0)&&next?.kind==='spawn')positions.set(next.boxId,next.to);
      if((c.playing||animationElapsed>0)&&next?.from)positions.set(next.boxId,next.from);
      if(c.workspace){
        const {workerWidth,workerDepth,workerHeight,clearance,storageX,storageY,storageWidth,storageDepth}=c.workspace;
        const [left,right]=aisleBounds(c.truck,c.workspace);
        const overlay=(pos:Vec,size:Vec,material:THREE.Material)=>{
          const mesh=new THREE.Mesh(cube,material);mesh.scale.set(size[1]/100,size[2]/100,size[0]/100);
          mesh.position.set(...boxScenePosition(frame,pos,size));cargo.add(mesh);
        };
        overlay([left,0,0],[right-left,c.truck.depth,2],zoneMat);
        overlay([storageX,storageY,0],[storageWidth,storageDepth,2],storageMat);
        if(c.supply){if(c.supply.conveyor){const cv=c.supply.conveyor;overlay(c.supply.origin,[cv.width,120,cv.height],zoneMat);}else overlay(c.supply.origin,[c.supply.width,c.supply.depth,2],zoneMat);}
        const path=event?.workerPath;
        if(path?.length){
          const size:Vec=[workerWidth+2*clearance,workerDepth+2*clearance,workerHeight+clearance];
          overlay(path.at(-1)!,size,workerMat);
          pathGeometry.setFromPoints(path.map(p=>new THREE.Vector3(...boxScenePosition(frame,p,[size[0],size[1],3]))));
          pathGeometry.setDrawRange(0,path.length);pathGeometry.computeBoundingSphere();
          cargo.add(new THREE.Line(pathGeometry,pathMat));
        }
      }
      for(const b of c.boxes){
        const pos=positions.get(b.id);if(!pos||!c.supply?.conveyor&&pos[0]<0&&!staged.has(b.id))continue;
        const group=new THREE.Group();group.userData.boxId=b.id;group.scale.set(b.size[1]/100,b.size[2]/100,b.size[0]/100);
        group.position.set(...boxScenePosition(frame,pos,b.size));
        let material=baseMaterials[b.grade];if(c.priorityColors){let priority=priorityMaterials.get(b.priority);if(!priority){priority=new THREE.MeshStandardMaterial({color:priorityColor(b.priority),roughness:.9,map:boxTexture});priorityMaterials.set(b.priority,priority);resources.add(priority);}material=priority;}
        group.add(new THREE.Mesh(cube,material),new THREE.LineSegments(edges,lineMat));
        if(active===b.id||c.fixed[b.id]){const frame=new THREE.LineSegments(edges,active===b.id?activeMaterial:fixedMaterial);frame.scale.setScalar(1.02);group.add(frame);}
        cargo.add(group);
      }
      animateBoxes=()=>{
       const c=current.current,e=c.events[c.step];if(!e||!c.playing&&animationElapsed===0)return;
       const group=cargo.children.find(o=>o.userData.boxId===e.boxId),box=c.boxes.find(b=>b.id===e.boxId);if(!group||!box)return;
       const path=e.boxPath??(e.from&&e.to?[e.from,e.to]:[]);if(!path.length)return;
       const lengths=path.slice(1).map((p,i)=>Math.hypot(...p.map((v,k)=>v-path[i][k]))),total=lengths.reduce((a,b)=>a+b,0);
       let distance=Math.min(1,(animationElapsed+(c.playing?performance.now()-animationStart:0))/eventDuration(e))*total,pos=path.at(-1)!;
       for(let i=0;i<lengths.length;i++){if(distance<=lengths[i]&&lengths[i]>0){pos=path[i].map((v,k)=>v+(path[i+1][k]-v)*distance/lengths[i]) as Vec;break;}distance-=lengths[i];}
       group.position.set(...boxScenePosition(truckFrame(c.truck),pos,box.size));
      };
      invalidate();
    };
    api.current={update,home,truck:()=>{camera.position.set(10.8,9.5,11);controls.target.set(2,1.4,0);controls.update();invalidate();}};update();
    if(captureRef)captureRef.current=()=>{update();controls.update();renderer.render(scene,camera);const image=renderer.domElement.toDataURL('image/png');if(image==='data:,')throw Error('3D 캡처 크기를 확인하세요.');return {image,assetStatus:assetRef.current,priorityColors:current.current.priorityColors};};
    new GLTFLoader().load(truckUrl,g=>{
      retain(g.scene);if(!alive){for(const r of resources)r.dispose();return;}
      model=g.scene;model.updateMatrixWorld(true);model.traverse(n=>{if(n instanceof THREE.Mesh)n.userData.originalCenter=new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3());});vehicle.add(model);update();setAssetStatus('탑차 에셋 적용됨');
    },undefined,()=>{if(alive)setAssetStatus('탑차 에셋 로딩 실패 · 계산용 적재함 표시');});
    new GLTFLoader().load(conveyorUrl,g=>{
      retain(g.scene);if(!alive)return;
      const decoration=g.scene.getObjectByName('Cartons');decoration?.removeFromParent();
      belt=g.scene;belt.updateMatrixWorld(true);belt.userData.bounds=new THREE.Box3().setFromObject(belt);scene.add(belt);update();
    },undefined,()=>{if(alive){const e=simulationError(new Error('컨베이어 에셋을 불러오지 못했습니다.'),'asset');setError(`[${e.code}] ${e.message}`);current.current.onError?.(e);}});
    new GLTFLoader().load(palletUrl,g=>{
      retain(g.scene);if(!alive){for(const r of resources)r.dispose();return;}
      g.scene.traverse(n=>{if(n instanceof THREE.Mesh&&!boxTexture){const materials=Array.isArray(n.material)?n.material:[n.material];boxTexture=materials.find(m=>m instanceof THREE.MeshStandardMaterial&&m.map)?.map??null;}});
      if(boxTexture)[...baseMaterials,...priorityMaterials.values()].forEach(m=>{m.map=boxTexture;m.needsUpdate=true;});
      const bounds=new THREE.Box3().setFromObject(g.scene),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
      const factor=1.1/Math.max(size.x,size.z);g.scene.scale.setScalar(factor);g.scene.position.set(4.9-center.x*factor,-bounds.min.y*factor,-2.5-center.z*factor);scene.add(g.scene);update();
    },undefined,()=>{if(alive)setAssetStatus(s=>s+' · 상자 재질 로딩 실패');});
    const resize=new ResizeObserver(()=>{const width=el.clientWidth,height=el.clientHeight;renderer.setSize(width,height);camera.aspect=width/Math.max(height,1);camera.updateProjectionMatrix();invalidate();});resize.observe(el);
    return()=>{alive=false;api.current=null;if(captureRef)captureRef.current=null;if(pendingFrame!==null)cancelAnimationFrame(pendingFrame);resize.disconnect();controls.removeEventListener('change',invalidate);controls.dispose();for(const r of resources)r.dispose();renderer.dispose();renderer.domElement.remove();};
  },[]);
  useEffect(()=>{api.current?.update();},[boxes,coords,truck,events,step,fixed,exterior,initialCoords,workspace,priorityColors,stored,supply,playing]);
  useEffect(()=>{api.current?.home();},[supply?.width,supply?.depth]);
  return <div className="scene-wrap"><div ref={host} className="scene"/>{error&&<p className="scene-error">{error}</p>}<div className="scene-toolbar"><button onClick={()=>api.current?.home()}>전체 공간 보기</button><button onClick={()=>api.current?.truck()}>짐칸 보기</button><button aria-pressed={exterior} onClick={()=>setExterior(x=>!x)}>{exterior?'외벽 숨기기':'외벽 보기'}</button><button aria-pressed={priorityColors} onClick={()=>setPriorityColors(x=>!x)}>{priorityColors?'우선도 색상 켜짐':'우선도 색상 꺼짐'}</button></div><div className="priority-legend" hidden={!priorityColors}><span>1 먼저</span><i/><span>5 나중</span></div><div className="scene-caption"><span><i/> {assetStatus}</span>{workspace&&<span className="workspace-legend"><span><i/>중앙 작업 구역</span><span><i/>임시 보관 구역</span>{supply&&<span>{supply.conveyor?'생성 공간 · 컨베이어':'상자 공급 공간'}</span>}</span>}<span>드래그로 회전 · 휠로 확대</span></div></div>;
}
