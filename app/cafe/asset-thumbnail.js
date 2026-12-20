import * as THREE from 'three';
import { GLTFLoader } from '/vendor/GLTFLoader.js';
import { performanceLayers } from '/shared/face58.js';

const SIZE = 256;
const WALK = [/^(?:\d+_)?cafe_walk$/i, /^(?:walk|walk_ing|normal_walk|walking|走路)$/i];
const IDLE = [/^(?:\d+_)?cafe_idle$/i, /^(?:idle|normal_idle|stand_idle|formation_idle|待机)$/i,
  /(?:^|[_. -])idle$/i];
const PELVIS = /^(?:bip001)?(?:pelvis|hips)$/;
const HEAD = /^(?:bip001|mixamorig)?head$/;
const BODY = /(?:^|[_. -])body(?:$|[_. -]|\d)/i;

function clipFor(clips, patterns) {
  for (const pattern of patterns) {
    const clip = clips.find(c => c.duration > 0 && c.tracks.length && pattern.test(c.name.trim()));
    if (clip) return clip;
  }
  return null;
}

function worldBounds(node) {
  const position = node.geometry.getAttribute('position');
  if (!position || ![].concat(node.material).some(m => m?.visible && m.opacity > 0)) return null;
  // Sample deformed vertices after the mixer has moved the skeleton and morphs.
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
    if (Number.isFinite(point.lengthSq())) box.expandByPoint(point);
  }
  return box.isEmpty() || box.min.distanceToSquared(box.max) <= 1e-16 ? null : box;
}

function posedView(model, role) {
  model.updateMatrixWorld(true);
  const bones = new Map(), meshes = [];
  model.traverseVisible(node => {
    if (role && (node.isBone || /^Bip001[_ ]/.test(node.name))) {
      const name = node.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!bones.has(name)) bones.set(name, node.getWorldPosition(new THREE.Vector3()));
    }
    if (!node.isMesh) return;
    const box = worldBounds(node);
    if (box) {
      // Old spheres from the bind pose can cull a valid model after a root shift.
      node.frustumCulled = false;
      meshes.push({ node, box });
    }
  });
  const find = pattern => [...bones].find(([name]) => pattern.test(name))?.[1];
  const pelvis = find(PELVIS), head = find(HEAD);
  const pair = [
    [/^(?:bip001)?xtraeyel$/, /^(?:bip001)?xtraeyer$/],
    [/^(?:bip001)?(?:eyel|lefteye|leye)$/, /^(?:bip001)?(?:eyer|righteye|reye)$/],
    [/^(?:bip001|mixamorig)?(?:l|left)(?:upperarm|arm|shoulder)$/, /^(?:bip001|mixamorig)?(?:r|right)(?:upperarm|arm|shoulder)$/],
  ].map(([left, right]) => [find(left), find(right)]).find(([left, right]) =>
    left && right && Math.hypot(left.x-right.x, left.z-right.z) > 1e-6);
  const yaw = pair ? Math.atan2(pair[1].z - pair[0].z, pair[0].x - pair[1].x) : 0;
  const eyeHeight = head && pelvis ? head.distanceTo(pelvis) : 0;

  let framing = meshes;
  if (eyeHeight > 1e-5) {
    const body = new THREE.Box3();
    for (const {node, box} of meshes) {
      if (BODY.test(node.name) && box.distanceToPoint(pelvis) < eyeHeight * .6) body.union(box);
    }
    if (!body.isEmpty()) {
      // Allow hair, halo and carried props around the body, but leave out
      // inactive meshes parked meters away by the exporter.
      const margin = body.getSize(new THREE.Vector3()).length() * .42;
      const vicinity = body.clone().expandByScalar(margin);
      framing = meshes.filter(({box}) => vicinity.containsBox(box));
    }
  }
  const all = new THREE.Box3();
  for (const {box} of framing) all.union(box);
  if (all.isEmpty()) throw Error('当前姿态没有可用的可见轮廓');
  return { box: all, yaw, framing };
}

function frameCamera(camera, box, yaw, role, view) {
  const center = box.getCenter(new THREE.Vector3());
  const span = box.getSize(new THREE.Vector3()).length();
  const angle = yaw + THREE.MathUtils.degToRad(role ? 12 : (view?.azimuth ?? 34));
  const pitch = THREE.MathUtils.degToRad(role ? 12 : (view?.elevation ?? 22));
  const direction = new THREE.Vector3(Math.sin(angle) * Math.cos(pitch), Math.sin(pitch),
    Math.cos(angle) * Math.cos(pitch));
  camera.position.copy(center).addScaledVector(direction, span * 2);
  camera.lookAt(center);
  camera.updateMatrixWorld();

  // Fit the posed bounding box in camera space, including the parts that are
  // near the camera. The model root can sit anywhere in world space.
  const screen = new THREE.Box3();
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        screen.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
      }
    }
  }
  const half = Math.max(screen.max.x - screen.min.x, screen.max.y - screen.min.y) * .58;
  camera.left = -half;
  camera.right = half;
  camera.top = half;
  camera.bottom = -half;
  camera.near = span * .01;
  camera.far = span * 4;
  camera.updateProjectionMatrix();
  return center;
}

// Slanted performance poses can leave large empty corners in a world AABB.
// Fit the visible vertices in camera space so props cannot dominate the card.
function framePerformance(camera, framing) {
  const bounds = new THREE.Box3(), point = new THREE.Vector3();
  for (const {node} of framing) {
    for (let i=0; i<node.geometry.getAttribute('position').count; i++) {
      node.getVertexPosition(i,point).applyMatrix4(node.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      if (Number.isFinite(point.lengthSq())) bounds.expandByPoint(point);
    }
  }
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const half = Math.max(size.x,size.y)*.56;
  if (!(half>0)) return;
  camera.left=center.x-half; camera.right=center.x+half;
  camera.top=center.y+half; camera.bottom=center.y-half;
  camera.updateProjectionMatrix();
}

function useHaloColors(model, sourceMaterials) {
  model.traverse(node => {
    if (!node.isMesh) return;
    const normal = node.geometry.getAttribute('normal');
    if (!normal?.count || ![].concat(node.material).some(m => m?.map && /halo/i.test(m.name))) return;
    for (let i = 0; i < normal.count; i++) {
      if (Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) > 1e-4) return;
    }
    const unlit = material => {
      if (!material?.map || !/halo/i.test(material.name)) return material;
      sourceMaterials.add(material);
      // Some halos supply color but no usable normals. Lighting those
      // surfaces yields black even when the embedded texture is healthy.
      const {color, map, side, opacity, transparent, alphaTest, alphaMap,
        depthWrite, depthTest, vertexColors} = material;
      return new THREE.MeshBasicMaterial({color, map, side, opacity, transparent,
        alphaTest, alphaMap, depthWrite, depthTest, vertexColors, toneMapped: false});
    };
    node.material = Array.isArray(node.material) ? node.material.map(unlit) : unlit(node.material);
  });
}

function release(gltf, sourceMaterials) {
  const resources = new Set(), images = new Set();
  function ownMaterial(material) {
    if (!material || resources.has(material)) return;
    resources.add(material);
    for (const texture of Object.values(material)) {
      if (!texture?.isTexture) continue;
      resources.add(texture);
      if (texture.source?.data?.close) images.add(texture.source.data);
    }
  }
  for (const root of gltf.scenes) root.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    if (node.skeleton) resources.add(node.skeleton);
    for (const material of [].concat(node.material || [])) ownMaterial(material);
  });
  for (const material of sourceMaterials) ownMaterial(material);
  for (const resource of resources) resource.dispose();
  for (const bitmap of images) bitmap.close();
}

export async function loadThumbnailModel(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw Error('模型加载失败（' + response.status + '）');
  return new GLTFLoader().parseAsync(await response.arrayBuffer(), new URL('.', response.url).href);
}

export function createThumbnailRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(SIZE, SIZE, false);
  const stats = {captures:0,active:0,maxActive:0,disposed:false,memory:null};
  const memory=()=>({
    geometries:renderer.info?.memory?.geometries??null,
    textures:renderer.info?.memory?.textures??null,
  });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#edf3f5');
  const camera = new THREE.OrthographicCamera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x93a8b7, 1.85));
  const key = new THREE.DirectionalLight(0xffffff, 1.65);
  scene.add(key, key.target);

  return {
    async capture(gltf, kind, view) {
      stats.captures++;
      stats.active++;
      stats.maxActive=Math.max(stats.maxActive,stats.active);
      const model = gltf.scene;
      scene.add(model);
      const role = kind === 'role';
      const clips = gltf.animations || [];
      const layers = role ? performanceLayers(model, clips) : null;
      const walk = role && clipFor(clips, WALK);
      // Only the layered pair's performance idle poses the whole skeleton.
      // A plain *_Idle can be a prop channel with the actor still folded up.
      const idle = (layers && clipFor(clips, [/_AroPla_Cacha_02_Idle$/i])) || (role && clipFor(clips, IDLE));
      const mixer = new THREE.AnimationMixer(model);
      const sourceMaterials = new Set();
      try {
        if (role) useHaloColors(model, sourceMaterials);
        let frame, clip = null, seconds = 0;
        for (const candidate of [...new Set([walk || null, idle || null].filter(Boolean)), null]) {
          clip = candidate;
          seconds = clip ? clip.duration * (clip === walk ? .53 : .23) : 0;
          if (clip) mixer.clipAction(clip).play();
          mixer.setTime(seconds);
          layers?.(clip?.name);
          try {
            frame = posedView(model, role);
            break;
          } catch (error) {
            if (!clip) throw error;
            mixer.stopAllAction();
          }
        }
        const center = frameCamera(camera, frame.box, frame.yaw, role, view);
        scene.background.set(layers ? '#627988' : '#edf3f5');
        if (layers) framePerformance(camera,frame.framing);
        key.position.copy(camera.position);
        key.target.position.copy(center);
        renderer.render(scene, camera);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .86));
        if (!blob || blob.type !== 'image/webp') throw Error('浏览器不支持 WebP 导出');
        return { blob, clip: clip?.name || null, seconds, center: center.toArray(), yaw: frame.yaw };
      } finally {
        mixer.stopAllAction();
        mixer.uncacheRoot(model);
        model.removeFromParent();
        release(gltf, sourceMaterials);
        if (Array.isArray(gltf.animations)) gltf.animations.length=0;
        stats.active--;
      }
    },
    inspect() { return {...stats,memory:memory()}; },
    dispose() {
      stats.memory=memory();
      stats.disposed=true;
      renderer.renderLists?.dispose?.();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
