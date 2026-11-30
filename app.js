import { createVisualizer } from './music/load.js';

const $ = selector => document.querySelector(selector);
const canvas = $('#canvas');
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
const backingScale = window.devicePixelRatio || 1;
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
async function sendKey(key) {
  if (!engine || !running) return;
  try { await engine.key(key); }
  catch (error) { console.error(error); failVisualizer(); }
}
document.querySelectorAll('[data-command]').forEach(button => {
  button.disabled = true;
  button.addEventListener('click', () => sendKey(originalKeys[button.dataset.command]));
});
$('#fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await screen.requestFullscreen();
  } catch { toast('Full screen is unavailable.'); }
};
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  // Music's host supplies text to the original handler. Slash remains slash
  // with Shift held, matching the physical help key used by the native host.
  const key = event.code === 'Slash' ? '/' : event.key;
  if (key.length !== 1 || !/^[a-z/]$/i.test(key)) return;
  event.preventDefault();
  sendKey(key);
});

async function setupAudio() {
  audioContext ??= new AudioContext();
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
      if (data.generation === sourceGeneration) latestAudio = data.samples;
    };
  })().catch(error => { audioSetup = undefined; throw error; });
  await Promise.all([resumed, audioSetup]);
}

function stopAudio() {
  sourceGeneration++;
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
  $('#track').textContent = 'iTunes Classic Visualizer';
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
  canvas.width = overlay.width = Math.round(width * backingScale);
  canvas.height = overlay.height = Math.round(height * backingScale);
}
function failVisualizer() {
  running = false;
  $('#loading').textContent = 'Visualizer could not continue.';
  $('#loading').hidden = false;
  document.querySelectorAll('[data-command]').forEach(button => { button.disabled = true; });
}
async function render() {
  if (!running) return;
  try {
    if (!document.hidden) {
      const started = performance.now();
      const { width, height } = desiredSize;
      if (canvas.width !== Math.round(width * backingScale) || canvas.height !== Math.round(height * backingScale)) {
        sizeCanvases(desiredSize);
        await engine.resize(width, height);
      }
      const samples = latestAudio;
      latestAudio = undefined;
      if (samples) {
        const seconds = microphoneStream ? audioContext.currentTime - microphoneStart : audio.currentTime;
        await engine.audio(samples, { milliseconds: Math.max(0, Math.min(0xffffffff, Math.floor(seconds * 1000))) });
      }
      // Await one complete original frame before requesting another. Original
      // PCM conversion and Accelerate FFT run inside engine.audio; the browser
      // supplies no spectrum, waveform formulas, or effect-selection logic.
      if (await engine.tick()) {
        engine.objc.layoutLayers(engine.host.layer);
        await engine.overlays(engine.host.layer);
        engine.objc.drawLayers(overlayContext, engine.host.layer, width, height, backingScale);
        const timing = performance.measure('iTunes Classic Visualizer', { start: started, end: performance.now() });
        frameTimings.push(timing);
        if (frameTimings.length > 300) frameTimings.shift();
        performance.clearMeasures('iTunes Classic Visualizer');
      }
    }
    requestAnimationFrame(render);
  } catch (error) { console.error(error); failVisualizer(); }
}

measure();
sizeCanvases(desiredSize);
new ResizeObserver(measure).observe(screen);
try {
  engine = await createVisualizer(canvas, { ...desiredSize, scale: backingScale });
  $('#loading').hidden = true;
  document.querySelectorAll('[data-command]').forEach(button => { button.disabled = false; });
  requestAnimationFrame(render);
} catch (error) {
  console.error(error);
  $('#loading').textContent = 'Visualizer could not start.';
}
window.addEventListener('pagehide', () => { stopAudio(); audioContext?.suspend(); });
