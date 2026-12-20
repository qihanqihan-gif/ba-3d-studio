import {MotionPlayer} from './engine.js';

// Let R11 load and sample both GLBs. The room's own frame supplies the
// destination coordinates so moving or rotating an actor preserves the pose.
class RoomMotionPlayer extends MotionPlayer {
  constructor(viewer, frame, queueRender) {
    super(viewer);
    this.frame=frame;
    this.queueRoomRender=queueRender;
  }

  async _loadTarget(target, signal) {
    const scene=await super._loadTarget(target,signal);
    this.frame.add(scene.model);
    return {
      model:scene.model, target:this.frame, mixer:scene.mixer,
      animations:scene.animations, currentGLTF:scene.currentGLTF,
      stopAnimation:()=>scene.stopAnimation(), queueRender:this.queueRoomRender,
    };
  }
}

export async function createRoomMotion({def, source, clip, world, queueRender, time, borrowOptions}) {
  const frame=new world.constructor();
  frame.name='R12_borrowed_motion';
  frame.visible=false;
  world.add(frame);
  const viewer=document.createElement('model-viewer');
  viewer.className='loader';
  viewer.loading='eager';
  viewer.setAttribute('aria-hidden','true');
  document.body.append(viewer);
  const player=new RoomMotionPlayer(viewer,frame,queueRender);
  function dispose() {
    try {
      player.dispose();
    } finally {
      frame.removeFromParent();
      viewer.remove();
    }
  }
  try {
    // A local summary may have been built by an older importer that supplied
    // its own label for unnamed clips. The GLB index is authoritative.
    const descriptor=source.summary ? {index:clip.index} : clip;
    const initial=await player.set(def,source,descriptor,{...borrowOptions,playing:false,time});
    if (initial.mode!=='retarget') throw Error('未能将这段原片重定向到出场演员。');
    // An isolated guest starts at its own stage mark. Offset the entire
    // performance once, so the actor and its equipment retain the same path.
    if (initial.props?.guestEquipment) {
      const first=initial.time===0 ? initial : player.seek(0);
      const pelvis=first.landmarks.pelvis;
      if (pelvis) frame.position.set(-pelvis[0],0,-pelvis[2]);
      frame.updateWorldMatrix(true,true);
      player._pose(initial.time);
    }
    let head=null;
    frame.traverse(node=>{if (!head && node.name===initial.headBinding?.target) head=node;});
    return {
      root:frame, fittingRoot:player.session.destination.scene.model, head, clip:{...clip,duration:initial.duration}, dispose,
      experimental:initial.experimental, mapped:initial.mapped,
      get jointOrderMapped() { return player.session?.ordinal?player.session.pairs.length:0; },
      get jointOrderBorrowMode() { return player.session?.ordinal?player.session.jointOrderBorrowMode:null; },
      get jointOrderReason() { return player.jointOrderState().jointOrderReason; },
      updateBorrow(options,time) {
        return player.setJointOrderBorrowOptions(options.jointOrderBorrowMode,options.jointOrderBorrowStrength,time);
      },
      sample(time) {
        // The room owns the only animation clock. The engine's per-frame
        // sampler applies the R11 pose without allocating its inspect report.
        player._pose(time);
      },
      inspect() {
        const report=player.inspect?.() ?? {};
        return {
          ...report,
          // Keep the café-facing contract explicit for experimental pairs,
          // including a valid retarget with zero mapped joints.
          experimental:Boolean(report.experimental),
          mapped:Number.isFinite(Number(report.mapped)) ? Number(report.mapped) : 0,
        };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
