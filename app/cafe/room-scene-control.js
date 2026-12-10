import {characterBounds} from './engine.js';

const el=id=>document.getElementById(id);
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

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
    const {kind,id,alsoItemId,yawDegrees}=args;
    if(!['room','actor','item'].includes(kind) || (yawDegrees!==undefined&&!Number.isFinite(yawDegrees)))throw Error('取景参数无效');
    if(kind==='room'){
      if(alsoItemId!==undefined || yawDegrees!==undefined)throw Error('全室取景使用房间预设机位');
      frameRoom();
      return;
    }
    const roots=[rootFor(kind,id)];
    if(alsoItemId!==undefined)roots.push(rootFor('item',alsoItemId));
    const meshes=new Set();
    scene.model.updateWorldMatrix(true,true);
    for(const root of roots){
      if(!root)throw Error('此刻没有显示该对象');
      root.traverseVisible(node=>{if(node.isMesh && !node.userData.viewerDerivedNode)meshes.add(node);});
    }
    const box=characterBounds(scene,meshes);
    if(!box)throw Error('指定对象没有可用于取景的可见网格');
    const center=box.min.clone().add(box.max).multiplyScalar(.5);
    const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
    const halfAngle=Math.atan(Math.tan(scene.camera.fov*Math.PI/360)*Math.min(1,aspect));
    const radius=Math.max(.65,box.max.distanceTo(box.min)*.55/Math.sin(halfAngle));
    const theta=yawDegrees===undefined?readCamera().theta:yawDegrees*Math.PI/180;
    restoreCamera({x:center.x,y:center.y,z:center.z,theta,phi:Math.PI*.36,radius});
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
    if(!stage.getBoundingClientRect().width)throw Error('请切回咖啡厅舞台');
    if(document.hidden || !ready())throw Error('请在咖啡厅显示且资源加载完成后重试');
    if(['search_library','add_instance','play_performance','set_playback'].includes(tool)){
      const assertActive=()=>{
        if(connection!==active || document.hidden || Date.now()>=expiresAt)throw Error('窗口已离开、断开或请求已过期');
      };
      assertActive();
      const result=await rehearsal(tool,args,assertActive);
      if(connection!==active)throw Error('窗口已断开');
      return result;
    }
    let placed;
    if(tool==='select_actor'){
      const {actorId}=args;
      if(typeof actorId!=='string'||!cast.row(actorId))throw Error('场景中找不到指定的演员实例');
      pick({type:'actor',id:actorId});
      const selected=selection();
      if(selected?.kind!=='actor'||selected.id!==actorId)throw Error('当前无法选中指定演员，请稍后重试');
      return {session:active.session,selected,camera:readCamera(),...clock()};
    }
    if(tool==='frame_subject')frame(args);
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
    if(tool==='frame_subject')return {...metadata,subject:args};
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
