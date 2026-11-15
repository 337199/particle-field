const $ = id => document.getElementById(id);
const statusEl = $('status'), loadingEl = $('loading'), loadingMsg = $('loadingMsg');
const webcamVideo = $('webcam'), camPreview = $('camPreview');
const cameraButton = $('cameraButton'), inputHelp = $('inputHelp'), stage = $('stage');

function showStartupError(message) {
  loadingEl.querySelector('.spinner').hidden = true;
  loadingMsg.textContent = message;
}

const THREE = await import('./vendor/three/three.module.js').catch(error => {
  showStartupError('粒子组件无法加载，请检查网络后刷新网页。');
  throw error;
});

// ==================== THREE scene ====================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x100b1b);

const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 80);
camera.position.z = 8.5;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
} catch (error) {
  showStartupError('浏览器无法启动 WebGL，请检查图形加速设置或换一个浏览器。');
  throw error;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
stage.appendChild(renderer.domElement);

// ==================== Particles ====================
const PARTICLE_COUNT = 1600;
const positions = new Float32Array(PARTICLE_COUNT * 3);
const colors = new Float32Array(PARTICLE_COUNT * 3);
const velocities = new Float32Array(PARTICLE_COUNT * 3);
const restPositions = new Float32Array(PARTICLE_COUNT * 3);

const PALETTE = [
  [1.0, 0.44, 0.85],
  [0.6, 0.2, 1.0],
  [0.2, 0.4, 1.0],
  [0.0, 0.8, 0.9],
  [1.0, 0.6, 0.3],
  [0.3, 1.0, 0.6],
];

function initPositions() {
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = 1.5 + Math.random() * 2.5;
    const px = r * Math.sin(phi) * Math.cos(theta);
    const py = r * Math.sin(phi) * Math.sin(theta);
    const pz = r * Math.cos(phi);
    positions[i * 3] = px;
    positions[i * 3 + 1] = py;
    positions[i * 3 + 2] = pz;
    restPositions[i * 3] = px;
    restPositions[i * 3 + 1] = py;
    restPositions[i * 3 + 2] = pz;
    velocities[i * 3] = 0;
    velocities[i * 3 + 1] = 0;
    velocities[i * 3 + 2] = 0;

    const [r2, g, b] = PALETTE[Math.random() * PALETTE.length | 0];
    colors[i * 3] = r2;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
}
initPositions();

const texCanvas = document.createElement('canvas');
texCanvas.width = 64; texCanvas.height = 64;
const ctx = texCanvas.getContext('2d');
const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
gradient.addColorStop(0, 'rgba(255,255,255,1)');
gradient.addColorStop(0.22, 'rgba(255,255,255,0.9)');
gradient.addColorStop(0.4, 'rgba(255,255,255,0.4)');
gradient.addColorStop(0.7, 'rgba(255,255,255,0.05)');
gradient.addColorStop(1, 'rgba(255,255,255,0)');
ctx.fillStyle = gradient;
ctx.fillRect(0, 0, 64, 64);
const spriteTex = new THREE.CanvasTexture(texCanvas);

const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

const mat = new THREE.PointsMaterial({
  size: 0.145,
  map: spriteTex,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  vertexColors: true,
  transparent: true,
  opacity: 0.85,
});

const particles = new THREE.Points(geo, mat);
scene.add(particles);

// ==================== Virtual hand ====================
const handGroup = new THREE.Group(); scene.add(handGroup);

const handDot = new THREE.Mesh(
  new THREE.SphereGeometry(0.08, 16, 16),
  new THREE.MeshBasicMaterial({ color: 0xffffff })
);
handGroup.add(handDot);

const handRing = new THREE.Mesh(
  new THREE.RingGeometry(0.12, 0.14, 48),
  new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false })
);
handGroup.add(handRing);

const handTrail = [];
const MAX_TRAIL = 20;
for (let i = 0; i < MAX_TRAIL; i++) {
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.025, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })
  );
  dot.visible = false;
  handTrail.push(dot);
  scene.add(dot);
}

// ==================== Gesture tracking ====================
let hx = 0, hy = 0.6, hz = -2;
let tx = 0, ty = 0.6, tz = -2;
let shapeIndex = 0;
const SHAPE_NAMES = ['自由流动', '螺旋', '立方体', '爱心', '星爆环', '双螺旋'];
let manualEffect = null;
let effectEndsAt = 0;

const SHAPE_HOLD_MS = 100;
const SHAPE_RELEASE_MS = 150;
let cameraSession = null;
let handsInitialization = Promise.resolve();
let pinch = false;
let fist = false;
let handSeen = false;
let lastHandAt = -Infinity;
let shapeHeldSince = null;
let shapeReleasedSince = null;
let shapeLatched = false;

function setStatus(message, tracking = false) {
  if (statusEl.textContent !== message) statusEl.textContent = message;
  statusEl.classList.toggle('s-track', tracking);
}

function nextShape() {
  selectShape((shapeIndex + 1) % SHAPE_NAMES.length);
}

function updateShapeGesture(active, now) {
  if (!active) {
    shapeHeldSince = null;
    shapeReleasedSince ??= now;
    if (now - shapeReleasedSince >= SHAPE_RELEASE_MS) shapeLatched = false;
    return;
  }
  shapeReleasedSince = null;
  shapeHeldSince ??= now;
  if (!shapeLatched && now - shapeHeldSince >= SHAPE_HOLD_MS) {
    shapeLatched = true;
    nextShape();
  }
}

function classifyHand(landmarks, heightOverWidth, wasPinching) {
  // MediaPipe measures x and z in units of image width, and y in units of height.
  const points = landmarks.map(({ x, y, z }) => new THREE.Vector3(x, y * heightOverWidth, z));
  const palmSize = (points[0].distanceTo(points[9]) + points[5].distanceTo(points[17])) / 2;
  if (!Number.isFinite(palmSize) || palmSize <= 0.001) return null;

  function fingerExtended(base) {
    const proximal = points[base + 1].clone().sub(points[base]);
    const distal = points[base + 3].clone().sub(points[base + 1]);
    const distalLength = points[base + 1].distanceTo(points[base + 2]) +
      points[base + 2].distanceTo(points[base + 3]);
    return proximal.clone().normalize().dot(distal.clone().normalize()) > 0.65 &&
      distal.length() > 0.8 * distalLength;
  }

  const [index, middle, ring, pinky] = [5, 9, 13, 17].map(fingerExtended);
  const closedFist = !index && !middle && !ring && !pinky &&
    [8, 12, 16, 20].every(tip => points[tip].distanceTo(points[tip - 3]) < palmSize * 0.95);
  const pinchDistance = points[4].distanceTo(points[8]) / palmSize;
  const pinching = !closedFist && pinchDistance < (wasPinching ? 0.45 : 0.32);
  return {
    pinching,
    closedFist,
    switchShape: (index && !middle && !ring && !pinky) || (pinching && middle && ring && pinky),
  };
}

function clearHand() {
  handSeen = false;
  pinch = false;
  fist = false;
  mat.opacity = 0.85;
}

function onHandResults(results, now) {
  const landmarks = results.multiHandLandmarks?.[0];
  const gesture = landmarks?.length === 21 &&
    classifyHand(landmarks, webcamVideo.videoHeight / webcamVideo.videoWidth, pinch);
  if (!gesture) {
    // A missed frame should not reset an otherwise continuous gesture.
    if (now - lastHandAt >= SHAPE_RELEASE_MS) {
      updateShapeGesture(false, now);
      clearHand();
      setStatus('把手放到取景框内');
    }
    return;
  }

  const palmX = (landmarks[0].x + landmarks[9].x) / 2;
  const palmY = (landmarks[0].y + landmarks[9].y) / 2;
  const palmZ = (landmarks[0].z + landmarks[9].z) / 2;
  tx = (1 - palmX) * 5 - 2.5;
  ty = (1 - palmY) * 4.5 - 0.5;
  tz = palmZ * 3 - 2;
  if (!handSeen) {
    hx = tx;
    hy = ty;
    hz = tz;
  }
  lastHandAt = now;
  handSeen = true;
  pinch = gesture.pinching;
  fist = gesture.closedFist;
  updateShapeGesture(gesture.switchShape, now);
  setStatus(pinch ? '捏合 · 汇聚' : fist ? '握拳 · 爆散' : gesture.switchShape ? '切换形态' : '手势追踪中', true);
  mat.opacity = 0.6 + (1 - palmY) * 0.3;
}

async function withTimeout(promise, message, limit = 25000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), limit);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function stopCamera(message = '鼠标 / 触控模式') {
  const session = cameraSession;
  cameraSession = null;
  session?.loading.abort();
  session?.stream?.getTracks().forEach(track => track.stop());
  if (session) {
    // Let any outstanding inference finish before closing the MediaPipe instance.
    Promise.resolve(session.pending).catch(() => {}).then(() => session.hands?.close())
      .catch(console.warn).finally(() => session.assets?.release());
  }
  webcamVideo.srcObject = null;
  camPreview.hidden = true;
  cameraButton.textContent = '开启摄像头';
  inputHelp.textContent = '鼠标移动或触屏拖动 · 按住汇聚';
  clearHand();
  lastHandAt = -Infinity;
  shapeHeldSince = null;
  shapeReleasedSince = null;
  shapeLatched = false;
  setStatus(message);
}

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus('请用支持摄像头的浏览器打开 HTTPS 网页');
    return;
  }

  const session = { ready: false, lastVideoTime: -1, lastFrameAt: -Infinity, loading: new AbortController() };
  cameraSession = session;
  cameraButton.textContent = '取消启动';
  setStatus('请允许摄像头权限');
  let phase = 'camera';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 } },
    });
    if (cameraSession !== session) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    session.stream = stream;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (cameraSession === session) stopCamera('摄像头已断开 · 可重试');
    });
    webcamVideo.srcObject = stream;
    await withTimeout(webcamVideo.play(), '摄像头启动超时 · 可重试');
    if (cameraSession !== session) return;
    camPreview.hidden = false;
    phase = 'download';
    setStatus('正在下载手势模型…');
    inputHelp.textContent = '首次加载需要下载模型 · 也可以先用触屏';
    const { prepareHands } = await import('./gesture-loader.js?v=mobile-1');
    const assets = await prepareHands(session.loading.signal, (percent, usingBackup) => {
      if (cameraSession !== session) return;
      setStatus(usingBackup ? `备用线路加载中 · ${percent}%` : `正在下载手势模型 · ${percent}%`);
    });
    if (cameraSession !== session) {
      assets.release();
      return;
    }
    session.assets = assets;
    phase = 'engine';
    setStatus('正在启动手势识别…');
    // MediaPipe sets global runtime factories while it initializes.
    session.pending = handsInitialization.then(async () => {
      if (cameraSession !== session) return;
      session.hands = new window.Hands({ locateFile: assets.locateFile });
      session.hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 0,
        minDetectionConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
      session.hands.onResults(results => {
        if (cameraSession === session) onHandResults(results, performance.now());
      });
      await withTimeout(session.hands.initialize(), '手势引擎启动超时', 40000);
    });
    handsInitialization = session.pending.catch(() => {});
    await session.pending;
    if (cameraSession !== session) return;
    session.pending = null;
    session.ready = true;
    clearHand();
    cameraButton.textContent = '关闭摄像头';
    inputHelp.textContent = '移动手掌 · 捏合汇聚 · 握拳爆散 · 伸食指换形';
    setStatus('把手放到取景框内');
  } catch (error) {
    if (cameraSession !== session) return;
    console.warn(error);
    if (phase === 'camera' && error.name === 'NotAllowedError') {
      stopCamera('摄像头权限未开启 · 可用鼠标或触屏');
    } else if (phase === 'camera' && error.name === 'NotFoundError') {
      stopCamera('未找到摄像头 · 可用鼠标或触屏');
    } else if (phase === 'camera') {
      stopCamera('摄像头无法启动 · 可重试');
    } else if (phase === 'download') {
      stopCamera('手势模型下载失败 · 可重试');
      inputHelp.textContent = '试试用 Safari 或 Chrome 打开，或继续触屏体验';
    } else {
      stopCamera('手势引擎无法启动 · 可重试');
      inputHelp.textContent = '试试用 Safari 或 Chrome 打开，或继续触屏体验';
    }
  }
}

function processFrame(now) {
  const session = cameraSession;
  if (!session?.ready || session.pending || webcamVideo.readyState < 2 ||
      now - session.lastFrameAt < 30 || webcamVideo.currentTime === session.lastVideoTime) return;

  session.lastFrameAt = now;
  session.lastVideoTime = webcamVideo.currentTime;
  session.pending = Promise.resolve().then(() => session.hands.send({ image: webcamVideo }));
  session.pending.catch(error => {
    if (cameraSession !== session) return;
    console.warn(error);
    stopCamera('手势识别中断 · 可重试');
  }).finally(() => {
    session.pending = null;
  });
}

cameraButton.addEventListener('click', () => {
  if (cameraSession) stopCamera();
  else startCamera();
});
addEventListener('pagehide', () => stopCamera());

// ==================== Shape generators ====================
function setRestShape(idx) {
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    let px, py, pz;
    const j = i / PARTICLE_COUNT;

    switch (idx) {
      case 0:
        {
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const r = 1.5 + Math.random() * 2.5;
          px = r * Math.sin(phi) * Math.cos(theta);
          py = r * Math.sin(phi) * Math.sin(theta);
          pz = r * Math.cos(phi);
        }
        break;

      case 1:
        {
          const t = j * Math.PI * 6;
          const r = 0.3 + j * 2.8;
          px = Math.cos(t) * r;
          py = (j - 0.5) * 5;
          pz = Math.sin(t) * r;
        }
        break;

      case 2:
        {
          const side = Math.floor(Math.random() * 6);
          const u = (Math.random() - 0.5) * 3.5;
          const v = (Math.random() - 0.5) * 3.5;
          switch (side) {
            case 0: px = 1.75; py = u; pz = v; break;
            case 1: px = -1.75; py = u; pz = v; break;
            case 2: px = u; py = 1.75; pz = v; break;
            case 3: px = u; py = -1.75; pz = v; break;
            case 4: px = u; py = v; pz = 1.75; break;
            default: px = u; py = v; pz = -1.75; break;
          }
        }
        break;

      case 3:
        {
          const t = j * Math.PI * 2;
          const scale = 1.95;
          px = 16 * Math.pow(Math.sin(t), 3) * 0.12 * scale;
          py = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.12 * scale + 0.6;
          pz = (Math.random() - 0.5) * 1.2;
        }
        break;

      case 4:
        {
          const ring = Math.floor(j * 5);
          const angle = j * Math.PI * 20 + ring * 0.5;
          const r = 0.8 + ring * 0.7;
          px = Math.cos(angle) * r;
          py = Math.sin(angle) * r * 0.6;
          pz = (Math.random() - 0.5) * 1.5;
        }
        break;

      case 5:
        {
          const strand = i % 2;
          const t = j * Math.PI * 5;
          const r = 1.2;
          const offset = strand * Math.PI;
          px = Math.cos(t + offset) * r;
          py = (j - 0.5) * 5;
          pz = Math.sin(t + offset) * r;
        }
        break;
    }

    restPositions[i * 3] = px;
    restPositions[i * 3 + 1] = py;
    restPositions[i * 3 + 2] = pz;
  }
}

// ==================== Update particles ====================
const handPos = new THREE.Vector3();
function updateParticles(dt) {
  const interacting = handSeen || manualEffect;
  const effect = manualEffect || (pinch ? 'pinch' : fist ? 'fist' : null);
  if (interacting) particles.worldToLocal(handPos.set(hx, hy, hz));
  const damping = Math.pow(0.94, dt * 60);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const idx = i * 3;

    const cx = positions[idx], cy = positions[idx + 1], cz = positions[idx + 2];
    const rx = restPositions[idx], ry = restPositions[idx + 1], rz = restPositions[idx + 2];
    let vx = velocities[idx], vy = velocities[idx + 1], vz = velocities[idx + 2];

    if (interacting) {
      const dx = cx - handPos.x, dy = cy - handPos.y, dz = cz - handPos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.001;

      if (effect === 'pinch') {
        const force = 12.0 / (dist + 0.3);
        vx -= (dx / dist) * force * dt;
        vy -= (dy / dist) * force * dt;
        vz -= (dz / dist) * force * dt;
      } else if (effect === 'fist') {
        const force = 19.0 / (dist + 0.3);
        vx += (dx / dist) * force * dt;
        vy += (dy / dist) * force * dt;
        vz += (dz / dist) * force * dt;
      } else {
        const force = 1.3 / (dist + 0.5);
        vx += (-dz) * force * dt;
        vy += (dx * 0.3) * force * dt;
        vz += (dx) * force * dt;
      }

      if (dist < 0.8) {
        colors[idx] = Math.min(1, colors[idx] + 0.1);
        colors[idx + 1] = Math.min(1, colors[idx + 1] + 0.05);
        colors[idx + 2] = Math.max(0, colors[idx + 2] - 0.05);
      }
    }

    const springK = 4.2;
    vx += (rx - cx) * springK * dt;
    vy += (ry - cy) * springK * dt;
    vz += (rz - cz) * springK * dt;

    vx *= damping;
    vy *= damping;
    vz *= damping;

    positions[idx] += vx * dt;
    positions[idx + 1] += vy * dt;
    positions[idx + 2] += vz * dt;

    velocities[idx] = vx;
    velocities[idx + 1] = vy;
    velocities[idx + 2] = vz;

    const [cr, cg, cb] = PALETTE[i % PALETTE.length];
    colors[idx] += (cr - colors[idx]) * 0.02;
    colors[idx + 1] += (cg - colors[idx + 1]) * 0.02;
    colors[idx + 2] += (cb - colors[idx + 2]) * 0.02;
  }

  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
}

// ==================== Update hand visuals ====================
const trailHistory = [];
function updateHandVisuals() {
  handGroup.position.set(hx, hy, hz);
  const interacting = handSeen || manualEffect;
  const effect = manualEffect || (pinch ? 'pinch' : fist ? 'fist' : null);
  handGroup.visible = Boolean(interacting);

  handRing.material.color.set(effect === 'pinch' ? 0xff90d3 : effect === 'fist' ? 0xffb776 : 0xffffff);
  handRing.material.opacity = effect ? 0.85 : 0.4;

  const ringScale = 1 + (effect === 'pinch' ? 0.6 : effect === 'fist' ? 1.5 : 0);
  handRing.scale.setScalar(handRing.scale.x + (ringScale - handRing.scale.x) * 0.15);

  if (interacting) {
    trailHistory.push({ x: hx, y: hy, z: hz });
    if (trailHistory.length > MAX_TRAIL) trailHistory.shift();
  } else {
    trailHistory.length = 0;
  }
  for (let i = 0; i < MAX_TRAIL; i++) {
    const t = trailHistory[trailHistory.length - 1 - i];
    if (t) {
      handTrail[i].position.set(t.x, t.y, t.z);
      handTrail[i].visible = true;
      handTrail[i].material.opacity = (1 - i / MAX_TRAIL) * 0.35;
    } else {
      handTrail[i].visible = false;
    }
  }
}

// ==================== Loop ====================
const clk = new THREE.Clock();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(clk.getDelta(), 1 / 20);
  processFrame(now);
  if (manualEffect && now >= effectEndsAt) manualEffect = null;
  updateEffectButtons();

  const smoothing = 1 - Math.exp(-dt / 0.045);
  hx += (tx - hx) * smoothing;
  hy += (ty - hy) * smoothing;
  hz += (tz - hz) * smoothing;

  updateParticles(dt);
  updateHandVisuals();

  const time = now / 1000;
  particles.rotation.y = Math.sin(time * 0.32) * 0.34;
  particles.rotation.x = Math.sin(time * 0.26) * 0.09;

  renderer.render(scene, camera);
}

// ==================== Controls ====================
const shapeButtons = SHAPE_NAMES.map((name, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.addEventListener('click', () => selectShape(index));
  $('shapeButtons').append(button);
  return button;
});

function selectShape(index) {
  if (shapeIndex !== index) setRestShape(index);
  shapeIndex = index;
  shapeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
}
selectShape(0);

const effectButtons = Array.from(document.querySelectorAll('[data-effect]'));
for (const button of effectButtons) {
  button.disabled = false;
  button.addEventListener('click', () => triggerEffect(button.dataset.effect));
}

function triggerEffect(effect) {
  if (!handSeen) {
    hx = tx = 0;
    hy = ty = 0;
    hz = tz = 0;
  }
  manualEffect = effect;
  effectEndsAt = performance.now() + 1000;
  updateEffectButtons();
}

function updateEffectButtons() {
  for (const button of effectButtons) {
    const active = button.dataset.effect === (manualEffect || (pinch ? 'pinch' : fist ? 'fist' : null));
    button.classList.toggle('active', active);
  }
}

const pointerRay = new THREE.Raycaster();
const pointerPosition = new THREE.Vector2();
const pointerTarget = new THREE.Vector3();
const interactionPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const canvas = renderer.domElement;
let pressedPointer = null;

function movePointer(event) {
  const bounds = canvas.getBoundingClientRect();
  pointerPosition.set(
    2 * (event.clientX - bounds.left) / bounds.width - 1,
    1 - 2 * (event.clientY - bounds.top) / bounds.height,
  );
  pointerRay.setFromCamera(pointerPosition, camera);
  if (!pointerRay.ray.intersectPlane(interactionPlane, pointerTarget)) return;
  tx = pointerTarget.x;
  ty = pointerTarget.y;
  tz = pointerTarget.z;
  if (!handSeen) {
    hx = tx;
    hy = ty;
    hz = tz;
  }
  handSeen = true;
}

canvas.addEventListener('pointermove', event => {
  if (!cameraSession?.ready && event.isPrimary && (event.pointerType === 'mouse' || pressedPointer === event.pointerId)) {
    movePointer(event);
  }
});
canvas.addEventListener('pointerdown', event => {
  if (cameraSession?.ready || !event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  pressedPointer = event.pointerId;
  movePointer(event);
  pinch = true;
});
canvas.addEventListener('lostpointercapture', event => {
  if (pressedPointer !== event.pointerId) return;
  pressedPointer = null;
  if (cameraSession?.ready) return;
  pinch = false;
  if (event.pointerType !== 'mouse') clearHand();
});
canvas.addEventListener('pointerleave', () => {
  if (pressedPointer === null && !cameraSession?.ready) clearHand();
});

addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === 'q' && !event.repeat) nextShape();
  if (key === '1' || key === '2') triggerEffect(key === '1' ? 'pinch' : 'fist');
  if (cameraSession?.ready) return;

  const step = 0.4;
  switch (key) {
    case 'arrowleft': tx -= step; break;
    case 'arrowright': tx += step; break;
    case 'arrowup':
    case 'w': ty += step; break;
    case 'arrowdown':
    case 's': ty -= step; break;
    default: return;
  }
  event.preventDefault();
  const halfHeight = camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  tx = THREE.MathUtils.clamp(tx, -halfHeight * camera.aspect, halfHeight * camera.aspect);
  ty = THREE.MathUtils.clamp(ty, -halfHeight, halfHeight);
  tz = 0;
  handSeen = true;
});
addEventListener('blur', () => {
  if (!cameraSession?.ready) clearHand();
});

function resizeStage() {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (!width || !height) return;
  camera.aspect = width / height;
  camera.position.z = 8.5 * Math.max(1, 1.16 / camera.aspect);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

const stageObserver = new ResizeObserver(resizeStage);
stageObserver.observe(stage);
resizeStage();
requestAnimationFrame(animate);
setStatus('鼠标 / 触控模式');
cameraButton.disabled = false;
loadingEl.hidden = true;
