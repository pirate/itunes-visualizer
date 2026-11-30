import createGForce from './wasm/gforce.js';

const $ = selector => document.querySelector(selector);
const canvas = $('#canvas');
const context = canvas.getContext('2d', { alpha: false });
const screen = $('#screen');
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'none';
let engine, audioContext, analyser, mediaSource, microphoneSource, microphoneStream;
let objectURL, frame, info = {}, frameCount = 0, fpsStart = performance.now();
let showFPS = false, showConfig = false, saveMode = false, toastTimer, sourceGeneration = 0;
let audioBins = new Float32Array(256);
let saved = {};
try { saved = JSON.parse(localStorage.getItem('gforce-presets') || '{}'); } catch {}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000);
}

function readInfo() {
  info = JSON.parse(engine.UTF8ToString(engine._gf_info()));
  $('#wave-name').textContent = info.waveShape.replaceAll('_', ' ');
  $('#flow-name').textContent = info.deltaField.replaceAll('_', ' ');
  $('#color-name').textContent = info.colorMap.replaceAll('_', ' ');
  $('#mode').textContent = info.frozen ? 'Resume changes' : 'Freeze config';
  $('#configuration').textContent = `WaveShape  ${info.waveShape}\nFlowField  ${info.deltaField}\nColorMap   ${info.colorMap}`.replaceAll('_', ' ');
}

function persist() {
  if (!engine) return;
  engine._gf_flush_prefs();
  try {
    // Preserve the engine's own preference format so saved presets retain its
    // original component names across browser sessions.
    localStorage.setItem('gforce-preferences', engine.FS.readFile('/home/web_user/.G-Force', { encoding: 'utf8' }));
    localStorage.setItem('gforce-presets', JSON.stringify(saved));
  } catch { toast('Browser storage is unavailable.'); }
}

function updatePresets() {
  for (const button of $('#presets').children) {
    const slot = button.dataset.slot;
    button.classList.toggle('saved', Boolean(saved[slot]));
    button.title = saved[slot] ? `Preset ${slot}: ${saved[slot].waveShape} / ${saved[slot].deltaField} / ${saved[slot].colorMap}` : `Preset ${slot}`;
  }
}

function preset(slot, save = false) {
  if (!engine) return;
  if (save) {
    engine._gf_preset(slot, 1);
    readInfo();
    saved[slot] = { waveShape: info.waveShape, deltaField: info.deltaField, colorMap: info.colorMap };
    persist(); updatePresets();
    toast(`Preset ${slot} saved`);
  } else if (engine._gf_preset(slot, 0)) {
    readInfo(); toast(`Preset ${slot}`);
  } else toast(`Save preset ${slot} with Shift + ${slot}`);
}

for (let slot = 0; slot < 10; slot++) {
  const button = document.createElement('button');
  button.textContent = slot;
  button.dataset.slot = slot;
  button.addEventListener('click', event => {
    preset(slot, saveMode || event.shiftKey);
    saveMode = false;
    $('#save-preset').setAttribute('aria-pressed', 'false');
  });
  $('#presets').append(button);
}
updatePresets();

const originalKeys = { 'wave-prev': ',', 'wave-next': '.', 'flow-prev': 'Z', 'flow-next': 'X', 'color-prev': 'Q', 'color-next': 'W' };
function command(name) {
  if (!engine) return;
  // iTunes used different host shortcuts from the earlier G-Force plug-in.
  // Translate host keys to the original command handlers, keeping all effect
  // selection, transitions, and saved configurations inside the C++ engine.
  if (originalKeys[name]) engine._gf_key(originalKeys[name].charCodeAt(0));
  else if (name === 'mode') engine._gf_key((info.frozen ? 'G' : 'F').charCodeAt(0));
  else if (name === 'random') {
    for (const [kind, count] of [[0, info.waveShapes], [1, info.deltaFields], [2, info.colorMaps]]) {
      engine._gf_select(kind, Math.floor(Math.random() * count));
    }
  } else if (name === 'fps') {
    showFPS = !showFPS;
    $('#fps').hidden = !showFPS;
    $('#fps-button').setAttribute('aria-pressed', String(showFPS));
  } else if (name === 'config') {
    showConfig = !showConfig;
    $('#configuration').hidden = !showConfig;
  } else if (name === 'particles') engine._gf_key(80);
  readInfo();
}
document.querySelectorAll('[data-command]').forEach(button => button.addEventListener('click', () => command(button.dataset.command)));
$('#mode').onclick = () => command('mode');
$('#random').onclick = () => command('random');
$('#fps-button').onclick = () => command('fps');
$('#save-preset').onclick = () => {
  saveMode = !saveMode;
  $('#save-preset').setAttribute('aria-pressed', String(saveMode));
  if (saveMode) toast('Choose a preset number to save');
};
function help() { if ($('#help').open) $('#help').close(); else $('#help').showModal(); }
$('#help-button').onclick = help;
$('#fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await screen.requestFullscreen();
  } catch { toast('Full screen is unavailable.'); }
};
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if ($('#help').open && !['h', '?', 'Escape'].includes(event.key)) return;
  const digit = /^Digit([0-9])$/.exec(event.code);
  if (digit) { event.preventDefault(); preset(Number(digit[1]), event.shiftKey); return; }
  const commands = { q:'wave-prev', w:'wave-next', a:'flow-prev', s:'flow-next', z:'color-prev', x:'color-next', m:'mode', r:'random', f:'fps', c:'config', p:'particles' };
  const key = event.key.toLowerCase();
  if (commands[key]) { event.preventDefault(); command(commands[key]); }
  else if (key === 'h' || key === '?') { event.preventDefault(); help(); }
});

async function setupAudio() {
  audioContext ??= new AudioContext();
  await audioContext.resume();
  if (!analyser) {
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.55;
  }
}

function stopAudio() {
  sourceGeneration++;
  audio.pause(); audio.removeAttribute('src'); audio.load();
  mediaSource?.disconnect();
  microphoneSource?.disconnect(); microphoneSource = undefined;
  microphoneStream?.getTracks().forEach(track => track.stop()); microphoneStream = undefined;
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
  $('#stop').hidden = true;
  $('#radio').textContent = 'Play radio';
  $('#microphone').setAttribute('aria-pressed', 'false');
  $('#track').textContent = 'G-Force 1.1.6';
}

async function playAudio(url, label) {
  stopAudio();
  const generation = sourceGeneration;
  try {
    await setupAudio();
    if (generation !== sourceGeneration) return;
    mediaSource ??= audioContext.createMediaElementSource(audio);
    mediaSource.connect(analyser);
    analyser.disconnect(); analyser.connect(audioContext.destination);
    audio.src = url;
    if (url.startsWith('blob:')) objectURL = url;
    await audio.play();
    if (generation !== sourceGeneration) return;
    $('#track').textContent = label;
    $('#stop').hidden = false;
    $('#radio').textContent = url.startsWith('https:') ? 'Radio playing' : 'Play radio';
  } catch (error) {
    if (generation === sourceGeneration) { stopAudio(); toast(`Audio could not play: ${error.message}`); }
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
  stopAudio();
  const generation = sourceGeneration;
  try {
    await setupAudio();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false } });
    if (generation !== sourceGeneration) { stream.getTracks().forEach(track => track.stop()); return; }
    microphoneStream = stream;
    // Microphone audio reaches the analyser only, preventing speaker feedback.
    analyser.disconnect();
    microphoneSource = audioContext.createMediaStreamSource(stream);
    microphoneSource.connect(analyser);
    stream.getAudioTracks()[0].addEventListener('ended', () => { if (generation === sourceGeneration) stopAudio(); });
    $('#microphone').setAttribute('aria-pressed', 'true');
    $('#track').textContent = 'Microphone';
    $('#stop').hidden = false;
  } catch (error) { if (generation === sourceGeneration) toast(`Microphone: ${error.message}`); }
};
audio.addEventListener('ended', stopAudio);
audio.addEventListener('error', () => { if (audio.getAttribute('src')) { stopAudio(); toast('Audio could not load.'); } });

function resize() {
  if (!engine) return;
  const width = Math.max(320, Math.min(960, Math.round(screen.clientWidth / 4) * 4));
  const height = Math.min(4096, Math.max(180, Math.round(width * screen.clientHeight / screen.clientWidth)));
  if (canvas.width === width && canvas.height === height && frame) return;
  canvas.width = width; canvas.height = height;
  engine._gf_resize(width, height);
  frame = context.createImageData(width, height);
}

let lastFrame = 0;
function render(time) {
  requestAnimationFrame(render);
  if (!engine || document.hidden || time - lastFrame < 1000 / 60 - 1) return;
  lastFrame = time;
  // WASM memory may grow during effect loading, so refresh typed views each
  // frame instead of retaining buffers that Emscripten can detach.
  const pcm = engine.HEAPF32.subarray(engine._gf_pcm() / 4, engine._gf_pcm() / 4 + 512);
  const fft = engine.HEAPF32.subarray(engine._gf_fft() / 4, engine._gf_fft() / 4 + 256);
  if (analyser && (!audio.paused || microphoneStream)) {
    analyser.getFloatTimeDomainData(pcm);
    analyser.getFloatFrequencyData(audioBins);
    for (let i = 0; i < fft.length; i++) fft[i] = Math.pow(10, audioBins[i] / 20);
  } else { pcm.fill(0); fft.fill(0); }
  const pointer = engine._gf_render();
  frame.data.set(engine.HEAPU8.subarray(pointer, pointer + frame.data.length));
  context.putImageData(frame, 0, 0);
  frameCount++;
  if (time - fpsStart > 500) {
    $('#fps').textContent = `${(frameCount * 1000 / (time - fpsStart)).toFixed(1)} fps · ${canvas.width} × ${canvas.height}`;
    frameCount = 0; fpsStart = time; readInfo();
  }
}

try {
  engine = await createGForce({ locateFile: path => new URL(`./wasm/${path}`, import.meta.url).href });
  try {
    const preferences = localStorage.getItem('gforce-preferences');
    if (preferences) engine.FS.writeFile('/home/web_user/.G-Force', preferences);
  } catch {}
  engine._gf_init(canvas.width, canvas.height, crypto.getRandomValues(new Uint32Array(1))[0]);
  resize(); readInfo();
  new ResizeObserver(resize).observe(screen);
  $('#loading').hidden = true;
  requestAnimationFrame(render);
} catch (error) { $('#loading').textContent = `G-Force could not load: ${error.message}`; }
window.addEventListener('pagehide', persist);
