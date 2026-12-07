// Planar furniture and actors share grid coordinates, bounds checks, and yaw.
const GIZMO_SVG = 'http://www.w3.org/2000/svg';
const GIZMO_AXES = {x:[1,0,0], y:[0,1,0], z:[0,0,1]};
const GIZMO_PLANES = {xy:['x','y'], yz:['y','z'], xz:['x','z']};
const GIZMO_RING_PAIRS = {x:['y','z'], y:['z','x'], z:['x','y']};
const GIZMO_ANGLE = {x:'pitch', y:'yaw', z:'roll'};
const INSTANCE_SCALE_MIN = .05;
const INSTANCE_SCALE_MAX = 5;
const gizmoClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const gizmoNum = (row, key, fallback=0) => Number.isFinite(Number(row[key])) ? Number(row[key]) : fallback;

export function bindPlacementHandles(stage, selection, move, step) {
  const root = document.createElement('div');
  root.className = 'placement-handles';
  root.setAttribute('aria-label', '三维变换手柄');
  root.hidden = true;
  stage.after(root);
  const toolbar = document.createElement('div');
  toolbar.className = 'gizmo-modebar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', '变换模式');
  root.append(toolbar);
  const svg = document.createElementNS(GIZMO_SVG, 'svg');
  svg.classList.add('gizmo-svg');
  root.append(svg);
  const origin = document.createElementNS(GIZMO_SVG, 'circle');
  origin.classList.add('gizmo-origin');
  origin.setAttribute('data-gizmo-origin', '');
  origin.setAttribute('r', '3');
  svg.append(origin);

  let mode = 'translate', frame = null, drag = null, gizmoSizeIndex = 2;
  const gizmoSizes = [0.7,0.85,1,1.15,1.3];
  const modeButtons = {}, handles = {translate:{}, rotate:{}, scale:{}};
  function setMode(name) {
    mode = name;
    for (const [key, button] of Object.entries(modeButtons)) button.setAttribute('aria-pressed', String(key === mode));
    draw(frame);
  }
  function changeGizmoSize(delta) {
    const next=Math.max(0,Math.min(gizmoSizes.length-1,gizmoSizeIndex+delta));
    if(next===gizmoSizeIndex)return;
    gizmoSizeIndex=next;draw(frame);
  }
  function addMode(name, label) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label; button.dataset.mode = name;
    button.setAttribute('aria-label', label + '模式'); button.setAttribute('aria-pressed', String(name === mode));
    button.addEventListener('pointerdown', event => event.stopPropagation());
    button.addEventListener('click', event => { event.stopPropagation(); setMode(name); });
    toolbar.append(button); modeButtons[name] = button;
  }
  addMode('translate', '移动'); addMode('rotate', '旋转'); addMode('scale', '缩放');
  function addSizeButton(direction,label,symbol){
    const button=document.createElement('button');button.type='button';button.textContent=symbol;
    button.dataset.gizmoSize=direction;button.setAttribute('aria-label',label);button.title=label;
    button.addEventListener('pointerdown',event=>event.stopPropagation());
    button.addEventListener('click',event=>{event.stopPropagation();changeGizmoSize(direction==='increase'?1:-1);});
    toolbar.append(button);
  }
  addSizeButton('decrease','缩小操纵器','−');addSizeButton('increase','放大操纵器','+');
  function cancelDragOnEscape(event){
    if(event.key!=='Escape'||!drag)return false;
    event.preventDefault();event.stopPropagation();
    const active=drag;endDrag({pointerId:active.id},true);
    try{if(active.target.hasPointerCapture(active.id))active.target.releasePointerCapture(active.id);}catch{}
    return true;
  }
  root.addEventListener('keydown',cancelDragOnEscape);
  stage.addEventListener('keydown',event=>{
    if(cancelDragOnEscape(event))return;
    if(event.target!==stage||event.ctrlKey||event.metaKey||event.altKey)return;
    if(event.key==='+'||event.code==='NumpadAdd'||(event.key==='='&&event.shiftKey)){event.preventDefault();changeGizmoSize(1);}
    else if(event.key==='-'||event.key==='_'||event.code==='NumpadSubtract'){event.preventDefault();changeGizmoSize(-1);}
  });
  const svgEl = (tag, attrs={}) => {
    const node = document.createElementNS(GIZMO_SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  function addHandle(groupMode, key, cssClass, label, parts) {
    const group = svgEl('g', {class:'gizmo-handle '+cssClass, 'data-mode':groupMode, 'data-handle':key,
      role:'slider', tabindex:'0', 'aria-label':label});
    for (const part of parts) group.append(part);
    group.addEventListener('pointerdown', event => beginDrag(event, group));
    group.addEventListener('keydown', event => onKey(event, groupMode, key));
    svg.append(group); handles[groupMode][key] = group; return group;
  }
  for (const axis of Object.keys(GIZMO_AXES)) {
    addHandle('translate', axis, 'axis-'+axis, '沿'+axis.toUpperCase()+'轴移动', [svgEl('path',{class:'gizmo-axis-hit'}),svgEl('path',{class:'gizmo-axis-line'}),svgEl('polygon',{class:'gizmo-arrowhead'})]);
    addHandle('rotate', axis, 'axis-'+axis, '绕'+GIZMO_ANGLE[axis].toUpperCase()+'轴旋转', [svgEl('path',{class:'gizmo-ring-hit'}),svgEl('path',{class:'gizmo-ring-line'}),svgEl('polygon',{class:'gizmo-ring-arrow'})]);
    addHandle('scale', axis, 'axis-'+axis, '沿本地'+axis.toUpperCase()+'轴缩放', [svgEl('path',{class:'gizmo-axis-hit'}),svgEl('path',{class:'gizmo-axis-line'}),svgEl('rect',{class:'gizmo-scale-cube',x:-8,y:-8,width:16,height:16,rx:1})]);
  }
  for (const key of Object.keys(GIZMO_PLANES)) addHandle('translate',key,'plane-'+key,'沿'+key.toUpperCase()+'平面移动',[svgEl('polygon',{class:'gizmo-plane'})]);
  addHandle('scale','uniform','uniform-scale','从中心按钮向左右拖动均匀缩放',[svgEl('path',{class:'gizmo-uniform-hit'}),svgEl('path',{class:'gizmo-uniform-line'}),svgEl('path',{class:'gizmo-uniform-glyph'})]);

  const vec = (scene,x,y,z) => scene.model.position.clone().set(x,y,z);
  const world = (point,scene) => scene.model.localToWorld(point);
  const project = (point,scene,w,h) => { const p=point.clone().project(scene.camera); return {x:(p.x+1)*w/2,y:(1-p.y)*h/2,z:p.z}; };
  const setPath = (group,selector,d) => group.querySelector(selector).setAttribute('d',d);
  function rowEuler(scene,row) {
    return scene.model.rotation.clone().set(gizmoNum(row,'pitch')*Math.PI/180,gizmoNum(row,'yaw')*Math.PI/180,gizmoNum(row,'roll')*Math.PI/180,'YXZ');
  }
  function localAxes(scene,row) {
    const e=rowEuler(scene,row);
    return Object.fromEntries(Object.entries(GIZMO_AXES).map(([key,v])=>[key,vec(scene,...v).applyEuler(e).normalize()]));
  }
  function setAxisLine(group,start,end,arrow) {
    group.querySelector('.gizmo-axis-hit').setAttribute('d','M '+start.x+' '+start.y+' L '+end.x+' '+end.y);
    group.querySelector('.gizmo-axis-line').setAttribute('d','M '+start.x+' '+start.y+' L '+end.x+' '+end.y);
    if (arrow) {
      const dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len,ui=gizmoSizes[gizmoSizeIndex],head=21*ui,half=8*ui;
      group.querySelector('.gizmo-arrowhead').setAttribute('points',[end.x,end.y,end.x-ux*head-uy*half,end.y-uy*head+ux*half,end.x-ux*head+uy*half,end.y-uy*head-ux*half].join(' '));
    } else {
      const cube=group.querySelector('.gizmo-scale-cube'),size=16*gizmoSizes[gizmoSizeIndex];cube.setAttribute('x',end.x-size/2);cube.setAttribute('y',end.y-size/2);cube.setAttribute('width',size);cube.setAttribute('height',size);
    }
  }
  function draw(next) {
    if (!next) return;
    frame=next;
    const {row,scene,height,canScale,pivot}=next,w=stage.clientWidth,h=stage.clientHeight;
    const ui=gizmoSizes[gizmoSizeIndex];root.style.setProperty('--gizmo-ui-scale',ui);
    svg.setAttribute('viewBox','0 0 '+w+' '+h); svg.setAttribute('width',w); svg.setAttribute('height',h); root.hidden=false;
    for (const groupMode of Object.keys(handles)) for (const group of Object.values(handles[groupMode]))
      group.setAttribute('display',groupMode===mode&&(groupMode!=='scale'||canScale)?'':'none');
    const centerLocal=pivot?vec(scene,pivot.x,pivot.y,pivot.z):vec(scene,gizmoNum(row,'x'),height,gizmoNum(row,'z'));
    // All points in this synchronous draw use the same model-to-world matrix.
    scene.model.updateWorldMatrix(true,false);
    const modelToWorld=scene.model.matrixWorld;
    const centerWorld=centerLocal.clone().applyMatrix4(modelToWorld),center=project(centerWorld,scene,w,h);
    origin.setAttribute('cx',center.x); origin.setAttribute('cy',center.y);
    if (center.z < -1 || center.z > 1) { root.hidden=true; return; }
    const worldAxes=Object.fromEntries(Object.entries(GIZMO_AXES).map(([k,v])=>[k,vec(scene,...v)]));
    const rotatedAxes=localAxes(scene,row),screenAxes={};
    for (const axis of Object.keys(GIZMO_AXES)) {
      let p=project(centerLocal.clone().addScaledVector(worldAxes[axis],1).applyMatrix4(modelToWorld),scene,w,h); screenAxes[axis]={x:p.x-center.x,y:p.y-center.y};
      p=project(centerLocal.clone().addScaledVector(rotatedAxes[axis],1).applyMatrix4(modelToWorld),scene,w,h); screenAxes['local-'+axis]={x:p.x-center.x,y:p.y-center.y};
    }
    const pxPerUnit=Math.sqrt(Object.keys(GIZMO_AXES).reduce((sum,axis)=>sum+screenAxes[axis].x**2+screenAxes[axis].y**2,0)/2)||1;
    const length=82*ui/pxPerUnit,rotationRadius=54*ui/pxPerUnit;
    if (mode==='translate') {
      for (const axis of Object.keys(GIZMO_AXES)) setAxisLine(handles.translate[axis],center,project(centerLocal.clone().addScaledVector(worldAxes[axis],length).applyMatrix4(modelToWorld),scene,w,h),true);
      for (const [key,[a,b]] of Object.entries(GIZMO_PLANES)) {
        const inner=length*.22,outer=length*.40,pts=[centerLocal.clone().addScaledVector(worldAxes[a],inner).addScaledVector(worldAxes[b],inner),centerLocal.clone().addScaledVector(worldAxes[a],outer).addScaledVector(worldAxes[b],inner),centerLocal.clone().addScaledVector(worldAxes[a],outer).addScaledVector(worldAxes[b],outer),centerLocal.clone().addScaledVector(worldAxes[a],inner).addScaledVector(worldAxes[b],outer)];
        handles.translate[key].querySelector('polygon').setAttribute('points',pts.map(p=>{const q=project(p.applyMatrix4(modelToWorld),scene,w,h);return q.x+','+q.y;}).join(' '));
      }
    } else if (mode==='rotate') {
      const view=scene.camera.getWorldPosition(vec(scene,0,0,0)).sub(centerWorld).normalize(),span=2.15;
      for (const normal of Object.keys(GIZMO_AXES)) { const pair=GIZMO_RING_PAIRS[normal],path=[];
        const a=centerLocal.clone().add(rotatedAxes[pair[0]]).applyMatrix4(modelToWorld).sub(centerWorld).normalize(),b=centerLocal.clone().add(rotatedAxes[pair[1]]).applyMatrix4(modelToWorld).sub(centerWorld).normalize(),middle=Math.atan2(view.dot(b),view.dot(a)),begin=middle-span/2,end=middle+span/2;
        let previous=null,last=null;for(let i=0;i<=36;i++){const t=begin+(end-begin)*i/36,p=centerLocal.clone().addScaledVector(rotatedAxes[pair[0]],Math.cos(t)*rotationRadius).addScaledVector(rotatedAxes[pair[1]],Math.sin(t)*rotationRadius),q=project(p.applyMatrix4(modelToWorld),scene,w,h);if(i===35)previous=q;last=q;path.push((i?'L ':'M ')+q.x.toFixed(1)+' '+q.y.toFixed(1));}
        const d=path.join(' '),g=handles.rotate[normal],dx=last.x-previous.x,dy=last.y-previous.y,len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len,head=10*ui,half=5*ui;
        setPath(g,'.gizmo-ring-hit',d);setPath(g,'.gizmo-ring-line',d);g.querySelector('.gizmo-ring-arrow').setAttribute('points',[last.x,last.y,last.x-ux*head-uy*half,last.y-uy*head+ux*half,last.x-ux*head+uy*half,last.y-uy*head-ux*half].join(' '));
      }
    } else {
      for (const axis of Object.keys(GIZMO_AXES)) setAxisLine(handles.scale[axis],center,project(centerLocal.clone().addScaledVector(rotatedAxes[axis],length).applyMatrix4(modelToWorld),scene,w,h),false);
      const buttonRadius=14*ui,d='M '+(center.x-buttonRadius)+' '+center.y+' a '+buttonRadius+' '+buttonRadius+' 0 1 0 '+(buttonRadius*2)+' 0 a '+buttonRadius+' '+buttonRadius+' 0 1 0 '+(-buttonRadius*2)+' 0';
      setPath(handles.scale.uniform,'.gizmo-uniform-hit',d);setPath(handles.scale.uniform,'.gizmo-uniform-line',d);
      const glyph=handles.scale.uniform.querySelector('.gizmo-uniform-glyph');glyph.setAttribute('d','M '+(center.x-7*ui)+' '+center.y+' L '+(center.x+7*ui)+' '+center.y+' M '+center.x+' '+(center.y-7*ui)+' L '+center.x+' '+(center.y+7*ui));
    }
    const rowRotation=rowEuler(scene,row),rowQuaternion=scene.model.quaternion.clone().setFromEuler(rowRotation);
    frame={...next,center:centerLocal,centerWorld,screenCenter:center,worldAxes,rotatedAxes,screenAxes,pxPerUnit,rowQuaternion};
  }
  function beginDrag(event,group) {
    if(!event.isPrimary||event.button!==0||!frame||(mode==='scale'&&!frame.canScale))return;
    event.preventDefault();event.stopPropagation();const row=selection();if(!row)return;
    const groupMode=group.dataset.mode,key=group.dataset.handle,box=svg.getBoundingClientRect(),px=event.clientX-box.left,py=event.clientY-box.top,c=frame.screenCenter;let spec={};
    if(groupMode==='translate') {
      if(GIZMO_PLANES[key]){const[a,b]=GIZMO_PLANES[key];spec={kind:'plane',a,b,u:frame.screenAxes[a],v:frame.screenAxes[b],startA:gizmoNum(row,a),startB:gizmoNum(row,b)};}
      else spec={kind:'axis',axis:key,v:frame.screenAxes[key],start:gizmoNum(row,key)};
    } else if(groupMode==='rotate') {
      const pair=GIZMO_RING_PAIRS[key],a=world(frame.center.clone().add(frame.rotatedAxes[pair[0]]),frame.scene).sub(world(frame.center.clone(),frame.scene)).normalize(),b=world(frame.center.clone().add(frame.rotatedAxes[pair[1]]),frame.scene).sub(world(frame.center.clone(),frame.scene)).normalize();
      const normal=world(frame.center.clone().add(frame.rotatedAxes[key]),frame.scene).sub(world(frame.center.clone(),frame.scene)).normalize(),angle=rotationAngleAt(event.clientX,event.clientY,normal,a,b,frame);
      spec={kind:'rotate',axis:key,field:GIZMO_ANGLE[key],start:gizmoNum(row,GIZMO_ANGLE[key]),lastAngle:angle??Math.atan2(py-c.y,px-c.x),lastScreenAngle:Math.atan2(py-c.y,px-c.x),planeActive:angle!==null,accumulated:0,normal,a,b,quaternion:frame.rowQuaternion.clone()};
    }
    else if(key==='uniform') spec={kind:'uniform',start:gizmoNum(row,'scale',1)};
    else spec={kind:'scale',field:'s'+key,start:gizmoNum(row,'s'+key,1),base:gizmoNum(row,'scale',1),v:frame.screenAxes['local-'+key]};
    group.setPointerCapture(event.pointerId);drag={id:event.pointerId,row:row.id,target:group,x:event.clientX,y:event.clientY,...spec};
    root.dispatchEvent(new CustomEvent('placement-drag-start',{bubbles:true,detail:{id:row.id}}));
  }
  function rayPlanePoint(clientX,clientY,normal,frame) {
    const box=svg.getBoundingClientRect(),ndcX=(clientX-box.left)/stage.clientWidth*2-1,ndcY=1-(clientY-box.top)/stage.clientHeight*2;
    const near=vec(frame.scene,ndcX,ndcY,-1).unproject(frame.scene.camera),far=vec(frame.scene,ndcX,ndcY,1).unproject(frame.scene.camera);
    const origin=frame.scene.camera.isPerspectiveCamera?frame.scene.camera.getWorldPosition(vec(frame.scene,0,0,0)):near;
    const direction=(frame.scene.camera.isPerspectiveCamera?far.clone().sub(origin):far.sub(near)).normalize(),denom=direction.dot(normal);
    if(Math.abs(denom)<1e-5)return null;
    const t=frame.centerWorld.clone().sub(origin).dot(normal)/denom;
    return t>0?origin.addScaledVector(direction,t):null;
  }
  function rotationAngleAt(clientX,clientY,normal,a,b,frame) {
    const hit=rayPlanePoint(clientX,clientY,normal,frame);if(!hit)return null;
    const offset=hit.sub(frame.centerWorld);return Math.atan2(offset.dot(b),offset.dot(a));
  }
  function projectedAmount(dx,dy,v){const d=v.x*v.x+v.y*v.y;return d<1e-4?null:(dx*v.x+dy*v.y)/d;}
  function onPointerMove(event) {
    if(!drag||drag.id!==event.pointerId||selection()?.id!==drag.row)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if(drag.kind==='axis'){const n=projectedAmount(dx,dy,drag.v);if(n!==null)move({[drag.axis]:drag.start+n});}
    else if(drag.kind==='plane'){const u=drag.u,v=drag.v,d=u.x*v.y-u.y*v.x;if(Math.abs(d)>1e-4)move({[drag.a]:drag.startA+(dx*v.y-dy*v.x)/d,[drag.b]:drag.startB+(u.x*dy-u.y*dx)/d});}
    else if(drag.kind==='rotate'){
      const box=svg.getBoundingClientRect(),screenAngle=Math.atan2(event.clientY-box.top-frame.screenCenter.y,event.clientX-box.left-frame.screenCenter.x),planeAngle=rotationAngleAt(event.clientX,event.clientY,drag.normal,drag.a,drag.b,frame);
      let delta;if(planeAngle!==null){if(drag.planeActive){delta=planeAngle-drag.lastAngle;}else{delta=0;drag.planeActive=true;}drag.lastAngle=planeAngle;}else{if(drag.planeActive){delta=0;drag.planeActive=false;}else{delta=screenAngle-drag.lastScreenAngle;}drag.lastScreenAngle=screenAngle;}
      if(delta>Math.PI)delta-=2*Math.PI;if(delta< -Math.PI)delta+=2*Math.PI;drag.accumulated+=delta;
      const dq=frame.scene.model.quaternion.clone().setFromAxisAngle(vec(frame.scene,...GIZMO_AXES[drag.axis]),drag.accumulated),q=drag.quaternion.clone().multiply(dq),e=frame.scene.model.rotation.clone().setFromQuaternion(q,'YXZ');
      move({pitch:e.x*180/Math.PI,yaw:e.y*180/Math.PI,roll:e.z*180/Math.PI});
    }
    else if(drag.kind==='scale'){const n=projectedAmount(dx,dy,drag.v);if(n!==null)move({[drag.field]:gizmoClamp(drag.start+n*Math.hypot(drag.v.x,drag.v.y)/80,INSTANCE_SCALE_MIN/drag.base,INSTANCE_SCALE_MAX/drag.base)});}
    else {const row=selection(),s=['sx','sy','sz'].map(k=>gizmoNum(row,k,1));move({scale:gizmoClamp(drag.start+dx/80,Math.max(INSTANCE_SCALE_MIN,INSTANCE_SCALE_MIN/s[0],INSTANCE_SCALE_MIN/s[1],INSTANCE_SCALE_MIN/s[2]),Math.min(INSTANCE_SCALE_MAX,INSTANCE_SCALE_MAX/s[0],INSTANCE_SCALE_MAX/s[1],INSTANCE_SCALE_MAX/s[2]))});}
  }
  function endDrag(event,cancelled){if(!drag||event.pointerId!==undefined&&drag.id!==event.pointerId)return;const id=drag.row;drag=null;root.dispatchEvent(new CustomEvent('placement-drag-end',{bubbles:true,detail:{id,cancelled}}));}
  svg.addEventListener('pointermove',onPointerMove);svg.addEventListener('pointerup',e=>endDrag(e,false));svg.addEventListener('pointercancel',e=>endDrag(e,true));svg.addEventListener('lostpointercapture',e=>endDrag(e,true));
  function onKey(event,groupMode,key){if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;const row=selection();if(!row)return;event.preventDefault();const dir=event.key==='ArrowLeft'||event.key==='ArrowDown'?-1:1;
    if(groupMode==='translate'){if(GIZMO_PLANES[key]){const[a,b]=GIZMO_PLANES[key];move({[a]:gizmoNum(row,a)+dir*step,[b]:gizmoNum(row,b)+dir*step});}else move({[key]:gizmoNum(row,key)+dir*step});}
    else if(groupMode==='rotate')move({[GIZMO_ANGLE[key]]:gizmoNum(row,GIZMO_ANGLE[key])+dir*5});
    else if(key==='uniform'){const base=gizmoNum(row,'scale',1),sx=gizmoNum(row,'sx',1),sy=gizmoNum(row,'sy',1),sz=gizmoNum(row,'sz',1);move({scale:gizmoClamp(base+dir*.05,Math.max(INSTANCE_SCALE_MIN,INSTANCE_SCALE_MIN/sx,INSTANCE_SCALE_MIN/sy,INSTANCE_SCALE_MIN/sz),Math.min(INSTANCE_SCALE_MAX,INSTANCE_SCALE_MAX/sx,INSTANCE_SCALE_MAX/sy,INSTANCE_SCALE_MAX/sz))});}
    else move({['s'+key]:gizmoClamp(gizmoNum(row,'s'+key,1)+dir*.05,INSTANCE_SCALE_MIN/gizmoNum(row,'scale',1),INSTANCE_SCALE_MAX/gizmoNum(row,'scale',1))});
  }
  return (row,scene,height,active,canScale=false,pivot=null)=>{if(!active||!row){root.hidden=true;frame=null;drag=null;return;}draw({row,scene,height,canScale,pivot});};
}

