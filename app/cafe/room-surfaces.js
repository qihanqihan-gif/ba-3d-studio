
const schema='r12-surfaces-v1';
const styles={
  default:{label:'默认原木',floor:{id:'my_defaultroom_tile'},wall:{id:'my_defaultroom_wall_right'}},
  arius:{label:'阿里乌斯夏日 · 海滨沙地与夜海墙面',
    floor:{id:'my_ariussummer_01_tile_2x2',url:'/surfaces/17210.glb'},
    wall:{id:'my_ariussummer_01_wall_right_1x2',url:'/surfaces/17209.glb'}},
};
const lamp={id:'my_ariussummer_01_wallacc_01',label:'太阳形灯',url:'/surfaces/17107.glb'};
const transform={x:0,y:0,z:0,yaw:0,scale:1};

export function setupRoomSurfaces({scene,config,loadModel,saved,action,message,changed}){
  const model=scene.model, surfaces={floor:[],wall:[]};
  model.traverse(node=>{
    if(/^tile_\d+_\d+$/.test(node.name))surfaces.floor.push(node);
    else if(/^(back|side)_\d+$/.test(node.name)||node.name==='corner')surfaces.wall.push(node);
  });
  const options=document.createElement('details');
  options.id='room-surfaces';
  options.innerHTML='<summary>房间墙地与墙饰</summary><div class="actions"><select id="surface-style" aria-label="墙地样式"></select>'+
    '<button type="button" id="surface-apply">应用墙地</button></div>'+
    '<div class="actions"><button type="button" id="surface-hang">把太阳形灯挂到右墙</button>'+
    '<button type="button" id="surface-unhang">取下太阳形灯</button></div><p class="hint" id="surface-status"></p>';
  document.getElementById('room-tools').append(options);
  const pick=options.querySelector('#surface-style'),apply=options.querySelector('#surface-apply');
  const hang=options.querySelector('#surface-hang'),unhang=options.querySelector('#surface-unhang');
  const status=options.querySelector('#surface-status');
  for(const [id,style] of Object.entries(styles))pick.add(new Option(style.label,id));

  let activeStyle='default', lamps=[], revision=0, sourceAssets=[], replacements={floor:[],wall:[]};
  function refresh(){
    pick.value=activeStyle;
    hang.disabled=lamps.length>0;
    unhang.disabled=!lamps.length;
    status.textContent=styles[activeStyle].label+(lamps.length?' · 太阳形灯已挂到右墙':'');
  }
  function placeSurfaceModules(kind,source){
    const {minX,maxX,minZ,maxZ}=config.floor,step=config.step;
    const nodes=[];
    function place(name,x,z,rotation=0,sx=1,sz=1){
      const node=source.clone(true);
      node.name=name;
      node.position.set(x,0,z);node.rotation.set(0,rotation,0);node.scale.set(sx,1,sz);
      nodes.push(node);
    }
    if(kind==='floor'){
      const span=2*step;
      // Original 2×2 prefab bounds, relative to its native pivot, are [-.9,.3] × [-.3,.9].
      for(let x=0;x<config.columns;x+=2)for(let z=0;z<config.rows;z+=2){
        const sx=Math.min(1,(config.columns-x)/2),sz=Math.min(1,(config.rows-z)/2);
        place('tile_'+x+'_'+z,minX+x*step+.75*span*sx,minZ+z*step+.25*span*sz,0,sx,sz);
      }
    }else{
      const span=4*step;
      // The original 1×2 wall module spans four floor cells along local Z.
      // Its right-wall plane is X=0 and its along-wall pivot is .3 from one edge.
      for(let z=0;z<config.rows;z+=4){
        const scale=Math.min(1,(config.rows-z)/4);
        place('summer_right_'+z,maxX,minZ+z*step+.125*span*scale,0,1,scale);
      }
      for(let x=0;x<config.columns;x+=4){
        const scale=Math.min(1,(config.columns-x)/4);
        place('summer_back_'+x,minX+x*step+.125*span*scale,minZ,Math.PI/2,1,scale);
      }
    }
    return nodes;
  }
  async function useStyle(id){
    if(id===activeStyle)return;
    const style=styles[id];
    const next=[];
    try{
      for(const kind of ['floor','wall']){
        const url=style[kind].url;
        if(!url)continue;
        if(!surfaces[kind].length)throw Error('找不到现有房间的'+(kind==='floor'?'地板':'墙面')+'模块。');
        const child=await loadModel(url,style.label);
        next.push({kind,child,nodes:placeSurfaceModules(kind,child.model)});
      }
    }catch(error){for(const x of next)x.child.releaseLoader();throw error;}
    // The old surface remains live until both new sets can be installed.
    for(const nodes of Object.values(replacements))for(const node of nodes)node.removeFromParent();
    for(const rows of Object.values(surfaces))for(const row of rows)row.visible=true;
    for(const x of sourceAssets)x.child.releaseLoader();
    replacements={floor:[],wall:[]};sourceAssets=next;
    for(const {kind,nodes} of next){
      for(const row of surfaces[kind])row.visible=false;
      for(const node of nodes)model.add(node);
      replacements[kind]=nodes;
    }
    activeStyle=id;
  }
  function lampAnchor(){
    return {...transform,wall:'right',x:config.floor.maxX-.008,y:2.18,z:config.floor.minZ+2.35};
  }
  async function addLamp(anchor=lampAnchor()){
    if(lamps.length)return;
    const item=await loadModel(lamp.url,lamp.label);
    item.mixer.stopAllAction();
    item.model.position.set(anchor.x,anchor.y,anchor.z);
    item.model.rotation.y=anchor.yaw*Math.PI/180;
    item.model.name='R12_wall_'+lamp.id;
    item.model.userData.wallSurface={wall:anchor.wall,id:lamp.id};
    model.add(item.model);
    lamps=[{item,anchor}];
  }
  function save(){
    return {schema,floor:{id:styles[activeStyle].floor.id,transform:{...transform}},
      wall:{id:styles[activeStyle].wall.id,transform:{...transform}},
      wallHangings:lamps.map(({anchor})=>({id:lamp.id,anchor:{...anchor},transform:{...transform}})),revision};
  }
  function updated(text){revision++;refresh();changed();message(text);}
  apply.onclick=()=>action(async()=>{await useStyle(pick.value);updated('已应用墙地，点击保存布局可在重开后恢复。');});
  hang.onclick=()=>action(async()=>{await addLamp();updated('已把太阳形灯挂到右墙。');});
  unhang.onclick=()=>action(()=>{
    for(const {item} of lamps){item.model.removeFromParent();item.releaseLoader();}
    lamps=[];updated('已取下太阳形灯。');
  });
  const ready=(async()=>{
    if(saved?.schema===schema){
      const chosen=Object.keys(styles).find(id=>styles[id].floor.id===saved.floor?.id && styles[id].wall.id===saved.wall?.id);
      if(chosen)await useStyle(chosen);
      if(saved.wallHangings?.length)await addLamp(saved.wallHangings[0].anchor);
      revision=saved.revision;
    }
    refresh();changed();
  })();
  return {ready,save,inspect:()=>({floorMeshes:surfaces.floor.length,wallMeshes:surfaces.wall.length,
    appliedFloorMeshes:replacements.floor.length,appliedWallMeshes:replacements.wall.length,
    hung:lamps.map(x=>({id:lamp.id,anchor:x.anchor}))})};
}

