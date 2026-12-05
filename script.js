import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

gsap.registerPlugin(ScrollTrigger);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => innerWidth < 900;
// Layout modes: "portrait" = phone/tablet held upright (character in the top half, text below it).
// Otherwise (laptop, tablet or phone on its side) she stands beside the text.
const isPortrait = () => matchMedia('(max-width: 899px) and (orientation: portrait)').matches;
const charScale = () => (isPortrait() ? 0.7 : isMobile() ? 0.85 : 1);
let pixelRatio = Math.min(devicePixelRatio, innerWidth < 900 ? 1.25 : 1.5);   // sharper than 1.5 costs a lot of speed and is hard to notice
const MODEL_URLS = ['assets/models/lavanya.vrm', '../assets/models/lavanya.vrm'];   // tries each path in order

// The voice button stays disabled ("Loading…") until the character is ready, so the intro never starts while the page is busy
function enableVoiceButton() {
  const b = document.getElementById('playBtn');
  if (b && b.disabled) { b.disabled = false; b.textContent = '▶ Hear my intro'; }
}
function toast(text) {
  let el = document.getElementById('toast');
  if (!text) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = text;
}

/* =========================================================
   1. THREE.JS SETUP
   ========================================================= */
const canvas = document.getElementById('scene');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !isMobile() }); }
catch (err) { canvas.style.display = 'none'; console.warn('WebGL not available:', err); }
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
camera.position.set(0, 0.2, 11);
scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2470, 0.95));
const key = new THREE.DirectionalLight(0xfff1e0, 1.5); key.position.set(3, 5, 5); scene.add(key);
const rim = new THREE.PointLight(0xf2c98a, 50, 25);    rim.position.set(-4, 2, -3); scene.add(rim);

/* =========================================================
   2. CHARACTER (VRM): she always stays on the RIGHT side
   ========================================================= */
const girl = new THREE.Group(); scene.add(girl);
const shadow = new THREE.Mesh(new THREE.CircleGeometry(1.3, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
shadow.rotation.x = -Math.PI / 2; scene.add(shadow);

let vrm = null;
const bones = {};
const fingers = [];
const arm = {};                                       // measured arm bones: arm.left / arm.right
const lookTarget = new THREE.Object3D(); scene.add(lookTarget);
const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));

function onModelLoaded(gltf) {
  vrm = gltf.userData.vrm;
  try { VRMUtils.removeUnnecessaryVertices(gltf.scene); } catch (e) { console.warn(e); }
  try { VRMUtils.combineSkeletons?.(gltf.scene); } catch (e) { console.warn(e); }
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => { o.frustumCulled = false; });
  const size = new THREE.Box3().setFromObject(vrm.scene).getSize(new THREE.Vector3());
  vrm.scene.scale.setScalar(4.4 / size.y);
  vrm.scene.position.y = -2.5 - new THREE.Box3().setFromObject(vrm.scene).min.y;
  girl.add(vrm.scene);

  ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftUpperLeg', 'rightUpperLeg']
    .forEach((n) => { bones[n] = vrm.humanoid.getNormalizedBoneNode(n); });
  // Measure each arm's rest direction, so poses work whatever the model's axes are
  ['left', 'right'].forEach((sd) => {
    const upper = vrm.humanoid.getNormalizedBoneNode(sd + 'UpperArm');
    const lower = vrm.humanoid.getNormalizedBoneNode(sd + 'LowerArm');
    const hand  = vrm.humanoid.getNormalizedBoneNode(sd + 'Hand');
    if (upper && lower && hand) {
      const d0u = lower.position.clone().normalize(), d0f = hand.position.clone().normalize();
      arm[sd] = { upper, lower, d0u, d0f, side: Math.sign(d0u.x) || 1 };   // side: which way is "outward" for this arm
    }
  });
  ['left', 'right'].forEach((side) => ['Index', 'Middle', 'Ring', 'Little'].forEach((f) =>
    [['Proximal', 1], ['Intermediate', 1.25], ['Distal', 0.8]].forEach(([seg, k]) => {
      const node = vrm.humanoid.getNormalizedBoneNode(side + f + seg);
      if (node) fingers.push({ node, side, finger: f, k });
    })));
  if (vrm.lookAt) vrm.lookAt.target = lookTarget;
  toast('');
  enableVoiceButton();
  if (isMobile()) lightMode();
  gsap.to(pose, { rise: 0, duration: reduceMotion ? 0 : 2.2, ease: 'power3.out', delay: 0.3 });   // rises from below
}
function loadModel(i = 0) {
  toast('Loading 3D character…');
  loader.load(MODEL_URLS[i], onModelLoaded, (e) => { if (e.lengthComputable) toast('Loading 3D character… ' + Math.round((e.loaded / e.total) * 100) + '%'); }, (err) => {
    if (i + 1 < MODEL_URLS.length) return loadModel(i + 1);
    console.error('Could not load the model', err);
    toast('Character error: ' + (err?.message || 'file not found'));
    enableVoiceButton();
  });
}
loadModel();

/* =========================================================
   3. ARM POSES
   l... = her left arm (screen right), r... = her right arm (screen left, nearest the text).
   z = up/down (-1.2 down, 0 sideways)   w = swing forward   b = elbow bend   f = forearm raised (wave)
   wave = 1 waves.  open = open hand (1) or relaxed (0).  pr = right index finger points.
   ========================================================= */
// ARM SHAPES. Each shape gives two directions as [outward, up, forward]:
//   u = where the upper arm points (shoulder to elbow), f = where the forearm points (elbow to hand)
const D = {
  down:    { u: [0.12, -1, 0.05],    f: [0.1, -1, 0.3] },       // relaxed, hanging by her side
  ready:   { u: [0.45, -0.75, 0.45], f: [0.15, 0.05, 1] },      // presenting stance: forearm forward
  wave:    { u: [0.8, 0.3, 0.4],     f: [0.2, 1, 0.25] },       // elbow out, forearm up
  open:    { u: [0.55, -0.4, 0.55],  f: [0.8, 0.15, 0.55] },    // open hand toward the content
  point:   { u: [0.75, 0.05, 0.6],   f: [0.8, 0.1, 0.55] },     // arm nearly straight, toward the content
  explain: { u: [0.5, -0.55, 0.5],   f: [0.55, 0.3, 0.7] },
  present: { u: [0.4, -0.6, 0.6],    f: [0.25, 0.15, 1] },      // hand forward, palm up
  welcome: { u: [0.7, -0.3, 0.4],    f: [0.7, 0.3, 0.55] },     // arms open wide
};
// near = the arm on the text's side, far = the other arm
const GESTURES = {
  rest:    { near: 'ready',   far: 'ready' },
  wave:    { near: 'down',    far: 'wave', wave: 1 },            // she waves with the arm away from the text
  open:    { near: 'open',    far: 'down' },
  point:   { near: 'point',   far: 'down', pt: 1 },
  explain: { near: 'explain', far: 'down' },
  both:    { near: 'present', far: 'present' },
  welcome: { near: 'welcome', far: 'welcome' },
  present: { near: 'present', far: 'present' },
};
const sideOf = (sd) => arm[sd]?.side ?? (sd === 'left' ? 1 : -1);
// Turns a gesture name into numbers for both arms. sx = which side she stands on (+1 right, -1 left)
function gesture(name, sx) {
  const g = GESTURES[name];
  const nearIsLeft = -sx * sideOf('left') > 0;                 // text is on the opposite side from where she stands
  const out = {};
  ['left', 'right'].forEach((sd) => {
    const p = sd[0], isNear = (sd === 'left') === nearIsLeft;
    const shape = D[isNear ? g.near : g.far];
    shape.u.forEach((v, i) => { out[p + 'u' + i] = v; });
    shape.f.forEach((v, i) => { out[p + 'f' + i] = v; });
    out[p + 'o'] = shape === D.down ? 0.2 : 1;                 // hand open (1) or relaxed (0.2)
    out[p + 'p'] = g.pt && isNear ? 1 : 0;                     // index finger points
    out[p + 'v'] = g.wave && !isNear ? 1 : 0;                  // this arm waves
  });
  return out;
}
const pose = { sx: 1, scale: 1, rise: -6, ...gesture('wave', 1) };

// ZIGZAG: she switches sides every section, always opposite the text
const scenes = {
  home:      { sx:  1, g: 'wave' },
  about:     { sx: -1, g: 'open' },
  skills:    { sx:  1, g: 'point' },
  projects:  { sx: -1, g: 'both' },
  education: { sx:  1, g: 'explain' },
  contact:   { sx: -1, g: 'welcome' },
};
const backgrounds = {
  home: ['#0a0f2c', '#2b1d72'], about: ['#0c1a3d', '#0f5d73'], skills: ['#160f45', '#4b2a8f'],
  projects: ['#0a1233', '#1d3b8f'], education: ['#140f40', '#6a2c7f'], contact: ['#0a0f2c', '#0f5d73'],
};

// Background colours: one fixed layer per section, cross-faded with opacity (much cheaper than animating colours)
const backdropEl = document.querySelector('.backdrop');
const bgLayers = Object.entries(backgrounds).map(([name, [c1, c2]]) => {
  const d = document.createElement('div');
  d.className = 'bg-layer'; d.dataset.scene = name;
  d.style.background = `linear-gradient(135deg, ${c1}, ${c2})`;
  d.style.opacity = name === 'home' ? 1 : 0;
  backdropEl.prepend(d);
  return d;
});

let currentScene = 'home';
function goScene(name, calm = false) {
  const sc = scenes[name];
  const a = gesture(name === 'home' && calm ? 'rest' : sc.g, sc.sx);
  gsap.to(pose, { scale: charScale(), ...a, duration: 1.4, ease: 'power3.inOut', overwrite: true });
  if (name === 'home' && !calm) gsap.delayedCall(4.5, () => { if (currentScene === 'home' && !voiceOn) gsap.to(pose, { ...gesture('rest', 1), duration: 1.4, ease: 'power2.inOut' }); });
}

/* =========================================================
   4. VOICE SCRIPTS. `el` = the text on the page that is highlighted while she reads it.
   `g` = the gesture she uses. Everything here comes from your own content.
   ========================================================= */
const introLines = [
  { text: "Hi, I'm Lavanya! I'm a final-year B.Tech student passionate about Artificial Intelligence, Data Science and Software Development.", g: 'wave', el: '.lead' },
  { text: 'I enjoy learning new technologies and creating practical projects.', g: 'present', el: '.lead' },
];
const narration = {
  about: [
    { text: 'My work so far spans three areas.', el: '#about p:nth-of-type(1)' },
    { text: 'Machine Learning: predicting customer churn with Python, Pandas and NumPy.', el: '#about .areas li:nth-child(1)' },
    { text: 'Web Applications: a timetable system built with Flask and MySQL.', el: '#about .areas li:nth-child(2)' },
    { text: 'And Interactive Web: an animation website built with HTML, CSS, JavaScript and Canvas.', el: '#about .areas li:nth-child(3)' },
    { text: 'The full details are in the Projects section.', el: '#about p:nth-of-type(2)' },
  ],
  skills: [
    { text: 'These are my technical skills.', el: '#skills h2' },
    { text: 'Python and SQL.',                  el: '#skills li:nth-child(1), #skills li:nth-child(2)' },
    { text: 'Machine Learning and Data Science.', el: '#skills li:nth-child(3), #skills li:nth-child(4)' },
    { text: 'HTML, CSS and JavaScript.',        el: '#skills li:nth-child(5), #skills li:nth-child(6), #skills li:nth-child(7)' },
    { text: 'Database Management.',             el: '#skills li:nth-child(8)' },
    { text: 'And Git and GitHub.',              el: '#skills li:nth-child(9)' },
  ],
  projects: [
    { text: 'Here are three of my projects.', el: '#projects h2', g: 'both' },
    { text: 'Customer Churn Prediction. A machine learning project that predicts whether customers are likely to leave a service.', el: '#projects .cards > .card:nth-child(1)', g: 'open' },
    { text: 'It uses Python, Pandas, NumPy and Machine Learning.', el: '#projects .cards > .card:nth-child(1)', g: 'open' },
    { text: 'Next, the Automatic Timetable System. A web-based timetable management system for managing faculty, classrooms, subjects and time slots.', el: '#projects .cards > .card:nth-child(2)', g: 'explain' },
    { text: 'It uses Python, Flask, MySQL, HTML, CSS and JavaScript.', el: '#projects .cards > .card:nth-child(2)', g: 'explain' },
    { text: 'And the Krishna Animation Website. An interactive animation website created using web technologies.', el: '#projects .cards > .card:nth-child(3)', g: 'point' },
    { text: 'It uses HTML, CSS, JavaScript and Canvas.', el: '#projects .cards > .card:nth-child(3)', g: 'point' },
  ],
  education: [
    { text: 'Here is my education.', el: '#education h2' },
    { text: 'My degree is a B Tech, and I am currently in the final year.', el: '#education .facts div:nth-child(1), #education .facts div:nth-child(2)', g: 'explain' },
  ],
  contact: [
    { text: "Let's connect.", el: '#contact h2' },
    { text: 'You can reach me by email, on LinkedIn, or on GitHub.', el: '#contact .links a' },
    { text: 'Or press any of these buttons and ask me something.', el: '.ask', g: 'present' },
  ],
};

const playBtn = document.getElementById('playBtn');
const muteBtn = document.getElementById('muteBtn');
speechSynthesis?.getVoices();                      // wakes up the voice list
// Subtitles are switched off: this silent stand-in keeps the rest of the code working
const caption = { textContent: '', classList: { add() {}, remove() {} } };
const talk = { on: false, vowel: 'aa', lastBoundary: 0, amp: 0 };
let voiceOn = false, introRunning = false, muted = false;
let queue = [], qi = 0, queueDone = null, runId = 0, narrateTimer = 0;
const narrated = new Set();

const clearHl = () => document.querySelectorAll('.hl').forEach((e) => e.classList.remove('hl'));
// Female voice only: picks the best friendly female English voice available on the device
function pickVoice() {
  const en = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
  const local = en.filter((v) => v.localService);                   // voices installed on the device start instantly
  const prefs = [/(aria|jenny|neerja|sonia|libby)/i, /google uk english female/i,
                 /samantha|karen|tessa|moira|serena|zira|heera|veena|susan|hazel|catherine/i, /female/i];
  for (const list of [local, en]) for (const re of prefs) { const v = list.find((x) => re.test(x.name)); if (v) return v; }
  return local[0] || en[0] || null;
}

// Reads a list of lines one by one: caption + highlight + gesture + voice
function run(lines, done) {
  speechSynthesis.cancel(); runId++;
  queue = lines; qi = 0; queueDone = done; talk.on = false;
  next(runId);
}
function next(id) {
  if (id !== runId) return;                                   // cancelled by a newer run
  clearHl();
  if (qi >= queue.length) {                                   // finished all lines
    talk.on = false;
    setTimeout(() => { if (id === runId) caption.classList.remove('show'); }, 1200);
    goScene(currentScene, true);
    const d = queueDone; queueDone = null; d?.();
    return;
  }
  const l = queue[qi];
  caption.textContent = l.text; caption.classList.add('show');
  if (l.g) gsap.to(pose, { ...gesture(l.g, scenes[currentScene].sx), duration: 0.8, overwrite: true });
  if (l.el) document.querySelectorAll(l.el).forEach((e) => e.classList.add('hl'));

  // Say "B Tech" instead of "B dot Tech", and read symbols as words
  const spoken = l.text.replace(/B\.Tech/g, 'B Tech').replace(/&/g, 'and').replace(/\|/g, ',');
  const u = new SpeechSynthesisUtterance(spoken);
  const voice = pickVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-US';
  u.rate = 1.0; u.pitch = 1.35;      // higher pitch = lighter, friendlier voice u.volume = muted ? 0 : 1;
  let started = false;
  u.onstart = () => { started = true; talk.on = true; };
  u.onboundary = (e) => {
    const word = spoken.slice(e.charIndex).match(/[a-z']+/i)?.[0].toLowerCase() || '';
    talk.vowel = { a: 'aa', e: 'ee', i: 'ih', o: 'oh', u: 'ou' }[word.match(/[aeiou]/)?.[0]] || 'aa';
    talk.lastBoundary = performance.now();
  };
  const advance = (e) => {
    if (id !== runId) return;
    if (e?.error && !['interrupted', 'canceled'].includes(e.error)) { toast('Voice problem: ' + e.error); setTimeout(() => toast(''), 4000); }
    started = true; talk.on = false; qi++;
    setTimeout(() => next(id), 300);
  };
  u.onend = advance; u.onerror = advance;
  window.__utterance = u;                          // keep a reference: some browsers go silent if it is garbage-collected
  setTimeout(() => {                               // a short pause after cancel() makes Chrome and Edge speak reliably
    if (id !== runId) return;
    speechSynthesis.resume();
    speechSynthesis.speak(u);
  }, 60);
  setTimeout(() => {                               // safety check: if no sound starts, tell the visitor instead of staying silent
    if (id !== runId || started) return;
    toast('The voice could not start. Unmute 🔊, raise the volume, or try Chrome or Edge.');
    setTimeout(() => toast(''), 6000);
    qi = queue.length; talk.on = false; next(id);
  }, 6000);
}
function stopSpeech() {
  clearTimeout(narrateTimer); speechSynthesis.cancel(); runId++; talk.on = false;
  clearHl(); caption.classList.remove('show');
}

function startVoice() {
  if (!('speechSynthesis' in window)) { toast('Voice is not supported in this browser.'); setTimeout(() => toast(''), 3000); return; }
  voiceOn = true; introRunning = true; narrated.clear(); narrated.add('home');
  playBtn.textContent = '■ Stop';
  document.getElementById('home').scrollIntoView({ behavior: 'smooth' });
  run(introLines, () => {
    introRunning = false;
    if (currentScene !== 'home') narrateTimer = setTimeout(() => narrate(currentScene), 400);
    else {                                                     // small hint after the intro
      const rid = runId;
      setTimeout(() => { if (runId !== rid) return; caption.textContent = 'Scroll down and I will explain each section.'; caption.classList.add('show'); }, 1400);
      setTimeout(() => { if (runId === rid) caption.classList.remove('show'); }, 5500);
    }
  });
}
function stopVoice() {
  voiceOn = false; introRunning = false; stopSpeech();
  playBtn.textContent = '⟲ Replay';
  goScene(currentScene, true);
}
function narrate(name) {
  if (!voiceOn || !narration[name] || narrated.has(name)) return;
  narrated.add(name);
  run(narration[name]);
}
playBtn.addEventListener('click', () => (voiceOn ? stopVoice() : startVoice()));
muteBtn.addEventListener('click', () => {
  muted = !muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-pressed', String(muted));
  muteBtn.setAttribute('aria-label', muted ? 'Unmute voice' : 'Mute voice');
  if (voiceOn && queue.length && qi < queue.length) { speechSynthesis.cancel(); runId++; talk.on = false; next(runId); }   // restart this line
});
// INTERACTIVE ENDING: the "ask me" buttons make her answer (using only your own details)
const answers = {
  interests: [{ text: "I'm interested in Artificial Intelligence, Machine Learning, Data Science and Software Development.", g: 'open' }],
  skills:    [{ text: 'My skills are Python, SQL, Machine Learning, Data Science, HTML, CSS, JavaScript, Database Management, and Git and GitHub.', g: 'present' }],
  projects:  [{ text: "I've built a Customer Churn Prediction project, an Automatic Timetable System, and a Krishna Animation Website.", g: 'both' }],
  education: [{ text: "I'm a final-year B.Tech student.", g: 'explain' }],
  bye:       [{ text: "Thank you for visiting my portfolio. Let's connect!", g: 'wave' }],
};
document.querySelectorAll('[data-ask]').forEach((btn) => btn.addEventListener('click', () => {
  introRunning = false; clearTimeout(narrateTimer);
  run(answers[btn.dataset.ask]);
}));
addEventListener('pagehide', () => speechSynthesis?.cancel());

/* =========================================================
   5. SCROLL: change pose + background, and start that section's narration
   ========================================================= */
document.querySelectorAll('[data-scene]').forEach((section) => {
  const name = section.dataset.scene;
  const enter = () => {
    currentScene = name;
    gsap.to(bgLayers, { opacity: (i, el) => (el.dataset.scene === name ? 1 : 0), duration: 1.2, ease: 'power2.inOut', overwrite: true });
    if (introRunning) return;                                   // never interrupt the intro
    goScene(name);
    clearTimeout(narrateTimer);
    if (voiceOn) {
      if (narration[name] && !narrated.has(name)) narrateTimer = setTimeout(() => narrate(name), 700);   // short pause, then explain
      else stopSpeech();                                         // already explained (or nothing to say): stay quiet
    }
  };
  ScrollTrigger.create({ trigger: section, start: 'top 55%', end: 'bottom 55%', onEnter: enter, onEnterBack: enter });
});

/* =========================================================
   6. PAGE ANIMATIONS (rise from the bottom) + MOUSE
   ========================================================= */
if (!reduceMotion) {
  gsap.from('h1 .line > span', { yPercent: 120, duration: 1.2, stagger: 0.15, ease: 'power4.out', delay: 0.2 });
  gsap.from('#home .sub, #home .lead, #home .actions', { y: 90, opacity: 0, duration: 1.1, stagger: 0.14, delay: 0.7, ease: 'power3.out' });
  gsap.from('.nav, .voice', { y: 60, opacity: 0, duration: 1, delay: 1, ease: 'power3.out' });
  gsap.utils.toArray('.reveal').forEach((el) => {
    gsap.from(el, { y: 80, opacity: 0, duration: 1, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%' } });
  });
}
const floaters = [...document.querySelectorAll('[data-depth]')].map((el) => ({
  d: Number(el.dataset.depth),
  qx: gsap.quickTo(el, 'x', { duration: 0.8, ease: 'power2.out' }),
  qy: gsap.quickTo(el, 'y', { duration: 0.8, ease: 'power2.out' }),
}));
const mouse = { x: 0, y: 0 };
addEventListener('pointermove', (e) => {
  mouse.x = (e.clientX / innerWidth) * 2 - 1;
  mouse.y = (e.clientY / innerHeight) * 2 - 1;
  floaters.forEach(({ d, qx, qy }) => { qx(mouse.x * d); qy(mouse.y * d * 0.6); });
});

/* =========================================================
   BUTTONS: smooth glide to the section, and a ripple when tapped
   ========================================================= */
let glide = null;
document.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', (e) => {
  const id = a.getAttribute('href');
  const target = id.length > 1 ? document.querySelector(id) : null;
  if (!target) return;
  e.preventDefault();
  const o = { y: scrollY };
  glide?.kill();
  glide = gsap.to(o, { y: target.offsetTop, duration: reduceMotion ? 0 : 1.4, ease: 'power3.inOut', onUpdate: () => scrollTo(0, o.y) });
  history.replaceState(null, '', id);
}));
['wheel', 'touchstart'].forEach((ev) => addEventListener(ev, () => glide?.kill(), { passive: true }));   // the visitor can take over any time

document.addEventListener('pointerdown', (e) => {
  const btn = e.target.closest('.float-btn, .vbtn, .ask-btn');
  if (!btn || reduceMotion) return;
  const r = btn.getBoundingClientRect();
  const ripple = document.createElement('span');
  ripple.className = 'ripple';
  ripple.style.cssText = `left:${e.clientX - r.left - 20}px;top:${e.clientY - r.top - 20}px`;
  btn.append(ripple);
  setTimeout(() => ripple.remove(), 700);
});

/* =========================================================
   7. RESIZE + ANIMATION LOOP
   ========================================================= */
function resize() {
  if (!renderer) return;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', () => { resize(); measure(); goScene(currentScene, true); ScrollTrigger.refresh(); });
resize();
goScene('home');

// FOLLOW THE SCROLL: remember where each section is, so she can glide between sides as you scroll
let secs = [];
function measure() {
  secs = [...document.querySelectorAll('[data-scene]')].map((el) => ({ mid: el.offsetTop + el.offsetHeight / 2, sx: scenes[el.dataset.scene].sx }));
}
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
function scrollSx() {                                          // which side she should be on right now (-1 left ... +1 right)
  if (!secs.length) return 1;
  const y = scrollY + innerHeight * 0.5;
  if (y <= secs[0].mid) return secs[0].sx;
  for (let i = 0; i < secs.length - 1; i++) {
    if (y < secs[i + 1].mid) {
      const t = (y - secs[i].mid) / (secs[i + 1].mid - secs[i].mid);
      return secs[i].sx + (secs[i + 1].sx - secs[i].sx) * smooth((t - 0.25) / 0.5);   // crosses in the gap between sections
    }
  }
  return secs[secs.length - 1].sx;
}
measure();
addEventListener('load', measure);

let dtScale = 1;                                   // 1 at 60 fps; bigger on slow computers, so motion keeps the same speed
const ease = (cur, target, speed) => cur + (target - cur) * (1 - Math.pow(1 - speed, dtScale));
const tmpU = new THREE.Vector3(), tmpF = new THREE.Vector3(), qU = new THREE.Quaternion(), qF = new THREE.Quaternion(), qInv = new THREE.Quaternion();
const visemes = ['aa', 'ih', 'ou', 'ee', 'oh'];
const mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
const clock = new THREE.Clock();
let blinkTimer = 2, blinkPhase = -1, happy = 0.3, hand = 0.2, walk = 0, fpsFrames = 0, fpsTime = 0;

// Lighter picture for slow computers: hides the outline layer VRoid adds around the character
let light = false;
function lightMode() {
  if (light || !vrm) return;
  light = true;
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    [].concat(o.material).forEach((m) => { if (m?.isOutline) m.visible = false; });
  });
}

function animate() {
  requestAnimationFrame(animate);
  if (!renderer || document.hidden) return;
  const delta = Math.min(clock.getDelta(), 0.1);
  const time = clock.elapsedTime;
  dtScale = delta * 60;
  fpsFrames++; fpsTime += delta;                                   // every 2 seconds: if the computer is slow, lower the picture quality a little
  if (fpsTime >= 2) {
    const fps = fpsFrames / fpsTime; fpsFrames = 0; fpsTime = 0;
    if (fps < 40 && pixelRatio > 0.75) { pixelRatio = Math.max(0.75, pixelRatio - 0.25); resize(); lightMode(); }
  }
  const t = reduceMotion ? 0 : time;

  // She glides to the other side as the page scrolls, and walks while she moves
  const before = pose.sx;
  pose.sx = ease(pose.sx, scrollSx(), 0.12);
  walk = isPortrait() ? 0 : ease(walk, Math.min(1, (Math.abs(pose.sx - before) / Math.max(delta, 0.001)) * 1.5), 0.15);
  const portrait = isPortrait();
  const px = portrait ? 0 : pose.sx * 2.8;
  const baseY = portrait ? 0.1 + 2.5 * pose.scale : -0.2;          // on an upright phone she stands in the top half
  const dir = -pose.sx;                                               // direction of the text from her (-1 = screen left)
  const turn = portrait ? 0.3 : 0.6;                               // body turns toward the text
  const goingRight = pose.sx > before ? 1 : -1;
  girl.position.set(px, baseY + pose.rise + Math.sin(t * 1.4) * 0.03 * (1 - walk) + Math.abs(Math.sin(time * 8)) * 0.07 * walk, 0);
  girl.scale.setScalar(pose.scale);
  girl.rotation.y = ease(girl.rotation.y, (dir * turn + mouse.x * 0.15) * (1 - walk) + goingRight * 0.9 * walk, 0.08);
  shadow.position.set(px, baseY - 2.7 * pose.scale + Math.min(pose.rise, 0) * 0.2, 0);
  shadow.scale.setScalar(pose.scale);

  if (vrm) {
    talk.amp = ease(talk.amp, talk.on ? 1 : 0, 0.08);
    if (!reduceMotion) {                                            // idle breathing + sway
      bones.spine.rotation.x = Math.sin(t * 1.3) * 0.012;
      bones.chest.rotation.x = Math.sin(t * 1.3 + 0.4) * 0.018;
      bones.hips.rotation.z  = Math.sin(t * 0.8) * 0.012;
    }
    // LEGS: a gentle walking swing while she glides across
    if (bones.leftUpperLeg && bones.rightUpperLeg) {
      bones.leftUpperLeg.rotation.x  =  Math.sin(time * 8) * 0.35 * walk;
      bones.rightUpperLeg.rotation.x = -Math.sin(time * 8) * 0.35 * walk;
    }
    // While she explains, her head and eyes turn toward the information; otherwise they follow the mouse
    const look = talk.amp;
    bones.head.rotation.y = ease(bones.head.rotation.y, dir * (0.15 + 0.3 * look) + mouse.x * 0.25 * (1 - look), 0.08);
    bones.head.rotation.x = ease(bones.head.rotation.x, mouse.y * 0.2 * (1 - look) + Math.sin(time * 3) * 0.04 * look + (portrait ? 0.18 * look : 0), 0.08);   // on phones she looks down at the text
    bones.neck.rotation.y = ease(bones.neck.rotation.y, dir * 0.12 * look + mouse.x * 0.15 * (1 - look), 0.08);
    lookTarget.position.set(mouse.x * 4 * (1 - look) + dir * 5 * look, 1.6 - mouse.y * 2 * (1 - look), 8);

    // ARMS: each bone is AIMED along a direction, so the pose is right whatever the model's axes are
    ['left', 'right'].forEach((sd) => {
      const a = arm[sd]; if (!a) return;
      const p = sd[0], act = pose[p + 'o'];
      const beat = Math.sin(time * 2.4) * 0.1 * talk.amp * act;      // small hand movement while she speaks
      const wv = Math.sin(time * 5.5) * 0.5 * pose[p + 'v'];         // waving: the forearm swings side to side
      tmpU.set(pose[p + 'u0'] * a.side, pose[p + 'u1'] + Math.sin(t * 1.3) * 0.015, pose[p + 'u2']).normalize();
      tmpF.set((pose[p + 'f0'] + wv) * a.side, pose[p + 'f1'] + beat, pose[p + 'f2']).normalize();
      a.upper.quaternion.slerp(qU.setFromUnitVectors(a.d0u, tmpU), 1 - Math.pow(0.75, dtScale));
      tmpF.applyQuaternion(qInv.copy(a.upper.quaternion).invert());   // forearm direction relative to the upper arm
      a.lower.quaternion.slerp(qF.setFromUnitVectors(a.d0f, tmpF), 1 - Math.pow(0.75, dtScale));
    });

    // BODY LANGUAGE: she leans slightly toward the information while she explains
    bones.spine.rotation.y = ease(bones.spine.rotation.y, dir * 0.12 * talk.amp, 0.05);
    bones.chest.rotation.y = ease(bones.chest.rotation.y, dir * 0.08 * talk.amp, 0.05);

    // FINGERS: relaxed curl, open hand while gesturing, index finger out when pointing
    fingers.forEach(({ node, side, finger, k }) => {
      const p = side[0];
      const curl = (finger === 'Index' && pose[p + 'p'] > 0.5) ? 0.04 : 0.08 + (1 - pose[p + 'o']) * 0.5;
      node.rotation.z = ease(node.rotation.z, -sideOf(side) * curl * k, 0.15);
    });

    const em = vrm.expressionManager;                               // face
    if (em) {
      happy = ease(happy, 0.3 + 0.25 * talk.amp, 0.05);
      em.setValue('happy', happy);
      blinkTimer -= delta;
      if (blinkTimer <= 0 && blinkPhase < 0) { blinkPhase = 0; blinkTimer = 2 + Math.random() * 3; }
      if (blinkPhase >= 0) {
        blinkPhase += delta / 0.16;
        em.setValue('blink', Math.sin(Math.min(blinkPhase, 1) * Math.PI));
        if (blinkPhase >= 1) blinkPhase = -1;
      }
      if (talk.on && performance.now() - talk.lastBoundary > 600) talk.vowel = visemes[Math.floor(time * 5) % 5];
      const open = 0.25 + 0.5 * Math.abs(Math.sin(time * 11));
      visemes.forEach((v) => {
        mouth[v] = ease(mouth[v], talk.on && v === talk.vowel ? open : 0, 0.35);
        em.setValue(v, mouth[v]);
      });
    }
    vrm.update(delta);
  }

  camera.position.x += (mouse.x * 0.4 - camera.position.x) * 0.04;
  camera.position.y += (0.2 - mouse.y * 0.25 - camera.position.y) * 0.04;
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
}
animate();
