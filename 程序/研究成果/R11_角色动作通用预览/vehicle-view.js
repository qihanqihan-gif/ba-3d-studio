// The joint GLB tracks have separate names on the vehicle and passenger.
export function pairedRides(driver, rider) {
  const matches = [];
  const vehicleClips = new Map((driver?.clips || [])
    .filter(clip => clip.kind === 'embedded' && clip.ready)
    .map(clip => [clip.name, clip]));
  for (const passenger of rider?.clips || []) {
    if (passenger.kind !== 'embedded' || !passenger.ready) continue;
    const vehicle = vehicleClips.get('SM015601_' + passenger.name);
    if (vehicle && Math.abs(vehicle.duration - passenger.duration) < .0001)
      matches.push({vehicle, passenger});
  }
  return matches;
}

// Frame the geometry actually drawn at the current pose, including the passenger.
export function frameVehicle(stage, root, azimuth=32, polar=70, distanceScale=1) {
  root.updateWorldMatrix(true,true);
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert(), matrix = inverse.clone();
  const point = root.position.clone(), min=point.clone().setScalar(Infinity),max=point.clone().setScalar(-Infinity);
  root.traverseVisible(mesh => {
    if (!mesh.isMesh || (!mesh.isSkinnedMesh && !mesh.parent)) return;
    const geo=mesh.geometry,idx=geo.index,n=idx?.count??geo.attributes.position.count;
    const start=geo.drawRange.start, end=Math.min(n,start+geo.drawRange.count);
    const ids=new Set();
    for(let i=start;i<end;i++) ids.add(idx?idx.getX(i):i);
    matrix.multiplyMatrices(inverse,mesh.matrixWorld);
    for(const i of ids) {
      mesh.getVertexPosition(i,point).applyMatrix4(matrix); min.min(point);max.max(point);
    }
  });
  if (!Number.isFinite(min.x)) return;
  const size=max.clone().sub(min),center=max.clone().add(min).multiplyScalar(.5);
  const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  const distance=distanceScale*.39*size.length()/Math.sin(Math.PI/12)/Math.min(1,aspect);
  stage.cameraTarget=center.toArray().map(x=>x+'m').join(' ');
  stage.cameraOrbit=azimuth+'deg '+polar+'deg '+distance+'m';stage.fieldOfView='30deg';
  stage.jumpCameraToGoal();
}

