import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* Reusable scratch math helpers (zero per-frame allocations) */
const _vec3 = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _pointer = new THREE.Vector2(-10, -10);

function detectSoftwareWebGL() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch (e) {
    return true;
  }
}

function createDialTexture(maxAniso) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  /* Warm parchment inlaid base */
  const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 500);
  grad.addColorStop(0, '#f7f3eb');
  grad.addColorStop(0.72, '#ebe2d0');
  grad.addColorStop(1, '#d8cbb3');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  /* Concentric generational rings */
  const ringRadii = [110, 195, 280, 365, 445, 468];
  ringRadii.forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = idx === 4 || idx === 5 ? '#8f7242' : 'rgba(51, 48, 46, 0.32)';
    ctx.lineWidth = idx === 5 ? 6 : idx === 4 ? 2.5 : 2;
    if (idx === 1 || idx === 3) {
      ctx.setLineDash([8, 8]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.stroke();
  });
  ctx.setLineDash([]);

  /* Subtle compass degree ticks */
  for (let i = 0; i < 72; i++) {
    const angle = (i / 72) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    const isMid = i % 3 === 0;
    const inner = isMajor ? 416 : isMid ? 426 : 434;
    const outer = 445;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.strokeStyle = isMajor ? '#990f3d' : 'rgba(51, 48, 46, 0.45)';
    ctx.lineWidth = isMajor ? 4 : 2;
    ctx.stroke();
  }

  /* Cardinal meridian lines */
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 110, cy + Math.sin(a) * 110);
    ctx.lineTo(cx + Math.cos(a) * 412, cy + Math.sin(a) * 412);
    ctx.strokeStyle = 'rgba(153, 15, 61, 0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  /* Roman numeral generational markers along the compass */
  ctx.fillStyle = '#33302e';
  ctx.font = '700 28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labels = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  labels.forEach((lbl, idx) => {
    const a = (idx / labels.length) * Math.PI * 2 - Math.PI / 2;
    const tx = cx + Math.cos(a) * 392;
    const ty = cy + Math.sin(a) * 392;
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(lbl, 0, 0);
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso || 1);
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 16, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(26, 24, 23, 0.34)');
  grad.addColorStop(0.55, 'rgba(26, 24, 23, 0.14)');
  grad.addColorStop(1, 'rgba(26, 24, 23, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createTubeFromPoints(points, radiusStart, radiusEnd, tubularSegments, radialSegments) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geom = new THREE.TubeGeometry(curve, tubularSegments, 1, radialSegments, false);
  const pos = geom.attributes.position;
  const center = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const ringStride = radialSegments + 1;

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const radius = THREE.MathUtils.lerp(radiusStart, radiusEnd, Math.pow(t, 0.82));
    curve.getPointAt(t, center);
    for (let j = 0; j < ringStride; j++) {
      const idx = i * ringStride + j;
      vertex.fromBufferAttribute(pos, idx);
      vertex.sub(center).multiplyScalar(radius).add(center);
      pos.setXYZ(idx, vertex.x, vertex.y, vertex.z);
    }
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return { geometry: geom, curve };
}

function createLeafGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.11, 0.08, 0.09, 0.24);
  shape.quadraticCurveTo(0.03, 0.34, 0, 0.38);
  shape.quadraticCurveTo(-0.03, 0.34, -0.09, 0.24);
  shape.quadraticCurveTo(-0.11, 0.08, 0, 0);
  const geom = new THREE.ShapeGeometry(shape, 5);
  geom.rotateX(Math.PI * 0.28);
  geom.computeVertexNormals();
  return geom;
}

function buildPlinth(materials, dialTexture) {
  const group = new THREE.Group();

  /* Base octagonal limestone step */
  const baseGeo = new THREE.CylinderGeometry(3.05, 3.25, 0.28, 8);
  const baseMesh = new THREE.Mesh(baseGeo, materials.stoneDark);
  baseMesh.position.y = 0.14;
  baseMesh.receiveShadow = true;
  baseMesh.castShadow = true;
  group.add(baseMesh);

  /* Upper octagonal marble step */
  const midGeo = new THREE.CylinderGeometry(2.58, 2.74, 0.22, 8);
  const midMesh = new THREE.Mesh(midGeo, materials.stoneLight);
  midMesh.position.y = 0.39;
  midMesh.receiveShadow = true;
  midMesh.castShadow = true;
  group.add(midMesh);

  /* Brass bevel ring collar */
  const ringGeo = new THREE.TorusGeometry(2.42, 0.045, 12, 48);
  ringGeo.rotateX(Math.PI / 2);
  const ringMesh = new THREE.Mesh(ringGeo, materials.brass);
  ringMesh.position.y = 0.51;
  ringMesh.receiveShadow = true;
  group.add(ringMesh);

  /* Engraved compass & generational dial plate */
  const dialGeo = new THREE.CylinderGeometry(2.38, 2.38, 0.04, 48);
  const dialMat = new THREE.MeshStandardMaterial({
    map: dialTexture,
    roughness: 0.72,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  });
  const dialMesh = new THREE.Mesh(dialGeo, dialMat);
  dialMesh.position.y = 0.52;
  dialMesh.receiveShadow = true;
  group.add(dialMesh);

  /* Central bronze mounting collar for trunk base */
  const collarGeo = new THREE.CylinderGeometry(0.46, 0.62, 0.16, 16);
  const collarMesh = new THREE.Mesh(collarGeo, materials.brassDark);
  collarMesh.position.y = 0.59;
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  group.add(collarMesh);

  return group;
}

function buildMedallion(node, materials, rayTargets) {
  const group = new THREE.Group();
  const scale = node.featured ? 1.32 : 0.92;

  /* Hanging brass pin ring */
  const bailGeo = new THREE.TorusGeometry(0.08 * scale, 0.018 * scale, 8, 16);
  const bail = new THREE.Mesh(bailGeo, materials.brass);
  bail.position.y = 0.25 * scale;
  group.add(bail);

  /* Outer brass bezel */
  const bezelGeo = new THREE.TorusGeometry(0.24 * scale, 0.032 * scale, 14, 32);
  const bezel = new THREE.Mesh(bezelGeo, materials.brass);
  bezel.castShadow = true;
  group.add(bezel);

  /* Matte wax seal disc */
  const waxMat = node.tone === 'primary'
    ? materials.waxPrimary
    : node.tone === 'secondary'
      ? materials.waxSecondary
      : node.tone === 'tertiary'
        ? materials.waxTertiary
        : materials.waxSlate;

  const discGeo = new THREE.CylinderGeometry(0.22 * scale, 0.22 * scale, 0.048 * scale, 28);
  discGeo.rotateX(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, waxMat);
  disc.castShadow = true;
  group.add(disc);

  /* Embossed inner cream ring (gives archival seal depth) */
  const innerRingGeo = new THREE.TorusGeometry(0.145 * scale, 0.012 * scale, 8, 24);
  const ringFront = new THREE.Mesh(innerRingGeo, materials.parchmentTrim);
  ringFront.position.z = 0.028 * scale;
  group.add(ringFront);

  const ringBack = new THREE.Mesh(innerRingGeo, materials.parchmentTrim);
  ringBack.position.z = -0.028 * scale;
  group.add(ringBack);

  /* Center brass rivet pin */
  const pinGeo = new THREE.SphereGeometry(0.042 * scale, 12, 12);
  const pin = new THREE.Mesh(pinGeo, materials.brassLight);
  pin.scale.set(1, 1, 0.55);
  pin.position.z = 0.03 * scale;
  group.add(pin);

  const pinBack = new THREE.Mesh(pinGeo, materials.brassLight);
  pinBack.scale.set(1, 1, 0.55);
  pinBack.position.z = -0.03 * scale;
  group.add(pinBack);

  /* Generous invisible proxy sphere for smooth raycasting (layer 1) */
  const hitGeo = new THREE.SphereGeometry(0.36 * scale, 10, 10);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.layers.set(1);
  hitMesh.userData = { node, group };
  group.add(hitMesh);
  rayTargets.push(hitMesh);

  group.position.copy(node.pos);
  group.userData = {
    node,
    baseY: node.pos.y,
    phase: node.phase,
    baseScale: 1,
    bezel
  };

  return group;
}

const ARCHIVE_NODES = [
  {
    id: 'fedosey',
    label: 'Дерезюк Федосей Сельвесторович',
    meta: '32-й Кременчугский полк · 1917 г.',
    detail: 'Story published — click to open the archive chronicle.',
    href: './fedosey/',
    tone: 'primary',
    featured: true,
    pos: new THREE.Vector3(-1.35, 3.85, 0.85),
    phase: 0.2
  },
  {
    id: 'veniamin',
    label: 'Ферберг Вениамин Соломонович',
    meta: 'Second story · In preparation',
    detail: 'Research dossier and primary records currently being assembled.',
    href: '#story-veniamin',
    tone: 'secondary',
    featured: true,
    pos: new THREE.Vector3(1.42, 4.05, 0.72),
    phase: 1.7
  },
  {
    id: 'gen-2a',
    label: 'Volhynia branch · 1890s',
    meta: 'Parish & census trail',
    detail: 'Izyaslav uyezd, Ternavka volost — agricultural peasant lineage.',
    tone: 'tertiary',
    pos: new THREE.Vector3(-2.3, 4.65, -0.35),
    phase: 2.5
  },
  {
    id: 'gen-2b',
    label: 'Moscow hospital record № 9653',
    meta: 'August 1917 · Archival proof',
    detail: 'Primary source connecting the field war diary and family memory.',
    tone: 'primary',
    pos: new THREE.Vector3(-0.35, 5.25, 0.95),
    phase: 0.9
  },
  {
    id: 'gen-2c',
    label: 'Western Front · Postawy',
    meta: 'Regimental war diary',
    detail: 'RGVIA, f. 2646, op. 1, d. 33 — verified day by day.',
    tone: 'secondary',
    pos: new THREE.Vector3(0.65, 5.45, -0.82),
    phase: 3.1
  },
  {
    id: 'gen-2d',
    label: 'Earlier generations · 1830s',
    meta: 'Cursive birth records',
    detail: 'Not hallucinated — simply waiting to be transcribed cleanly.',
    tone: 'slate',
    pos: new THREE.Vector3(2.25, 4.78, -0.45),
    phase: 4.2
  },
  {
    id: 'gen-3a',
    label: 'Next story · To be continued',
    meta: 'Lineage slot 03',
    detail: 'More archival stories from both sides of the family are on the way.',
    tone: 'tertiary',
    pos: new THREE.Vector3(-1.45, 5.55, -1.15),
    phase: 5.0
  },
  {
    id: 'gen-3b',
    label: 'Crown branch · Oral lore checked',
    meta: 'Evidence vs. legend',
    detail: 'Where documents confirm, correct, or retire old family myths.',
    tone: 'slate',
    pos: new THREE.Vector3(0.05, 6.25, 0.08),
    phase: 1.2
  },
  {
    id: 'gen-3c',
    label: 'Eastern branch · 19th c.',
    meta: 'Cross-referenced sources',
    detail: 'Marriage, census, and revision-list cross-checks in progress.',
    tone: 'secondary',
    pos: new THREE.Vector3(1.55, 5.72, 0.65),
    phase: 3.8
  }
];

function initFallbackSvg(container) {
  container.innerHTML = '';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 800 460');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Archival family lineage diagram');
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.display = 'block';

  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', '800');
  bg.setAttribute('height', '460');
  bg.setAttribute('fill', '#efe8da');
  svg.appendChild(bg);

  const lines = [
    ['400', '390', '400', '120'],
    ['400', '290', '240', '210'],
    ['400', '290', '560', '210'],
    ['240', '210', '160', '145'],
    ['240', '210', '310', '130'],
    ['560', '210', '490', '130'],
    ['560', '210', '640', '145']
  ];
  lines.forEach(([x1, y1, x2, y2]) => {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', x1);
    l.setAttribute('y1', y1);
    l.setAttribute('x2', x2);
    l.setAttribute('y2', y2);
    l.setAttribute('stroke', '#8f7242');
    l.setAttribute('stroke-width', '3');
    svg.appendChild(l);
  });

  const circles = [
    [400, 120, 22, '#990f3d'],
    [240, 210, 18, '#990f3d'],
    [560, 210, 18, '#0d7680'],
    [160, 145, 13, '#0f5499'],
    [310, 130, 13, '#4d4845'],
    [490, 130, 13, '#4d4845'],
    [640, 145, 13, '#0d7680']
  ];
  circles.forEach(([cx, cy, r, fill]) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    c.setAttribute('fill', fill);
    c.setAttribute('stroke', '#f7f3eb');
    c.setAttribute('stroke-width', '4');
    svg.appendChild(c);
  });

  container.appendChild(svg);
}

function initHeroTree() {
  const stage = document.getElementById('hero-tree-stage');
  const mount = document.getElementById('hero-tree-mount');
  if (!stage || !mount) return;

  const isSoftwareGl = detectSoftwareWebGL();
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance'
    });
  } catch (e) {
    initFallbackSvg(mount);
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'hero-tree-canvas';
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D archival family tree');
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fogHex = 0xefe8da;
  scene.background = new THREE.Color(fogHex);
  scene.fog = new THREE.FogExp2(fogHex, 0.042);

  /* Studio reflection environment (mandatory for realistic brass & wax sheen) */
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmremGenerator.dispose();

  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 80);
  const CAMERA_PRESETS = {
    overview: { pos: new THREE.Vector3(0.4, 4.9, 12.2), look: new THREE.Vector3(0, 3.6, 0) },
    crown: { pos: new THREE.Vector3(-2.6, 6.2, 8.6), look: new THREE.Vector3(0, 4.9, 0) },
    base: { pos: new THREE.Vector3(4.2, 2.5, 6.8), look: new THREE.Vector3(0, 1.3, 0) }
  };
  camera.position.copy(CAMERA_PRESETS.overview.pos);

  const isTouchPrimary = !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  let touchInteractive = !isTouchPrimary;
  let manualAutoRotate = !isSoftwareGl && !reducedMotion;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(CAMERA_PRESETS.overview.look);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 5.4;
  controls.maxDistance = 19.0;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.autoRotate = manualAutoRotate;
  controls.autoRotateSpeed = 0.42;
  controls.enabled = touchInteractive;
  controls.update();

  function applyTouchMode() {
    const safe = !touchInteractive;
    controls.enabled = touchInteractive;
    renderer.domElement.classList.toggle('is-scroll-safe', safe);
    renderer.domElement.style.touchAction = safe ? 'pan-y' : 'none';
  }
  applyTouchMode();

  /* Warm / cool three-point studio rig */
  const hemi = new THREE.HemisphereLight(0xdce6f0, 0xc7b497, 1.05);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.25);
  keyLight.position.set(7.5, 11.5, 8.0);
  if (!isSoftwareGl) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -6.5;
    keyLight.shadow.camera.right = 6.5;
    keyLight.shadow.camera.top = 8.5;
    keyLight.shadow.camera.bottom = -2;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xf3cfd8, 0.85);
  rimLight.position.set(-7, 6.5, -6.5);
  scene.add(rimLight);

  /* Materials (varied roughness & metalness across adjacent parts) */
  const materials = {
    stoneDark: new THREE.MeshStandardMaterial({ color: 0xcbc0aa, roughness: 0.9, metalness: 0.02 }),
    stoneLight: new THREE.MeshStandardMaterial({ color: 0xe3dac7, roughness: 0.82, metalness: 0.04 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x3b2f28, roughness: 0.68, metalness: 0.14 }),
    branch: new THREE.MeshStandardMaterial({ color: 0x513f33, roughness: 0.56, metalness: 0.24 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xb08a4a, roughness: 0.24, metalness: 0.9 }),
    brassLight: new THREE.MeshStandardMaterial({ color: 0xd8bd82, roughness: 0.2, metalness: 0.92 }),
    brassDark: new THREE.MeshStandardMaterial({ color: 0x735933, roughness: 0.42, metalness: 0.78 }),
    waxPrimary: new THREE.MeshPhysicalMaterial({ color: 0x990f3d, roughness: 0.34, metalness: 0.06, clearcoat: 0.45, clearcoatRoughness: 0.32 }),
    waxSecondary: new THREE.MeshPhysicalMaterial({ color: 0x0d7680, roughness: 0.36, metalness: 0.06, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
    waxTertiary: new THREE.MeshPhysicalMaterial({ color: 0x0f5499, roughness: 0.36, metalness: 0.06, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
    waxSlate: new THREE.MeshStandardMaterial({ color: 0x4d4845, roughness: 0.52, metalness: 0.12 }),
    parchmentTrim: new THREE.MeshStandardMaterial({ color: 0xf7f3eb, roughness: 0.74, metalness: 0.05 }),
    filament: new THREE.MeshStandardMaterial({ color: 0xb59155, roughness: 0.3, metalness: 0.82 })
  };

  /* Ground plane extending naturally into horizon fog */
  const floorGeo = new THREE.CircleGeometry(42, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xebe3d3, roughness: 0.96, metalness: 0 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  /* Contact shadow plane beneath the plinth (offset Y to prevent Z-fighting) */
  const shadowTex = createContactShadowTexture();
  const shadowPlaneGeo = new THREE.PlaneGeometry(8.8, 8.8);
  shadowPlaneGeo.rotateX(-Math.PI / 2);
  const shadowPlaneMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.85
  });
  const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
  shadowPlane.position.y = 0.025;
  scene.add(shadowPlane);

  /* Hero assembly group */
  const heroGroup = new THREE.Group();
  scene.add(heroGroup);

  const dialTexture = createDialTexture(renderer.capabilities.getMaxAnisotropy());
  const plinth = buildPlinth(materials, dialTexture);
  heroGroup.add(plinth);

  const treeGroup = new THREE.Group();
  heroGroup.add(treeGroup);

  const disposableGeos = [];
  const trackGeo = (g) => {
    disposableGeos.push(g);
    return g;
  };

  /* Main sculpted trunk rising from plinth collar */
  const trunkData = createTubeFromPoints([
    new THREE.Vector3(0, 0.56, 0),
    new THREE.Vector3(-0.08, 1.45, 0.05),
    new THREE.Vector3(0.06, 2.35, -0.04),
    new THREE.Vector3(-0.02, 3.25, 0.02),
    new THREE.Vector3(0.03, 4.15, 0.0)
  ], 0.34, 0.14, 34, 14);
  const trunkMesh = new THREE.Mesh(trackGeo(trunkData.geometry), materials.bark);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  treeGroup.add(trunkMesh);

  /* Brass generational bands wrapping the main trunk */
  [1.15, 2.05, 2.95].forEach((h, i) => {
    const r = THREE.MathUtils.lerp(0.31, 0.18, i / 2.2);
    const bandGeo = trackGeo(new THREE.TorusGeometry(r, 0.024, 10, 28));
    bandGeo.rotateX(Math.PI / 2);
    const band = new THREE.Mesh(bandGeo, materials.brass);
    band.position.set(i === 1 ? 0.03 : -0.02, h, 0);
    treeGroup.add(band);
  });

  /* Grounded buttress roots meeting the dial plate flush */
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    const rootData = createTubeFromPoints([
      new THREE.Vector3(Math.cos(a) * 0.22, 1.05, Math.sin(a) * 0.22),
      new THREE.Vector3(Math.cos(a) * 0.72, 0.66, Math.sin(a) * 0.72),
      new THREE.Vector3(Math.cos(a) * 1.48, 0.56, Math.sin(a) * 1.48)
    ], 0.14, 0.032, 16, 10);
    const rootMesh = new THREE.Mesh(trackGeo(rootData.geometry), materials.bark);
    rootMesh.castShadow = true;
    rootMesh.receiveShadow = true;
    treeGroup.add(rootMesh);
  }

  /* Sculpted primary & secondary boughs supporting the foliage canopy and medallions */
  const branchTips = [];
  const primarySpecs = [
    [new THREE.Vector3(-0.04, 2.75, 0.03), new THREE.Vector3(-0.95, 3.65, 0.55), new THREE.Vector3(-1.45, 4.42, 0.92)],
    [new THREE.Vector3(0.04, 2.88, 0.01), new THREE.Vector3(0.98, 3.78, 0.45), new THREE.Vector3(1.52, 4.58, 0.78)],
    [new THREE.Vector3(-0.05, 3.15, -0.02), new THREE.Vector3(-1.25, 4.18, -0.25), new THREE.Vector3(-2.38, 5.15, -0.38)],
    [new THREE.Vector3(0.06, 3.22, -0.03), new THREE.Vector3(1.22, 4.24, -0.3), new THREE.Vector3(2.3, 5.28, -0.48)],
    [new THREE.Vector3(-0.02, 3.65, 0.02), new THREE.Vector3(-0.78, 4.78, -0.78), new THREE.Vector3(-1.5, 6.02, -1.2)],
    [new THREE.Vector3(0.03, 3.78, -0.02), new THREE.Vector3(0.45, 4.95, -0.58), new THREE.Vector3(0.7, 5.95, -0.88)],
    [new THREE.Vector3(0.01, 3.92, 0.04), new THREE.Vector3(-0.22, 5.1, 0.65), new THREE.Vector3(-0.38, 5.75, 0.98)],
    [new THREE.Vector3(0.02, 4.08, 0.01), new THREE.Vector3(0.08, 5.38, 0.04), new THREE.Vector3(0.05, 6.72, 0.08)]
  ];

  const rand = seededRand(19170815);
  primarySpecs.forEach((pts, idx) => {
    const main = createTubeFromPoints(pts, 0.14 - idx * 0.006, 0.032, 22, 10);
    const mesh = new THREE.Mesh(trackGeo(main.geometry), materials.branch);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    treeGroup.add(mesh);

    const endPt = pts[2];
    branchTips.push(endPt.clone());

    /* Two delicate brass-accented twigs radiating off each main bough */
    for (let s = 0; s < 2; s++) {
      const mid = main.curve.getPointAt(0.55 + s * 0.25);
      const yaw = (s === 0 ? 1 : -1) * (0.55 + rand() * 0.5);
      const dir = new THREE.Vector3().subVectors(endPt, pts[1]).normalize();
      dir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      const tip = mid.clone().addScaledVector(dir, 0.9 + rand() * 0.65);
      tip.y += 0.35 + rand() * 0.45;
      const sub = createTubeFromPoints([mid, mid.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, 0.2, 0)), tip], 0.048, 0.014, 12, 7);
      const subMesh = new THREE.Mesh(trackGeo(sub.geometry), s === 0 ? materials.branch : materials.brassDark);
      subMesh.castShadow = !isSoftwareGl;
      treeGroup.add(subMesh);
      branchTips.push(tip);
    }
  });

  /* Subtle concentric brass astrolabe orbit halo around the crown */
  const haloGeo = trackGeo(new THREE.TorusGeometry(2.75, 0.014, 8, 96));
  haloGeo.rotateX(Math.PI * 0.43);
  haloGeo.rotateY(0.28);
  const haloMesh = new THREE.Mesh(haloGeo, materials.brass);
  haloMesh.position.y = 4.9;
  treeGroup.add(haloMesh);

  const haloGeo2 = trackGeo(new THREE.TorusGeometry(3.12, 0.01, 8, 96));
  haloGeo2.rotateX(Math.PI * 0.54);
  haloGeo2.rotateZ(-0.18);
  const haloMesh2 = new THREE.Mesh(haloGeo2, materials.brassDark);
  haloMesh2.position.y = 5.05;
  treeGroup.add(haloMesh2);

  /* Instanced archival foliage blades around branch tips */
  const leafCount = 264;
  const leafGeo = trackGeo(createLeafGeometry());
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.66,
    metalness: 0.08,
    side: THREE.DoubleSide
  });
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  leafMesh.castShadow = !isSoftwareGl;
  const leafPalette = [0x8c7a5b, 0x990f3d, 0x0d7680, 0xb8965c, 0x5c6b58, 0x6f5a47];

  for (let i = 0; i < leafCount; i++) {
    const tip = branchTips[i % branchTips.length];
    const r = 0.2 + rand() * 0.95;
    const theta = rand() * Math.PI * 2;
    const phi = (rand() - 0.35) * Math.PI * 0.7;
    _dummy.position.set(
      tip.x + Math.cos(theta) * Math.cos(phi) * r,
      Math.max(3.1, tip.y + Math.sin(phi) * r * 0.65),
      tip.z + Math.sin(theta) * Math.cos(phi) * r
    );
    _dummy.rotation.set((rand() - 0.5) * 1.4, rand() * Math.PI * 2, (rand() - 0.5) * 1.2);
    const sc = 0.65 + rand() * 0.85;
    _dummy.scale.setScalar(sc);
    _dummy.updateMatrix();
    leafMesh.setMatrixAt(i, _dummy.matrix);

    const pick = rand() < 0.16 ? 1 : rand() < 0.32 ? 2 : rand() < 0.55 ? 3 : rand() < 0.78 ? 0 : rand() < 0.9 ? 4 : 5;
    _color.setHex(leafPalette[pick]);
    leafMesh.setColorAt(i, _color);
  }
  leafMesh.instanceMatrix.needsUpdate = true;
  if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
  leafMesh.computeBoundingSphere();
  treeGroup.add(leafMesh);

  /* Floating archival dust motes (InstancedMesh) */
  const dustCount = 86;
  const dustBase = [];
  const dustGeo = trackGeo(new THREE.OctahedronGeometry(0.032, 0));
  const dustMat = new THREE.MeshStandardMaterial({
    color: 0xd0b072,
    roughness: 0.32,
    metalness: 0.68,
    emissive: 0x5c3e10,
    emissiveIntensity: 0.25
  });
  const dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
  dustMesh.frustumCulled = false;
  for (let i = 0; i < dustCount; i++) {
    const rad = 1.6 + rand() * 4.4;
    const ang = rand() * Math.PI * 2;
    const y = 0.9 + rand() * 6.5;
    const speed = 0.14 + rand() * 0.22;
    const phase = rand() * Math.PI * 2;
    const s = 0.55 + rand() * 0.9;
    dustBase.push({ rad, ang, y, speed, phase, s });
    _dummy.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
    _dummy.scale.setScalar(s);
    _dummy.updateMatrix();
    dustMesh.setMatrixAt(i, _dummy.matrix);
  }
  dustMesh.instanceMatrix.needsUpdate = true;
  dustMesh.computeBoundingSphere();
  scene.add(dustMesh);

  /* Composite ancestor wax-seal medallions + hanging brass filaments */
  const medallions = [];
  const rayTargets = [];
  ARCHIVE_NODES.forEach((node) => {
    const med = buildMedallion(node, materials, rayTargets);
    treeGroup.add(med);
    medallions.push(med);

    /* Thin vertical brass filament anchoring each seal up into the canopy */
    const anchorTop = node.pos.clone().add(new THREE.Vector3(0, 0.58 + (node.featured ? 0.1 : 0.05), 0));
    const filGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.008, anchorTop.y - node.pos.y - 0.18, 6));
    const filMesh = new THREE.Mesh(filGeo, materials.filament);
    filMesh.position.set(node.pos.x, (anchorTop.y + node.pos.y + 0.18) / 2, node.pos.z);
    treeGroup.add(filMesh);
  });

  /* Raycaster setup (restricted to layer 1 proxy spheres) */
  const raycaster = new THREE.Raycaster();
  raycaster.layers.set(1);

  const infoTitle = document.getElementById('hero-node-title');
  const infoMeta = document.getElementById('hero-node-meta');
  const infoDesc = document.getElementById('hero-node-desc');
  const infoLink = document.getElementById('hero-node-link');

  let selectedNode = ARCHIVE_NODES[0];
  let hoveredNode = null;

  function renderNodeReadout(node) {
    if (!node) return;
    if (infoTitle) infoTitle.textContent = node.label;
    if (infoMeta) infoMeta.textContent = node.meta;
    if (infoDesc) infoDesc.textContent = node.detail;
    if (infoLink) {
      if (node.href) {
        infoLink.hidden = false;
        infoLink.setAttribute('href', node.href);
        infoLink.textContent = node.id === 'fedosey' ? 'Read chronicle →' : 'Go to list →';
      } else {
        infoLink.hidden = true;
      }
    }
  }
  renderNodeReadout(selectedNode);

  /* Smooth camera preset transition state */
  let camTransition = null;
  function setCameraPreset(presetKey) {
    const preset = CAMERA_PRESETS[presetKey];
    if (!preset) return;
    _targetPos.copy(preset.pos);
    _targetLook.copy(preset.look);
    camTransition = { pos: _targetPos.clone(), look: _targetLook.clone() };
    document.querySelectorAll('[data-tree-view]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tree-view') === presetKey);
    });
  }

  controls.addEventListener('start', () => {
    camTransition = null;
  });

  /* Throttled pointer raycast */
  let lastMoveTs = 0;
  function updatePointer(evt) {
    const rect = renderer.domElement.getBoundingClientRect();
    _pointer.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function onPointerMove(evt) {
    const now = performance.now();
    if (now - lastMoveTs < 40) return;
    lastMoveTs = now;
    updatePointer(evt);
    raycaster.setFromCamera(_pointer, camera);
    const hits = raycaster.intersectObjects(rayTargets, false);
    const nextHover = hits.length > 0 ? hits[0].object.userData.node : null;
    if (nextHover !== hoveredNode) {
      hoveredNode = nextHover;
      renderer.domElement.style.cursor = hoveredNode ? 'pointer' : 'grab';
      renderNodeReadout(hoveredNode || selectedNode);
    }
  }

  function onPointerLeave() {
    hoveredNode = null;
    renderer.domElement.style.cursor = 'grab';
    renderNodeReadout(selectedNode);
  }

  function onPointerClick(evt) {
    updatePointer(evt);
    raycaster.setFromCamera(_pointer, camera);
    const hits = raycaster.intersectObjects(rayTargets, false);
    if (hits.length === 0) return;
    const node = hits[0].object.userData.node;
    selectedNode = node;
    renderNodeReadout(node);
    if (node.id === 'fedosey' && evt.detail === 2) {
      window.location.href = node.href;
    }
  }

  renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('click', onPointerClick);

  /* Dock controls */
  document.querySelectorAll('[data-tree-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCameraPreset(btn.getAttribute('data-tree-view'));
    });
  });

  const rotateBtn = document.getElementById('hero-toggle-rotate');
  function syncRotateBtn() {
    if (!rotateBtn) return;
    rotateBtn.classList.toggle('is-active', manualAutoRotate);
    rotateBtn.setAttribute('aria-pressed', String(manualAutoRotate));
    rotateBtn.textContent = manualAutoRotate ? 'Pause rotation' : 'Auto-rotate';
  }
  if (rotateBtn) {
    rotateBtn.addEventListener('click', () => {
      manualAutoRotate = !manualAutoRotate;
      controls.autoRotate = manualAutoRotate;
      syncRotateBtn();
    });
    syncRotateBtn();
  }

  const touchToggleBtn = document.getElementById('hero-touch-toggle');
  if (touchToggleBtn && isTouchPrimary) {
    touchToggleBtn.hidden = false;
    const syncTouchBtn = () => {
      touchToggleBtn.classList.toggle('is-active', touchInteractive);
      touchToggleBtn.setAttribute('aria-pressed', String(touchInteractive));
      touchToggleBtn.textContent = touchInteractive ? 'Done · Scroll page' : 'Explore 3D';
    };
    syncTouchBtn();
    touchToggleBtn.addEventListener('click', () => {
      touchInteractive = !touchInteractive;
      applyTouchMode();
      syncTouchBtn();
      if (touchInteractive) {
        const rect = stage.getBoundingClientRect();
        if (rect.top > 16 && rect.top < window.innerHeight * 0.75) {
          stage.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
        }
      }
    });
  }

  const dock = document.getElementById('hero-tree-dock');
  const dockToggle = document.getElementById('hero-dock-toggle');
  function toggleDock() {
    if (!dock || !dockToggle) return;
    const collapsed = dock.classList.toggle('is-collapsed');
    dockToggle.setAttribute('aria-expanded', String(!collapsed));
    dockToggle.textContent = collapsed ? '▴ Show controls' : '▾ Hide controls';
  }
  if (dockToggle) {
    dockToggle.addEventListener('click', toggleDock);
  }
  document.addEventListener('keydown', (evt) => {
    if ((evt.key === 'h' || evt.key === 'H') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
      toggleDock();
    }
  });

  /* Resize handling */
  function resizeRenderer() {
    const width = Math.max(240, mount.clientWidth || stage.clientWidth);
    const height = Math.max(280, mount.clientHeight || 520);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  resizeRenderer();

  let resizeRaf = 0;
  function onResize() {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      resizeRenderer();
    });
  }
  window.addEventListener('resize', onResize);

  if (!isSoftwareGl && typeof renderer.compile === 'function') {
    renderer.compile(scene, camera);
  }

  /* Animation loop with software-WebGL afterDraw pacing */
  let frameId = 0;
  let disposed = false;
  const startTime = performance.now();
  let lastTime = startTime;

  function afterDraw(cb) {
    const gl = renderer.getContext();
    if (!gl || typeof gl.fenceSync !== 'function') {
      frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function tick() {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const elapsed = (now - startTime) / 1000;

    if (camTransition) {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, camTransition.pos.x, 4.5, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, camTransition.pos.y, 4.5, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, camTransition.pos.z, 4.5, dt);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, camTransition.look.x, 4.5, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, camTransition.look.y, 4.5, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, camTransition.look.z, 4.5, dt);
      if (camera.position.distanceTo(camTransition.pos) < 0.04 && controls.target.distanceTo(camTransition.look) < 0.04) {
        camTransition = null;
      }
    }

    if (!reducedMotion) {
      /* Gentle astrolabe halo drift */
      haloMesh.rotation.z = elapsed * 0.08;
      haloMesh2.rotation.z = -elapsed * 0.055;

      /* Subtle floating breath on ancestor medallions & face camera softly */
      medallions.forEach((med) => {
        const { node, baseY, phase } = med.userData;
        med.position.y = baseY + Math.sin(elapsed * 0.9 + phase) * 0.05;
        const isActive = (hoveredNode && hoveredNode.id === node.id) || (selectedNode && selectedNode.id === node.id);
        const targetScale = isActive ? 1.14 : 1.0;
        med.userData.baseScale = THREE.MathUtils.damp(med.userData.baseScale, targetScale, 8, dt);
        med.scale.setScalar(med.userData.baseScale);
        _vec3.copy(camera.position);
        _vec3.y = med.position.y;
        med.lookAt(_vec3);
      });

      /* Slowly ascending archival dust motes */
      for (let i = 0; i < dustCount; i++) {
        const d = dustBase[i];
        const y = 0.8 + ((d.y - 0.8 + elapsed * d.speed) % 6.6);
        const swayX = Math.cos(d.ang + elapsed * 0.09) * d.rad;
        const swayZ = Math.sin(d.ang + elapsed * 0.09) * d.rad;
        _dummy.position.set(swayX, y, swayZ);
        _dummy.rotation.set(elapsed * 0.5 + d.phase, elapsed * 0.35 + d.phase, 0);
        _dummy.scale.setScalar(d.s);
        _dummy.updateMatrix();
        dustMesh.setMatrixAt(i, _dummy.matrix);
      }
      dustMesh.instanceMatrix.needsUpdate = true;
    }

    if (!touchInteractive && manualAutoRotate && !reducedMotion && !camTransition) {
      _vec3.subVectors(camera.position, controls.target);
      _vec3.applyAxisAngle(THREE.Object3D.DEFAULT_UP, dt * 0.14);
      camera.position.copy(controls.target).add(_vec3);
      camera.lookAt(controls.target);
    }

    if (controls.enabled) {
      controls.update();
    } else if (camTransition) {
      camera.lookAt(controls.target);
    }
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  }

  tick();

  /* Clean resource disposal on unload */
  window.addEventListener('pagehide', () => {
    disposed = true;
    cancelAnimationFrame(frameId);
    clearTimeout(frameId);
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    window.removeEventListener('resize', onResize);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    renderer.domElement.removeEventListener('click', onPointerClick);
    controls.dispose();
    disposableGeos.forEach((g) => g.dispose());
    Object.values(materials).forEach((m) => m.dispose());
    dialTexture.dispose();
    shadowTex.dispose();
    envTarget.texture.dispose();
    renderer.dispose();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initHeroTree);
} else {
  initHeroTree();
}
