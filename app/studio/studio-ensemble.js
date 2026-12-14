import {hidePickerSelect} from '/shared/asset-picker.js';
import {MotionPlayer} from './engine.js';

const byId = id => document.getElementById(id);
const degrees = Math.PI / 180;
const samePhase = (time, opening) => time < opening ? 'start' : 'loop';
const sceneOf = viewer => viewer[Object.getOwnPropertySymbols(viewer).find(key => key.description === 'scene')];

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  if (tag === 'button') element.type = 'button';
  return element;
}

// Isolated studio preview. Resolve thigh pitch in the pelvis frame, so
// turning the whole actor does not rotate the panels a second time.
function createEnsembleSkirt(session){
  if(session?.mode!=='retarget'||session.experimental||session.seatSkirt||session.walkSkirt||
    session.wearable?.skirtBones?.length||!/^Victory_(?:Start|End)_Interaction(?:_02)?$/.test(session.clip))return null;
  const find=key=>session.pairs.find(p=>p.target.canonical===key)?.target;
  const pelvis=find('pelvis');
  const legs=['l','r'].map(side=>[find(side+'thigh'),find(side+'calf')]);
  if(!pelvis||!legs.flat().every(Boolean))return null;
  const root=pelvis.node,restInverse=pelvis.worldMatrix.clone().invert();
  const rest=n=>n.node.position.clone().setFromMatrixPosition(n.worldMatrix).applyMatrix4(restInverse);
  const axis=rest(legs[0][0]).sub(rest(legs[1][0])).normalize();
  if(axis.lengthSq()<.99)return null;
  const planar=v=>v.addScaledVector(axis,-v.dot(axis)).normalize();
  const from=legs.map(([hip,knee])=>planar(rest(knee).sub(rest(hip))));
  if(from.some(v=>v.lengthSq()<.99))return null;
  const panels=[];
  for(const bone of root.children){
    const m=/^(?:bone)?skirt(f[lr]?|b[lr]?|l|r)\d+$/i.exec(bone.name.replace(/[^a-z0-9]/ig,''));
    if(!m||bone.isMesh||!bone.children.length||!session.destination.snapshot.weighted.has(bone))continue;
    const tag=m[1].toLowerCase();
    panels.push({bone,front:tag[0]==='f',rear:tag[0]==='b',
      side:tag.includes('l')?0:tag.includes('r')?1:null,turn:bone.quaternion.clone(),saved:bone.quaternion.clone()});
  }
  // Decline duplicated or incomplete panel sets, even when the count is eight.
  const directions=new Set(panels.map(p=>(p.front?'f':p.rear?'b':'')+(p.side===0?'l':p.side===1?'r':'')));
  if(panels.length!==8||directions.size!==8)return null;
  const rotated=new Set(panels.map(p=>p.bone));
  if(session.pairs.some(p=>rotated.has(p.target.node)))return null;
  const inverse=root.matrixWorld.clone(),a=axis.clone(),b=axis.clone(),cross=axis.clone();
  const pitch=[0,0];
  const ease=x=>{const y=Math.max(0,Math.min(1,x));return y*y*(3-2*y);};
  // Some weighted skirt parents are Transforms outside snapshot.records.
  // Restore before every resample, phase change and release.
  let active=false;
  function restore(){
    if(!active)return;
    for(const p of panels)p.bone.quaternion.copy(p.saved);
    active=false;
    root.updateWorldMatrix(true,true);
  }
  function follow(){
    restore();
    root.updateWorldMatrix(true,true);
    inverse.copy(root.matrixWorld).invert();
    for(let i=0;i<2;i++){
      const [hip,knee]=legs[i];
      a.setFromMatrixPosition(hip.node.matrixWorld).applyMatrix4(inverse);
      b.setFromMatrixPosition(knee.node.matrixWorld).applyMatrix4(inverse).sub(a);
      const distance=b.length();
      b.addScaledVector(axis,-b.dot(axis));
      if(!Number.isFinite(distance)||b.length()<Math.max(1e-6,.12*distance))return 0;
      b.normalize();
      pitch[i]=Math.atan2(axis.dot(cross.crossVectors(from[i],b)),from[i].dot(b));
      if(!Number.isFinite(pitch[i])||Math.abs(pitch[i])>2.65)return 0;
    }
    // Only give the front panels extra clearance for an asymmetric high knee.
    // Smooth angular gates make seeking deterministic, including in reverse.
    const raised=-Math.min(...pitch);
    const asymmetry=Math.abs(pitch[0]-pitch[1]);
    const highKnee=ease((raised-1.7)/.48)*ease((asymmetry-1.24)/.69);
    let moved=0;
    for(const p of panels)p.saved.copy(p.bone.quaternion);
    active=true;
    for(const {bone,front,rear,side,turn} of panels){
      const tilt=side!==null?pitch[side]:front?Math.min(...pitch):Math.max(...pitch);
      const delta=front?Math.min(0,tilt):rear?Math.max(0,tilt):tilt*.58;
      const limit=front?1.22+.29*highKnee:1.22;
      const angle=Math.max(-limit,Math.min(1.22,delta*.85));
      if(Math.abs(angle)<.01)continue;
      bone.quaternion.premultiply(turn.setFromAxisAngle(axis,angle)).normalize();
      bone.updateWorldMatrix(false,true);
      moved++;
    }
    return moved;
  }
  return {apply:follow,restore};
}


function slotRuntime(target, donor, lighting) {
  const viewer = document.createElement('model-viewer');
  viewer.className = 'ensemble-loader';
  viewer.loading = 'eager';
  viewer.setAttribute('aria-hidden', 'true');
  document.body.append(viewer);
  const player = new MotionPlayer(viewer, {timeoutMs: 15000});
  let rig, home, position, feet, ready = false, disposed = false;
  let skirt=null, moved=0;
  // Per-seat preference; prepare() recreates the session on phase changes.
  let motionPropsHidden = false;
  function propVisibility() {
    return player.session?.props?.inspect?.().propVisibility ??
      {available:false,hidden:false,meshes:0};
  }
  function applyMotionPropsHidden() {
    player.setMotionPropsHidden(motionPropsHidden);
  }
  function updateLighting() {
    if (disposed) return;
    const {direction,enabled,style,tone}=lighting();
    player.setLightDirection(direction,enabled?tone:undefined);
    const preparedSourceMaterial = target.url === '/interaction/victory/clips/magic21-shimiko-material.glb';
    player.setToonEnabled(enabled || preparedSourceMaterial,enabled?style:'legacy');
  }
  return {
    updateLighting,
    lighting:()=>player.session?.toon?.inspect().lightDirection??null,
    target, donor,
    motionProps:()=>propVisibility(),
    motionPropsHidden:()=>motionPropsHidden,
    setMotionPropsHidden(value) {
      motionPropsHidden = Boolean(value);
      applyMotionPropsHidden();
      return motionPropsHidden;
    },
    skirtPreview:()=>({available:Boolean(skirt),moved}),
    async prepare(clip, time) {
      skirt?.restore();skirt=null;moved=0;
      ready = false;
      updateLighting();
      await player.set(target, donor, clip, {playing:false,time});
      if (disposed) throw Error('演出已移除');
      updateLighting();
      applyMotionPropsHidden();
      if (!rig) {
        rig = player.session.destination.scene.target;
        home = rig.parent;
        position = rig.position.clone();
        feet = [];
        rig.traverse(part => {
          if (part.isBone && /^bip001[lr]foot$/i.test(part.name.replace(/[^a-z0-9]/gi,''))) feet.push(part);
        });
      }
      skirt=createEnsembleSkirt(player.session);
      ready = true;
      return player.session.duration;
    },
    attach(anchor) {
      anchor.add(rig);
      rig.position.set(0,0,0);
    },
    sample(time,follow=false) {
      if (!ready) return;
      skirt?.restore();
      player._pose(Math.min(time, Math.max(0,player.session.duration - .00001)));
      moved=follow&&skirt?skirt.apply():0;
    },
    footPosition(anchor) {
      const point = anchor.getWorldPosition(anchor.position.clone());
      if (!feet?.length) return point;
      const scratch = point.clone();
      point.set(0,0,0);
      for (const foot of feet) point.add(foot.getWorldPosition(scratch));
      point.divideScalar(feet.length);
      point.y -= .045;
      return point;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      skirt?.restore();skirt=null;
      if (rig) {
        home.add(rig);
        rig.position.copy(position);
      }
      player.dispose();
      viewer.remove();
    },
  };
}

export function setupStudioEnsemble({stage, actors, gallery, openGroups, solo, changeControl, updateTransport, lighting}) {
  const open = byId('ensemble-open');
  const overlay = byId('ensemble-overlay');
  const badge = byId('ensemble-controller');
  const motionTitle = byId('motionTitle');
  const phaseTitle = node('span','开场','ensemble-phase');
  phaseTitle.hidden = true;
  motionTitle.after(phaseTitle);
  const panel = node('section', '', 'ensemble-panel');
  panel.dataset.controlScope = 'solo';
  const heading = node('h2','场上合演');
  heading.id = 'ensemble-heading';
  panel.setAttribute('aria-labelledby','ensemble-heading');
  const soloButton = node('button','控制原角色');
  const instances = node('div','','ensemble-instances');
  const removeButton = node('button','移除合演');
  const overviewButton = node('button','对准全场');
  const propsHelp = byId('ensemble-props-help');
  const restoreButton = node('button','回原机位');
  const slots = node('div','','ensemble-slots');
  const skirtToggle = node('button','裙摆随动（实验）');
  skirtToggle.id='ensemble-skirt';
  skirtToggle.hidden=true;
  skirtToggle.title='仅作用于本组具备八片裙摆的替演。再次点击可撤销，不写入模型。';
  skirtToggle.onclick=()=>{
    if(!group||group.key!=='magic-native-21')return;
    group.skirtFollow=!group.skirtFollow;
    sample(group);
    updateBadge();
    report(group.skirtFollow?'已为本组可用的替演开启实验随动。再次点击可关闭。':'已恢复本组原来的裙摆。');
  };
  const notice = node('p','','ensemble-notice');
  notice.setAttribute('role','status');
  notice.setAttribute('aria-live','polite');
  panel.hidden = notice.hidden = true;
  const controller = node('div','','ensemble-controllers');
  controller.setAttribute('role','group');
  controller.setAttribute('aria-label','控制对象');
  controller.append(soloButton,instances);
  panel.append(heading,controller,slots,skirtToggle,overviewButton,restoreButton,removeButton);
  const groupTitle=node('strong','','group-title');
  const sceneLabel=byId('actorTitle').previousElementSibling;
  byId('actorTitle').after(groupTitle);
  groupTitle.hidden=true;
  if (propsHelp) panel.append(propsHelp);
  document.querySelector('.workspace aside').prepend(panel);
  const capsule = node('span','','ensemble-capsule');
  const ring = node('i','','ensemble-ring');
  ring.setAttribute('aria-hidden','true');
  capsule.hidden = ring.hidden = true;
  overlay.append(capsule,ring);
  overlay.after(notice);

  const seatChoices = node('select');
  hidePickerSelect(seatChoices);
  const styles = node('style');
  styles.textContent = [
    '.ensemble-loader{position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none}',
    '#ensemble-overlay{position:absolute;inset:0;pointer-events:none;z-index:3}',
    '.ensemble-capsule,.ensemble-notice{position:absolute;left:12px;z-index:4;padding:7px 12px;border-radius:999px;background:#17384b;color:#fff;max-width:calc(100% - 24px);overflow-wrap:anywhere}',
    '.ensemble-capsule{top:12px;left:50%;width:max-content;transform:translateX(-50%)}',
    '.ensemble-notice{bottom:55px;border:1px solid #f1bc67;pointer-events:none;margin:0}',
    '.ensemble-ring{position:absolute;width:48px;height:22px;transform:translate(-50%,-50%);border:3px solid #ffd775;border-radius:50%;box-shadow:0 0 1px 2px #233d51}',
    '.ensemble-panel button[aria-pressed=true]{background:#13665e;color:white;border-color:#13665e}',
    '.ensemble-instances,.ensemble-slots{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}',
    '.ensemble-seat-control{display:flex;align-items:center;gap:5px}',
    '.ensemble-props-toggle{font-size:.76rem;white-space:nowrap;color:#36535d}',
    '.ensemble-panel>button{margin:0 5px 5px 0}',
    '.ensemble-phase{font-weight:650;white-space:nowrap}',
    '#ensemble-controller{font-size:.75rem;white-space:nowrap;color:#144e4a;background:#dceee9;border-radius:999px;padding:5px 9px;justify-self:start}',
    '@media(max-width:620px){#ensemble-controller{grid-column:1/-1}.ensemble-capsule{top:8px;font-size:.76rem}}'
  ].join('\n');
  document.head.append(styles);

  const mounted = new Map();
  let group = null, nextId = 0, stageCamera = null, soloCamera = null, raf = 0, visible = true;
  let definitionRequest, adding = false, noticeTimer = 0, mountVersion = 0;
  const isMounted = current => mounted.get(current.id) === current;
  const bareStageUrl = '/studio/ensemble-stage.glb';
  function report(message, keep = false) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.hidden = !message;
    if (message && !keep) noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
  }
  const render = () => sceneOf(stage)?.queueRender?.();
  window.addEventListener('ani002:global-applied',({detail})=>{
    if (typeof detail?.motionEffects === 'boolean') render();
  });
  function readCamera() {
    const pose = stage.getCameraOrbit();
    const center = stage.getCameraTarget();
    return {orbit:pose.theta+'rad '+pose.phi+'rad '+pose.radius+'m', center:[center.x,center.y,center.z].map(value=>value+'m').join(' '),
      max:stage.maxCameraOrbit};
  }
  function restoreCamera(pose) {
    if (!pose) return;
    stage.maxCameraOrbit = pose.max;
    stage.cameraTarget = pose.center;
    stage.cameraOrbit = pose.orbit;
    stage.jumpCameraToGoal();
  }
  function frame(center, radius) {
    const orbit = stage.getCameraOrbit();
    stage.maxCameraOrbit = 'auto auto '+Math.max(25,radius)+'m';
    stage.cameraTarget = center.map(value=>value+'m').join(' ');
    stage.cameraOrbit = orbit.theta+'rad '+orbit.phi+'rad '+radius+'m';
    stage.jumpCameraToGoal();
  }
  function frameActors(groups, includeSolo) {
    // cameraTarget uses model coordinates. World positions already subtract the previous target.
    const points=[];
    for (const {root,seats} of groups) {
      root.updateMatrix();
      for (const seat of seats) points.push(seat.anchor.position.clone().applyMatrix4(root.matrix));
    }
    if (!points.length) return;
    if (includeSolo) points.push(points[0].clone().set(0,0,0));
    const low=points[0].clone(), high=low.clone();
    for(const p of points) {low.min(p);high.max(p);}
    const center=low.add(high).multiplyScalar(.5);
    const {width,height}=stage.getBoundingClientRect();
    const {theta,phi}=stage.getCameraOrbit();
    const vertical=1/Math.tan((stage.getFieldOfView()||30)*degrees/2);
    const horizontal=vertical*Math.max(1,height)/Math.max(1,width);
    // Keep a margin around each seat for the actor and halo. Include depth at oblique angles.
    let distance=3.4;
    for (const p of points) {
      const {x,y,z}=p.sub(center);
      const side=x*Math.cos(theta)-z*Math.sin(theta);
      const forward=x*Math.sin(theta)+z*Math.cos(theta);
      const up=y*Math.sin(phi)-forward*Math.cos(phi);
      const depth=forward*Math.sin(phi)+y*Math.cos(phi);
      distance=Math.max(distance,depth+.28+Math.max((Math.abs(side)+.75)*horizontal,(Math.abs(up)+.83)*vertical));
    }
    frame([center.x,center.y+.62,center.z],distance);
  }
  function frameGroup() { if (group) frameActors([group],false); }
  function frameOverview() { frameActors(mounted.values(),solo().ready); }
  function updateSkirtToggle(){
    const eligible=group?.key==='magic-native-21'&&group.seats.some(s=>s.runtime.skirtPreview().available);
    skirtToggle.hidden=!eligible;
    skirtToggle.setAttribute('aria-pressed',String(Boolean(group?.skirtFollow)));
    skirtToggle.textContent=group?.skirtFollow?'关闭裙摆随动':'裙摆随动（实验）';
  }
  function updatePropsHelp() {
    if (!propsHelp) return;
    const available = Boolean(group?.seats?.some(seat => seat.runtime.motionProps().available));
    propsHelp.hidden = !group || !available;
  }
  function updateBadge() {
    updateSkirtToggle();
    updatePropsHelp();
    const actor=solo();
    const label = group ? '当前控制 · '+group.id : '当前控制 · '+(actor.name || '原角色');
    if (badge.textContent !== label) badge.textContent = label;
    badge.hidden = !mounted.size;
    panel.dataset.controlScope = group ? 'ensemble' : 'solo';
    document.documentElement.classList.toggle('group-with-solo',Boolean(group && actor.ready));
    sceneLabel.textContent=group?'当前控制':'出镜';
    groupTitle.hidden=!group;
    groupTitle.textContent=group ? group.id+' · '+group.seats.length+' 人' : '';
    byId('actorTitle').hidden=Boolean(group);
    heading.textContent = group ? '当前控制 · '+group.id : '场上合演';
    motionTitle.hidden = Boolean(group);
    byId('transport-motion').hidden = Boolean(group);
    phaseTitle.hidden = !group;
    phaseTitle.textContent = group?.phase==='loop'?'循环':'开场';
    soloButton.hidden = !actor.ready;
    soloButton.setAttribute('aria-pressed',String(!group));
    soloButton.textContent = actor.name ? '控制原角色 · '+actor.name : '控制原角色';
    overviewButton.disabled = !mounted.size;
    restoreButton.disabled = !stageCamera;
    for (const button of instances.children)
      button.setAttribute('aria-pressed', String(button.dataset.ensembleInstance===group?.id));
  }
  function setControl(current) {
    const wasGroup = Boolean(group);
    group = current;
    if (wasGroup !== Boolean(current)) changeControl(Boolean(current));
    removeButton.disabled = !group;
    updateBadge();
    rebuildSeats();
    updateTransport();
  }
  function projectRing() {
    ring.hidden = true;
    const seat = group?.seats[group.selection];
    const scene = sceneOf(stage), camera = scene?.getCamera?.() ?? scene?.camera;
    if (!seat || !camera || !visible || document.hidden) return;
    const point = seat.runtime.footPosition(seat.anchor).project(camera);
    if (Math.max(Math.abs(point.x),Math.abs(point.y),Math.abs(point.z))>1) return;
    ring.style.left = (point.x+1)*50+'%';
    ring.style.top = (1-point.y)*50+'%';
    ring.hidden = false;
  }
  function syncCapsule() {
    const seat = group?.seats[group.selection];
    capsule.hidden = !seat;
    if (seat) capsule.textContent = '席位 '+(group.selection+1)+' · '+seat.runtime.target.label;
    for (const [index,button] of [...slots.querySelectorAll('[data-ensemble-seat]')].entries())
      button.setAttribute('aria-pressed',String(index===group?.selection));
    projectRing();
  }
  function schedule() {
    if (!raf && visible && !document.hidden && [...mounted.values()].some(current=>current.playing))
      raf = requestAnimationFrame(tick);
  }
  function seek(time) {
    if (!group) return;
    const current = group;
    current.time = Math.max(0,Math.min(time,current.duration));
    sample(current);
    updateTransport();
  }
  function sample(current) {
    const phase = samePhase(current.time,current.opening);
    if (!isMounted(current) || current.pending) return;
    if (current.phase !== phase) {
      const seats = [...current.seats];
      current.pending = Promise.all(seats.map(seat=>seat.runtime.prepare(seat.spec[phase],0)));
      current.pending.then(() => {
        if (!isMounted(current)) return;
        current.phase = phase;
        current.pending = null;
        if (group===current) {
          updateBadge();
          rebuildSeats();
        }
        sample(current);
      }).catch(() => {
        if(!isMounted(current)) return;
        current.pending = null;
        current.playing = false;
        report('这一段暂无法播放，可以回到开头。');
        if (group===current) updateTransport();
      });
      return;
    }
    const local = phase==='start' ? current.time : current.time-current.opening;
    for (const seat of current.seats) seat.runtime.sample(local,current.skirtFollow);
    render();
    if (group===current && group.selection !== null) projectRing();
  }
  function tick(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    for (const current of mounted.values()) {
      if (!current.playing) continue;
      if (current.frameTime && !current.pending) {
        let time = current.time + Math.min((now-current.frameTime)/1000,.15);
        if (time>=current.duration)
          time = current.opening+(time-current.opening)%(current.duration-current.opening);
        current.time = time;
        sample(current);
      }
      current.frameTime = now;
    }
    schedule();
  }
  function remove(old = group) {
    if (!old) return;
    mounted.delete(old.id);
    for (const seat of old.seats) seat.runtime.dispose();
    old.root.removeFromParent();
    old.replacement?.runtime?.dispose();
    panel.hidden = !mounted.size;
    if (!mounted.size) {
      cancelAnimationFrame(raf);
      raf = 0;
      restoreCamera(soloCamera);
      stageCamera = soloCamera = null;
      if (!solo().ready && !solo().busy) {
        stage.style.visibility = 'hidden';
        byId('camera').disabled = true;
      }
    }
    rebuildInstances();
    if (old===group) setControl(solo().ready ? null : mounted.values().next().value ?? null);
    render();
  }
  function controlSolo() {
    if (group) setControl(null);
  }
  async function fetchDefinitions() {
    definitionRequest ??= fetch('/interaction/victory/groups.json')
      .then(response=>{
        if (!response.ok) throw Error('演出目录暂时无法读取');
        return response.json();
      }).then(data=>data.groups).catch(error=>{definitionRequest=null;throw error;});
    return definitionRequest;
  }
  function prepareBareStage() {
    if (stage.getAttribute('src') === bareStageUrl && stage.loaded) return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const listeners = new AbortController();
      const finish = error => {
        clearTimeout(timer);
        listeners.abort();
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(()=>finish(Error('空舞台加载超时')),15000);
      stage.addEventListener('load',()=>finish(stage.getAttribute('src') === bareStageUrl
        ? null : Error('出镜角色刚刚更换，请重试')),{signal:listeners.signal});
      stage.addEventListener('error',()=>finish(Error('空舞台加载失败')),{signal:listeners.signal});
      stage.setAttribute('src',bareStageUrl);
    });
  }
  async function mount(key, phase = 'start') {
    if (adding) return;
    if (solo().busy) { report('正在载入出镜角色，请稍后再加合演。'); return; }
    const standalone = !solo().ready;
    const attempt = ++mountVersion;
    const assertCurrent = host => {
      if (attempt !== mountVersion || solo().busy || solo().ready === standalone ||
          (host && sceneOf(stage)?.target !== host))
        throw Error('出镜角色刚刚更换，请重试');
    };
    adding = true;
    open.disabled = true;
    const candidates = [];
    try {
      report('正在加载原班演员…',true);
      const definition = (await fetchDefinitions())[key];
      if (!definition?.actors?.length) throw Error('没有这组演出的登记');
      const models = await Promise.all(definition.actors.map(async spec => {
        const id = spec.stableId ?? spec.model.split('/').at(-1);
        const url = spec.performanceModel ?? (await resolveActor(id)).url;
        if (!url) throw Error('缺少原班演员：' + spec.label);
        return {id, label:spec.label, url};
      }));
      assertCurrent();
      if (standalone) await prepareBareStage();
      assertCurrent();
      const scene = sceneOf(stage);
      const host = scene.target;
      const makeRoot = () => new host.constructor();
      const root = makeRoot();
      root.userData.studioEnsemble = true;
      const lanes = new Set([...mounted.values()].map(current=>current.lane));
      let lane = 1;
      while (lanes.has(lane)) lane = lane > 0 ? -lane : 1-lane;
      root.position.fromArray(definition.origin.position);
      root.position.x += lane*2.2;
      root.rotation.y = definition.origin.yawDegrees*degrees;
      for (const [index,spec] of definition.actors.entries()) {
        const anchor = makeRoot();
        if (spec.offset) anchor.position.fromArray(spec.offset);
        anchor.rotation.y = (spec.yawDegrees ?? 0)*degrees;
        root.add(anchor);
        const model = models[index];
        candidates.push({anchor,spec,runtime:slotRuntime(model,model,lighting)});
      }
      const results = await Promise.allSettled(candidates.map(seat=>seat.runtime.prepare(seat.spec.start,0)));
      const failed = results.find(result=>result.status==='rejected');
      if (failed) throw failed.reason;
      assertCurrent(host);
      const opening = Math.max(...results.map(result=>result.value));
      const loopDurations = await Promise.allSettled(candidates.map(seat=>seat.runtime.prepare(seat.spec.loop,0)));
      const loopFailed = loopDurations.find(result=>result.status==='rejected');
      if (loopFailed) throw loopFailed.reason;
      const duration = opening + Math.max(...loopDurations.map(result=>result.value));
      if (phase==='start') {
        const starts = await Promise.allSettled(candidates.map(seat=>seat.runtime.prepare(seat.spec.start,0)));
        const failure = starts.find(result=>result.status==='rejected');
        if (failure) throw failure.reason;
      }
      assertCurrent(host);
      // Read only after a valid stage is ready. Keep the first solo view across multiple additions.
      stageCamera = !mounted.size && standalone ? null : readCamera();
      if (!mounted.size) soloCamera = stageCamera;
      for (const seat of candidates) seat.runtime.attach(seat.anchor);
      host.add(root);
      const current = {id:'合演'+(++nextId),key,lane,
        label:/^\d+$/.test(key)?'G'+key+' '+(candidates.length===2?'双人胜利':candidates.length+' 人胜利'):definition.label,
        root,seats:candidates,opening,duration,phase,time:phase==='loop'?opening:0,playing:true,frameTime:0,selection:null};
      mounted.set(current.id,current);
      stage.style.visibility = '';
      byId('camera').disabled = false;
      panel.hidden = false;
      rebuildInstances();
      setControl(current);
      panel.closest('aside').scrollTop = 0;
      if (standalone && mounted.size===1) frameGroup();
      else frameOverview();
      report('');
      sample(current);
      schedule();
    } catch(error) {
      for (const seat of candidates) seat.runtime.dispose();
      if (attempt === mountVersion) report('合演加载失败。'+(error.message??'请重试。'));
    } finally {
      adding = false;
      open.disabled = false;
    }
  }
  function rebuildInstances() {
    instances.replaceChildren(...[...mounted.values()].map(current=>{
      const button = node('button',current.label+' · '+current.id);
      button.dataset.ensembleInstance = current.id;
      button.onclick = () => setControl(current);
      return button;
    }));
    updateBadge();
  }
  function rebuildSeats() {
    updateSkirtToggle();
    slots.replaceChildren(...(group?.seats ?? []).map((seat,index)=>{
      const wrapper = node('div','','ensemble-seat-control');
      const button = node('button','席位 '+(index+1)+' · '+seat.runtime.target.label);
      button.dataset.ensembleSeat = String(index+1);
      button.setAttribute('aria-haspopup','dialog');
      button.title = '动作来源：'+seat.spec.label;
      button.onclick = () => pickSeat(index,button);
      const visibility = seat.runtime.motionProps();
      const label = document.createElement('label');
      label.className = 'ensemble-props-toggle';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = seat.runtime.motionPropsHidden();
      checkbox.disabled = !visibility.available;
      checkbox.setAttribute('aria-label','隐藏席位 '+(index+1)+' 的动作道具');
      checkbox.dataset.ensemblePropsToggle = String(index+1);
      checkbox.title = visibility.available ? '仅隐藏本席动作道具，可随时恢复' : '本席当前动作没有可识别的动作道具';
      checkbox.addEventListener('click', event => event.stopPropagation());
      checkbox.addEventListener('change', () => {
        seat.runtime.setMotionPropsHidden(checkbox.checked);
        syncCapsule();
        sample(group);
      });
      label.append(checkbox, document.createTextNode('隐藏道具'));
      wrapper.append(button,label);
      return wrapper;
    }));
    syncCapsule();
  }
  function pickSeat(index, trigger) {
    const current = group, seat = current?.seats[index];
    if (!seat) return;
    if (current.replacement) { report('这一组正在准备替演。'); return; }
    current.selection = index;
    syncCapsule();
    seatChoices.replaceChildren(...actors().filter(actor=>actor.ready).map(actor=>{
      const option = new Option(actor.label || actor.sourceName, actor.id);
      option.title = actor.sourceName || '';
      option.dataset.label = actor.label || actor.sourceName;
      if (actor.icon) option.dataset.icon = actor.icon;
      if (actor.aliases?.length) option.dataset.aliases = actor.aliases.join(' ');
      if (actor.primaryClass) option.dataset.actorClass = actor.primaryClass;
      return option;
    }));
    gallery.openFor(seatChoices, {
      title:'更换'+current.label+' · 席位 '+(index+1),
      trigger, selectedValue:seat.runtime.target.id,
      onChoose:id=>{ if (isMounted(current)) void replace(current,index,id); },
    });
  }
  async function replace(current,index,id) {
    const seat = current.seats[index];
    if (!seat || id===seat.runtime.target.id || current.replacement) return;
    const actor = actors().find(row=>row.id===id && row.ready);
    if (!actor) { report('所选角色暂不可用，保留原演员。'); return; }
    const donor = seat.runtime.donor;
    const attempt = {runtime:null};
    current.replacement = attempt;
    const valid = () => isMounted(current) && current.replacement===attempt;
    report('正在准备替演，原演员继续播放。',true);
    try {
      const target = id===donor.id ? donor : {
        id,label:actor.label || actor.sourceName,url:actor.url ?? (await resolveActor(id)).url};
      if (!valid()) return;
      if (!target.url) throw Error('这个造型尚未入库');
      const runtime = attempt.runtime = slotRuntime(target,donor,lighting);
      // If the group advances while the candidate is loading, bind its current phase
      // before committing. The old runtime stays attached until the new pose is ready.
      let phase;
      do {
        if (!valid()) return;
        phase = current.phase;
        await runtime.prepare(seat.spec[phase],0);
        if (current.pending) await current.pending;
      } while (valid() && current.phase!==phase);
      if (!valid()) return;
      runtime.attach(seat.anchor);
      runtime.sample(Math.max(0,current.time-(phase==='loop'?current.opening:0)),current.skirtFollow);
      seat.runtime.dispose();
      seat.runtime = runtime;
      if(!current.seats.some(s=>s.runtime.skirtPreview().available))current.skirtFollow=false;
      current.selection = index;
      if (group===current) {
        const returnFocus = document.activeElement===document.body || slots.children[index]?.contains(document.activeElement);
        rebuildSeats();
        if (returnFocus) slots.children[index]?.querySelector('button')?.focus({preventScroll:true});
      }
      report('');
      render();
    } catch {
      attempt.runtime?.dispose();
      if (valid()) report('替演角色加载失败，原演员继续播放。');
    } finally {
      if (valid()) current.replacement=null;
    }
  }
  async function resolveActor(id) {
    const response = await fetch('/api/studio-actor/'+encodeURIComponent(id));
    if (!response.ok) throw Error('没有找到这个造型');
    return response.json();
  }
  open.addEventListener('click',()=>openGroups(open));
  stage.addEventListener('load',()=>{
    const host = sceneOf(stage)?.target;
    if (host) for (const current of mounted.values())
      if (current.root.parent!==host) host.add(current.root);
    render();
  });
  stage.addEventListener('camera-change', projectRing);
  new ResizeObserver(projectRing).observe(stage);
  function resetClocks() {
    for (const current of mounted.values()) current.frameTime=0;
    schedule();
  }
  document.addEventListener('visibilitychange',resetClocks);
  soloButton.onclick=controlSolo;
  overviewButton.onclick=frameOverview;
  restoreButton.onclick=()=>restoreCamera(stageCamera);
  removeButton.onclick=()=>{remove();open.focus({preventScroll:true});};

  function inspect(current) {
    return {ready:true,playing:current.playing,time:current.time,duration:current.duration,
      instanceId:current.id,definitionId:current.key,key:current.key,label:current.label,phase:current.phase,
      skirtFollow:Boolean(current.skirtFollow),controlled:group===current,selection:current.selection,position:current.root.position.toArray(),
      actors:current.seats.map((seat,index)=>({seatId:String(index+1),targetId:seat.runtime.target.id,
        target:seat.runtime.target.label,source:seat.spec.label,skirt:seat.runtime.skirtPreview(),lightDirection:seat.runtime.lighting()}))};
  }
  return {
    mount, remove, controlSolo, frame:frameGroup,
    hasGroups:()=>mounted.size>0,
    syncSolo:updateBadge,
    cancelMount(){mountVersion++;},
    updateLighting() {
      for (const current of mounted.values()) {
        for (const seat of current.seats) seat.runtime.updateLighting();
        current.replacement?.runtime?.updateLighting();
      }
      render();
    },
    controlled:()=>Boolean(group),
    setVisible(value) {visible=value;resetClocks();},
    inspect:()=>group && inspect(group),
    inspectAll:()=>[...mounted.values()].map(inspect),
    toggle() {
      if (!group) return;
      group.playing = !group.playing;
      group.frameTime=0;
      schedule();
      updateTransport();
    },
    seek(time) {
      if (!group) return;
      group.playing=false;
      group.frameTime=0;
      seek(time);
    },
  };
}
