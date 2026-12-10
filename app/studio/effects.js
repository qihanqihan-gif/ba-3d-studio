// 固定种子使同一时刻反复拖动得到相同的粒子。预览使用原纹理与发射时间。
function seeded(seed){
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
}
function curveKeys(keys,x){
  if(!keys?.length)return 1;
  let i=0;while(i+1<keys.length && keys[i+1][0]<=x)i++;
  const [t,a,,out]=keys[i];
  if(x<=t||i===keys.length-1)return a;
  const [end,b,input]=keys[i+1],dt=end-t,u=(x-t)/dt;
  if(out===null || input===null)return a;
  return (2*u**3-3*u*u+1)*a+(u**3-2*u*u+u)*dt*out+(-2*u**3+3*u*u)*b+(u**3-u*u)*dt*input;
}
function sample(c,r,x=0){
  if(c.mode===3)return c.min+(c.max-c.min)*r;
  if(c.mode===1)return c.max*curveKeys(c.hi,x);
  if(c.mode===2)return c.min*curveKeys(c.lo,x)*(1-r)+c.max*curveKeys(c.hi,x)*r;
  return c.max;
}
export function particlePlayer(scene,furniture,library,emitters,windows,placement){
  // FX01 and the exported furniture animator are siblings in the native prefab.
  const anchor=furniture.clone(false);anchor.name=placement.name;
  anchor.position.fromArray(placement.position);anchor.quaternion.fromArray(placement.rotation);
  anchor.scale.fromArray(placement.scale); anchor.visible=true; furniture.add(anchor);
  const templates=new Map();
  library.traverse(n=>{if(n.isMesh && n.userData.materialKey)templates.set(n.userData.materialKey,n);});
  const particles=[];
  for(const [i,e] of emitters.entries()){
    const tpl=templates.get(e.material);
    if(!tpl)continue; // 特殊星图材质的 UV 由游戏着色器处理。
    const window=windows.find(w=>w.display_name===e.root),rand=seeded(window.particle_random_seed+i);
    const emitter=furniture.clone(false);
    emitter.visible=true;
    emitter.position.set(0,0,0);emitter.quaternion.identity();emitter.scale.setScalar(1);
    emitter.matrix.fromArray(e.matrix).decompose(emitter.position,emitter.quaternion,emitter.scale);
    anchor.add(emitter);
    const delay=sample(e.delay,rand());
    for(const burst of e.bursts)for(let cycle=0;cycle<burst.cycles;cycle++){
      if(rand()>burst.p)continue;
      const t=delay+burst.time+cycle*burst.step, count=Math.round(sample(burst.count,rand()));
      for(let j=0;j<count;j++){
        const sprite=tpl.clone(false);sprite.material=tpl.material.clone();sprite.material.depthWrite=false;
        sprite.material.color.setRGB(...e.tint.slice(0,3));sprite.material.opacity=e.tint[3];sprite.visible=false;emitter.add(sprite);
        const az=rand()*2*Math.PI, angle=rand()*e.spread*Math.PI/180;
        const dir=sprite.position.clone().set(Math.cos(az)*Math.sin(angle),Math.sin(az)*Math.sin(angle),Math.cos(angle));
        particles.push({sprite,emitter,e,start:window.start+t,end:window.start+window.duration,life:sample(e.life,rand()),
          size:sample(e.size,rand()),turn:sample(e.angle,rand()),speed:sample(e.speed,rand()),dir,mix:rand()});
      }
    }
  }
  const q=anchor.quaternion.clone(),cameraQ=q.clone();
  return t=>{
    scene.camera.getWorldQuaternion(cameraQ);
    let visible=0;
    for(const p of particles){
      const age=t-p.start;
      p.sprite.visible=age>=0 && age<p.life && t<p.end;
      if(!p.sprite.visible)continue;
      const scale=p.e.sizeCurve?sample(p.e.sizeCurve,p.mix,age/p.life):1;
      p.sprite.scale.setScalar(Math.max(0,p.size*scale));
      p.sprite.position.copy(p.dir).multiplyScalar(p.speed*age);
      p.emitter.getWorldQuaternion(q);
      p.sprite.quaternion.copy(q.invert()).multiply(cameraQ);
      p.sprite.rotateZ(-p.turn);
      if(p.sprite.scale.x>0.00001)visible++;
    }
    return visible;
  };
}
