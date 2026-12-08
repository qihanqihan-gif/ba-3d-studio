function raycastMesh(mesh, raycaster, hits) {
  if (!mesh.isSkinnedMesh) {
    mesh.raycast(raycaster, hits);
    return;
  }

  // Bounds cached for an earlier pose can miss a moved limb. Give this ray
  // fresh bounds without changing the bounds used by the renderer.
  const {boundingSphere, boundingBox} = mesh;
  mesh.boundingSphere = null;
  mesh.boundingBox = null;
  try {
    mesh.raycast(raycaster, hits);
  } finally {
    mesh.boundingSphere = boundingSphere;
    mesh.boundingBox = boundingBox;
  }
}

function rayTarget(scene,visibleHit) {
  const target = new scene.model.constructor();
  target.raycast = (raycaster, hits) => {
    const camera = raycaster.camera;
    scene.model.traverseVisible(mesh => {
      if (mesh.isMesh && !mesh.userData.noHit && !mesh.userData.viewerDerivedNode &&
          mesh.layers.test(camera.layers)) {
        raycastMesh(mesh, raycaster, hits);
      }
    });

    const view = camera.matrixWorldInverse.elements;
    let count = 0;
    for (const hit of hits) {
      const {x, y, z} = hit.point;
      const depth = -(view[2]*x + view[6]*y + view[10]*z + view[14]);
      const source = hit.object.material;
      const material = Array.isArray(source) ? source[hit.face?.materialIndex ?? 0] : source;
      if (depth >= camera.near && depth <= camera.far && material?.visible && material.opacity > 0 && (!visibleHit || visibleHit(hit,raycaster))) {
        hits[count++] = hit;
      }
    }
    hits.length = count;
  };
  return target;
}

export function bindRoomPicking({stage, scene, objects, onPick, placing, onFloor, visibleHit}) {
  // Use model-viewer's own camera/raycaster. A detached target lets us omit
  // branches hidden by an ancestor and still let the room occlude objects.
  const target = rayTarget(scene,visibleHit);
  const controller = new AbortController();
  const options = {capture: true, signal: controller.signal};
  let press = null;

  function begin(event) {
    if (press && press.id !== event.pointerId) press = null;
    if (!event.composedPath().includes(stage) || !event.isPrimary || event.button !== 0 ||
        event.buttons > 1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    press = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      tolerance: event.pointerType === 'touch' ? 8 : 4
    };
  }

  function moved(event, start) {
    return Math.hypot(event.clientX - start.x, event.clientY - start.y) > start.tolerance;
  }

  function move(event) {
    if (press?.id === event.pointerId &&
        (moved(event, press) || event.buttons > 1 ||
         event.getCoalescedEvents?.().some(point => moved(point, press)))) press = null;
  }

  function cancel(event) {
    if (press?.id === event.pointerId) press = null;
  }

  function finish(event) {
    if (press?.id !== event.pointerId) return;
    const start = press;
    press = null;
    if (moved(event, start)) return;
    const {clientX, clientY} = event;
    if (!stage.contains(document.elementFromPoint(clientX, clientY))) return;

    const roots = new Map(objects().map(object => [object.root, object]));
    if (!roots.size && !placing()) return;
    scene.model.updateWorldMatrix(true, false);
    scene.model.updateMatrixWorld(true);
    scene.getCamera().updateWorldMatrix(true, false);
    const hit = scene.hitFromPoint(scene.getNDC(clientX, clientY), target);
    if (placing()) {
      // Only the top face of a floor tile is a placement surface.
      // hitFromPoint returns the closest visible mesh; walls and props block the click.
      for(let node=hit?.object;node;node=node.parent){
        if(node.userData.roomFloor || /^tile_\d+_\d+$/.test(node.name)){
          const local=scene.model.worldToLocal(hit.point.clone());
          onFloor(Math.abs(local.y)<.025 ? local : null);
          return;
        }
      }
      onFloor(null);return;
    }
    for (let node = hit?.object; node; node = node.parent) {
      const picked = roots.get(node);
      if (picked) {
        onPick(picked);
        break;
      }
    }
  }

  window.addEventListener('pointerdown', begin, options);
  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', finish, options);
  window.addEventListener('pointercancel', cancel, options);
  stage.addEventListener('lostpointercapture', cancel, options);
  window.addEventListener('wheel', () => { press = null; }, options);
  window.addEventListener('scroll', () => { press = null; }, options);
  window.addEventListener('blur', () => { press = null; }, options);
  return () => controller.abort();
}
