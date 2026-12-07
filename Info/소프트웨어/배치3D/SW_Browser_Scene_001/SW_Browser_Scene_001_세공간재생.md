# 공급·임시 보관·짐칸의 위치와 긴 운반 경로 재생

- 버전: v0.0.1
- 최초 생성·수정: 2026-12-07 21:54:36 KST
- 지시자: 이종인 / 작업자: GPT-6(Codex, 세부 모델 식별자 미확인)
- 기능 ID: SW_Browser_Scene_001
- 관련 기능: SW_Browser_Packing_001, SW_Browser_Loading_001, SW_Browser_Unloading_001, SW_Browser_Evolution_001, SW_Browser_Arrival_001, SW_Browser_Scene_001, SW_Browser_ResultExport_001, SW_Browser_EvolutionView_001
- 기술 환경: Info/기술환경.md. 로컬 프로젝트 v0.0.3, 기존 TypeScript/React/Three.js/Vite/Worker. 신규 패키지 없음.

## 목적·목표·개요

목적: 사용자가 상자 운반과 보관 선택을 확인하기 어려운 문제를 해결하여, 실행 가능한 개체의 작업과 결과를 제공한다.
목표: 공급·임시 보관·짐칸의 위치와 긴 운반 경로 재생 기능을 구현하고, 공급/보관 재고 보존과 실제 운반·포화 검사 및 재생 일치를 확인한다.
용어: 개체는 작업 계획을 가진 해답 후보, 공급은 처음 출발하는 공간, 보관은 선택적 중간 상태, 짐칸은 전량 상차 완료 공간이다.

## 실제 동작·입출력·호출

공급 바닥과 초기 상자, 외부 경로, 전체/짐칸 시점을 표시함. 입력은 기존 상자 ID·치수(cm)·중량(kg)·우선도와 짐칸/작업 공간, 작업 순서 및 선택적 WorkPlan이다. 결과는 해당 자료형에 따른 후보·이동 이벤트·구역 상태/검증 결과이며 아래 실제 코드에 입출력과 분기를 보존했다. 공급 좌표는 ID별 100cm 규격 슬롯과 작업자 여유에서 결정되며 도착 수가 늘어도 기존 위치는 같다. 창고220×200cm와 짐칸220×520×220cm 기본값을 확대하지 않았다.

호출 흐름: App → Worker/Engine → 후보/부분 복구 → 내부 상차 → 공급·보관 운반 실행 → 우선순 하차 → 완료 후보 → 선택 개체 재생/결과 확정. 개체별 원장은 독립적이며 출고 순서나 재고·경로가 유효하지 않으면 거부한다. 최초 상차와 선제 보관 운반량은 별도로 표시하고 우선순 하차 점수식은 유지한다.

작업 공간 검사 사용 시 새 흐름을 적용하고, 기존 공간 정책 없는 호출 및 과거 결과는 기록된 형식을 유지한다. 회전 없는 상자 운반과 출입구 밖 작업자의 돌아잡기 경로를 검사한다. 작업 사이의 공차 이동 시간·복수 작업자·힘/운송 진동은 모델에 추가하지 않았다.

### src/scene/TruckView.tsx (15행부터 60행 발췌)

```tsx
interface Props {supply?:SupplyLayout;workspace?:Workspace;stored?:Placed[];initialCoords?:Vec[];captureRef?:{current:SceneCapture|null};boxes:Box[];coords:Vec[];truck:Truck;events:MoveEvent[];step:number;fixed:Record<number,Vec>}
/** 빈 적재함 또는 고정 적재 상태에서 실제 상차 이벤트를 차례로 렌더링한다. SW_Browser_Scene_001 */
export function TruckView({boxes,coords,truck,events,step,fixed,captureRef,initialCoords,workspace,stored,supply}:Props) {
  const host=useRef<HTMLDivElement>(null),api=useRef<{update:()=>void;home:()=>void;truck:()=>void}|null>(null);
  const current=useRef({boxes,coords,truck,events,step,fixed,initialCoords,workspace,stored,supply,priorityColors:true,exterior:false});
  const assetRef=useRef('탑차 에셋 로딩 중');
  const [priorityColors,setPriorityColors]=useState(true);
  const [exterior,setExterior]=useState(false),[assetStatus,setAssetStatus]=useState('탑차 에셋 로딩 중'),[error,setError]=useState('');
  current.current={boxes,coords,truck,events,step,fixed,initialCoords,workspace,stored,supply,priorityColors,exterior};assetRef.current=assetStatus;
  useEffect(()=>{
    const el=host.current!;let alive=true;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch{setError('WebGL을 사용할 수 없습니다. 브라우저의 하드웨어 가속을 확인하세요.');return;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor('#e9eee7');renderer.outputColorSpace=THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);renderer.domElement.setAttribute('aria-label','선택 개체의 탑차 적재 배치 3D');
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(36,1,.1,1000);
    const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.maxDistance=300;controls.minDistance=3;controls.maxPolarAngle=Math.PI*.49;
    // 조작·데이터 변경 시에만 그린다. 감쇠 중 change 이벤트는 다음 프레임을 예약한다.
    let pendingFrame:number|null=null;
    function renderFrame(){pendingFrame=null;if(!alive)return;controls.update();renderer.render(scene,camera);}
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
    let model:THREE.Group|null=null,boxTexture:THREE.Texture|null=null;
    const resources=new Set<THREE.Material|THREE.BufferGeometry|THREE.Texture>();
    /** 지오메트리·재질·텍스처를 수집해 언마운트 시 해제한다. */
    const retain=(o:THREE.Object3D)=>{o.traverse(n=>{if(n instanceof THREE.Mesh){resources.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:[n.material]){resources.add(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)resources.add(v);}}});};
    const cube=new THREE.BoxGeometry(1,1,1),edges=new THREE.EdgesGeometry(cube);resources.add(cube);resources.add(edges);
    const priorityMaterials=new Map<number,THREE.MeshStandardMaterial>();
    const baseMaterials=COLORS.map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.9}));baseMaterials.forEach(m=>resources.add(m));
    // 적재함 바닥은 상자 재질과 분리한 단색 큐브다. 팔레트 텍스처를 적용하지 않는다.
```

### src/scene/TruckView.tsx (78행부터 118행 발췌)

```tsx
      const positions=new Map<number,Vec|null>(c.boxes.map((b,i)=>[b.id,c.initialCoords?.[i]??c.fixed[b.id]??c.supply?.positions[b.id]??null]));
      const staged=new Set<number>(c.supply?c.boxes.filter(b=>!c.fixed[b.id]).map(b=>b.id):[]);
      for(const p of c.stored??[]){positions.set(p.box.id,p.pos);staged.add(p.box.id);}
      for(const e of c.events.slice(0,c.step)){
        if((e.kind==='out'||e.kind==='store')&&e.storage){positions.set(e.boxId,e.storage);staged.add(e.boxId);}
        else {positions.set(e.boxId,e.to);staged.delete(e.boxId);}
      }
      const event=c.events[c.step-1],active=event?.boxId;
      if(c.workspace){
        const {workerWidth,workerDepth,workerHeight,clearance,storageX,storageY,storageWidth,storageDepth}=c.workspace;
        const [left,right]=aisleBounds(c.truck,c.workspace);
        const overlay=(pos:Vec,size:Vec,material:THREE.Material)=>{
          const mesh=new THREE.Mesh(cube,material);mesh.scale.set(size[1]/100,size[2]/100,size[0]/100);
          mesh.position.set(...boxScenePosition(frame,pos,size));cargo.add(mesh);
        };
        overlay([left,0,0],[right-left,c.truck.depth,2],zoneMat);
        overlay([storageX,storageY,0],[storageWidth,storageDepth,2],storageMat);
        if(c.supply)overlay(c.supply.origin,[c.supply.width,c.supply.depth,2],zoneMat);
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
        const pos=positions.get(b.id);if(!pos||pos[0]<0&&!staged.has(b.id))continue;
        const group=new THREE.Group();group.scale.set(b.size[1]/100,b.size[2]/100,b.size[0]/100);
        group.position.set(...boxScenePosition(frame,pos,b.size));
        let material=baseMaterials[b.grade];if(c.priorityColors){let priority=priorityMaterials.get(b.priority);if(!priority){priority=new THREE.MeshStandardMaterial({color:priorityColor(b.priority),roughness:.9,map:boxTexture});priorityMaterials.set(b.priority,priority);resources.add(priority);}material=priority;}
        group.add(new THREE.Mesh(cube,material),new THREE.LineSegments(edges,lineMat));
        if(active===b.id||c.fixed[b.id]){const frame=new THREE.LineSegments(edges,active===b.id?activeMaterial:fixedMaterial);frame.scale.setScalar(1.02);group.add(frame);}
        cargo.add(group);
      }
      invalidate();
    };
    api.current={update,home,truck:()=>{camera.position.set(10.8,9.5,11);controls.target.set(2,1.4,0);controls.update();invalidate();}};update();
    if(captureRef)captureRef.current=()=>{update();controls.update();renderer.render(scene,camera);const image=renderer.domElement.toDataURL('image/png');if(image==='data:,')throw Error('3D 캡처 크기를 확인하세요.');return {image,assetStatus:assetRef.current,priorityColors:current.current.priorityColors};};
    new GLTFLoader().load(truckUrl,g=>{
```

## 변경 전후·검증·한계

변경 전: 짐칸/보관만 보이며 공급 상자는 실제 위치가 없음. 변경 후: 공급 바닥과 초기 상자, 외부 경로, 전체/짐칸 시점을 표시함.
전체 회귀136개 통과(185564.7174ms) 후 별도 운반·보관8개 통과(중복7개, 새 누락 위치1개; 중복 제외137개). npm run build 통과, 기존 번들500kB 경고 유지. UI20/731·24/2026·오류 후20/2026은 집단6/2세대 전량 완료.24개는 #15 보관→다른 상차→18번째 동작에 재투입과 ZIP JSON 일치, 순차 도착2개 적재, console error0.
SW_Browser_Packing_Unresolved_004:100/731/집단4는30초0/4·최대99/100. 이 사례를 해결 완료로 표시하지 않는다. 제품 소스는 로컬 수정이고 push·Pages 재배포는 이번 실행 범위에 포함하지 않았다.

- 계획: Info/plan/2026-12-07/211834_공급공간과선택적보관작업계획_plan.md
- 보고서: [구현·검증 결과](../../../report/2026-12-07/215436_세공간작업계획구현검증_report.md)
- 작업 기록: Info/소프트웨어/배치3D/SW_Browser_Scene_001/day/2026-12-07_215436_SW_Browser_Scene_001_세공간작업계획구현.md
