// Pose-space draping of a long waist-anchored cloth panel over a static seat.
// The ordinary animation and the actor's own cloth bones continue to play.
const RULE = Object.freeze({
  minLength: .6, minWidth: .55, maxSeatGap: .48,
  clearance: .046, edge: .09, spread: .94, lift: .82, reach: .85, outerFade: .72
});
const clamp = n => Math.max(0,Math.min(1,n));
function smooth(x) {x=clamp(x);return x*x*(3-2*x);}

export function setupClothControl(near,resample) {
  const label=document.createElement("label"),input=document.createElement("input");
  input.type="checkbox";input.id="seatCloth";input.checked=true;
  label.style.cssText="display:inline-flex;gap:5px;align-items:center";
  input.style.cssText="min-width:0;flex:none;width:auto";
  label.append(input,"坐姿裙摆修正");near.after(label);
  input.addEventListener("change",resample);
  return input;
}

function clothMeshes(target,bones,world) {
  const list=[];
  target.root.updateWorldMatrix(true,true);
  target.root.updateMatrixWorld(true);
  target.root.traverse(mesh=>{
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const geom=mesh.geometry, pos=geom.attributes.position, si=geom.attributes.skinIndex, sw=geom.attributes.skinWeight;
    if (!si || !sw || geom.morphAttributes.position?.length) return;
    const skeleton=mesh.skeleton, cloth=skeleton.bones.map(b=>bones.has(b));
    if (!cloth.includes(true)) return;
    const verts=[], blends=new Map(), used=new Map(), vector=mesh.position.clone(), restPoints=[];
    const index=geom.index, end=Math.min(index?.count??pos.count,geom.drawRange.start+geom.drawRange.count);
    const visited=new Set();
    for (let j=geom.drawRange.start;j<end;j++) {
      const id=index?index.getX(j):j;
      if (visited.has(id)) continue;
      visited.add(id);
      const indices=[],weights=[];let amount=0;
      for (let k=0;k<4;k++) {
        const weight=sw.getComponent(id,k), bone=si.getComponent(id,k);
        if (!weight)continue;
        indices.push(bone);weights.push(weight);
        if(cloth[bone])amount+=weight;
      }
      if(amount<=.001) continue;
      const signature=indices.join(",")+"/"+weights.join(",");
      let blend=blends.get(signature);
      if(!blend) {
        for(const bone of indices)if(!used.has(bone))used.set(bone,mesh.matrix.clone());
        blend={indices,weights,m:mesh.matrix.clone(),inverse:mesh.matrix.clone(),valid:true};
        blends.set(signature,blend);
      }
      verts.push({id,amount,blend});
      if(amount>.5)restPoints.push(world.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(id,vector))).toArray());
    }
    if(verts.length)list.push({mesh,geom,base:pos,verts,restPoints,blends:[...blends.values()],used,temp:null});
  });
  return list;
}

function skinMatrices(item,worldInverse) {
  const {mesh,used,blends}=item, skeleton=mesh.skeleton;
  const prefix=item.prefix.copy(worldInverse).multiply(mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
  for(const [id,m] of used) m.copy(prefix).multiply(skeleton.bones[id].matrixWorld)
    .multiply(skeleton.boneInverses[id]).multiply(mesh.bindMatrix);
  for(const blend of blends){
    const arr=blend.m.elements;arr.fill(0);
    for(let j=0;j<blend.indices.length;j++){
      const a=used.get(blend.indices[j]).elements,w=blend.weights[j];
      for(let n=0;n<16;n++)arr[n]+=a[n]*w;
    }
    blend.valid=Math.abs(blend.m.determinant())>1e-10;
    if(blend.valid)blend.inverse.copy(blend.m).invert();
  }
}

function distanceToEdge(edges,x,z,dx,dz){
  let exit=Infinity;
  for(const [nx,nz,k] of edges){
    const toward=nx*dx+nz*dz;
    if(toward>1e-7)exit=Math.min(exit,(k-nx*x-nz*z)/toward);
  }
  return exit;
}

function halfPlanes(poly){
  let area=0;
  for(let i=0;i<poly.length;i++){const [x,z]=poly[i],b=poly[(i+1)%poly.length];area+=x*b[1]-b[0]*z;}
  const sign=Math.sign(area);
  return poly.map(([x,z],i)=>{const b=poly[(i+1)%poly.length],nx=sign*(b[1]-z),nz=sign*(x-b[0]);
    const length=Math.hypot(nx,nz)||1;return [nx/length,nz/length,(nx*x+nz*z)/length];});
}

function alignNormals(item,axis,q,norm){
  if(!item.bindNormals)return;
  const live=item.temp.attributes.normal,base=item.geom.attributes.normal;
  item.temp.computeVertexNormals();
  for(let i=0;i<base.count;i++){
    norm.fromBufferAttribute(item.bindNormals,i);
    axis.fromBufferAttribute(live,i);
    if(axis.lengthSq()>.5 && norm.lengthSq()>.5){
      q.setFromUnitVectors(norm,axis);norm.fromBufferAttribute(base,i).applyQuaternion(q);
    }else norm.fromBufferAttribute(base,i);
    live.setXYZ(i,norm.x,norm.y,norm.z);
  }
  live.needsUpdate=true;
}
export function createSeatCloth(target,world,support,parts) {
  const upper=target.rig.get("bip001lthigh")?.node, knee=target.rig.get("bip001lcalf")?.node;
  const foot=target.rig.get("bip001lfoot")?.node, pelvis=target.rig.get("bip001pelvis")?.node;
  const right=target.rig.get("bip001rthigh")?.node,rKnee=target.rig.get("bip001rcalf")?.node;
  const idleOnly=why=>({apply(){},dispose(){},inspect:()=>({active:false,reason:why,changed:0})});
  if(!support||!upper||!knee||!foot||!pelvis||!right||!rKnee) return idleOnly("no-seat-rig");
  const bones=new Set();
  // Only touch a component whose own cloth is already following a verified waist anchor.
  for(const p of parts){
    if(p.kind!=="clothing" || p.anchorComponent==null || !/pelvis|hips/i.test(p.anchor||""))continue;
    target.root.getObjectByName(p.root)?.traverse(n=>{if(n.isBone)bones.add(n);});
  }
  if(!bones.size)return idleOnly("no-waist-panel");
  const loc=(node,out)=>world.worldToLocal(node.getWorldPosition(out));
  const v=()=>pelvis.position.clone(), hip=loc(pelvis,v()),a=loc(upper,v()),b=loc(knee,v()),c=loc(right,v()),e=loc(rKnee,v());
  const leg=a.distanceTo(b)+b.distanceTo(loc(foot,v()));
  const items=clothMeshes(target,bones,world),points=items.flatMap(i=>i.restPoints);
  if(!points.length||leg<=0)return idleOnly("no-weighted-panel");
  function quantile(axis,q){const sorted=points.map(p=>p[axis]).sort((a,b)=>a-b);return sorted[Math.floor((sorted.length-1)*q)];}
  const length=hip.y-quantile(1,.05),width=Math.max(quantile(0,.95)-quantile(0,.05),quantile(2,.95)-quantile(2,.05));
  if(length<leg*RULE.minLength || width<leg*RULE.minWidth) return idleOnly("short-panel");
  // An asymmetric train has a stable preferred side in the model's own pose.
  const hemCut=quantile(1,.15), train=v().setScalar(0), bottom=points.filter(p=>p[1]<=hemCut);
  for(const q of bottom){train.x+=q[0]-hip.x;train.z+=q[2]-hip.z;}
  train.divideScalar(bottom.length || 1);
  const bias=smooth((Math.hypot(train.x,train.z)/leg-.16)/.48);
  const localTrain=pelvis.worldToLocal(world.localToWorld(train.add(hip).clone()));
  const direction=v();
  for(const item of items){
    item.restPoints=null;
    item.prefix=item.mesh.matrix.clone();
    item.originalCulling=item.mesh.frustumCulled;
  }
  const inv=world.matrixWorld.clone(), p=v(),original=v(), normalQ=pelvis.quaternion.clone(), edgesCache=new WeakMap();
  let changed=0,seatY=null,reason="ready";
  function restore(){
    for(const i of items)if(i.temp){i.mesh.geometry=i.geom;i.mesh.frustumCulled=i.originalCulling;}
    changed=0;
  }
  function apply(enabled){
    if(!enabled){restore();seatY=null;reason="disabled";return;}
    loc(pelvis,hip);loc(upper,a);loc(knee,b);loc(right,c);loc(rKnee,e);
    const seat=support.locate(hip);
    const flex=Math.max((b.y-a.y)/Math.max(a.distanceTo(b),.001),(e.y-c.y)/Math.max(c.distanceTo(e),.001));
    if(!seat || hip.y-seat.y>leg*RULE.maxSeatGap || hip.y-seat.y < -leg*.12 || flex < -.84){
      restore();seatY=null;reason="no-seated-contact";return;
    }
    const pose=smooth((flex+.84)/.38),gap=leg*RULE.clearance, margin=leg*RULE.edge;
    let edges=edgesCache.get(seat.outline);
    if(!edges){edges=halfPlanes(seat.outline);edgesCache.set(seat.outline,edges);}
    seatY=seat.y;reason="seated";changed=0;
    direction.copy(localTrain);world.worldToLocal(pelvis.localToWorld(direction)).sub(hip);direction.y=0;direction.normalize();
    world.updateWorldMatrix(true,false);
    target.root.updateMatrixWorld(true);
    inv.copy(world.matrixWorld).invert();
    for(const item of items){
      if(!item.temp){
        item.temp=item.geom.clone();item.temp.attributes.position.setUsage(35048);
        if(item.geom.attributes.normal){item.temp.computeVertexNormals();item.bindNormals=item.temp.attributes.normal.clone();}
      }
      const mesh=item.mesh,pos=item.temp.attributes.position;
      skinMatrices(item,inv);
      for(const vert of item.verts){
        const {id,amount,blend}=vert;
        original.fromBufferAttribute(item.base,id);
        p.copy(original);
        if(blend.valid){
          p.applyMatrix4(blend.m);
          const vx=p.x-hip.x,vz=p.z-hip.z,rad=Math.hypot(vx,vz);
          const safeRadius=Math.max(rad,leg*.18);
          const dx=(1-bias)*vx/safeRadius+bias*direction.x,dz=(1-bias)*vz/safeRadius+bias*direction.z;
          const rim=distanceToEdge(edges,hip.x,hip.z,dx,dz);
          const radialRim=rad>1e-6?distanceToEdge(edges,hip.x,hip.z,vx/rad,vz/rad):rim;
          const below=hip.y+gap-p.y;
          const capture=1-smooth((rad-radialRim)/(leg*RULE.outerFade));
          if(Number.isFinite(rim) && below>0 && capture>0 && (rad>1e-6 || bias>.5)){
            // Round the bend in the fabric near the edge. Reserve local radial
            // and vertical variation for pleats rather than flattening adjacent layers.
            const reach=Math.max(leg*.15,Math.min(leg*RULE.reach,rim+margin));
            const depth=Math.max(0,hip.y-p.y+gap);
            const spread=Math.min(depth*RULE.spread,reach)*capture;
            const lift=Math.min(depth*RULE.lift,reach*.85)*capture;
            const weight=pose*smooth(amount);
            p.x+=dx*spread*weight;p.z+=dz*spread*weight;p.y+=lift*weight;
            if(spread*weight>1e-5)changed++;
            p.applyMatrix4(blend.inverse);
          } else p.copy(original);
        }
        pos.setXYZ(id,p.x,p.y,p.z);
      }
      pos.needsUpdate=true;alignNormals(item,p,normalQ,original);mesh.geometry=item.temp;mesh.frustumCulled=false;
    }
  }
  return {apply,inspect:()=>({active:changed>0,changed,reason,seatY,leg,length,width,bias,parameters:RULE}),
    dispose(){restore();for(const i of items)i.temp?.dispose();}};
}

// Calibrated in actor space against the visible front of the legs. Sampling the
// small cyclic tracks keeps playback, seeking and GLB baking on the same pose.
const loadedGlbFingerprintCache = new WeakMap();
const walkSkirtManifests = new Map([
  ['nnQ2BY2S7F1TDCu3', 'borrowed-walk-skirts.json'],
  ['Aj5e1umXFG0vrkh1', 'borrowed-walk-skirts-shiroko.json'],
]);
const walkSkirtLibraries = new Map();
function walkSkirtProfiles(donorId) {
  const filename = walkSkirtManifests.get(donorId);
  if (!filename) return null;
  if (!walkSkirtLibraries.has(donorId)) {
    const pending = fetch(new URL(`./gallery/${filename}`, import.meta.url))
      .then(response => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .catch(() => { walkSkirtLibraries.delete(donorId); return null; });
    walkSkirtLibraries.set(donorId, pending);
  }
  return walkSkirtLibraries.get(donorId);
}

function matchesEmbeddedBuffer(scene, paddedSize) {
  const bytes = scene.currentGLTF?.parser?.json?.buffers?.[0]?.byteLength;
  return Number.isInteger(bytes) && bytes > 0 && Math.ceil(bytes / 4) * 4 === paddedSize;
}

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

async function loadedGlbFingerprint(scene) {
  const parser = scene?.currentGLTF?.parser;
  if (!parser) return null;
  const cached = loadedGlbFingerprintCache.get(parser);
  if (cached) return cached;
  const promise = (async () => {
    const binary = parser.extensions?.KHR_binary_glTF;
    const header = binary?.header;
    const json = binary?.content;
    const body = asBytes(binary?.body);
    if (!header || header.magic !== 'glTF' || header.version !== 2 ||
        !Number.isInteger(header.length) || typeof json !== 'string' || !body) return null;
    const jsonBytes = new TextEncoder().encode(json);
    if (jsonBytes.byteLength % 4 !== 0 || body.byteLength % 4 !== 0) return null;
    const total = 28 + jsonBytes.byteLength + body.byteLength;
    if (total !== header.length) return null;
    const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
    view.setUint32(12, jsonBytes.byteLength, true); view.setUint32(16, 0x4e4f534a, true);
    bytes.set(jsonBytes, 20);
    const binOffset = 20 + jsonBytes.byteLength;
    view.setUint32(binOffset, body.byteLength, true); view.setUint32(binOffset + 4, 0x004e4942, true);
    bytes.set(body, binOffset + 8);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return {bytes: total, sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')};
  })().catch(() => null);
  loadedGlbFingerprintCache.set(parser, promise);
  return promise;
}

export async function prepareWalkSkirt(session, signal) {
  if (session.mode !== 'retarget' || session.clip !== 'Cafe_Walk') return null;
  const key = descriptor => String(descriptor.id || '').replace(/^r11:/, '');
  const donorId = key(session.donor);
  // Frozen single-actor profiles have no entries for newly created or imported personal GLBs.
  if (session.target.userOwned || session.target.sourceKind==='assembled' || key(session.target).startsWith('saved-')) return null;
  const library = await walkSkirtProfiles(donorId);
  signal.throwIfAborted();
  if (library?.version !== 1 || library.schema !== 'ani002.walk-skirt-fingerprint/v1' ||
      library.source !== donorId || library.clip !== session.clip ||
      !Number.isFinite(library.duration) || Math.abs(session.duration-library.duration) > .0001 ||
      !matchesEmbeddedBuffer(session.source.scene, library.bufferBytes)) return null;
  const profile = library.actors?.[key(session.target)];
  const {scene, snapshot} = session.destination;
  if (!profile || typeof profile.sha256 !== 'string' || typeof library.sourceSha256 !== 'string' ||
      !matchesEmbeddedBuffer(scene, profile.bufferBytes)) return null;
  const sourceParser = session.source.scene.currentGLTF?.parser;
  const targetParser = scene.currentGLTF?.parser;
  const [sourceFingerprint, targetFingerprint] = await Promise.all([
    loadedGlbFingerprint(session.source.scene), loadedGlbFingerprint(scene),
  ]);
  signal.throwIfAborted();
  if (!sourceFingerprint || !targetFingerprint) return null;
  if (session.source.scene.currentGLTF?.parser !== sourceParser ||
      session.destination.scene.currentGLTF?.parser !== targetParser) return null;
  if (typeof library.sourceSha256 !== 'string' || library.sourceSha256 !== sourceFingerprint.sha256 ||
      library.sourceBytes !== sourceFingerprint.bytes) return null;
  if (profile.sha256 !== targetFingerprint.sha256 || profile.bytes !== targetFingerprint.bytes) return null;

  const reconstruct = Array.isArray(profile.poses);
  const keys = reconstruct ? profile.names : profile.roots;
  const frames = reconstruct ? profile.poses : profile.angles;
  if (!keys?.length || !Array.isArray(frames) || frames.length < 2 ||
      !frames.every(row => Array.isArray(row) && row.length === keys.length)) return null;
  const wanted = new Set(keys);
  const tracks = new Map();
  scene.model.traverse(node => {
    if (wanted.has(node.name)) tracks.set(node.name, tracks.has(node.name) ? null : node);
  });
  const bones = keys.map(name => tracks.get(name));
  if (bones.some(node => !node?.parent || node.isMesh || !/skirt/i.test(node.name))) return null;
  const pelvis = session.pairs.find(pair => pair.target.canonical === 'pelvis')?.target.node;
  if (reconstruct && !pelvis) return null;

  const frame = scene.target;
  const point = frame.position.clone(), nextPoint = point.clone(), hip = point.clone(), axis = point.clone();
  const frameQ = frame.quaternion.clone(), parentQ = frameQ.clone(), turn = frameQ.clone(), nextQ = frameQ.clone();
  const captured = new Set(snapshot.records.map(row => row.node));
  const auxiliary = bones.filter(node => !captured.has(node)).map(node => ({
    node, position:node.position.clone(), rotation:node.quaternion.clone()
  }));
  return {
    method: reconstruct ? 'native-panel-shape' : 'front-panel-clearance',
    samplesPerLoop: frames.length,
    restore() {
      for (const {node, position, rotation} of auxiliary) {
        node.position.copy(position);
        node.quaternion.copy(rotation);
      }
    },
    apply(time) {
      const cursor = time / session.duration * frames.length;
      const index = Math.floor(cursor), t = cursor - index;
      const a = frames[index % frames.length], b = frames[(index + 1) % frames.length];
      frame.getWorldQuaternion(frameQ);
      if (reconstruct) frame.worldToLocal(pelvis.getWorldPosition(hip));
      else axis.set(-1, 0, 0).applyQuaternion(frameQ);

      for (let i = 0; i < bones.length; i++) {
        const bone = bones[i], parent = bone.parent;
        if (reconstruct) {
          point.fromArray(a[i]).lerp(nextPoint.fromArray(b[i]), t).add(hip);
          bone.position.copy(parent.worldToLocal(frame.localToWorld(point)));
          turn.fromArray(a[i], 3).slerp(nextQ.fromArray(b[i], 3), t).premultiply(frameQ);
          bone.quaternion.copy(turn.premultiply(parent.getWorldQuaternion(parentQ).invert())).normalize();
        } else {
          const angle = a[i] + (b[i] - a[i]) * t;
          if (angle < 1e-5) continue;
          parent.getWorldQuaternion(parentQ);
          turn.setFromAxisAngle(axis, angle).multiply(parentQ).premultiply(parentQ.invert());
          bone.quaternion.premultiply(turn).normalize();
        }
        bone.updateWorldMatrix(false, false);
      }
    }
  };
}
