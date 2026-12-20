// Common download and recording lifecycle for model-viewer and the free-stage canvas.
const viewer = document.querySelector('model-viewer#stage');
const transport = document.querySelector('.preview .transport, .scene > .transport');
if (viewer && transport) {
  if (document.querySelector('#room-tools')) {
    try {
      const {installR13Voice} = await import('./stage-voice.js');
      installR13Voice();
    } catch (error) { console.warn('咖啡厅语音组件未载入', error); }
  }
  installCapture(viewer, transport);
}

// The canvas renderer owns the frame clock. Request a redraw during capture
// (even while paused), without advancing actors or changing the timeline.
export function installCanvasCapture(canvas, panel, options) {
  return installCapture(canvas, null, {...options, panel});
}

function installCapture(stage, transport, canvasView=null) {
  const panel = canvasView?.panel || document.querySelector('#stage-export-toolbar') || document.createElement('div');
  panel.classList.add('stage-export-toolbar');
  panel.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-inline-start:auto';
  if (!panel.isConnected) transport.after(panel);
  const photo = document.createElement('button');
  const film = document.createElement('button');
  const sound = document.createElement('button');
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  photo.textContent = '保存 PNG';
  film.textContent = '录制短片';
  sound.textContent = '单独录制声音';
  panel.append(photo, film);
  if (!canvasView) panel.append(sound);
  panel.append(message);
  const audioOptions = document.querySelector('.voice-settings');
  const includeVoice = audioOptions?.querySelector('.voice-video-audio');
  const sceneName = canvasView ? '自由舞台' : document.querySelector('#room-tools') ? '咖啡厅' : '动作室';
  const audioFormats = ['audio/mp4;codecs=mp4a.40.2','audio/webm;codecs=opus','audio/webm','audio/mp4'];
  let session = null;
  const formats = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const supported = formats.filter(type => window.MediaRecorder?.isTypeSupported(type));

  function refresh() {
    const loaded = canvasView ? canvasView.ready() : stage.loaded;
    photo.disabled = !loaded || !!session;
    sound.disabled = !stage.loaded || Boolean(session && !session.audioOnly) ||
      !audioFormats.some(type=>window.MediaRecorder?.isTypeSupported(type));
    sound.title = '只下载演出音频，最长 90 秒';
    if (includeVoice) includeVoice.disabled = Boolean(session && !session.audioOnly);
    film.disabled = Boolean(session?.audioOnly) || (!session && (!loaded || !supported.length || !HTMLCanvasElement.prototype.captureStream));
    film.title = film.disabled && loaded ? '此浏览器未提供可用的录制编码' : canvasView ? '录制全场画面，不含声音，最长 20 秒' : '录制舞台与选中的演出声音，最长 20 秒';
  }
  function download(blob, extension) {
    if (!blob?.size) throw Error('未取得舞台画面');
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = sceneName + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + extension;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  stage.addEventListener('load', refresh);
  stage.addEventListener('error', refresh);
  new MutationObserver(refresh).observe(stage, {attributes:true, attributeFilter:['src']});
  refresh();

  function paintBackdrop(ctx, width, height) {
    const color = getComputedStyle(stage).backgroundColor;
    ctx.fillStyle = color && color !== 'rgba(0, 0, 0, 0)' ? color : '#5c7484';
    ctx.fillRect(0, 0, width, height);
    const background = stage.r12RoomBackdrop;
    if (!background?.naturalWidth || !background.naturalHeight) return;
    const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
    const w = background.naturalWidth * scale, h = background.naturalHeight * scale;
    ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
  }
  async function photoBlob() {
    if (canvasView) {
      canvasView.draw();
      return new Promise(resolve => stage.toBlob(resolve, 'image/png'));
    }
    const snapshot = await stage.toBlob({mimeType:'image/png'});
    if (!stage.r12RoomBackdrop) return snapshot;
    const bitmap = await createImageBitmap(snapshot);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      paintBackdrop(ctx, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    } finally { bitmap.close(); }
  }
  photo.onclick = async () => {
    try {
      download(await photoBlob(), 'png');
      message.textContent = '已生成 PNG。';
    } catch (error) { message.textContent = '截图失败。' + error.message; }
  };
  function stop() {
    if (session?.recorder.state === 'recording') session.recorder.stop();
  }
  function confirmUnfinishedCapture(event) {
    // onstop still needs this document to assemble and download the recording.
    event.preventDefault();
    event.returnValue = true;
  }
  function release(run) {
    cancelAnimationFrame(run.frame);
    clearTimeout(run.timer);
    run.stream.getTracks().forEach(track => track.stop());
    if (session === run) {
      session = null;
      window.removeEventListener('beforeunload', confirmUnfinishedCapture);
    }
    film.textContent = '录制短片';
    sound.textContent = '单独录制声音';
    refresh();
  }
  function videoCapture() {
      if (canvasView) return {stream:stage.captureStream(24), paint:canvasView.refresh};
      // model-viewer 4.1 uses the same displayCanvas selection in its public toBlob().
      // Its shared WebGL canvas can be exchanged for a per-viewer canvas while another model loads.
      const sceneKey = Object.getOwnPropertySymbols(stage).find(key => key.description === 'scene');
      let owner = stage;
      let rendererKey;
      while (owner && !rendererKey) {
        rendererKey = Object.getOwnPropertySymbols(owner).find(key => key.description === 'renderer');
        owner = Object.getPrototypeOf(owner);
      }
      const scene = stage[sceneKey], renderer = stage[rendererKey];
      if (!scene || !renderer?.displayCanvas) throw Error('当前播放器无法读取舞台画面');
      const canvas = document.createElement('canvas');
      const ratio = Math.min(1, 1280 / stage.clientWidth, 720 / stage.clientHeight);
      canvas.width = Math.max(2, 2 * Math.floor(stage.clientWidth * ratio / 2));
      canvas.height = Math.max(2, 2 * Math.floor(stage.clientHeight * ratio / 2));
      const ctx = canvas.getContext('2d', {alpha:false});
      const paint = () => {
        const source = renderer.displayCanvas(scene);
        const scale = renderer.scaleFactor * renderer.dpr;
        const w = Math.min(source.width, Math.max(1, Math.round(scene.width * scale)));
        const h = Math.min(source.height, Math.max(1, Math.round(scene.height * scale)));
        paintBackdrop(ctx, canvas.width, canvas.height);
        ctx.drawImage(source, 0, 0, w, h, 0, 0, canvas.width, canvas.height);
      };
      paint();
      return {stream:canvas.captureStream(24),paint};
  }

  function record(audioOnly) {
    if (session) {stop();return;}
    const limit=audioOnly?90:20;
    let stream;
    try {
      const capture=audioOnly ? {stream:new MediaStream(),paint:null} : videoCapture();
      stream=capture.stream;
      // The track stays attached during the whole recording, even before the first voice line.
      const wantsVoice=!canvasView && (audioOnly || (includeVoice?.checked ?? true));
      const voiceTrack=wantsVoice ? stage.r13VoiceTrack?.({video:!audioOnly}) : null;
      if (wantsVoice && !voiceTrack) {
        throw Error(audioOnly ? '请先选择有语音的演员，并开启该演员的自动语音。' : '演出音轨未接通，请刷新后再录制。');
      }
      if (voiceTrack) stream.addTrack(voiceTrack);
      let heardSound=false;
      const muxed=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4'];
      const candidates=(audioOnly?audioFormats:voiceTrack?muxed:supported).filter(type=>MediaRecorder.isTypeSupported(type));
      let recorder;
      for (const mimeType of candidates) {
        try { recorder = new MediaRecorder(stream, audioOnly?{mimeType}:{mimeType, videoBitsPerSecond:4000000}); break; }
        catch { /* Some browser/driver pairs reject an advertised codec. */ }
      }
      if (!recorder) throw Error('浏览器无法编码所选的录制格式。');
      const chunks = [];
      const run = {stream, recorder, audioOnly, frame:0, timer:0};
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      let fault = '';
      recorder.onerror = e => { fault = e.error?.message || '编码器出错'; stop(); };
      recorder.onstop = () => {
        try {
          if (fault) throw Error(fault);
          const type = recorder.mimeType;
          const ext = type.includes('mp4') ? (audioOnly?'m4a':'mp4') : 'webm';
          download(new Blob(chunks, {type}), ext);
          const caption=audioOnly?' 音频':' 短片';
          const soundResult=voiceTrack ? (heardSound?'，已收录演出声音':'，这段录制未收到演出声音') : '（纯画面）';
          message.textContent = '已生成 ' + ext.toUpperCase() + caption + soundResult + '。';
        } catch (e) { message.textContent = '录制失败。' + e.message; }
        finally { release(run); }
      };
      session = run;
      recorder.start(500);
      window.addEventListener('beforeunload', confirmUnfinishedCapture);
      (audioOnly?sound:film).textContent = '停止并保存';
      refresh();
      const start = performance.now();
      let previous = -Infinity, lastStatus = '';
      function draw(now) {
        if (recorder.state !== 'recording') return;
        if (now - previous >= 1000 / 24 - 1) {
          try { capture.paint?.(); } catch(e) { fault = e.message; stop(); return; }
          previous = now;
        }
        if (voiceTrack && !heardSound) heardSound=stage.r13VoiceHasSignal?.() ?? false;
        const second=Math.floor((now-start)/1000);
        const soundStatus=voiceTrack ? (heardSound?'已收到演出声音':'等待演出声音') : '纯画面';
        const status='录制中 · ' + second + ' / ' + limit + ' 秒 · ' + soundStatus;
        if (status !== lastStatus) {lastStatus=status;message.textContent=status;}
        run.frame = requestAnimationFrame(draw);
      }
      run.frame = requestAnimationFrame(draw);
      run.timer = setTimeout(stop, limit * 1000);
    } catch(error) {
      if (session) release(session);
      else stream?.getTracks().forEach(track => track.stop());
      message.textContent = '录制失败。' + error.message;
    }
  };
  film.onclick=()=>record(false);
  sound.onclick=()=>record(true);
  stage.addEventListener('studio:preview-open',stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  new IntersectionObserver(entries => { if (!entries.at(-1).isIntersecting) stop(); }).observe(document.documentElement);
  window.addEventListener('pagehide', stop);
  return {refresh, stop};
}
