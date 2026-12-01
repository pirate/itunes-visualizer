import { createVisualizer } from './music/load.js';

const $ = selector => document.querySelector(selector);
const musicCanvas = $('#canvas'), gforceCanvas = $('#gforce-canvas');
let canvas = musicCanvas, visualizer = 'music', requestedVisualizer = 'music';
const engines = new Map();
let switching = false, frame;
const overlay = $('#overlay');
const overlayContext = overlay.getContext('2d');
const screen = $('#screen');
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'none';
let engine, audioContext, audioSetup, capture, output, mediaSource;
let microphoneSource, microphoneStream, microphoneStart = 0;
let objectURL, latestAudio, sourceGeneration = 0, toastTimer;
let desiredSize, running = true;
let fullscreenOperation;
const backingScale = window.devicePixelRatio || 1;
// Classic runs several full-image passes per frame. Use logical pixels for
// those passes and keep its native text overlay at the display's backing scale.
const musicScale = Math.min(1, backingScale);
// Keep standard timing entries available to browser profiling tools without
// adding a second FPS display or retaining an unbounded performance timeline.
const frameTimings = window.visualizerFrames = [];

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000);
}

const originalKeys = {
  'wave-prev': 'Q', 'wave-next': 'W', 'flow-prev': 'A', 'flow-next': 'S',
  'color-prev': 'Z', 'color-next': 'X', mode: 'M', random: 'R',
  fps: 'F', config: 'C', help: '/',
};
const gforceKeys = {
  'wave-prev': 'a', 'wave-next': 's', 'flow-prev': 'z', 'flow-next': 'x',
  'color-prev': 'q', 'color-next': 'w', config: 'l', help: 'h',
  fps: 'D', mode: '\\', random: ' ',
};
async function sendKey(key, modifiers = {}) {
  if (!engine || !running || switching) return;
  const active = engine;
  try { await active.key(key, modifiers); }
  catch (error) { console.error(error); if (engine === active) failVisualizer(); }
}
document.querySelectorAll('[data-command]').forEach(button => {
  button.disabled = true;
  button.addEventListener('click', () => {
    const keys = visualizer === 'gforce' ? gforceKeys : originalKeys;
    sendKey(keys[button.dataset.command], {shiftKey: visualizer === 'gforce' && button.dataset.command === 'fps'});
  });
});
function setFullscreen(enabled) {
  if (fullscreenOperation?.enabled === enabled) return fullscreenOperation.promise;
  if (Boolean(document.fullscreenElement) === enabled) return Promise.resolve(0);
  let request;
  try {
    request = enabled ? screen.requestFullscreen() : document.exitFullscreen();
  } catch { toast('Full screen is unavailable.'); return Promise.resolve(55012); }
  const operation = {enabled};
  operation.promise = request.then(() => 0, () => { toast('Full screen is unavailable.'); return 55012; })
    .finally(() => { if (fullscreenOperation === operation) fullscreenOperation = undefined; });
  fullscreenOperation = operation;
  return operation.promise;
}
$('#fullscreen').onclick = () => {
  // Browser fullscreen requires the user gesture immediately. The native
  // handler can then finish its normal FSHt host request on the same promise.
  setFullscreen(!document.fullscreenElement);
  if (visualizer === 'gforce') sendKey('\r', {shiftKey: true});
};
document.addEventListener('keydown', event => {
  if (event.target.tagName === 'BUTTON' && [' ', 'Enter'].includes(event.key)) return;
  if (event.ctrlKey || event.metaKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if (visualizer === 'gforce') {
    // Keep browser focus/navigation keys on the surrounding HTML controls;
    // the native interface receives them when the visualizer has focus.
    if ([...event.key].length !== 1 && !screen.contains(event.target)) return;
    const key = engine?.keyCharacters(event);
    if (!key) return;
    if (event.key === 'Enter' && (event.shiftKey || event.altKey)) setFullscreen(!document.fullscreenElement);
    event.preventDefault(); sendKey(key, event); return;
  }
  if (event.altKey) return;
  // Music's host supplies text to the original handler. Slash remains slash
  // with Shift held, matching the physical help key used by the native host.
  const key = event.code === 'Slash' ? '/' : event.key;
  if (key.length !== 1 || !/^[a-z/]$/i.test(key)) return;
  event.preventDefault();
  sendKey(key);
});
document.addEventListener('keyup', event => {
  if (visualizer !== 'gforce' || event.ctrlKey || event.metaKey
      || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if ([...event.key].length !== 1 && !screen.contains(event.target)) return;
  const key = engine?.keyCharacters(event);
  if (!key) return;
  sendKey(key, event);
});
for (const [browserType, type] of [['mousedown', 'pointerdown'], ['mouseup', 'pointerup'], ['mousemove', 'pointermove']]) {
  gforceCanvas.addEventListener(browserType, async event => {
    if (visualizer !== 'gforce' || !running || switching) return;
    if (type === 'pointerdown') screen.focus({preventScroll: true});
    const active = engine, rect = gforceCanvas.getBoundingClientRect();
    // MouseEvent.detail preserves Cocoa's clickCount, including double-clicks.
    // Coordinates use the same drawable units as the original Attach rectangle.
    try {
      await active.pointer({type, x: (event.clientX - rect.left) * gforceCanvas.width / rect.width,
        y: (event.clientY - rect.top) * gforceCanvas.height / rect.height, button: event.button, detail: event.detail,
        shiftKey: event.shiftKey, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey});
    } catch (error) { console.error(error); if (engine === active) failVisualizer(); }
  });
}
gforceCanvas.addEventListener('contextmenu', event => event.preventDefault());

async function setupAudio() {
  audioContext ??= new AudioContext({latencyHint: 'interactive'});
  // Resume inside the initiating user gesture, before awaiting module loading.
  const resumed = audioContext.resume();
  audioSetup ??= (async () => {
    await audioContext.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
    capture = new AudioWorkletNode(audioContext, 'stereo-pcm', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: 'explicit',
    });
    output = audioContext.createGain();
    capture.connect(output).connect(audioContext.destination);
    capture.port.onmessage = ({ data }) => {
      // Keep the newest complete block when original rendering takes longer
      // than an audio quantum. A backlog would make the picture lag the music.
      if (data.generation === sourceGeneration) {
        if (visualizer === 'gforce' && engine && !switching) engine.audio(data.samples, {sampleRate: audioContext.sampleRate});
        else {
          latestAudio = data.samples;
          // A numeric frame is a pending animation callback. Start Classic on
          // this PCM block immediately. While a draw is in flight its promise
          // occupies the same slot, so later blocks only replace latestAudio.
          if (visualizer === 'music' && running && !switching && !document.hidden && typeof frame === 'number') {
            cancelAnimationFrame(frame);
            frame = render();
          }
        }
      }
    };
  })().catch(error => { audioSetup = undefined; throw error; });
  await Promise.all([resumed, audioSetup]);
}

function stopAudio() {
  sourceGeneration++;
  engine?.resetAudio?.();
  latestAudio = undefined;
  mediaSource?.disconnect();
  microphoneSource?.disconnect(); microphoneSource = undefined;
  microphoneStream?.getTracks().forEach(track => track.stop()); microphoneStream = undefined;
  capture?.port.postMessage({ generation: sourceGeneration });
  if (output) output.gain.value = 0;
  audio.pause(); audio.removeAttribute('src'); audio.load();
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
  $('#stop').hidden = true;
  $('#radio').textContent = 'Play radio';
  $('#microphone').setAttribute('aria-pressed', 'false');
  $('#track').textContent = visualizer === 'gforce' ? 'G-Force 5.9.8' : 'iTunes Classic Visualizer';
}

async function playAudio(url, label) {
  stopAudio();
  const generation = sourceGeneration;
  if (url.startsWith('blob:')) objectURL = url;
  try {
    await setupAudio();
    if (generation !== sourceGeneration) return;
    capture.port.postMessage({ generation });
    mediaSource ??= audioContext.createMediaElementSource(audio);
    output.gain.value = 1;
    mediaSource.connect(capture);
    audio.src = url;
    await audio.play();
    if (generation !== sourceGeneration) return;
    $('#track').textContent = label;
    $('#stop').hidden = false;
    $('#radio').textContent = url.startsWith('https:') ? 'Radio playing' : 'Play radio';
  } catch (error) {
    console.error(error);
    if (generation === sourceGeneration) { stopAudio(); toast('Audio could not play.'); }
  }
}
$('#radio').onclick = () => playAudio('https://stream.radioparadise.com/mp3-128', 'Radio Paradise');
$('#file').onchange = event => {
  const file = event.target.files[0];
  if (file) playAudio(URL.createObjectURL(file), file.name);
  event.target.value = '';
};
$('#stop').onclick = stopAudio;
$('#microphone').onclick = async () => {
  if (microphoneStream) { stopAudio(); return; }
  stopAudio();
  const generation = sourceGeneration;
  try {
    await setupAudio();
    if (generation !== sourceGeneration) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      channelCount: 2, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    } });
    if (generation !== sourceGeneration) { stream.getTracks().forEach(track => track.stop()); return; }
    microphoneStream = stream;
    microphoneStart = audioContext.currentTime;
    capture.port.postMessage({ generation });
    // A connected, muted output keeps the worklet processing while preventing
    // captured microphone sound from feeding back through the speakers.
    output.gain.value = 0;
    microphoneSource = audioContext.createMediaStreamSource(stream);
    microphoneSource.connect(capture);
    stream.getAudioTracks()[0].addEventListener('ended', () => { if (generation === sourceGeneration) stopAudio(); });
    $('#microphone').setAttribute('aria-pressed', 'true');
    $('#track').textContent = 'Microphone';
    $('#stop').hidden = false;
  } catch (error) {
    console.error(error);
    if (generation === sourceGeneration) { stopAudio(); toast('Microphone could not start.'); }
  }
};
audio.addEventListener('ended', stopAudio);
audio.addEventListener('error', () => { if (audio.getAttribute('src')) { stopAudio(); toast('Audio could not load.'); } });

function measure() {
  const width = Math.max(1, screen.clientWidth);
  const height = Math.max(1, screen.clientHeight);
  desiredSize = { width, height };
}
function sizeCanvases({ width, height }) {
  // AppKit separates logical view coordinates from drawable pixels. Preserve
  // that distinction so native 14-point text remains 14 CSS pixels at any size.
  const scale = visualizer === 'music' ? musicScale : backingScale;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  overlay.width = Math.round(width * backingScale);
  overlay.height = Math.round(height * backingScale);
}
function failVisualizer() {
  running = false;
  // A faulted native runtime cannot resume at its interrupted instruction.
  // Remove it from the cache so choosing its button starts a fresh instance.
  engines.delete(visualizer);
  engine?.threads?.close();
  engine?.renderer?.dispose?.();
  $('#loading').textContent = 'Visualizer could not continue.';
  $('#loading').hidden = false;
  document.querySelectorAll('[data-command]').forEach(button => { button.disabled = true; });
}
async function render() {
  if (!running || switching) return;
  try {
    if (!document.hidden) {
      const started = performance.now();
      const { width, height } = desiredSize;
      const scale = visualizer === 'music' ? musicScale : backingScale;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        sizeCanvases(desiredSize);
        await engine.resize(visualizer === 'gforce' ? canvas.width : width, visualizer === 'gforce' ? canvas.height : height);
      }
      const samples = latestAudio;
      latestAudio = undefined;
      if (samples && visualizer === 'music') {
        const seconds = microphoneStream ? audioContext.currentTime - microphoneStart : audio.currentTime;
        await engine.audio(samples, { milliseconds: Math.max(0, Math.min(0xffffffff, Math.floor(seconds * 1000))) });
      }
      // Await one complete original frame before requesting another. Original
      // PCM conversion and Accelerate FFT run inside engine.audio; the browser
      // supplies no spectrum, waveform formulas, or effect-selection logic.
      if (await engine.tick()) {
        if (engine.ready !== false) $('#loading').hidden = true;
        if (visualizer === 'music') {
          engine.objc.layoutLayers(engine.host.layer);
          await engine.overlays(engine.host.layer);
          engine.objc.drawLayers(overlayContext, engine.host.layer, width, height, backingScale);
        }
        const name = visualizer === 'gforce' ? 'G-Force 5.9.8' : 'iTunes Classic Visualizer';
        const timing = performance.measure(name, { start: started, end: performance.now() });
        frameTimings.push(timing);
        if (frameTimings.length > 300) frameTimings.shift();
        performance.clearMeasures(name);
      }
    }
    if (!switching) frame = requestAnimationFrame(() => { frame = render(); });
  } catch (error) { console.error(error); failVisualizer(); }
}

measure();
sizeCanvases(desiredSize);
new ResizeObserver(measure).observe(screen);
function updateControls() {
  const isGForce = visualizer === 'gforce';
  const name = isGForce ? 'G-Force 5.9.8' : 'iTunes Classic Visualizer';
  screen.setAttribute('aria-label', `${name}. Press H for keyboard shortcuts.`);
  if (!microphoneStream && !audio.getAttribute('src')) $('#track').textContent = name;
  document.querySelectorAll('[data-visualizer]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.visualizer === visualizer)));
  const keys = isGForce ? [['A', 'S'], ['Z', 'X'], ['Q', 'W']] : [['Q', 'W'], ['A', 'S'], ['Z', 'X']];
  document.querySelectorAll('.component small').forEach((element, index) => {
    element.querySelectorAll('kbd').forEach((key, position) => { key.textContent = keys[index][position]; });
  });
  $('#mode').textContent = isGForce ? 'Show controls' : 'Config mode';
  $('#random').textContent = isGForce ? 'Visual edit' : 'Random';
  $('#fps-button').textContent = isGForce ? 'Debug mode' : 'FPS';
}
async function selectVisualizer(name) {
  requestedVisualizer = name;
  if (switching) return;
  switching = true;
  document.querySelectorAll('[data-command]').forEach(button => { button.disabled = true; });
  // Finish a frame before changing canvases. Audio keeps playing through the
  // same Web Audio graph; switching engines must not restart microphone access.
  if (typeof frame === 'number') cancelAnimationFrame(frame);
  else await frame;
  let loadingEngine, loadingTarget;
  try {
    while (requestedVisualizer !== visualizer || !engine || !running) {
      const target = requestedVisualizer;
      $('#loading').textContent = target === 'gforce' ? 'Loading G-Force 5.9.8…' : 'Loading Classic Visualizer…';
      $('#loading').hidden = false;
      let next = engines.get(target);
      loadingTarget = target;
      if (!next) {
        if (target === 'gforce') {
          const {createVisualizer: createGForce} = await import('./gforce/load.js');
          next = loadingEngine = await createGForce(gforceCanvas, {width: Math.round(desiredSize.width * backingScale), height: Math.round(desiredSize.height * backingScale), scale: backingScale, fullscreen: setFullscreen});
          // G-Force creates its font atlas on the first draw. Keep the loading
          // state until that frame succeeds, before replacing the active view.
          await next.tick();
        } else next = await createVisualizer(musicCanvas, {...desiredSize, scale: musicScale});
      }
      loadingEngine = next;
      const nextCanvas = target === 'gforce' ? gforceCanvas : musicCanvas;
      const scale = target === 'music' ? musicScale : backingScale;
      const width = Math.round(desiredSize.width * scale), height = Math.round(desiredSize.height * scale);
      // A newly created engine is already attached at this size. Detaching it
      // immediately would discard its first frame and restart drawable setup.
      if (nextCanvas.width !== width || nextCanvas.height !== height) {
        nextCanvas.width = width; nextCanvas.height = height;
        await next.resize(target === 'gforce' ? width : desiredSize.width, target === 'gforce' ? height : desiredSize.height);
      }
      engines.set(target, next); loadingEngine = undefined;
      engine = next; visualizer = target; canvas = nextCanvas;
      musicCanvas.hidden = target !== 'music'; gforceCanvas.hidden = target !== 'gforce'; overlay.hidden = target !== 'music';
      overlay.width = Math.round(desiredSize.width * backingScale);
      overlay.height = Math.round(desiredSize.height * backingScale);
      engine.resetAudio?.();
      latestAudio = undefined; frameTimings.length = 0; updateControls();
      running = true;
    }
    // G-Force's first Draw only constructs its font atlas. Keep the existing
    // loading message until its first FlowField has produced an image.
    running = true; $('#loading').hidden = engine.ready !== false;
  } catch (error) {
    if (loadingTarget) engines.delete(loadingTarget);
    loadingEngine?.threads?.close();
    loadingEngine?.renderer?.dispose?.();
    console.error(error); requestedVisualizer = visualizer;
    if (engine && running) { $('#loading').hidden = true; toast('Visualizer could not start.'); }
    else $('#loading').textContent = 'Visualizer could not start.';
  } finally {
    switching = false;
    document.querySelectorAll('[data-command]').forEach(button => { button.disabled = !engine || !running; });
    if (engine && running) frame = requestAnimationFrame(() => { frame = render(); });
  }
}
document.querySelectorAll('[data-visualizer]').forEach(button => button.addEventListener('click', () => selectVisualizer(button.dataset.visualizer)));
await selectVisualizer('music');
window.addEventListener('pagehide', () => { stopAudio(); audioContext?.suspend(); });
