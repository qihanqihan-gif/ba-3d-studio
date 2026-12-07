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

function slotRuntime(target, donor) {
  const viewer = document.createElement('model-viewer');
  viewer.className = 'ensemble-loader';
  viewer.loading = 'eager';
  viewer.setAttribute('aria-hidden', 'true');
  document.body.append(viewer);
  const player = new MotionPlayer(viewer, {timeoutMs: 15000});
  let rig, home, position, feet, ready = false, disposed = false;
  return {
    target, donor,
    async prepare(clip, time) {
      ready = false;
      await player.set(target, donor, clip, {playing:false,time});
      if (disposed) throw Error('演出已移除');
      if (!rig) {
        rig = player.session.destination.scene.target;
        home = rig.parent;
        position = rig.position.clone();
        feet = [];
        rig.traverse(part => {
          if (part.isBone && /^bip001[lr]foot$/i.test(part.name.replace(/[^a-z0-9]/gi,''))) feet.push(part);
        });
      }
      ready = true;
      return player.session.duration;
    },
    attach(anchor) {
      anchor.add(rig);
      rig.position.set(0,0,0);
    },
    sample(time) {
      if (ready) player._pose(Math.min(time, Math.max(0,player.session.duration - .00001)));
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
      if (rig) {
        home.add(rig);
        rig.position.copy(position);
      }
      player.dispose();
      viewer.remove();
    },
  };
}

export function setupStudioEnsemble({stage, groups, actors, solo, changeControl, updateTransport}) {
  const open = byId('ensemble-open');
  const overlay = byId('ensemble-overlay');
  const badge = byId('ensemble-controller');
  const motionTitle = byId('motionTitle');
  const phaseTitle = node('span','开场','ensemble-phase');
  phaseTitle.hidden = true;
  motionTitle.after(phaseTitle);
  const panel = node('section', '', 'ensemble-panel');
  const heading = node('h2','场上合演');
  const soloButton = node('button','控制原角色');
  const groupButton = node('button','控制合演');
  const removeButton = node('button','移除合演');
  const slots = node('div','','ensemble-slots');
  const notice = node('p','','ensemble-notice');
  notice.setAttribute('role','status');
  panel.hidden = notice.hidden = true;
  panel.append(heading,slots,soloButton,groupButton,removeButton);
  document.querySelector('.workspace aside').prepend(panel);
  const capsule = node('span','','ensemble-capsule');
  const ring = node('i','','ensemble-ring');
  ring.setAttribute('aria-hidden','true');
  capsule.hidden = ring.hidden = true;
  overlay.append(capsule,ring);
  overlay.after(notice);

  const dialogue = node('dialog','','ensemble-dialog');
  const title = node('h2','添加合演');
  title.tabIndex = -1;
  const filter = node('input');
  filter.type = 'search';
  const choices = node('select');
  choices.size = 6;
  const accept = node('button','加入当前舞台');
  const cancel = node('button','取消');
  dialogue.append(title,filter,choices,accept,cancel);
  document.body.append(dialogue);
  const styles = node('style');
  styles.textContent = [
    '.ensemble-loader{position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none}',
    '#ensemble-overlay{position:absolute;inset:0;pointer-events:none;z-index:3}',
    '.ensemble-capsule,.ensemble-notice{position:absolute;left:12px;z-index:4;padding:7px 12px;border-radius:999px;background:#17384b;color:#fff;max-width:calc(100% - 24px);overflow-wrap:anywhere}',
    '.ensemble-capsule{top:12px;left:50%;width:max-content;transform:translateX(-50%)}',
    '.ensemble-notice{bottom:55px;border:1px solid #f1bc67;pointer-events:none;margin:0}',
    '.ensemble-ring{position:absolute;width:48px;height:22px;transform:translate(-50%,-50%);border:3px solid #ffd775;border-radius:50%;box-shadow:0 0 1px 2px #233d51}',
    '.ensemble-panel button[aria-pressed=true]{background:#13665e;color:white;border-color:#13665e}',
    '.ensemble-slots{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}',
    '.ensemble-panel>button{margin:0 5px 5px 0}',
    '.ensemble-phase{font-weight:650;white-space:nowrap}',
    '.ensemble-dialog{width:min(450px,calc(100vw - 24px));padding:16px;color:#173842;background:#fff;border:1px solid #b4c9c9;border-radius:14px;max-height:90dvh}',
    '.ensemble-dialog::backdrop{background:#18304080}',
    '.ensemble-dialog h2{margin:0 0 10px}',
    '.ensemble-dialog input,.ensemble-dialog select{display:block;width:100%;margin:0 0 10px;font:inherit}',
    '.ensemble-dialog select{min-height:122px;padding:8px;line-height:1.6}',
    '.ensemble-dialog button{margin-right:8px;min-height:44px}',
    '.ensemble-dialog[data-mode=seat]{position:fixed;inset:160px 12px auto auto;margin:0;width:min(330px,calc(100vw - 24px));z-index:9;box-shadow:0 8px 30px #17384236}',
    '@media(max-width:760px){.ensemble-dialog[data-mode=seat]{position:static;width:100%;margin:0 0 8px;box-shadow:none}.ensemble-dialog[data-mode=seat] select{min-height:76px}}',
    '.ensemble-dialog[data-mode=seat][data-keyboard=true]{position:fixed;left:8px;right:8px;top:8px;bottom:auto;width:auto;height:calc(100dvh - 16px);max-height:none;margin:0;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 30px #17384236}',
    '.ensemble-dialog[data-mode=seat][data-keyboard=true] select{min-height:0;flex:1;overflow:auto}',
    '.ensemble-dialog[data-mode=seat][data-keyboard=true] button{flex:none}',
    '#ensemble-controller{font-size:.75rem;white-space:nowrap;color:#144e4a;background:#dceee9;border-radius:999px;padding:5px 9px;justify-self:start}',
    '@media(max-width:620px){#ensemble-controller{grid-column:1/-1}.ensemble-capsule{top:8px;font-size:.76rem}}'
  ].join('\n');
  document.head.append(styles);

  let group, selection = null, controlled = false, raf = 0, frameTime = 0, visible = true;
  let definitionRequest, adding = false, dialogMode, dialogOpener = null, noticeTimer = 0;
  const visualViewport = window.visualViewport;
  function syncSeatDialogViewport() {
    if (!dialogue.open || dialogMode !== 'seat') return;
    const coarse = matchMedia('(pointer:coarse)').matches;
    const keyboard = coarse && (window.innerHeight < 460 ||
      visualViewport?.height < window.innerHeight - 80);
    dialogue.dataset.keyboard = String(Boolean(keyboard));
    if (keyboard) {
      const top = Math.max(4, (visualViewport?.offsetTop ?? 0) + 4);
      const left = Math.max(4, (visualViewport?.offsetLeft ?? 0) + 4);
      dialogue.style.top = `${top}px`;
      dialogue.style.left = `${left}px`;
      dialogue.style.width = `${(visualViewport?.width ?? window.innerWidth) - 8}px`;
      dialogue.style.height = `${(visualViewport?.height ?? window.innerHeight) - 8}px`;
    } else {
      dialogue.style.removeProperty('top');
      dialogue.style.removeProperty('left');
      dialogue.style.removeProperty('width');
      dialogue.style.removeProperty('height');
    }
  }
  function report(message, keep = false) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.hidden = !message;
    if (message && !keep) noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
  }
  const render = () => sceneOf(stage)?.queueRender?.();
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
  function frameGroup() {
    const original = stage.getCameraTarget(), orbit = stage.getCameraOrbit();
    const size = stage.getBoundingClientRect();
    const narrow = size.width < size.height * 1.3;
    stage.maxCameraOrbit = 'auto auto 25m';
    stage.cameraTarget = [original.x + .4, original.y, original.z].map(value=>value+'m').join(' ');
    stage.cameraOrbit = orbit.theta+'rad '+orbit.phi+'rad '+Math.max(orbit.radius,narrow?4.3:3.4)+'m';
    stage.jumpCameraToGoal();
  }
  function updateBadge() {
    const label = controlled && group ? '控制中：'+group.label : '控制中：'+(solo().name || '出镜角色');
    if (badge.textContent !== label) badge.textContent = label;
    badge.hidden = !group;
    motionTitle.hidden = controlled;
    phaseTitle.hidden = !controlled;
    phaseTitle.textContent = group?.phase==='loop'?'循环':'开场';
    soloButton.setAttribute('aria-pressed',String(!controlled));
    groupButton.setAttribute('aria-pressed',String(controlled));
  }
  function setControl(value) {
    if (controlled !== value) {
      controlled = value;
      changeControl(value);
    }
    updateBadge();
    updateTransport();
  }
  function projectRing() {
    ring.hidden = true;
    const seat = group?.seats[selection];
    const scene = sceneOf(stage), camera = scene?.getCamera?.() ?? scene?.camera;
    if (selection === null || !seat || !camera || !visible || document.hidden) return;
    const point = seat.runtime.footPosition(seat.anchor).project(camera);
    if (Math.max(Math.abs(point.x),Math.abs(point.y),Math.abs(point.z))>1) return;
    ring.style.left = (point.x+1)*50+'%';
    ring.style.top = (1-point.y)*50+'%';
    ring.hidden = false;
  }
  function syncCapsule() {
    const seat = group?.seats[selection];
    capsule.hidden = selection === null || !seat;
    if (!capsule.hidden) capsule.textContent = dialogMode === 'seat'
      ? '席位 '+(selection+1)+' · 替换中：'+seat.runtime.target.label+' → 选择新角色'
      : '席位 '+(selection+1)+' · '+seat.runtime.target.label;
    for (const [index,button] of [...slots.children].entries())
      button.setAttribute('aria-pressed',String(index===selection));
    projectRing();
  }
  function schedule() {
    if (!raf && group && visible && !document.hidden && group.playing)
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
    if (current.pending) return;
    if (current.phase !== phase) {
      const seats = [...current.seats];
      current.pending = Promise.all(seats.map(seat=>seat.runtime.prepare(seat.spec[phase],0)));
      current.pending.then(() => {
        if (group!==current) return;
        current.phase = phase;
        current.pending = null;
        if (controlled && phaseTitle.textContent!==(phase==='loop'?'循环':'开场'))
          phaseTitle.textContent = phase==='loop'?'循环':'开场';
        sample(current);
      }).catch(() => {
        if(group!==current) return;
        current.pending = null;
        current.playing = false;
        report('这一段暂无法播放，可以回到开头。');
        updateTransport();
      });
      return;
    }
    const local = phase==='start' ? current.time : current.time-current.opening;
    for (const seat of current.seats) seat.runtime.sample(local);
    render();
    if (selection !== null) projectRing();
  }
  function tick(now) {
    raf = 0;
    if (!group || !group.playing || !visible || document.hidden) return;
    if (frameTime && !group.pending) {
      let time = group.time + Math.min((now-frameTime)/1000,.15);
      if (time>=group.duration) time = group.opening+(time-group.opening)%(group.duration-group.opening);
      group.time = time;
      sample(group);
    }
    frameTime = now;
    schedule();
  }
  function remove() {
    const old = group;
    group = null;
    if (!old) return;
    for (const seat of old.seats) seat.runtime.dispose();
    old.root.removeFromParent();
    old.replacement?.dispose();
    cancelAnimationFrame(raf);
    raf = frameTime = 0;
    selection = null;
    panel.hidden = true;
    report('');
    restoreCamera(old.camera);
    setControl(false);
    syncCapsule();
    render();
  }
  function controlSolo() {
    if (!controlled) return;
    restoreCamera(group?.camera);
    setControl(false);
  }
  async function fetchDefinitions() {
    definitionRequest ??= fetch('/interaction/victory/groups.json')
      .then(response=>{
        if (!response.ok) throw Error('演出目录暂时无法读取');
        return response.json();
      }).then(data=>data.groups).catch(error=>{definitionRequest=null;throw error;});
    return definitionRequest;
  }
  async function mount(key, phase = 'start') {
    if (adding) return;
    if (!solo().ready) { report('先选一位出镜角色，再添加合演。'); return; }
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
      const scene = sceneOf(stage);
      const host = scene.target;
      const makeRoot = () => new host.constructor();
      const root = makeRoot();
      root.position.fromArray(definition.origin.position);
      root.position.x += .8;
      root.rotation.y = definition.origin.yawDegrees*degrees;
      for (const [index,spec] of definition.actors.entries()) {
        const anchor = makeRoot();
        if (spec.offset) anchor.position.fromArray(spec.offset);
        anchor.rotation.y = (spec.yawDegrees ?? 0)*degrees;
        root.add(anchor);
        const model = models[index];
        candidates.push({anchor,spec,runtime:slotRuntime(model,model)});
      }
      const results = await Promise.allSettled(candidates.map(seat=>seat.runtime.prepare(seat.spec.start,0)));
      const failed = results.find(result=>result.status==='rejected');
      if (failed) throw failed.reason;
      if (!solo().ready || sceneOf(stage)?.target!==host) throw Error('出镜角色刚刚更换，请重试');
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
      if (!solo().ready || sceneOf(stage)?.target!==host) throw Error('出镜角色刚刚更换，请重试');
      remove();
      for (const seat of candidates) seat.runtime.attach(seat.anchor);
      host.add(root);
      group = {key, label:/^\d+$/.test(key)?'G'+key+' '+(candidates.length===2?'双人胜利':candidates.length+' 人胜利'):definition.label,
        root, seats:candidates, camera:readCamera(),opening,duration,phase,time:phase==='loop'?opening:0,playing:true};
      frameGroup();
      rebuildSeats();
      panel.hidden = false;
      setControl(true);
      report('');
      sample(group);
      schedule();
    } catch(error) {
      for (const seat of candidates) seat.runtime.dispose();
      report('合演加载失败。'+(error.message??'请重试。'));
    } finally {
      adding = false;
      open.disabled = false;
    }
  }
  function rebuildSeats() {
    slots.replaceChildren(...group.seats.map((seat,index)=>{
      const button = node('button','席位 '+(index+1)+' · '+seat.runtime.target.label);
      button.dataset.ensembleSeat = String(index+1);
      button.setAttribute('aria-haspopup','dialog');
      button.title = '动作来源：'+seat.spec.label;
      button.onclick = () => pickSeat(index,button);
      return button;
    }));
    syncCapsule();
  }
  function refreshChoices() {
    const query = filter.value.trim().toLowerCase();
    choices.replaceChildren(...(dialogMode==='seat'
      ? actors().filter(actor=>actor.ready && (actor.label+' '+actor.sourceName).toLowerCase().includes(query))
          .map(actor=>new Option(actor.label || actor.sourceName,actor.id))
      : groups().filter(row=>(row.label+' G'+row.key).toLowerCase().includes(query))
          .map(row=>new Option(row.label,row.key))));
    if (choices.length) choices.selectedIndex = 0;
    accept.disabled = !choices.value;
  }
  function show(mode, trigger) {
    if (dialogue.open) {filter.focus({preventScroll:true}); return;}
    dialogMode = mode;
    dialogue.dataset.mode = mode;
    dialogOpener = trigger;
    title.textContent = mode==='seat' ? '更换席位 '+(selection+1) : '添加合演';
    dialogue.setAttribute('aria-label',title.textContent);
    accept.textContent = mode==='seat' ? '应用换角' : '加入当前舞台';
    filter.placeholder = mode==='seat' ? '搜索出镜角色' : '搜索演出或组号';
    filter.setAttribute('aria-label',filter.placeholder);
    choices.setAttribute('aria-label',mode==='seat'?'出镜角色':'联合胜利演出');
    filter.value = '';
    choices.size = mode==='seat' && matchMedia('(max-width:760px)').matches ? 3 : 6;
    title.autofocus = mode === 'seat' && matchMedia('(pointer:coarse)').matches;
    filter.autofocus = !title.autofocus;
    refreshChoices();
    if (mode==='seat') {
      slots.after(dialogue);
      dialogue.show();
    } else {
      document.body.append(dialogue);
      dialogue.showModal();
    }
    dialogue.dataset.keyboard = 'false';
    syncSeatDialogViewport();
    (title.autofocus ? title : filter).focus({preventScroll:true});
    syncCapsule();
  }
  function pickSeat(index, trigger) {
    if (group?.replacement) { report('正在加载另一位替演角色。'); return; }
    if (dialogue.open) {filter.focus({preventScroll:true}); return;}
    selection = index;
    show('seat',trigger);
  }
  async function replace(id) {
    const current = group, index = selection;
    const seat = current?.seats[index];
    if (!seat || id===seat.runtime.target.id || current.replacement) return;
    const actor = actors().find(row=>row.id===id && row.ready);
    if (!actor) { report('所选角色暂不可用，保留原演员。'); return; }
    const donor = seat.runtime.donor;
    const runtime = slotRuntime(id===donor.id ? donor : {
      id, label:actor.label || actor.sourceName, url:actor.url ??
        (await resolveActor(id)).url},donor);
    if (group!==current || current.replacement) {runtime.dispose();return;}
    current.replacement = runtime;
    report('正在准备替演，原演员继续播放。',true);
    try {
      if (!runtime.target.url) throw Error('这个造型尚未入库');
      // If the group advances while the candidate is loading, bind its current phase
      // before committing. The old runtime stays attached until the new pose is ready.
      let phase;
      do {
        if (group!==current) return;
        phase = current.phase;
        await runtime.prepare(seat.spec[phase],0);
        if (current.pending) await current.pending;
      } while (group===current && current.phase!==phase);
      if (group!==current) return;
      runtime.attach(seat.anchor);
      runtime.sample(Math.max(0,current.time-(phase==='loop'?current.opening:0)));
      seat.runtime.dispose();
      seat.runtime = runtime;
      rebuildSeats();
      slots.children[index]?.focus({preventScroll:true});
      report('');
      render();
    } catch {
      runtime.dispose();
      if (group===current) report('替演角色加载失败，原演员继续播放。');
    } finally {
      if (group===current) current.replacement=null;
    }
  }
  async function resolveActor(id) {
    const response = await fetch('/api/studio-actor/'+encodeURIComponent(id));
    if (!response.ok) throw Error('没有找到这个造型');
    return response.json();
  }
  open.addEventListener('click',()=>{
    if (!solo().ready) { report('先选一位出镜角色，再添加合演。'); return; }
    if (!groups().length) { report('暂无已安装的合演。'); return; }
    show('group',open);
  });
  accept.onclick = () => {
    const mode = dialogMode, id=choices.value;
    dialogue.close();
    if (!id) return;
    if (mode==='group') void mount(id);
    else void replace(id).catch(()=>report('替演角色加载失败，原演员继续播放。'));
  };
  cancel.onclick = () => dialogue.close();
  filter.oninput = refreshChoices;
  choices.onchange = () => { accept.disabled = !choices.value; };
  dialogue.addEventListener('close',()=>{
    dialogMode = null;
    document.body.append(dialogue);
    syncCapsule();
    dialogOpener?.focus({preventScroll:true});
    dialogOpener=null;
    dialogue.dataset.keyboard = 'false';
    dialogue.style.removeProperty('top');
    dialogue.style.removeProperty('left');
    dialogue.style.removeProperty('width');
    dialogue.style.removeProperty('height');
  });
  filter.addEventListener('focus',()=>requestAnimationFrame(syncSeatDialogViewport));
  window.addEventListener('resize',syncSeatDialogViewport);
  visualViewport?.addEventListener('resize',syncSeatDialogViewport);
  visualViewport?.addEventListener('scroll',syncSeatDialogViewport);
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && dialogMode==='seat' && dialogue.open) {
      event.preventDefault();
      dialogue.close();
    }
  });
  stage.addEventListener('camera-change', projectRing);
  new ResizeObserver(projectRing).observe(stage);
  document.addEventListener('visibilitychange',()=>{frameTime=0;schedule();});
  soloButton.onclick=controlSolo;
  groupButton.onclick=()=>{if (!controlled)frameGroup();setControl(true);};
  removeButton.onclick=()=>{remove();open.focus({preventScroll:true});};

  return {
    mount, remove, controlSolo,
    controlled:()=>controlled,
    setVisible(value) {visible=value;frameTime=0;schedule();},
    inspect:()=>group && {ready:true, playing:group.playing,time:group.time,duration:group.duration,
      key:group.key,label:group.label,phase:group.phase,controlled,selection,
      actors:group.seats.map(seat=>({target:seat.runtime.target.label,source:seat.spec.label}))},
    toggle() {
      if (!group) return;
      group.playing = !group.playing;
      frameTime=0;
      schedule();
      updateTransport();
    },
    seek(time) {
      if (!group) return;
      group.playing=false;
      seek(time);
    },
  };
}
