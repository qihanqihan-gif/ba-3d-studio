// Transfer a grasp around the actual steering rim. A rigid hand turns with the
// rim tangent; the small translation below accounts for its polygonal surface.
function quantile(values, q) {
  values.sort((a,b) => a-b);
  const i = q*(values.length-1), j = Math.floor(i);
  return values[j]+(values[Math.ceil(i)]-values[j])*(i-j);
}

function handOnRim(read, center, normal, radius, tubeRadius) {
  const points = [], angles = [], gaps = [];
  const reference = center.clone().set(0,0,0), offset = center.clone();
  read(point => {
    points.push(point.clone());
    offset.subVectors(point,center);
    const height = offset.dot(normal);
    offset.addScaledVector(normal,-height);
    const radial = offset.length();
    gaps.push(Math.abs(Math.hypot(radial-radius,height)-tubeRadius));
    if (radial > 1e-6) reference.addScaledVector(offset,1/radial);
  });
  if (points.length < 4 || reference.length() < .65*points.length) return null;
  reference.normalize();
  const tangent = normal.clone().cross(reference);
  for (const point of points) {
    offset.subVectors(point,center);
    angles.push(Math.atan2(offset.dot(tangent),offset.dot(reference)));
  }
  return {points, direction:reference.applyAxisAngle(normal,quantile(angles,.5)), near:quantile(gaps,.25)};
}

// Cache the current triangle edges once per solve. Signed distances preserve
// an existing fingertip's clearance (or shallow penetration) when moving from
// a flat facet to the next. The wheel recognizer returns a closed, oriented rim.
function rimQuery(shape, center, normal) {
  const {triangles,rimSegments,radius} = shape;
  const ab = center.clone(), ac = center.clone(), diff = center.clone(), foot = center.clone();
  const horizontal = center.clone().set(Math.abs(normal.x)<.8 ? 1 : 0,Math.abs(normal.x)<.8 ? 0 : 1,0);
  horizontal.addScaledVector(normal,-horizontal.dot(normal)).normalize();
  const vertical = normal.clone().cross(horizontal);
  const rayFaces = [];
  const faces = triangles.map(([a,b,c]) => {
    const edges = [ab.subVectors(b,a).clone(), ac.subVectors(c,b).clone(), c.clone().subVectors(a,c)];
    const lengths = edges.map(e => e.lengthSq());
    const faceNormal = edges[0].clone().cross(edges[1]).normalize();
    const mid = a.clone().add(b).add(c).multiplyScalar(1/3);
    const centerline = mid.clone().sub(center);
    centerline.addScaledVector(normal,-centerline.dot(normal)).setLength(radius).add(center);
    if (rimSegments) {
      let nearest = Infinity;
      for (let i=0;i<rimSegments.length;i++) {
        const a = rimSegments[i], b = rimSegments[(i+1)%rimSegments.length];
        const edge = ab.subVectors(b,a);
        const t = Math.max(0,Math.min(1,diff.subVectors(mid,a).dot(edge)/edge.lengthSq()));
        const distance = foot.copy(a).addScaledVector(edge,t).distanceToSquared(mid);
        if (distance < nearest) { nearest = distance; centerline.copy(foot); }
      }
    }
    if (faceNormal.dot(diff.subVectors(mid,centerline)) < 0) faceNormal.negate();
    // One ray parallel to the wheel spindle. Oppositely directed shared
    // edges are half-open, so an intersection on a triangulation seam counts
    // once. The normal of a single nearest face cannot classify a rim corner.
    const uv = [a,b,c].map(v => [v.dot(horizontal),v.dot(vertical),v.dot(normal)]);
    let [v0,v1,v2] = uv;
    const area = (v1[0]-v0[0])*(v2[1]-v0[1])-(v1[1]-v0[1])*(v2[0]-v0[0]);
    if (Math.abs(area)>1e-12) {
      if (area<0) [v1,v2]=[v2,v1];
      const edges2 = [[v1,v2],[v2,v0],[v0,v1]].map(([v,w])=>{
        const dx=w[0]-v[0], dy=w[1]-v[1];
        return {a:-dy,b:dx,c:dy*v[0]-dx*v[1],closed:dy>0 || (dy===0 && dx<0)};
      });
      rayFaces.push({edges2, z:[v0[2],v1[2],v2[2]],area:Math.abs(area),
        x0:Math.min(v0[0],v1[0],v2[0]),x1:Math.max(v0[0],v1[0],v2[0]),
        y0:Math.min(v0[1],v1[1],v2[1]),y1:Math.max(v0[1],v1[1],v2[1])});
    }
    return {corners:[a,b,c], edges,lengths, faceNormal, mid,
      bound:Math.sqrt(Math.max(a.distanceToSquared(mid),b.distanceToSquared(mid),c.distanceToSquared(mid)))};
  });
  const cross = center.clone(), bestDelta = center.clone(), bestNormal = center.clone();
  return (p, gradient) => {
    let best = Infinity;
    for (const {corners,edges,lengths,faceNormal,mid,bound} of faces) {
      if (p.distanceToSquared(mid) >= (best + bound)**2) continue;
      const h = diff.subVectors(p,corners[0]).dot(faceNormal);
      if (Math.abs(h) >= best-1e-10) continue;
      foot.copy(p).addScaledVector(faceNormal,-h);
      let lo = Infinity, hi = -Infinity;
      for (let i=0;i<3;i++) {
        const s = cross.crossVectors(edges[i],diff.subVectors(foot,corners[i])).dot(faceNormal);
        lo = Math.min(lo,s); hi = Math.max(hi,s);
      }
      if (lo >= 0 || hi <= 0) {
        best = Math.abs(h);
        bestDelta.copy(faceNormal).multiplyScalar(h);
        bestNormal.copy(faceNormal);
        continue;
      }
      for (let i=0;i<3;i++) {
        const t = Math.max(0,Math.min(1,diff.subVectors(p,corners[i]).dot(edges[i])/lengths[i]));
        diff.addScaledVector(edges[i],-t);
        const distance = diff.length();
        if (distance >= best-1e-10) continue;
        best = distance; bestDelta.copy(diff); bestNormal.copy(faceNormal);
      }
    }
    const x=p.dot(horizontal), y=p.dot(vertical), z=p.dot(normal);
    let inside = false;
    for (const f of rayFaces) {
      if(x<f.x0 || x>f.x1 || y<f.y0 || y>f.y1) continue;
      let height=0, hit=true;
      for(let j=0;j<3;j++) {
        const e=f.edges2[j], w=e.a*x+e.b*y+e.c;
        if(w < -1e-13 || (Math.abs(w)<=1e-13 && !e.closed)) {hit=false;break;}
        height+=w*f.z[j];
      }
      if(hit && height>z*f.area) inside=!inside;
    }
    const sign = inside ? -1 : 1;
    if (gradient) {
      if (best > 1e-8) gradient.copy(bestDelta).multiplyScalar(sign/best);
      else gradient.copy(bestNormal);
    }
    return best*sign;
  };
}

function preserveClearance(points, beforeDistances, center, rotation, shape, query, matrix, correction, weight) {
  const moved = center.clone(), n = center.clone();
  let xx=0, xy=0, xz=0, yy=0, yz=0, zz=0, total=0;
  correction.set(0,0,0);
  for (let i=0;i<points.length;i++) {
    const p = points[i], before = beforeDistances[i];
    const w = 1/(1+(before/shape.tubeRadius)**2);
    const after = query(moved.subVectors(p,center).applyQuaternion(rotation).add(center),n);
    total += w;
    xx += w*n.x*n.x; xy += w*n.x*n.y; xz += w*n.x*n.z;
    yy += w*n.y*n.y; yz += w*n.y*n.z; zz += w*n.z*n.z;
    correction.addScaledVector(n,w*(before-after));
  }
  const regularizer = .05*total;
  matrix.set(xx+regularizer,xy,xz,xy,yy+regularizer,yz,xz,yz,zz+regularizer);
  return correction.applyMatrix3(matrix.invert()).clampLength(0,.45*shape.tubeRadius*weight);
}

// The arm solver may reach a different point than requested. Check the posed
// skin itself: a fingertip may retain its previous overlap, but shouldn't be
// pushed farther through a facet just to match the donor's angle.
function penetrationCorrection(read, floors, query, offset, gradient, limit) {
  let i = 0, worst = 0;
  offset.set(0,0,0);
  read(point => {
    const depth = floors[i++] - query(point,gradient);
    if (depth > worst) { worst = depth; offset.copy(gradient); }
  });
  offset.multiplyScalar(Math.min(worst,limit));
  return worst;
}

export function wheelHandContact({wheel,sourcePoints,targetPoints,wrist,frame,goal,solve,fade}) {
  const center = goal.clone(), normal = goal.clone(), correction = goal.clone();
  const axis = goal.clone(), rotation = wrist.quaternion.clone();
  const localFrame = wrist.matrixWorld.clone(), localFit = wrist.normalMatrix.clone();
  const forearm = wrist.parent, upper = forearm.parent;
  const arm = [upper,forearm,wrist], original = arm.map(b => b.quaternion.clone());
  const bestPose = arm.map(b => b.quaternion.clone());
  const wristStart = goal.clone(), extra = goal.clone(), move = goal.clone(), gradient = goal.clone();
  const state = {weight:0, angleDegrees:0};
  function sourceGrip() {
    const shape = wheel.sample(center,normal);
    if (!shape) return null;
    const donor = handOnRim(sourcePoints,center,normal,shape.radius,shape.tubeRadius);
    return donor && {shape, donor, weight:1-fade(.8*shape.tubeRadius,1.9*shape.tubeRadius,donor.near)};
  }
  return {state, sampleWeight:() => sourceGrip()?.weight ?? 0, apply(limit) {
    state.weight = state.angleDegrees = 0;
    if (!limit) return;
    const grip = sourceGrip();
    if (!grip?.weight) return;
    const {shape,donor} = grip;
    const actor = handOnRim(targetPoints,center,normal,shape.radius,shape.tubeRadius);
    if (!actor) return;
    const difference = Math.atan2(axis.crossVectors(actor.direction,donor.direction).dot(normal),
      actor.direction.dot(donor.direction));
    const miss = Math.abs(difference), width = shape.tubeRadius/shape.radius;
    // A grasp within one rim thickness already reads correctly. Never pull a
    // distant hand across the center or from the far side of the dashboard.
    const weight = Math.min(limit,grip.weight) * fade(width,2*width,miss) *
      (1-fade(.45,.85,miss)) * (1-fade(2*shape.tubeRadius,4*shape.tubeRadius,actor.near));
    if (!weight) return;
    const angle = weight * Math.max(-.45,Math.min(.45,difference));
    rotation.setFromAxisAngle(normal,angle);
    const query = rimQuery(shape,center,normal);
    const beforeDistances = actor.points.map(p => query(p));
    preserveClearance(actor.points,beforeDistances,center,rotation,shape,query,localFit,correction,weight);
    const floors = beforeDistances.map(d => Math.min(0,d));
    frame.worldToLocal(wrist.getWorldPosition(wristStart));
    wristStart.sub(center).applyQuaternion(rotation).add(center).add(correction);
    arm.forEach((bone,i) => original[i].copy(bone.quaternion));
    extra.set(0,0,0);
    const allowance = weight*.75*shape.tubeRadius;
    const tolerance = shape.tubeRadius*.04;
    let bestDebt = Infinity;
    for (let pass=0;pass<4;pass++) {
      if (pass) arm.forEach((bone,i) => bone.quaternion.copy(original[i]));
      frame.localToWorld(goal.copy(wristStart).add(extra));
      solve.solve();
      // Conjugate the turn into the solved wrist's parent frame, including
      // the sign of a mirrored armature. All finger-local curls stay authored.
      localFrame.copy(forearm.matrixWorld).invert().multiply(frame.matrixWorld);
      axis.copy(normal).transformDirection(localFrame);
      rotation.setFromAxisAngle(axis,localFrame.determinant()<0 ? -angle : angle);
      wrist.quaternion.premultiply(rotation).normalize();
      wrist.updateWorldMatrix(true,true);
      const debt = penetrationCorrection(targetPoints,floors,query,move,gradient,allowance);
      if (debt < bestDebt) {
        bestDebt = debt;
        arm.forEach((bone,i) => bestPose[i].copy(bone.quaternion));
      }
      if (debt <= tolerance) break;
      extra.add(move).clampLength(0,allowance);
    }
    const applyFraction = t => {
      arm.forEach((bone,i) => bone.quaternion.copy(original[i]).slerp(bestPose[i],t));
      upper.updateWorldMatrix(true,true);
    };
    let fraction = 1;
    if (bestDebt > tolerance) {
      // If the arm still cannot reach this angle without pushing a tip in,
      // find a safe part of the motion starting from its original pose.
      let safe=0, unsafe=1;
      for (let i=0;i<6;i++) {
        const t=(safe+unsafe)/2;
        applyFraction(t);
        if (penetrationCorrection(targetPoints,floors,query,move,gradient,0) <= tolerance) safe=t;
        else unsafe=t;
      }
      fraction=safe;
    }
    applyFraction(fraction);
    state.weight = weight*fraction;
    state.angleDegrees = angle*fraction*180/Math.PI;
  }};
}
