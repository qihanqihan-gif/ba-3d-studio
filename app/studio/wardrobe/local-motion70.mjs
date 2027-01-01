const pathWidth = Object.freeze({position: 3, quaternion: 4, scale: 3});

function normalized(name) {
  return String(name || '').normalize('NFKC').replace(/[\s_./\\-]+/g, '').toLowerCase();
}

function trackParts(track) {
  const name = String(track?.name || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const path = name.slice(dot + 1);
  if (!Object.hasOwn(pathWidth, path)) return null;
  return {nodeName: name.slice(0, dot), path, width: pathWidth[path]};
}

function assemblyExtras(scene) {
  return scene?.currentGLTF?.parser?.json?.asset?.extras?.assembly46 || null;
}

function nodeIndex(scene, node) {
  // model-viewer clones the scene. GLTFLoader's associations refer to the original.
  const gltf = scene?.currentGLTF;
  const value = gltf?.correlatedSceneGraph?.threeObjectMap?.get?.(node)?.nodes ??
    gltf?.parser?.associations?.get?.(node)?.nodes;
  return Number.isInteger(value) ? value : null;
}

function explicitGarmentNodes(scene) {
  const entries = assemblyExtras(scene)?.localMotion70?.nodes;
  const result = new Map();
  if (!Array.isArray(entries)) return result;
  for (const row of entries) {
    if (!Number.isInteger(row?.node) || typeof row.name !== 'string' ||
        !['body', 'head'].includes(row.owner) || row.role !== 'garment') continue;
    result.set(row.node, row);
  }
  return result;
}

function eligibleName(name, index, garmentNodes) {
  if (/^(?:BodyLink68_|HeadLink69_)[A-Za-z0-9_.-]+$/.test(name)) return true;
  if (!/^bone_jacket_[A-Za-z0-9_.-]+$/i.test(name) && name !== 'jacket_Root') return false;
  const row = garmentNodes.get(index);
  return !!row && row.name === name;
}

function nodeCandidates(scene, requestedName) {
  const wanted = normalized(requestedName);
  const candidates = [];
  scene.model?.traverse?.(node => {
    if (!node || node.isMesh) return;
    const name = String(node.userData?.name || node.name || '');
    const id = String(node.uuid || '');
    const token = String(requestedName || '');
    const tokenTail = token.split('/').at(-1);
    if (normalized(name) === wanted || normalized(name) === normalized(tokenTail) || id === token)
      candidates.push({node, name, index: nodeIndex(scene, node)});
  });
  return candidates;
}

function clipInterpolation(scene, clipName, node, path, fallback) {
  const gltf = scene?.currentGLTF?.parser?.json;
  const animations = gltf?.animations;
  const index = nodeIndex(scene, node);
  if (!Array.isArray(animations) || index === null) return fallback;
  const matches = animations.filter(animation => animation.name === clipName);
  if (matches.length !== 1) return null;
  const animation = matches[0];
  const gltfPath = path === 'position' ? 'translation' : path === 'quaternion' ? 'rotation' : path;
  const channels = (animation.channels || []).filter(channel =>
    channel.target?.node === index && channel.target?.path === gltfPath);
  if (channels.length !== 1) return null;
  const sampler = animation.samplers?.[channels[0].sampler];
  const interpolation = sampler?.interpolation || 'LINEAR';
  return ['STEP', 'LINEAR', 'CUBICSPLINE'].includes(interpolation) ? interpolation : null;
}

function pairTargetNodes(pairs) {
  const result = new Set();
  for (const pair of pairs || []) {
    const node = pair?.target?.node || pair?.target;
    if (node && typeof node === 'object') result.add(node);
  }
  return result;
}

function trackValueWidth(track, width, interpolation) {
  const count = track?.times?.length || 0;
  const expected = count * width * (interpolation === 'CUBICSPLINE' ? 3 : 1);
  if (!(count > 0) || track.values?.length !== expected ||
      !Array.from(track.times).every(Number.isFinite) || !Array.from(track.values).every(Number.isFinite)) return false;
  for (let index = 1; index < count; index++) if (!(track.times[index] > track.times[index - 1])) return false;
  return true;
}

function interval(times, time) {
  const count = times.length;
  if (count <= 1 || time <= times[0]) return {left: 0, right: Math.min(1, count - 1), amount: 0};
  if (time >= times[count - 1]) return {left: count - 1, right: count - 1, amount: 0};
  let lo = 0, hi = count - 1;
  while (lo + 1 < hi) {
    const middle = (lo + hi) >>> 1;
    if (times[middle] <= time) lo = middle;
    else hi = middle;
  }
  const span = times[hi] - times[lo];
  return {left: lo, right: hi, amount: span > 0 ? (time - times[lo]) / span : 0};
}

function quaternionSlerp(a, b, amount, out) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const end = Array.from(b);
  if (dot < 0) {
    dot = -dot;
    for (let i = 0; i < 4; i++) end[i] = -end[i];
  }
  if (dot > 0.9995) {
    let length = 0;
    for (let i = 0; i < 4; i++) { out[i] = a[i] + amount * (end[i] - a[i]); length += out[i] * out[i]; }
    if (length > 1e-20) for (let i = 0; i < 4; i++) out[i] /= Math.sqrt(length);
    return out;
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta = Math.sin(theta);
  const from = Math.sin((1 - amount) * theta) / sinTheta;
  const to = Math.sin(amount * theta) / sinTheta;
  let length = 0;
  for (let i = 0; i < 4; i++) { out[i] = from * a[i] + to * end[i]; length += out[i] * out[i]; }
  if (length > 1e-20) for (let i = 0; i < 4; i++) out[i] /= Math.sqrt(length);
  return out;
}

export function sampleLocalCurve70(curve, time) {
  const {track, width, path, interpolation} = curve;
  const times = track.times, values = track.values;
  const {left, right, amount} = interval(times, time);
  const count = times.length;
  if (interpolation === 'CUBICSPLINE') {
    const size = width * 3;
    const out = new Float32Array(width);
    const leftValue = left * size + width;
    if (left === right) {
      for (let j = 0; j < width; j++) out[j] = values[leftValue + j];
    } else {
      const rightValue = right * size + width;
      const leftOut = left * size + width * 2;
      const rightIn = right * size;
      const span = times[right] - times[left];
      const u = amount, u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      for (let j = 0; j < width; j++)
        out[j] = h00 * values[leftValue + j] + h10 * span * values[leftOut + j] +
          h01 * values[rightValue + j] + h11 * span * values[rightIn + j];
    }
    if (path === 'quaternion') {
      let length = 0;
      for (const value of out) length += value * value;
      if (length > 1e-20) for (let j = 0; j < width; j++) out[j] /= Math.sqrt(length);
    }
    return out;
  }
  if (count === 1 || left === right || interpolation === 'STEP') {
    const out = new Float32Array(width);
    const offset = left * width;
    for (let j = 0; j < width; j++) out[j] = values[offset + j];
    return out;
  }
  const a = values.subarray(left * width, (left + 1) * width);
  const b = values.subarray(right * width, (right + 1) * width);
  if (path === 'quaternion') return quaternionSlerp(a, b, amount, new Float32Array(4));
  const out = new Float32Array(width);
  for (let j = 0; j < width; j++) out[j] = a[j] + (b[j] - a[j]) * amount;
  return out;
}

export function retimeLocalCurve70(curve, borrowedDuration) {
  const sourceDuration = curve?.clipDuration;
  if (!(Number.isFinite(borrowedDuration) && borrowedDuration > 0 &&
        Number.isFinite(sourceDuration) && sourceDuration > 0) ||
      !trackValueWidth(curve.track, curve.width, curve.interpolation)) return null;
  const timeScale = borrowedDuration / sourceDuration;
  const values = Float32Array.from(curve.track.values);
  if (curve.interpolation === 'CUBICSPLINE') {
    const tangentScale = sourceDuration / borrowedDuration;
    const stride = curve.width * 3;
    for (let key = 0; key < curve.track.times.length; key++) {
      const base = key * stride;
      for (let j = 0; j < curve.width; j++) {
        values[base + j] *= tangentScale;
        values[base + curve.width * 2 + j] *= tangentScale;
      }
    }
  }
  const times = Float32Array.from(curve.track.times, value => value * timeScale);
  if (!Array.from(times).every(Number.isFinite)) return null;
  for (let index = 1; index < times.length; index++) if (!(times[index] > times[index - 1])) return null;
  return {
    times,
    values,
    width: curve.width,
    path: curve.path,
    interpolation: curve.interpolation,
  };
}

// A coat-driven hair tip must not inherit the old coat's attachment position
// or its permanent tilt. Keep the varying part in the new rig's bind frame.
function relativeTip(track, interpolation, bind) {
  if (!bind || bind.length!==4 || track.times.length<2) return null;
  const cubic=interpolation==='CUBICSPLINE', count=track.times.length;
  const stride=cubic?12:4, at=i=>i*stride+(cubic?4:0);
  const read=k=>Array.from(track.values.subarray(k,k+4));
  const unit=q=>q.map(x=>x/Math.hypot(...q));
  const dot=(a,b)=>a.reduce((s,v,j)=>s+v*b[j],0);
  const product=([x,y,z,w],[a,b,c,d])=>[w*a+x*d+y*c-z*b,w*b+y*d+z*a-x*c,w*c+z*d+x*b-y*a,w*d-x*a-y*b-z*c];
  const rest=unit(bind), keys=Array.from(track.times,(_,i)=>unit(read(at(i))));
  if (!keys.every(q=>dot(q,keys[0])>.8)) return null;
  const center=unit(rest.map((_,k)=>keys.reduce((s,q)=>s+q[k],0)));
  const shift=product(rest,center.map((x,k)=>k===3?x:-x));
  const radius=Math.max(...keys.map(q=>Math.acos(Math.min(1,dot(q,center)))));
  if (!(radius>1e-5)) return null;
  // Bound authored key excursions to roughly three degrees in this preview.
  const gain=Math.min(0.4,Math.sin(Math.PI/120)/Math.sin(radius));
  const result=track.clone(), val=result.values;
  for (let i=0;i<count;i++) {
    const id=at(i), moved=product(shift,keys[i]);
    const v=moved.map((x,k)=>rest[k]+gain*(x-rest[k])), q=unit(v);
    val.set(q,id);
    if(cubic)for(const off of [-4,4]) {
      // Derivative of the normalized, recentered quaternion.
      const d=product(shift,read(id+off)), longitudinal=dot(d,q);
      val.set(d.map((x,k)=>(x-longitudinal*q[k])*gain/Math.hypot(...v)),id+off);
    }
  }
  return result;
}
// 072. Only the generated, metadata-linked, leaf TRS nodes may inherit
// a matching clip. Never animate the body's real shoulder, wing or skirt here.
function relativeHair72(scene) {
  const rec=assemblyExtras(scene)?.support72, nodes=scene?.currentGLTF?.parser?.json?.nodes;
  const out=new Map();
  if (!Array.isArray(nodes)||!Array.isArray(rec?.links)||!rec.links.length||rec.links.length>6||
      !Number.isInteger(rec.holder)||!Array.isArray(nodes[rec.holder]?.children))return out;
  for (const link of rec.links) {
    const i=link?.node, n=nodes[i];
    if (!Number.isInteger(i)||!Number.isInteger(link?.source)||!link.weighted||
        !n||n.name!=='HairFollow72_'+link.source||n.mesh!=null||n.children?.length||
        !nodes[rec.holder].children.includes(i)||out.has(i))return new Map();
    out.set(i,n.name);
  }
  return out;
}
export function createLocalMotionLayer70(session) {
  const destination = session?.destination;
  const scene = destination?.scene;
  const clipName = session?.clip;
  const borrowedDuration = session?.duration;
  if (!scene?.model || !clipName || !(borrowedDuration > 0) ||
      (session.mode && session.mode !== 'retarget') || session.experimental ||
      assemblyExtras(scene)?.schema !== 1) return null;
  const sourceClips=session.source?.scene?.animations;
  if (sourceClips && sourceClips.filter(x=>x.name===clipName).length!==1) return null;
  const matches = (scene.animations || []).filter(clip => clip?.name === clipName && clip.duration > 0);
  if (matches.length !== 1) return null;
  const ownClip = matches[0];
  const driven = pairTargetNodes(session.pairs);
  const hair72=relativeHair72(scene);
  const hat = assemblyExtras(scene)?.headwear72;
  const [hatBase,hatTip] = (Array.isArray(hat?.joints) && hat.joints.length===2) ? hat.joints : [];
  const garmentNodes = explicitGarmentNodes(scene);
  const secondary = new Set((Array.isArray(assemblyExtras(scene).secondary70)?assemblyExtras(scene).secondary70:[]).map(r=>r?.node));
  const restNodes = scene.currentGLTF.parser.json.nodes;
  const panels = session.wearable?.upper?.panels || [];
  const parsed = [];
  for (const track of ownClip.tracks || []) {
    const parts = trackParts(track);
    if (!parts) continue;
    if (!/(?:BodyLink68_|HeadLink69_|HairFollow72_|bone_hat02|bone_jacket_|jacket_Root)/i.test(parts.nodeName)) continue;
    const candidates = nodeCandidates(scene, parts.nodeName);
    if (candidates.length !== 1) continue;
    const {node, name, index} = candidates[0];
    const follow72=hair72.get(index)===name;
    const hat72 = Number.isInteger(hatTip) && Number.isInteger(hatBase) && Number.isInteger(hat?.node) &&
       index===hatTip && name==='bone_hat02' && parts.path==='quaternion' &&
       restNodes?.[hat.node]?.name==='Assembly_Headwear72' && restNodes[hat.node].skin===0 &&
       restNodes[hatBase]?.name==='bone_hat01' && restNodes[hatBase]?.children?.length===1 &&
       restNodes[hatBase].children[0]===hatTip && !restNodes[hatTip]?.children?.length && restNodes[hatTip]?.mesh==null;
    if (driven.has(node) || index === null || (!follow72&&!hat72&&!eligibleName(name, index, garmentNodes))) continue;
    if ((follow72||hat72) && !['Cafe_Walk','Cafe_Idle','Cafe_Reaction','Formation_Idle','Formation_Pickup'].includes(clipName))continue;
    const interpolation = clipInterpolation(scene, clipName, node, parts.path,
      track.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline ? 'CUBICSPLINE' : 'LINEAR');
    if (!interpolation || !trackValueWidth(track, parts.width, interpolation)) continue;
    const group=secondary.has(index)?secondary:garmentNodes.has(index)?garmentNodes:null;
    let motion=track;
    if(group) {
      if(parts.path!=='quaternion'||!restNodes?.[index]||
         (restNodes[index].children||[]).some(i=>group.has(i)))continue;
      if(group===garmentNodes && (panels.some(p=>p.joints.some(j=>j.node===node))||
         session.wearable?.tracks?.some(t=>t.bone===node)))continue;
      motion=relativeTip(track,interpolation,restNodes[index].rotation||[0,0,0,1]);
      if(!motion)continue;
    }
    parsed.push({node, name, index, path: parts.path, width: parts.width, track:motion, interpolation, clipDuration:ownClip.duration, relativeTip:!!group});
  }
  const counts = new Map();
  for (const curve of parsed) {
    const key = `${curve.index}:${curve.path}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const complete72=Array.from(hair72.keys()).every(i=>Object.keys(pathWidth).every(p=>counts.get(i+':'+p)===1));
  const curves = parsed.filter(curve => counts.get(`${curve.index}:${curve.path}`) === 1 &&
    (complete72 || !hair72.has(curve.index)));
  if (!curves.length) return null;
  return {
    clip: clipName,
    sourceDuration: ownClip.duration,
    borrowedDuration,
    curves,
    apply(time) {
      const localTime = ((time % borrowedDuration) + borrowedDuration) % borrowedDuration * ownClip.duration / borrowedDuration;
      for (const curve of curves) {
        const value = sampleLocalCurve70(curve, localTime);
        if (curve.path === 'position') curve.node.position.fromArray(value);
        else if (curve.path === 'scale') curve.node.scale.fromArray(value);
        else curve.node.quaternion.fromArray(value).normalize();
      }
    },
  };
}
