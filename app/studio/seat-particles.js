// Deterministic burst replay for single-seat timelines with texture-sheet billboards.
function curve(spec, random, t = 0) {
  function keyed(keys) {
    if (!keys?.length) return 1;
    const i = Math.max(0, keys.findLastIndex(k => k[0] <= t)), a = keys[i], b = keys[i+1];
    if (!b || t <= a[0] || a[3] == null || b[2] == null) return a[1];
    const dt = b[0] - a[0], u = (t-a[0])/dt, s = u*u;
    return (2*u*s-3*s+1)*a[1]+(u*s-2*s+u)*dt*a[3]+(-2*u*s+3*s)*b[1]+(u*s-s)*dt*b[2];
  }
  if (spec.mode === 1) return spec.max*keyed(spec.hi);
  if (spec.mode === 2) return (1-random)*spec.min*keyed(spec.lo)+random*spec.max*keyed(spec.hi);
  return spec.mode === 3 ? spec.min+random*(spec.max-spec.min) : spec.max;
}

function gradient(keys, time, channel) {
  const i=Math.max(0,keys.findLastIndex(k=>k[0]<=time)),a=keys[i],b=keys[i+1];
  return !b || time<=a[0] ? a[channel] : a[channel]+(b[channel]-a[channel])*(time-a[0])/(b[0]-a[0]);
}

// A speed multiplier changes distance by its integral over particle age.
// Two-point Gauss integration is exact on each unweighted cubic Hermite segment.
function integratedSpeed(spec) {
  const knots = [...(spec.hi ?? []), ...(spec.lo ?? [])].map(key => key[0]);
  const ends = [...new Set([...knots.filter(t => t > 0 && t < 1), 1])].sort((a,b) => a-b);
  return (ageFraction, mix) => {
    let area = 0, start = 0;
    for (const end of ends) {
      const stop = Math.min(ageFraction, end);
      const half = (stop-start)/2, mid = start+half, offset = half/Math.sqrt(3);
      area += half*(curve(spec,mix,mid-offset) + curve(spec,mix,mid+offset));
      if (stop === ageFraction) break;
      start = end;
    }
    return area;
  };
}

// Curved velocity is integrated once. A seek, a camera change and a real-time
// frame then sample the same trajectory without retaining the last frame.
function motionPath(p, random) {
  const {e,dir,speed,life} = p, velocity = e.velocity;
  const steps = Math.max(1, Math.ceil(life * 60)), dt = life / steps;
  const samples = new Float32Array((steps + 1) * 4);
  const mix = [random(),random(),random()], orbitMix = random(), speedMix = random();
  const radial = velocity?.radial;
  let x=p.origin.x, y=p.origin.y, z=p.origin.z, spin=0;
  samples.set([x,y,z,spin]);
  for(let i=1;i<=steps;i++){
    const t = (i-.5)/steps;
    const scale = velocity ? curve(velocity.speedModifier,speedMix,t) : 1;
    const dx = dir.x*speed - (velocity ? curve(velocity.x,mix[0],t) : 0);
    const dy = dir.y*speed + (velocity ? curve(velocity.y,mix[1],t) : 0);
    const dz = dir.z*speed + (velocity ? curve(velocity.z,mix[2],t) : 0);
    const turn = velocity ? -curve(velocity.orbitalY,orbitMix,t)*dt*scale : 0;
    const c=Math.cos(turn), s=Math.sin(turn), prevX=x;
    x=x*c+z*s+dx*scale*dt;
    y+=dy*scale*dt;
    z=z*c-prevX*s+dz*scale*dt;
    if (radial) {
      const radius = Math.hypot(x,y,z);
      if (radius > 0) {
        const distance = curve(radial,p.mix,t)*scale*dt;
        const factor = Math.max(0,radius+distance)/radius;
        x*=factor; y*=factor; z*=factor;
      }
    }
    spin+=(e.spin ? curve(e.spin,p.mix,t) : 0)*dt;
    samples.set([x,y,z,spin],i*4);
  }
  return samples;
}

// Uniform solid angle; cube-root sampling then gives uniform volume in a sphere or shell.
function sphereDirection(vector, random) {
  const z=2*random()-1, azimuth=2*Math.PI*random(), xy=Math.sqrt(1-z*z);
  return vector.set(xy*Math.cos(azimuth),xy*Math.sin(azimuth),z);
}

function setSpawn(p, random, template) {
  const {e,dir} = p;
  p.origin = dir.clone().set(0,0,0);
  if(e.shape){
    // Sample in Unity coordinates, then reflect X into the glTF emitter frame.
    const shape=e.shape;
    const inner=1-shape.thickness;
    const rotate=template.rotation.clone().set(...shape.rotation.map(n=>n*Math.PI/180), "YXZ");
    if (shape.type === "sphere") {
      sphereDirection(dir,random);
      const radius = shape.radius*Math.cbrt(inner**3 + (1-inner**3)*random());
      p.origin.copy(dir).multiplyScalar(radius);
      if (shape.randomPosition) {
        const jitter=sphereDirection(dir.clone(),random);
        p.origin.addScaledVector(jitter,shape.randomPosition*Math.cbrt(random()));
      }
      p.origin.x*=shape.scale[0]; p.origin.y*=shape.scale[1]; p.origin.z*=shape.scale[2];
      p.origin.applyEuler(rotate);
      dir.applyEuler(rotate);
    } else {
      const az=random()*shape.arc*Math.PI/180;
      const radius=shape.radius*Math.sqrt(inner*inner+(1-inner*inner)*random());
      p.origin.set(Math.cos(az)*radius*shape.scale[0],Math.sin(az)*radius*shape.scale[1],0).applyEuler(rotate);
      const slope=e.spread*Math.PI/180 * (shape.radius ? radius/shape.radius : 0);
      dir.set(Math.cos(az)*Math.sin(slope),Math.sin(az)*Math.sin(slope),Math.cos(slope)).applyEuler(rotate);
      if(shape.type==="edge"){
        p.origin.set((2*random()-1)*shape.radius*shape.scale[0],0,0).applyEuler(rotate);
        dir.set(0,0,1).applyEuler(rotate);
      }
    }
    p.origin.x*=-1;
    dir.x*=-1;
  }
  if(e.velocity || e.spin) p.path=motionPath(p,random);
}

function samplePosition(p,t,age,pos) {
  // Only the original launch velocity changes. Gravity and rotation keep their own clocks.
  const travel = p.integral ? p.life*p.integral(t,p.mix) : age;
  if(!p.path){
    pos.copy(p.dir).multiplyScalar(travel*p.speed);
    if(p.origin) pos.add(p.origin);
    return p.e.spin ? curve(p.e.spin,p.mix,t*.5)*age : 0;
  }
  const path=p.path, at=t*(path.length/4-1), index=Math.floor(at)*4, f=at%1;
  const next=Math.min(index+4,path.length-4);
  const value=k=>path[index+k]+f*(path[next+k]-path[index+k]);
  pos.set(value(0),value(1),value(2));
  // With a speed-only module this path carries independently integrated spin.
  if (p.integral) pos.addScaledVector(p.dir,(travel-age)*p.speed);
  return value(3);
}

function particleSlot(template, node, intensityAlpha, sortFudge) {
  const sprite = template.clone(false);
  sprite.userData.seatParticle = true;
  if (sortFudge !== undefined) sprite.renderOrder = -sortFudge;
  sprite.material = template.material.clone();
  const sheetMap = sprite.material.map.clone();
  if (intensityAlpha) {
    sprite.material.map = null;
    sprite.material.alphaMap = sheetMap;
    sheetMap.colorSpace = "";
  } else {
    sprite.material.map = sheetMap;
  }
  sheetMap.needsUpdate = true;
  sprite.material.transparent = true;
  sprite.material.depthWrite = false;
  sprite.visible = false;
  node.add(sprite);
  return {sprite, sheetMap};
}

// The random sequence belongs to the authored bursts. Only the render objects
// are shared. Keep slots contiguous per emitter so transparent ties retain their order.
function rendererFor(events, window, node, template, intensityAlpha, sortFudge) {
  const clipIn = window.clipIn ?? 0, speed = window.speed ?? 1;
  const end = clipIn + window.duration * speed;
  const schedule = events.filter(p => p.life > 0 && p.birth <= end && clipIn - p.birth < p.life);
  const needsOrder = schedule.some((p, i) => i && p.birth < schedule[i - 1].birth);
  if (needsOrder) schedule.sort((a, b) => a.birth - b.birth);
  const deaths = schedule.map(p => p.birth + p.life).sort((a, b) => a - b);
  let ended = 0, peak = 0, maxLife = 0;
  for (let i = 0; i < schedule.length; i++) {
    const p = schedule[i];
    // Retain an extra slot at an exact tie to cover floating-point subtraction at the edge.
    while (deaths[ended] < p.birth) ended++;
    peak = Math.max(peak, i + 1 - ended);
    maxLife = Math.max(maxLife, p.life);
  }
  const slots = Array.from({length: peak}, () => particleSlot(template, node, intensityAlpha, sortFudge));
  const live = [];
  let previous = 0;
  return {
    slots,
    sample(time, draw) {
      live.length = 0;
      const elapsed = time - window.start, sourceTime = clipIn + elapsed * speed;
      if (elapsed >= 0 && elapsed < window.duration) {
        // Seeks and backwards playback use the same lookup as forward playback.
        let low = 0, high = schedule.length;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (sourceTime - schedule[mid].birth >= maxLife) low = mid + 1;
          else high = mid;
        }
        for (let i = low; i < schedule.length && schedule[i].birth <= sourceTime; i++) {
          if (sourceTime - schedule[i].birth < schedule[i].life) live.push(schedule[i]);
        }
        if (needsOrder) live.sort((a, b) => a.order - b.order);
      }
      let visible = 0;
      for (let i = 0; i < live.length; i++)
        visible += draw(live[i], sourceTime - live[i].birth, slots[i]);
      for (let i = live.length; i < previous; i++) slots[i].sprite.visible = false;
      previous = live.length;
      return visible;
    }
  };
}

function mount(root, name) {
  if(!name) return root;
  const parts=name.split("/");
  let matches=[];
  root.traverse(node=>{if(node.name===parts[0])matches.push(node);});
  for(const part of parts.slice(1)){
    matches=matches.flatMap(parent=>parent.children.filter(node=>node.name===part));
  }
  if(matches.length!==1) throw Error("家具粒子挂点缺失或重名 "+name);
  return matches[0];
}

export function seatParticles(scene, root, templates, emitters, windows, intensityAlpha) {
  const meshes=new Map();
  templates.traverse(m=>{if(m.isMesh && m.userData.materialKey)meshes.set(m.userData.materialKey,m);});
  const renderers=[], nodes=[];
  // Resolve the full set before attaching anything to the live furniture.
  const bindings=windows.flatMap(window=>{
    const parent=mount(root,window.anchor);
    const group=emitters.map((e,i)=>({e,i})).filter(({e})=>e.root===window.display_name);
    if(!group.length) throw Error("家具效果缺少发射器 "+window.display_name);
    if (!Number.isFinite(window.clipIn ?? 0) || (window.clipIn ?? 0) < 0 ||
        !Number.isFinite(window.speed ?? 1) || (window.speed ?? 1) <= 0)
      throw Error("家具特效时间窗超出支持范围 " + window.display_name);
    return group.map(({e,i})=>{
      const template=meshes.get(e.templateKey ?? e.material);
      if(!template?.material?.map) throw Error("粒子纹理缺失 "+e.root+" / "+e.name);
      if(e.velocity?.world) throw Error("此家具粒子的世界空间速度需要单独适配 "+e.name);
      return {e,i,window,parent,template};
    });
  });
  for(const {e,i,window,parent,template} of bindings){
    const integral = e.speedOverLife && !e.velocity ? integratedSpeed(e.speedOverLife) : null;
    let seed=window.particle_random_seed+i;
    const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
    const node=root.clone(false);node.name=e.name;node.visible=true;
    node.userData.seatParticleEmitter=e.name;
    node.userData.seatEffect=window.display_name;
    node.matrix.fromArray(e.matrix).decompose(node.position,node.quaternion,node.scale);parent.add(node);nodes.push(node);
    const delay=curve(e.delay,random());
    const clipIn=window.clipIn ?? 0, speed=window.speed ?? 1;
    const sourceEnd=clipIn+window.duration*speed;
    const loops=e.looping && e.length>0 ? Math.max(1,Math.ceil((sourceEnd-delay)/e.length)) : 1;
    const events=[];
    for(let loop=0;loop<loops;loop++) for(const burst of e.bursts) for(let cycle=0;cycle<burst.cycles;cycle++){
      const burstTime=burst.time+cycle*burst.step;
      const at=loop*e.length+burstTime;
      if(burstTime>e.length+1e-6 || random()>burst.p) continue;
      const count=Math.round(curve(burst.count,random()));
      for(let j=0;j<count;j++) {
        const az=random()*2*Math.PI, angle=random()*e.spread*Math.PI/180;
        const dir=template.position.clone().set(Math.cos(az)*Math.sin(angle),Math.sin(az)*Math.sin(angle),Math.cos(angle));
        const p={e,node,dir,integral,order:events.length,birth:delay+at,life:curve(e.life,random()),
          speed:curve(e.speed,random()),size:curve(e.size,random()),angle:curve(e.angle,random()),gravity:curve(e.gravity,random()),
          first:e.sheet ? curve(e.sheet.start,random()) : 0,mix:random(),tint:e.tint};
        if(e.renderAlignment!==undefined){
          setSpawn(p,random,template);
          p.sizeY=e.sizeY ? curve(e.sizeY,random()) : p.size;
          if(e.sizeZ) p.sizeZ=curve(e.sizeZ,random());
          p.tiltX=e.angleX ? curve(e.angleX,random()) : 0;
          p.tiltY=e.angleY ? -curve(e.angleY,random()) : 0;
          p.flipX=random()<(e.flip?.[0]??0);
          p.flipY=random()<(e.flip?.[1]??0);
          if(e.startGradient){
            const seedColor=random(), grad=e.startGradient;
            p.tint=[1,2,3].map(ch=>gradient(grad.color,seedColor,ch)).concat(gradient(grad.alpha,seedColor,1));
          }
        }
        events.push(p);
      }
    }
    renderers.push(rendererFor(events,window,node,template,intensityAlpha,e.sortFudge));
  }
  const cam=root.quaternion.clone(), inverseCam=cam.clone(), q=cam.clone();
  const eye=root.position.clone(), pivot=eye.clone(), from=eye.clone(), to=eye.clone();
  function draw(p,age,{sprite,sheetMap}){
    const {e}=p;
    sprite.visible=true;
    const t=age/p.life, mat=sprite.material;
    if(e.sheet){
      const sheet=e.sheet,tiles=sheet.x*sheet.y;
      const k=((Math.floor((p.first+curve(sheet.frame,p.mix,t)*sheet.cycles)*tiles)%tiles)+tiles)%tiles;
      sheetMap.repeat.set(1/sheet.x,1/sheet.y);
      // glTF's texture origin is at top left (flipY=false).
      let offsetY=Math.floor(k/sheet.x)/sheet.y;
      if(e.maskOffset){
        // Single-mask preview of the material's Custom1.z offset. Keep this
        // sub-rect inside the source mask while seeking or looping.
        const scroll=curve(e.maskOffset,p.mix,t);
        offsetY=((offsetY-scroll)%1+1)%1*(1-1/sheet.y);
      }
      sheetMap.offset.set((k%sheet.x)/sheet.x,offsetY);sheetMap.updateMatrix();
    }
    mat.color.setRGB(...[1,2,3].map(ch=>p.tint[ch-1]*gradient(e.gradient.color,t,ch)));
    mat.opacity=p.tint[3]*gradient(e.gradient.alpha,t,1);
    const size=e.sizeCurve ? curve(e.sizeCurve,p.mix,t) : 1;
    sprite.scale.set(p.size*size,(p.sizeY??p.size)*(e.sizeCurveY ? curve(e.sizeCurveY,p.mix,t) : size),(p.sizeZ??p.size)*size);
    const spin=samplePosition(p,t,age,sprite.position);
    sprite.position.y-=.5*9.81*p.gravity*age*age;
    if(e.renderAlignment===2) sprite.quaternion.identity();
    else if(e.renderAlignment===3) sprite.lookAt(eye);
    else {p.node.getWorldQuaternion(q);sprite.quaternion.copy(q.invert()).multiply(cam);}
    if(p.tiltY) sprite.rotateY(p.tiltY);
    if(p.tiltX) sprite.rotateX(p.tiltX);
    if(e.stretch){
      // Project actual travel into the view plane, including the furniture transform.
      // Sampling either side of this time also works for paused/backwards seeks.
      const before=Math.max(0,age-1/120), after=Math.min(p.life,age+1/120);
      samplePosition(p,before/p.life,before,from);
      samplePosition(p,after/p.life,after,to);
      to.sub(from);
      to.y-=.5*9.81*p.gravity*(after*after-before*before);
      to.transformDirection(p.node.matrixWorld).applyQuaternion(inverseCam);
      if(Math.hypot(to.x,to.y)>1e-7) sprite.rotateZ(Math.atan2(-to.x,to.y));
      sprite.scale.y*=e.stretch.length;
    }
    sprite.rotateZ(-p.angle-spin);
    if(e.pivot) sprite.position.add(pivot.fromArray(e.pivot).multiply(sprite.scale).applyQuaternion(sprite.quaternion));
    if(p.flipX) sprite.scale.x*=-1;
    if(p.flipY) sprite.scale.y*=-1;
    return mat.opacity>.005 && Math.abs(sprite.scale.x)>1e-5 && Math.abs(sprite.scale.y)>1e-5 ? 1 : 0;
  }
  const sample=time=>{
    scene.camera.getWorldQuaternion(cam);
    inverseCam.copy(cam).invert();
    scene.camera.getWorldPosition(eye);
    let visible=0;
    for(const renderer of renderers) visible+=renderer.sample(time,draw);
    return visible;
  };
  sample.dispose=()=>{
    for(const node of nodes) node.removeFromParent();
    for(const renderer of renderers) {
      for(const {sprite,sheetMap} of renderer.slots){sprite.material.dispose();sheetMap.dispose();}
    }
  };
  return sample;
}
