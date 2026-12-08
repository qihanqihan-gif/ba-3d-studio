// Isolated R12 candidate. The owner must call tick only while the room runs.
export function createCandidateWander({cast,walkContext,planWalk,requestTick,random=Math.random,eligible:allowed=()=>true}) {
  const walkers=new Map(), suppressed=new Set();
  let enabled=false, revision=0, stopCount=0, rerouteCount=0, replanAttempts=0, goalChangeCount=0;
  const retrySeconds=.8, maxBlockedSeconds=5;
  const wake=()=>requestTick?.();
  const rand=()=>Math.max(0,Math.min(.999999,Number(random())||0));
  function clear(a,b,{floor,obstacles=[],radius=0}) {
    if(!floor || ![a.x,a.z,b.x,b.z,radius,floor.minX,floor.maxX,floor.minZ,floor.maxZ].every(Number.isFinite))return false;
    const inside=p=>p.x>=floor.minX+radius&&p.x<=floor.maxX-radius&&p.z>=floor.minZ+radius&&p.z<=floor.maxZ-radius;
    if(!inside(a)||!inside(b))return false;
    for(const box of obstacles){
      if(!box||![box.minX,box.maxX,box.minZ,box.maxZ].every(Number.isFinite))return false;
      const angle=(box.yaw??0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
      const local=p=>{const x=p.x-(box.originX??0),z=p.z-(box.originZ??0);return {x:c*x-s*z,z:s*x+c*z};};
      const p=local(a),q=local(b);let lo=0,hi=1;
      for(const [v,d,min,max] of [[p.x,q.x-p.x,box.minX-radius,box.maxX+radius],[p.z,q.z-p.z,box.minZ-radius,box.maxZ+radius]]){
        if(Math.abs(d)<1e-9){if(v<min-1e-9||v>max+1e-9){lo=1;hi=0;break;}}
        else{let t0=(min-v)/d,t1=(max-v)/d;if(t0>t1)[t0,t1]=[t1,t0];lo=Math.max(lo,t0);hi=Math.min(hi,t1);if(lo>hi+1e-9)break;}
      }
      if(lo<=hi+1e-9&&hi>=-1e-9&&lo<=1+1e-9)return false;
    }
    return true;
  }
  function stop(w){
    if(w.walking){cast.finishWalk(w.id,{x:w.x,z:w.z,yaw:w.yaw});w.walking=false;}
  }
  function drop(id,remember){
    const w=walkers.get(id);if(w){try{stop(w);}finally{walkers.delete(id);}}
    if(remember)suppressed.add(id);
  }
  function eligible(id){
    const row=cast.row(id);
    return row&&row.seatId===null&&row.playing!==false&&allowed(id)&&cast.canWalk(id)&&cast.playback(id)?.idle&&!cast.performance(id);
  }
  function context(w){
    const c=walkContext(w.id);
    return {...c,start:{...c.start,x:w.x,z:w.z,yaw:w.yaw}};
  }
  // Preserve the old goal across blockage; only abandon it after a bounded wait.
  function routeTo(w, goal) {
    replanAttempts++;
    const points=planWalk({...context(w),goal});
    if(!points || points.length<2)return false;
    w.points=points;w.next=1;
    return true;
  }
  function randomRoute(w) {
    const c=context(w),f=c.floor,r=c.radius??0;
    if(!f)return false;
    const width=f.maxX-f.minX-2*r,depth=f.maxZ-f.minZ-2*r;
    if(width<=0||depth<=0)return false;
    for(let n=0;n<5;n++){
      const goal={x:f.minX+r+rand()*width,z:f.minZ+r+rand()*depth};
      if(Math.hypot(goal.x-w.x,goal.z-w.z)<Math.max(.6,r*3))continue;
      if(routeTo(w,goal)){
        if(w.goal && (w.goal.x!==goal.x || w.goal.z!==goal.z))goalChangeCount++;
        w.goal=goal;w.blocked=false;w.blockedFor=0;return true;
      }
    }
    return false;
  }
  function add(){
    for(const actor of cast.choices()){
      if(walkers.size>=2)break;
      if(walkers.has(actor.id)||suppressed.has(actor.id)||!eligible(actor.id))continue;
      const row=cast.row(actor.id);
      walkers.set(actor.id,{id:actor.id,x:row.x,z:row.z,yaw:row.yaw??0,walking:false,state:'waiting',delay:0,points:[],next:0,elapsed:0});
    }
  }
  function advance(w,dt){
    const row=cast.row(w.id);
    if(!row||row.seatId!==null){drop(w.id,false);return;}
    if(!w.walking){
      if(!eligible(w.id)){drop(w.id,true);return;}
      w.x=row.x;w.z=row.z;w.yaw=row.yaw??0;
      if(w.blocked)w.blockedFor+=dt;
      w.delay-=dt;
      if(w.delay<=0){
        let ready=false;
        if(w.blocked && w.goal && w.blockedFor<maxBlockedSeconds){
          ready=routeTo(w,w.goal);
          if(ready){rerouteCount++;w.blocked=false;w.blockedFor=0;}
        } else {
          ready=randomRoute(w);
        }
        if(!ready){w.state='waiting';w.delay=retrySeconds;return;}
        cast.startWalk(w.id);w.walking=true;w.elapsed=0;w.state='walking';
      }
      return;
    }
    const target=w.points[w.next];
    if(!target){stop(w);w.state='resting';w.delay=1.5;return;}
    const dx=target.x-w.x,dz=target.z-w.z,dist=Math.hypot(dx,dz);
    const heading=dist>1e-7?Math.atan2(dx,dz)*180/Math.PI:w.yaw;
    const turn=((heading-w.yaw+540)%360)-180;
    const yaw=(w.yaw+Math.sign(turn)*Math.min(Math.abs(turn),dt*420)+360)%360;
    const travel=Math.min(dist,.65*dt*Math.max(0,Math.cos((heading-yaw)*Math.PI/180)));
    const next={x:w.x+(dist?dx/dist*travel:0),z:w.z+(dist?dz/dist*travel:0),yaw};
    // Fresh live obstacles each swept step include the other actor's current pose.
    if(!clear(w,next,context(w))){stop(w);stopCount++;w.blocked=true;w.blockedFor=0;w.state='waiting';w.delay=retrySeconds;w.points=[];w.next=0;return;}
    w.x=next.x;w.z=next.z;w.yaw=next.yaw;w.elapsed+=dt;
    if(dist<=travel+1e-7)w.next++;
    cast.walkPose(w.id,w,w.elapsed);
  }
  return {
    setEnabled(on){
      on=Boolean(on);if(on===enabled)return;enabled=on;
      if(!on){for(const id of [...walkers.keys()])drop(id,false);suppressed.clear();}
      else{suppressed.clear();add();wake();}
    },
    tick(delta){
      if(!enabled||!Number.isFinite(delta)||delta<=0)return;
      const dt=Math.min(delta,.1);add();
      for(const w of [...walkers.values()]){try{advance(w,dt);}catch(error){try{drop(w.id,true);}catch{}}}
      add();if(walkers.size)wake();
    },
    invalidate(){revision++;if(enabled){add();wake();}},
    interrupt(id){drop(id,true);if(enabled)wake();},
    hasWork(){return enabled&&walkers.size>0;},
    owns(id){return walkers.has(id);},
    inspect(){return {enabled,revision,stopCount,rerouteCount,replanAttempts,goalChangeCount,suppressed:[...suppressed],walkers:[...walkers.values()].map(w=>({id:w.id,state:w.state,x:w.x,z:w.z,yaw:w.yaw,goal:w.goal??null,blocked:!!w.blocked,blockedFor:w.blockedFor??0,next:w.next,points:w.points.map(p=>({...p})),walking:w.walking}))};}
  };
}
