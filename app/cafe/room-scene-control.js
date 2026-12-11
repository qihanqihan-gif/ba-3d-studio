import {characterBounds} from './engine.js';

const el=id=>document.getElementById(id);
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

// Read-only structural probe. Deliberately walks the live scene graph and reads
// geometry/material state only; it never writes transforms, materials, or mixers.
const TEXTURE_KEYS=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap',
  'alphaMap','bumpMap','displacementMap','lightMap','specularMap','sheenColorMap',
  'clearcoatMap','clearcoatNormalMap','clearcoatRoughnessMap','transmissionMap',
  'thicknessMap','iridescenceMap','anisotropyMap'];

function worldBoxSize(root){
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  try{root.updateWorldMatrix(true,true);}catch{}
  root.traverse(node=>{
    if(!node.isMesh||!node.geometry)return;
    const geo=node.geometry;
    if(!geo.boundingBox&&typeof geo.computeBoundingBox==='function')geo.computeBoundingBox();
    const bb=geo.boundingBox;
    if(!bb)return;
    const m=node.matrixWorld?.elements;
    if(!m)return;
    for(let i=0;i<8;i++){
      const x=(i&1)?bb.max.x:bb.min.x, y=(i&2)?bb.max.y:bb.min.y, z=(i&4)?bb.max.z:bb.min.z;
      const wx=m[0]*x+m[4]*y+m[8]*z+m[12];
      const wy=m[1]*x+m[5]*y+m[9]*z+m[13];
      const wz=m[2]*x+m[6]*y+m[10]*z+m[14];
      if(wx<minX)minX=wx; if(wy<minY)minY=wy; if(wz<minZ)minZ=wz;
      if(wx>maxX)maxX=wx; if(wy>maxY)maxY=wy; if(wz>maxZ)maxZ=wz;
    }
  });
  if(!Number.isFinite(minX))return null;
  const r=v=>Number(v.toFixed(4));
  return {x:r(maxX-minX),y:r(maxY-minY),z:r(maxZ-minZ),
    center:{x:r((minX+maxX)/2),y:r((minY+maxY)/2),z:r((minZ+maxZ)/2)},
    mode:'axis-aligned box over transformed geometry bounds'};
}

// Read-only spatial truth. A PNG alone cannot tell "the room is empty" apart from
// "the camera is far away", so every capture can be paired with these numbers.
function worldBoxBounds(root){
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  try{root.updateWorldMatrix(true,true);}catch{}
  root.traverse(node=>{
    if(!node.isMesh||!node.geometry)return;
    const geo=node.geometry;
    if(!geo.boundingBox&&typeof geo.computeBoundingBox==='function')geo.computeBoundingBox();
    const bb=geo.boundingBox;
    const m=node.matrixWorld?.elements;
    if(!bb||!m)return;
    for(let i=0;i<8;i++){
      const x=(i&1)?bb.max.x:bb.min.x, y=(i&2)?bb.max.y:bb.min.y, z=(i&4)?bb.max.z:bb.min.z;
      const wx=m[0]*x+m[4]*y+m[8]*z+m[12];
      const wy=m[1]*x+m[5]*y+m[9]*z+m[13];
      const wz=m[2]*x+m[6]*y+m[10]*z+m[14];
      if(wx<minX)minX=wx; if(wy<minY)minY=wy; if(wz<minZ)minZ=wz;
      if(wx>maxX)maxX=wx; if(wy>maxY)maxY=wy; if(wz>maxZ)maxZ=wz;
    }
  });
  if(!Number.isFinite(minX))return null;
  return {min:{x:minX,y:minY,z:minZ},max:{x:maxX,y:maxY,z:maxZ}};
}

const round4=v=>Number(Number(v).toFixed(4));

// Furniture GLBs ship their own backdrop shells, and those shells are several
// times larger than the furniture. Framing on the union box then parks the camera
// far enough away that the subject is 1-2% of the frame. They are named
// ..._sky / ..._out / ..._out_1; the filter that drops them is opt-in.
const BACKDROP_MESH=/_(?:sky|out)(?:_\d+)?$/i;

// World-space extent of a single mesh, in the same frame as worldBoxBounds().
function meshWorldExtent(node){
  const geo=node.geometry;
  if(!geo)return null;
  if(!geo.boundingBox&&typeof geo.computeBoundingBox==='function')geo.computeBoundingBox();
  const bb=geo.boundingBox,m=node.matrixWorld?.elements;
  if(!bb||!m)return null;
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  for(let i=0;i<8;i++){
    const x=(i&1)?bb.max.x:bb.min.x,y=(i&2)?bb.max.y:bb.min.y,z=(i&4)?bb.max.z:bb.min.z;
    const wx=m[0]*x+m[4]*y+m[8]*z+m[12];
    const wy=m[1]*x+m[5]*y+m[9]*z+m[13];
    const wz=m[2]*x+m[6]*y+m[10]*z+m[14];
    if(wx<minX)minX=wx;if(wy<minY)minY=wy;if(wz<minZ)minZ=wz;
    if(wx>maxX)maxX=wx;if(wy>maxY)maxY=wy;if(wz>maxZ)maxZ=wz;
  }
  const sx=maxX-minX,sy=maxY-minY,sz=maxZ-minZ;
  return {min:{x:minX,y:minY,z:minZ},max:{x:maxX,y:maxY,z:maxZ},
    longest:round4(Math.max(sx,sy,sz)),volume:round4(sx*sy*sz)};
}

// Union of a list of extents, or null when the list is empty.
function unionExtent(list){
  if(!list.length)return null;
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  for(const e of list){
    if(e.min.x<minX)minX=e.min.x; if(e.min.y<minY)minY=e.min.y; if(e.min.z<minZ)minZ=e.min.z;
    if(e.max.x>maxX)maxX=e.max.x; if(e.max.y>maxY)maxY=e.max.y; if(e.max.z>maxZ)maxZ=e.max.z;
  }
  return {longest:round4(Math.max(maxX-minX,maxY-minY,maxZ-minZ))};
}

// Where the subject actually lands on screen, in 0..1 viewport fractions.
function screenRectOf(box,camera,width,height){
  const cam=camera;
  if(!cam||!box)return null;
  cam.updateMatrixWorld();
  const corners=[];
  const base=cam.position;
  if(!base||typeof base.clone!=='function')return null;
  for(let i=0;i<8;i++){
    const p=base.clone().set((i&1)?box.max.x:box.min.x,(i&2)?box.max.y:box.min.y,(i&4)?box.max.z:box.min.z);
    p.project(cam);
    corners.push(p);
  }
  const xs=corners.map(p=>p.x), ys=corners.map(p=>p.y), zs=corners.map(p=>p.z);
  const anyInFront=zs.some(z=>z>-1&&z<1);
  const minX=Math.max(-1,Math.min(...xs)), maxX=Math.min(1,Math.max(...xs));
  const minY=Math.max(-1,Math.min(...ys)), maxY=Math.min(1,Math.max(...ys));
  const w=Math.max(0,(maxX-minX)/2), h=Math.max(0,(maxY-minY)/2);
  return {
    x:round4((minX+1)/2), y:round4((1-maxY)/2), w:round4(w), h:round4(h),
    areaFraction:round4(w*h),
    fullyInside:xs.every(x=>x>=-1&&x<=1)&&ys.every(y=>y>=-1&&y<=1)&&anyInFront,
    intersectsView:anyInFront&&w>0&&h>0
  };
}

// Which single mesh is responsible for an oversized world box. Read-only.
function meshExtents(root,limit){
  const rows=[];
  try{root.updateWorldMatrix(true,true);}catch{}
  root.traverse(node=>{
    if(!node.isMesh||!node.geometry)return;
    const geo=node.geometry;
    if(!geo.boundingBox&&typeof geo.computeBoundingBox==='function')geo.computeBoundingBox();
    const bb=geo.boundingBox,m=node.matrixWorld?.elements;
    if(!bb||!m)return;
    let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
    for(let i=0;i<8;i++){
      const x=(i&1)?bb.max.x:bb.min.x,y=(i&2)?bb.max.y:bb.min.y,z=(i&4)?bb.max.z:bb.min.z;
      const wx=m[0]*x+m[4]*y+m[8]*z+m[12];
      const wy=m[1]*x+m[5]*y+m[9]*z+m[13];
      const wz=m[2]*x+m[6]*y+m[10]*z+m[14];
      if(wx<minX)minX=wx;if(wy<minY)minY=wy;if(wz<minZ)minZ=wz;
      if(wx>maxX)maxX=wx;if(wy>maxY)maxY=wy;if(wz>maxZ)maxZ=wz;
    }
    const sx=maxX-minX,sy=maxY-minY,sz=maxZ-minZ;
    rows.push({name:node.name||'',material:(node.material&&node.material.name)||'',
      size:{x:round4(sx),y:round4(sy),z:round4(sz)},volume:round4(sx*sy*sz),
      center:{x:round4((minX+maxX)/2),y:round4((minY+maxY)/2),z:round4((minZ+maxZ)/2)},
      visible:node.visible!==false,skinned:Boolean(node.isSkinnedMesh)});
  });
  rows.sort((a,b)=>b.volume-a.volume);
  return {meshes:rows.length,largest:rows.slice(0,limit)};
}

function describeSubject(kind,id,root,camera,width,height){
  const box=worldBoxBounds(root);
  if(!box)return {kind,id,note:'没有可测量的网格'};
  const center={x:(box.min.x+box.max.x)/2,y:(box.min.y+box.max.y)/2,z:(box.min.z+box.max.z)/2};
  const pos=camera?.position;
  const distanceToCamera=pos?round4(Math.hypot(center.x-pos.x,center.y-pos.y,center.z-pos.z)):null;
  return {kind,id,
    worldBox:{min:{x:round4(box.min.x),y:round4(box.min.y),z:round4(box.min.z)},
      max:{x:round4(box.max.x),y:round4(box.max.y),z:round4(box.max.z)},
      size:{x:round4(box.max.x-box.min.x),y:round4(box.max.y-box.min.y),z:round4(box.max.z-box.min.z)},
      center:{x:round4(center.x),y:round4(center.y),z:round4(center.z)}},
    distanceToCamera, screen:screenRectOf(box,camera,width,height)};
}

function inspectObject(root){
  const materials=new Map();
  const materialFixes=[];
  let meshes=0,skinnedMeshes=0,bones=0,triangles=0,meshesWithoutGeometry=0;
  root.traverse(node=>{
    if(node.isBone)bones++;
    // 材质纠正表命中后会把证据挂在加载根上，这里原样读出来，便于核对"规则真的生效了"。
    if(Array.isArray(node.userData?.materialFixesApplied))
      for(const hit of node.userData.materialFixesApplied)materialFixes.push(hit);
    if(!node.isMesh)return;
    meshes++;
    if(node.isSkinnedMesh)skinnedMeshes++;
    const geo=node.geometry;
    if(!geo){meshesWithoutGeometry++;return;}
    const pos=geo.getAttribute?geo.getAttribute('position'):null;
    if(pos){
      const count=geo.index?geo.index.count:pos.count;
      if(Number.isFinite(count))triangles+=Math.floor(count/3);
    }
    for(const material of [node.material].flat()){
      if(material&&!materials.has(material.uuid))materials.set(material.uuid,material);
    }
  });
  const rows=[...materials.values()].map(material=>{
    const textures=TEXTURE_KEYS.filter(key=>material[key]&&material[key].isTexture);
    const color=material.color&&typeof material.color.getHexString==='function'
      ?'#'+material.color.getHexString():null;
    const nearWhite=color?['#ffffff','#fefefe','#fdfdfd','#fafafa','#f5f5f5','#f0f0f0'].includes(color.toLowerCase()):false;
    return {
      name:material.name||'',
      type:material.type||'',
      color,
      opacity:typeof material.opacity==='number'?Number(material.opacity.toFixed(3)):null,
      transparent:Boolean(material.transparent),
      textures,
      untextured:textures.length===0,
      nearWhiteUntextured:textures.length===0&&nearWhite
    };
  });
  const untextured=rows.filter(row=>row.untextured);
  const nearWhite=rows.filter(row=>row.nearWhiteUntextured);
  return {
    meshes,
    skinnedMeshes,
    meshesWithoutGeometry,
    bones,
    triangles,
    materialCount:rows.length,
    materialFixes,
    size:worldBoxSize(root),
    untexturedCount:untextured.length,
    untexturedMaterials:untextured.slice(0,40),
    nearWhiteUntexturedCount:nearWhite.length,
    nearWhiteUntexturedMaterials:nearWhite.slice(0,40),
    materialsTruncated:rows.length>40
  };
}

// All scene reads and camera writes run in the tab which the player connected.
export function installSceneControl({stage,scene,frameRoom,readCamera,restoreCamera,applyTransform,rehearsal,cast,items,kinds,roomSpec,selection,pick,clock,ready}){
  const button=el('scene-connect'),status=el('scene-status');
  let connection=null;
  function inspect(){
    const actors=cast.choices().map(({id,seatId})=>{
      const row=cast.row(id),seat=items.get(seatId);
      const anchor=seat?.row??row,performance=seat?.group?.inspect();
      return {id,name:cast.actorName(id),model:row.model,seatId,anchor:seat?'item':'actor',
        x:anchor.x,y:anchor.y??0,z:anchor.z,pitch:anchor.pitch??0,yaw:anchor.yaw,roll:anchor.roll??0,
        scale:anchor.scale??1,sx:anchor.sx??1,sy:anchor.sy??1,sz:anchor.sz??1,personalScale:row.scale??1,
        motion:performance?{itemId:seatId,source:performance.donor,segment:performance.segment,
          time:performance.localTime}:cast.playback(id)};
    });
    return {session:connection.session,workspace:connection.workspace,roomSpec:roomSpec(),selected:selection(),actors,
      items:[...items.values()].map(({row})=>({...row,scale:row.scale??1,name:kinds.get(row.kind)?.name})),
      camera:readCamera(),...clock()};
  }
  function rootFor(kind,id){
    const item=items.get(id);
    if(kind==='item' && item)return item.world;
    const actor=kind==='actor' && cast.row(id);
    if(actor){
      if(actor.seatId)return items.get(actor.seatId)?.group?.actorRoot;
      return cast.sceneRoots().find(it=>it.id===id)?.root;
    }
    throw Error('场景中找不到指定的'+(kind==='actor'?'演员':'家具')+'实例');
  }
  function frame(args){
    const {kind,id,alsoItemId,yawDegrees,ignoreBackdrop}=args;
    if(!['room','actor','item'].includes(kind) || (yawDegrees!==undefined&&!Number.isFinite(yawDegrees)))throw Error('取景参数无效');
    if(ignoreBackdrop!==undefined && typeof ignoreBackdrop!=='boolean')throw Error('取景参数无效');
    if(kind==='room'){
      if(alsoItemId!==undefined || yawDegrees!==undefined)throw Error('全室取景使用房间预设机位');
      frameRoom();
      return {kind,id:null,radius:null,ignoredBackgroundMeshes:[],mode:'room preset'};
    }
    const roots=[rootFor(kind,id)];
    if(alsoItemId!==undefined)roots.push(rootFor('item',alsoItemId));
    const meshes=new Set();
    const ignored=[];
    scene.model.updateWorldMatrix(true,true);
    for(const root of roots){
      if(!root)throw Error('此刻没有显示该对象');
      root.traverseVisible(node=>{
        if(!node.isMesh || node.userData.viewerDerivedNode)return;
        if(ignoreBackdrop && BACKDROP_MESH.test(node.name||'')){ignored.push(node.name||'');return;}
        meshes.add(node);
      });
    }
    if(!meshes.size)throw Error('过滤外景后没有可用于取景的可见网格');
    const box=characterBounds(scene,meshes);
    if(!box)throw Error('指定对象没有可用于取景的可见网格');
    const center=box.min.clone().add(box.max).multiplyScalar(.5);
    const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
    const halfAngle=Math.atan(Math.tan(scene.camera.fov*Math.PI/360)*Math.min(1,aspect));
    const radius=Math.max(.65,box.max.distanceTo(box.min)*.55/Math.sin(halfAngle));
    const theta=yawDegrees===undefined?readCamera().theta:yawDegrees*Math.PI/180;
    restoreCamera({x:center.x,y:center.y,z:center.z,theta,phi:Math.PI*.36,radius});
    // One mesh can still dominate the box (an over-sized skinned bind pose in the
    // furniture itself). Flag it instead of inventing more name patterns.
    const rows=[];
    for(const node of meshes){
      const e=meshWorldExtent(node);
      if(e)rows.push({name:node.name||'',skinned:Boolean(node.isSkinnedMesh),...e});
    }
    rows.sort((a,b)=>b.volume-a.volume);
    const boxLongest=round4(box.max.distanceTo(box.min));
    const rest=unionExtent(rows.slice(1));
    const ratio=rest&&rest.longest>0?round4(rows[0].longest/rest.longest):null;
    return {kind,id,alsoItemId:alsoItemId??null,
      box:{size:{x:round4(box.max.x-box.min.x),y:round4(box.max.y-box.min.y),z:round4(box.max.z-box.min.z)},
        center:{x:round4(center.x),y:round4(center.y),z:round4(center.z)},diagonal:boxLongest},
      radius:round4(radius),ignoredBackgroundMeshes:[...new Set(ignored)],
      meshCount:rows.length,
      largestMesh:rows[0]?{name:rows[0].name,skinned:rows[0].skinned,longest:rows[0].longest,
        volume:rows[0].volume}:null,
      oversizedBox:{flagged:ratio!==null&&ratio>1.6,ratio,
        note:ratio===null?'只有一个网格，无法比较':'最大网格最长边/其余网格联合最长边，>1.6 视为单网格撑大包围盒'}};
  }
  async function drawCurrentView(active){
    const previous=scene.renderCount;
    if(!stage.modelIsVisible)stage.scrollIntoView({block:'center',behavior:'instant'});
    const deadline=performance.now()+3000;
    while(performance.now()<deadline){
      if(connection!==active || document.hidden)throw Error('请切回已授权的咖啡厅窗口');
      scene.queueRender();
      await nextFrame();
      if(stage.modelIsVisible && scene.renderCount>previous)return;
    }
    throw Error('舞台尚未绘出新画面，请将咖啡厅切回前台后重试');
  }
  async function execute({tool,arguments:args,expiresAt},active){
    if(Date.now()>=expiresAt)throw Error('镜头请求已过期');
    if(tool==='inspect_scene')return inspect();
    if(tool==='inspect_instance'){
      // Read-only on purpose: runs before the visibility guard so an operator can
      // ask what an instance really contains even while the tab is in the background.
      const {kind,id}=args;
      if(kind==='item'){
        const it=items.get(id);
        if(!it)throw Error('场景中找不到指定的家具实例');
        const row=it.row||{};
        return {session:active.session,kind,id,...inspectObject(it.world),
          label:row.name??row.kind??null,
          seated:{
            occupied:Boolean(row.actor),
            actor:row.actor??null,
            seatTime:row.seatTime??null,
            seatPaused:Boolean(row.seatPaused),
            // 多人组的席位在 groupSeats / racingSeats 里，单看 row.actor 会误报"没人"。
            groupSeats:row.groupSeats?{...row.groupSeats}:null,
            racingSeats:row.racingSeats?{...row.racingSeats}:null,
            occupiedActors:[...(row.actor?[row.actor]:[]),
              ...Object.values(row.groupSeats||{}),...Object.values(row.racingSeats||{})].filter(Boolean)
          },
          ...clock(),camera:readCamera()};
      }
      if(kind==='actor'){
        const row=cast.row(id);
        if(!row)throw Error('场景中找不到指定的演员实例');
        const unseated=(typeof cast.sceneRoots==='function'?cast.sceneRoots():[])
          .find(entry=>entry.id===id);
        const base=unseated&&unseated.root?inspectObject(unseated.root)
          :{meshes:null,skinnedMeshes:null,materialCount:null,size:null,
            note:'该演员已入席，网格统计仅覆盖未入席演员；其余字段照常返回。'};
        return {session:active.session,kind,id,...base,
          name:typeof cast.actorName==='function'?cast.actorName(id):null,
          playback:typeof cast.playback==='function'?cast.playback(id):null,
          performance:typeof cast.performance==='function'?cast.performance(id):null,
          footprint:typeof cast.actorFootprint==='function'?cast.actorFootprint(id):null,
          ...clock(),camera:readCamera()};
      }
      throw Error('inspect_instance 的 kind 必须是 actor 或 item');
    }
    if(tool==='describe_view'){
      // Read-only, and on purpose before the visibility guard: these numbers stay
      // readable while the tab is in the background, so an operator can tell
      // "empty room" apart from "camera parked somewhere far away".
      const {kind,id,limit}=args;
      const camera=scene.camera;
      const width=Math.max(1,stage.clientWidth), height=Math.max(1,stage.clientHeight);
      const pose=readCamera();
      const base={session:active.session,kind:'view',
        hidden:document.hidden,visibility:document.visibilityState,
        frames:Number.isFinite(scene.renderCount)?scene.renderCount:null,
        camera:{target:{x:round4(pose.x),y:round4(pose.y),z:round4(pose.z)},
          theta:round4(pose.theta),phi:round4(pose.phi),radius:round4(pose.radius),
          fovDeg:round4(camera?.fov??0),
          position:camera?.position?{x:round4(camera.position.x),y:round4(camera.position.y),
            z:round4(camera.position.z)}:null},
        viewport:{width,height},
        counts:{actors:cast.choices().length,items:items.size},...clock()};
      if(kind&&id){
        const root=rootFor(kind,id);
        const extra=args.detail==='meshes'?{meshExtents:meshExtents(root,8)}:{};
        return {...base,subjects:[describeSubject(kind,id,root,camera,width,height)],...extra};
      }
      const found=[];
      for(const [itemId,it] of items)found.push(describeSubject('item',itemId,it.world,camera,width,height));
      if(typeof cast.sceneRoots==='function')for(const entry of cast.sceneRoots())
        if(entry&&entry.root)found.push(describeSubject('actor',entry.id,entry.root,camera,width,height));
      found.sort((a,b)=>(b.screen?.areaFraction??0)-(a.screen?.areaFraction??0));
      return {...base,total:found.length,subjects:found.slice(0,Math.min(limit??20,40))};
    }
    if(!stage.getBoundingClientRect().width)throw Error('请切回咖啡厅舞台');
    if(document.hidden || !ready())throw Error('请在咖啡厅显示且资源加载完成后重试');
    if(['search_library','add_instance','play_performance','set_playback','assign_group_seats'].includes(tool)){
      const assertActive=()=>{
        if(connection!==active || document.hidden || Date.now()>=expiresAt)throw Error('窗口已离开、断开或请求已过期');
      };
      assertActive();
      const result=await rehearsal(tool,args,assertActive);
      if(connection!==active)throw Error('窗口已断开');
      return result;
    }
    let placed,framed=null;
    if(tool==='select_actor'){
      const {actorId}=args;
      if(typeof actorId!=='string'||!cast.row(actorId))throw Error('场景中找不到指定的演员实例');
      pick({type:'actor',id:actorId});
      const selected=selection();
      if(selected?.kind!=='actor'||selected.id!==actorId)throw Error('当前无法选中指定演员，请稍后重试');
      return {session:active.session,selected,camera:readCamera(),...clock()};
    }
    if(tool==='remove_instance'||tool==='clear_scene'){
      if(connection!==active)throw Error('窗口已断开');
      const button=document.getElementById('remove');
      if(!button)throw Error('当前咖啡厅没有开放移除入口');
      const targets=tool==='clear_scene'?[...items.keys()]:(items.has(args.id)?[args.id]:null);
      if(targets===null)throw Error('场景中找不到指定的家具实例');
      const removed=[];
      for(const id of targets){
        if(connection!==active)throw Error('窗口已断开');
        pick({type:'item',id});
        if(selection()?.id!==id)throw Error('当前无法选中该家具实例，请稍后重试');
        button.click();
        if(items.has(id))throw Error('移除该家具实例失败');
        removed.push(id);
      }
      return {session:active.session,selected:selection(),camera:readCamera(),removed,...clock()};
    }
    if(tool==='frame_subject')framed=frame(args);
    else if(tool==='set_camera'){
      if(connection!==active)throw Error('窗口已断开');
      if(typeof restoreCamera!=='function')throw Error('当前咖啡厅没有开放镜头入口');
      const pose=readCamera();
      const next={x:pose.x,y:pose.y,z:pose.z,theta:pose.theta,phi:pose.phi,radius:pose.radius};
      for(const key of ['x','y','z','theta','phi','radius'])
        if(Number.isFinite(args[key]))next[key]=args[key];
      if(Number.isFinite(args.fov))stage.fieldOfView=args.fov+'deg';
      restoreCamera(next);
      placed={camera:next};
    }
    else if(tool==='set_transform'){
      if(connection!==active)throw Error('窗口已断开');
      if(typeof applyTransform!=='function')throw Error('当前咖啡厅没有开放实例摆位入口');
      const row=await applyTransform(args.kind,args.id,args.transform);
      if(!row || typeof row!=='object')throw Error('实例摆位未返回最终状态');
      placed={kind:args.kind,id:args.id,row};
    }
    else if(tool!=='capture_frame')throw Error('未知场景命令');
    await drawCurrentView(active);
    if(connection!==active)throw Error('窗口已断开');
    const metadata={session:active.session,selected:selection(),camera:readCamera(),...clock()};
    if(tool==='frame_subject')return {...metadata,subject:args,framed};
    if(tool==='set_camera')return {...metadata,requested:args};
    if(tool==='set_transform')return {...metadata,placed};
    const data=stage.toDataURL('image/png');
    if(!data.startsWith('data:image/png;base64,'))throw Error('当前舞台未生成 PNG');
    const png=data.slice(data.indexOf(',')+1);
    if(png.length>15*1024*1024)throw Error('截图过大，请缩小窗口后重试');
    return {...metadata,png};
  }
  async function post(route,body,active,extra={}){
    const headers={'Content-Type':'application/json'};
    if(active)headers.Authorization='Bearer '+active.page;
    const response=await fetch('/api/scene-control/'+route,{method:'POST',headers,
      body:JSON.stringify({...body,...(active?{session:active.session}:{})}),...extra});
    // A late frame from a suspended browser no longer belongs to a live call.
    if(route==='reply' && response.status===409)return;
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'无法连接本机服务');
    return data;
  }
  function reset(message){
    connection=null;el('scene-link').value='';el('scene-pairing').hidden=true;
    button.textContent='允许 AI 连接此窗口';status.textContent=message;
  }
  async function disable(){
    const active=connection;
    if(!active)return;
    reset('本窗口已断开。');
    try{await post('close',{},active,{keepalive:true});}catch{/* Unreachable sessions expire at the broker. */}
  }
  async function listen(active){
    try{
      while(connection===active){
        const {command}=await post('poll',{},active);
        if(!command || connection!==active)continue;
        let answer;
        try{answer={result:await execute(command,active)};}
        catch(error){answer={error:error.message};}
        if(connection!==active)return;
        await post('reply',{id:command.id,...answer},active);
      }
    }catch(error){
      if(connection===active){await disable();status.textContent='连接结束。'+error.message;}
    }
  }
  async function enable(){
    const active=await post('open',{});
    connection=active;
    el('scene-link').value=active.link;el('scene-pairing').hidden=false;
    button.textContent='断开此窗口';status.textContent='已允许连接。AI 可查库、添加演员和家具、排演并拍摄此窗口。';
    void listen(active);
  }
  button.onclick=async()=>{
    button.disabled=true;
    try{if(connection)await disable();else await enable();}
    catch(error){reset(error.message);}
    finally{button.disabled=false;}
  };
  el('scene-copy').onclick=async()=>{
    if(!connection)return;
    const config=JSON.stringify({mcpServers:{'ba-cafe':connection.config}},null,2);
    try{await navigator.clipboard.writeText(config);status.textContent='已复制本窗口的 MCP 配置。';}
    catch{el('scene-link').value=config;el('scene-link').select();status.textContent='已选中配置，可手动复制。';}
  };
  window.addEventListener('pagehide',disable);
  return {enable};
}
