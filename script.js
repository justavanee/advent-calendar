(() => {
'use strict';

const $ = selector => document.querySelector(selector);
const el = (tag, props) => Object.assign(document.createElement(tag), props);
const calendar = $('#calendar');
const welcome = $('#welcome');
const enterButton = $('#enter-button');
const dialog = $('#recipe-dialog');
const recipeContent = $('#recipe-content');
const page = $('#calendar-page');
const status = $('#loading-status');
const dayList = $('#day-list');
const resetButton = $('#reset-progress');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STORAGE_KEY = 'dessert-village-opened-v1';
const THREE_URLS = [
  'https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.js',
  'https://unpkg.com/three@0.160.1/build/three.module.js',
  'https://esm.sh/three@0.160.1'
];
const COLORS = ['#ac515e', '#56827b', '#cc8c91', '#72864f', '#b88643', '#5685a0'];
const fixedDayOrder = [17, 18, 19, 20, 21, 22, 23, 24, 10, 11, 12, 13, 14, 15, 16, 5, 6, 7, 8, 9, 2, 3, 4, 1];
const tiers = [
  { count: 8, radius: 3.72, platform: 4.65, offset: 0.10 },
  { count: 7, radius: 2.99, platform: 3.83, offset: 0.32 },
  { count: 5, radius: 2.13, platform: 2.98, offset: -0.12 },
  { count: 3, radius: 1.25, platform: 2.08, offset: 0.12 },
  { count: 1, radius: 0, platform: 1.02, offset: 0 }
];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const dayAriaLabel = (day, isOpen) => `Day ${day}, ${isOpen ? 'discovered, view recipe' : 'open house'}`;

let recipes = [];
let opened = new Set();
let sceneController = null;
let busy = false;
let dialogReturnFocus = null;
const dayButtons = new Map();

const progressCount = el('p', { id: 'progress-count', className: 'progress-count' });
progressCount.setAttribute('role', 'status');
progressCount.setAttribute('aria-live', 'polite');
const progressHint = el('p', { className: 'scene-hint', textContent: "Click on a door to find out what's behind it!" });
$('.scene-card').append(progressCount, progressHint);

function houseColor(day) {
  const i = fixedDayOrder.indexOf(day);
  return i === 23 ? '#a74356' : COLORS[i % COLORS.length];
}

function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) opened = new Set(saved.filter(day => Number.isInteger(day) && day >= 1 && day <= 24));
  } catch {}
}
function saveProgress() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...opened])); } catch {}
}
function updateProgress() {
  progressCount.textContent = `${opened.size} of 24 opened`;
  progressHint.classList.toggle('is-hidden', opened.size > 0);
  resetButton.disabled = !opened.size || busy;
  for (const [day, button] of dayButtons) button.setAttribute('aria-label', dayAriaLabel(day, opened.has(day)));
}
function makeDayList() {
  dayList.replaceChildren();
  for (const { day } of recipes) {
    const button = el('button', { type: 'button', textContent: day });
    button.addEventListener('click', () => revealRecipe(day, button, true));
    dayButtons.set(day, button);
    dayList.append(button);
  }
  updateProgress();
}
function showMessage(text) { status.textContent = text; status.hidden = !text; }

async function loadRecipes() {
  let data;
  try {
    const response = await fetch('./recipes.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    console.warn('fetch(recipes.json) failed, using recipes.js instead:', error);
    data = window.RECIPES;
  }
  if (!Array.isArray(data) || data.length !== 24 || new Set(data.map(r => r.day)).size !== 24 || !data.every(r => Number.isInteger(r.day) && r.day >= 1 && r.day <= 24)) {
    throw new Error('Expected exactly one recipe for each day from 1 to 24.');
  }
  recipes = [...data].sort((a, b) => a.day - b.day);
  readProgress();
  makeDayList();
}

function createVillage(THREE) {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D village. Use left and right arrow keys to rotate, up and down to move the view, plus and minus to zoom.');
  calendar.replaceChildren(canvas);

  const camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 80);
  const village = new THREE.Group();
  const sun = new THREE.DirectionalLight(0xfff1d9, 2.35);
  sun.position.set(-8, 15, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 8, bottom: -8, near: 1, far: 35 });
  sun.shadow.normalBias = .035;
  sun.target.position.set(0, 3.5, 0);
  const fill = new THREE.DirectionalLight(0xd8edff, .7);
  fill.position.set(6, 7, -8);
  scene.add(village, new THREE.HemisphereLight(0xfffaf1, 0x91a9ae, 2.0), sun, sun.target, fill);

  const materials = new Map();
  function material(color) {
    if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .84 }));
    return materials.get(color);
  }
  const snow = material('#fffdf4');
  const wood = material('#c4a582');
  const cream = material('#f5e4c8');
  const gold = material('#d5a453');
  const darkGreen = material('#426d58');
  const treeGreen = material('#63816b');
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const sphere = new THREE.SphereGeometry(1, 10, 7);
  const cone = new THREE.ConeGeometry(1, 1, 14);
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 64);
  const smallCylinder = new THREE.CylinderGeometry(1, 1, 1, 20);
  const houses = new Map();
  const DEFAULT_ANGLE = .20, DEFAULT_ZOOM = 1, TARGET_Y = 3.75, OPEN_ANGLE = -Math.PI * .62;
  const PAN_MIN = -3.8, PAN_MAX = 4.6;
  let angle = DEFAULT_ANGLE, zoom = DEFAULT_ZOOM, panY = 0;
  let width = 1, height = 1;
  let raf = 0, disposed = false, motionId = 0;

  function mesh(parent, geometry, mat, x, y, z, sx = 1, sy = 1, sz = 1, shadows = true) {
    const object = new THREE.Mesh(geometry, mat);
    object.position.set(x, y, z);
    object.scale.set(sx, sy, sz);
    object.castShadow = shadows;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  }
  const box = (p, mat, x, y, z, sx, sy, sz) => mesh(p, cube, mat, x, y, z, sx, sy, sz);
  const ball = (p, mat, x, y, z, sx, sy, sz) => mesh(p, sphere, mat, x, y, z, sx, sy, sz, false);
  const shade = (color, amount) => new THREE.Color(color).multiplyScalar(amount);

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-.59, 0); gableShape.lineTo(.59, 0); gableShape.lineTo(0, .57); gableShape.closePath();
  const gableGeometry = new THREE.ExtrudeGeometry(gableShape, { depth: .98, bevelEnabled: false });
  gableGeometry.translate(0, 0, -.49);

  function createDoorTexture(day, color) {
    const art = el('canvas', { width: 520, height: 500 });
    const ctx = art.getContext('2d');
    const texture = new THREE.CanvasTexture(art);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const paint = drawing => {
      ctx.fillStyle = color; ctx.fillRect(0, 0, art.width, art.height);
      ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(0, 0, art.width, art.height);
      if (drawing) {
        const dw = art.height * drawing.width / drawing.height;
        ctx.drawImage(drawing, (art.width - dw) / 2, 0, dw, art.height);
        ctx.getImageData(0, 0, 1, 1);
      }
      texture.needsUpdate = true; invalidate();
    };
    ctx.fillStyle = color; ctx.fillRect(0, 0, art.width, art.height);
    const drawing = new Image();
    drawing.onload = () => { try { paint(drawing); } catch { paint(); } };
    drawing.onerror = () => paint();
    drawing.src = `doors/door${day}.png`;
    return texture;
  }

  function createHouse(day, theta, isTop) {
    const color = houseColor(day);
    const house = new THREE.Group();
    house.userData.day = day;
    const wall = material(color);
    const darker = new THREE.MeshStandardMaterial({ color: shade(color, .72), roughness: .8 });
    [
      [-.515, .52, 0, .15, 1.04, 1.0], [.515, .52, 0, .15, 1.04, 1.0], [0, .52, -.445, 1.04, 1.04, .11],
      [0, 1.0, .445, 1.04, .08, .11], [-.48, .5, .445, .07, 1.0, .11], [.48, .5, .445, .07, 1.0, .11],
      [0, .055, .445, 1.04, .11, .11]
    ].forEach(args => box(house, wall, ...args));
    box(house, darker, 0, .06, 0, 1.03, .1, .85);
    mesh(house, gableGeometry, wall, 0, 1.04, 0);
    const glow = new THREE.MeshStandardMaterial({ color: '#d8aa72', emissive: '#ffb950', emissiveIntensity: .02 });
    box(house, glow, 0, .535, .29, .89, .85, .035);
    [
      [0, .16, .41, .88, .09, .17], [-.45, .535, .52, .045, .87, .055],
      [.45, .535, .52, .045, .87, .055], [0, .965, .52, .94, .045, .055]
    ].forEach(args => box(house, cream, ...args));

    const hinge = new THREE.Group();
    hinge.position.set(-.43, .535, .555);
    house.add(hinge);
    box(hinge, darker, .43, 0, 0, .86, .83, .065);
    const doorTexture = createDoorTexture(day, color);
    const doorMat = new THREE.MeshStandardMaterial({ map: doorTexture, emissive: '#ffffff', emissiveMap: doorTexture, emissiveIntensity: .32, roughness: .9 });
    mesh(hinge, new THREE.PlaneGeometry(.84, .81), doorMat, .43, 0, .034, 1, 1, 1, false);
    ball(hinge, gold, .78, .02, .065, .035, .035, .035);

    const pitch = Math.atan2(.57, .59);
    const slope = Math.hypot(.59, .57) + .16;
    for (const side of [-1, 1]) {
      const roof = new THREE.Group();
      roof.position.set(side * .335, 1.31, 0);
      roof.rotation.z = -side * pitch;
      house.add(roof);
      box(roof, darker, 0, 0, 0, slope, .09, 1.20);
      box(roof, snow, 0, .075, 0, slope + .035, .10, 1.22);
      for (let n = 0; n < 5; n++) ball(roof, snow, -.37 + n * .18, .036, .62, .105, .08, .055);
    }

    const numCanvas = el('canvas', { width: 256, height: 256 });
    const nctx = numCanvas.getContext('2d');
    Object.assign(nctx, { fillStyle: '#fff5df', strokeStyle: '#fff5df', textAlign: 'center', textBaseline: 'middle', font: '900 190px "Playfair Display", Georgia, serif', lineWidth: 9, lineJoin: 'round' });
    nctx.strokeText(String(day), 128, 140);
    nctx.fillText(String(day), 128, 140);
    const numTexture = new THREE.CanvasTexture(numCanvas);
    numTexture.colorSpace = THREE.SRGBColorSpace;
    const numPlane = new THREE.Mesh(new THREE.PlaneGeometry(.44, .44), new THREE.MeshBasicMaterial({ map: numTexture, transparent: true, toneMapped: false }));
    numPlane.position.set(0, 1.22, .497);
    house.add(numPlane);

    if (day % 2 === 0 || isTop) {
      box(house, wall, .30, 1.52, -.20, .20, .46, .22);
      box(house, snow, .30, 1.77, -.20, .26, .08, .27);
    }
    if (isTop) {
      const star = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 ? .095 : .22;
        star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
      }
      star.closePath();
      mesh(house, new THREE.ExtrudeGeometry(star, { depth: .045, bevelEnabled: false }), gold, 0, 1.98, .04);
    }
    houses.set(day, { hinge, glow, theta });
    return house;
  }

  function createTree(size) {
    const tree = new THREE.Group();
    mesh(tree, smallCylinder, wood, 0, .12, 0, .07, .24, .07);
    for (let i = 0; i < 3; i++) {
      const r = .31 - i * .065;
      const y = .33 + i * .26;
      mesh(tree, cone, i % 2 ? treeGreen : darkGreen, 0, y, 0, r, .55, r);
      mesh(tree, cone, snow, 0, y + .12, 0, r * .70, .37, r * .70, false);
    }
    tree.scale.setScalar(size);
    return tree;
  }

  let index = 0;
  tiers.forEach((tier, level) => {
    const y = level * 1.70;
    mesh(village, cylinder, wood, 0, y - .13, 0, tier.platform, .24, tier.platform);
    mesh(village, cylinder, snow, 0, y + .005, 0, tier.platform + .045, .13, tier.platform + .045);
    const scallops = Math.max(12, Math.round(tier.platform * 16));
    for (let n = 0; n < scallops; n++) {
      const a = n * Math.PI * 2 / scallops;
      ball(village, snow, Math.sin(a) * tier.platform, y - .015, Math.cos(a) * tier.platform, .12, .085, .12);
    }
    if (level < tiers.length - 1) {
      const r = tiers[level + 1].platform * .65;
      mesh(village, cylinder, wood, 0, y + .84, 0, r, 1.55, r);
    }
    const isTop = tier.count === 1;
    for (let i = 0; i < tier.count; i++, index++) {
      const theta = i * Math.PI * 2 / tier.count + tier.offset;
      const house = createHouse(fixedDayOrder[index], theta, isTop);
      house.position.set(Math.sin(theta) * tier.radius, y + .065, Math.cos(theta) * tier.radius);
      house.rotation.y = theta;
      village.add(house);
      if (isTop) continue;
      const treeAngle = theta + Math.PI / tier.count;
      const treeRadius = tier.radius + .18;
      const tree = createTree(.95 + (i % 3) * .14);
      tree.position.set(Math.sin(treeAngle) * treeRadius, y + .07, Math.cos(treeAngle) * treeRadius);
      village.add(tree);
    }
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.ShadowMaterial({ opacity: .16 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -.265; ground.receiveShadow = true;
  scene.add(ground);

  const viewHalfHeight = () => Math.max(5.9, 5.2 / (width / height)) / zoom;
  function render() {
    raf = 0;
    if (disposed) return;
    const aspect = width / height;
    const halfH = viewHalfHeight();
    Object.assign(camera, { left: -halfH * aspect, right: halfH * aspect, top: halfH, bottom: -halfH });
    camera.updateProjectionMatrix();
    const ty = TARGET_Y + panY;
    camera.position.set(Math.sin(angle) * 20, ty + 5.5, Math.cos(angle) * 20);
    camera.lookAt(0, ty, 0);
    renderer.render(scene, camera);
  }
  function invalidate() { if (!raf && !disposed) raf = requestAnimationFrame(render); }
  function resize() {
    width = Math.max(1, calendar.clientWidth); height = Math.max(1, calendar.clientHeight);
    renderer.setSize(width, height, false); invalidate();
  }
  const observer = new ResizeObserver(resize); observer.observe(calendar); resize();

  function tween(duration, onUpdate, id = null) {
    if (reducedMotion || !duration) { onUpdate(1); invalidate(); return Promise.resolve(); }
    return new Promise(resolve => {
      const start = performance.now();
      function step(now) {
        if (disposed || (id !== null && motionId !== id)) { resolve(); return; }
        const t = clamp((now - start) / duration, 0, 1);
        onUpdate(t * t * (3 - 2 * t)); invalidate();
        if (t < 1) requestAnimationFrame(step); else resolve();
      }
      requestAnimationFrame(step);
    });
  }
  function turnTo(next, duration = 430) {
    const id = ++motionId;
    const from = angle;
    const difference = Math.atan2(Math.sin(next - from), Math.cos(next - from));
    return tween(duration, t => { angle = from + difference * t; }, id);
  }
  function changeZoom(delta) { zoom = clamp(zoom + delta, .8, 2.4); invalidate(); }
  function movePan(delta) { panY = clamp(panY + delta, PAN_MIN, PAN_MAX); invalidate(); }
  function resetView() { zoom = DEFAULT_ZOOM; panY = 0; return turnTo(DEFAULT_ANGLE); }
  function setOpened(day, value) {
    const { hinge, glow } = houses.get(day);
    hinge.rotation.y = value ? OPEN_ANGLE : 0;
    glow.emissiveIntensity = value ? .65 : .02;
    invalidate();
  }
  function openDoor(day) {
    const { hinge, glow } = houses.get(day);
    const from = hinge.rotation.y;
    glow.emissiveIntensity = .65;
    return tween(620, t => { hinge.rotation.y = from + (OPEN_ANGLE - from) * t; });
  }
  const focusDay = day => turnTo(houses.get(day).theta, 580);
  for (const day of opened) setOpened(day, true);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function hitDay(event) {
    if (raf) { cancelAnimationFrame(raf); render(); }
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    for (let object = raycaster.intersectObject(village, true)[0]?.object; object && object !== village; object = object.parent) {
      if (object.userData.day) return object.userData.day;
    }
    return null;
  }
  function hover(event) {
    if (event.pointerType !== 'mouse' || busy) return;
    canvas.style.cursor = hitDay(event) ? 'pointer' : 'grab';
  }

  let gesture = null;
  canvas.addEventListener('pointerdown', event => {
    if (busy || !event.isPrimary || event.button !== 0) return;
    ++motionId;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, angle, panY, dragged: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!gesture) { hover(event); return; }
    if (event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (Math.hypot(dx, dy) > 7) gesture.dragged = true;
    if (!gesture.dragged) return;
    canvas.classList.add('dragging');
    angle = gesture.angle - dx * .012;
    panY = clamp(gesture.panY + dy * (2 * viewHalfHeight() / height) / .96, PAN_MIN, PAN_MAX);
    invalidate();
  });
  canvas.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const { dragged } = gesture;
    cancelGesture();
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (dragged) return;
    const day = hitDay(event);
    if (day) revealRecipe(day, canvas, false);
  });
  function cancelGesture() { gesture = null; canvas.classList.remove('dragging'); }
  canvas.addEventListener('pointercancel', cancelGesture);
  canvas.addEventListener('lostpointercapture', cancelGesture);
  canvas.addEventListener('wheel', event => { event.preventDefault(); changeZoom(event.deltaY < 0 ? .08 : -.08); }, { passive: false });
  canvas.addEventListener('keydown', event => {
    if (busy) return;
    const actions = { ArrowLeft: () => turnTo(angle - .42), ArrowRight: () => turnTo(angle + .42), ArrowUp: () => movePan(.7), ArrowDown: () => movePan(-.7), '+': () => changeZoom(.15), '=': () => changeZoom(.15), '-': () => changeZoom(-.15), Home: resetView };
    if (actions[event.key]) { event.preventDefault(); actions[event.key](); }
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault(); disposed = true; observer.disconnect(); if (raf) cancelAnimationFrame(raf);
    sceneController = createFallbackVillage();
    setControlsEnabled(false);
  });
  render();
  return {
    focusDay, openDoor, setOpened, resetView,
    rotate: direction => turnTo(angle + direction * .42),
    zoom: changeZoom, pan: movePan,
    is3D: true
  };
}

function createFallbackVillage() {
  const root = el('div', { className: 'fallback-village' });
  const buttons = new Map();
  let index = 0;
  for (const tier of tiers) {
    const row = el('div', { className: 'fallback-tier' });
    for (let i = 0; i < tier.count; i++) {
      const day = fixedDayOrder[index++];
      const button = el('button', { type: 'button', className: 'fallback-house' });
      button.style.setProperty('--house', houseColor(day));
      const door = el('span', { className: 'fallback-door' });
      door.setAttribute('aria-hidden', 'true');
      button.append(door);
      button.addEventListener('click', () => revealRecipe(day, button, false));
      buttons.set(day, button);
      row.append(button);
    }
    root.append(row);
  }
  calendar.replaceChildren(root);
  function setOpened(day, value) {
    const button = buttons.get(day);
    button.classList.toggle('is-open', value);
    button.setAttribute('aria-label', dayAriaLabel(day, value));
  }
  for (const day of fixedDayOrder) setOpened(day, opened.has(day));
  return { is3D: false, setOpened, focusDay: async () => {}, openDoor: async day => setOpened(day, true) };
}

const controlActions = {
  'rotate-left': () => sceneController.rotate(-1),
  'rotate-right': () => sceneController.rotate(1),
  'pan-up': () => sceneController.pan(.8),
  'pan-down': () => sceneController.pan(-.8),
  'zoom-in': () => sceneController.zoom(.15),
  'zoom-out': () => sceneController.zoom(-.15),
  'reset-view': () => sceneController.resetView()
};
function setControlsEnabled(enabled) {
  for (const id in controlActions) document.getElementById(id).disabled = !enabled || busy;
}
async function importThree() {
  let lastError;
  for (const url of THREE_URLS) {
    try {
      return await Promise.race([
        import(url),
        delay(15000).then(() => { throw new Error(`Timed out loading ${url}`); })
      ]);
    } catch (error) { lastError = error; console.warn('Could not load Three.js from', url, error); }
  }
  throw lastError;
}
async function startScene() {
  try {
    sceneController = createVillage(await importThree());
    showMessage('');
    setControlsEnabled(true);
  } catch (error) {
    console.error('3D scene unavailable:', error);
    sceneController = createFallbackVillage();
    showMessage('3D could not start (see the browser console). Showing the flat village instead.');
    setControlsEnabled(false);
  }
}

async function revealRecipe(day, focusTarget, turnFirst) {
  const recipe = recipes.find(r => r.day === day);
  if (!recipe || busy || dialog.open) return;
  const refresh = () => { updateProgress(); setControlsEnabled(Boolean(sceneController?.is3D)); };
  busy = true; refresh();
  try {
    if (turnFirst && sceneController) await sceneController.focusDay(day);
    if (!opened.has(day)) {
      if (sceneController) await sceneController.openDoor(day);
      opened.add(day); saveProgress();
    }
    sceneController?.setOpened(day, true);
    openRecipe(recipe, focusTarget);
  } catch (error) {
    console.warn(error); opened.add(day); saveProgress(); openRecipe(recipe, focusTarget);
  } finally {
    busy = false; refresh();
  }
}
function appendList(parent, title, items, ordered = false) {
  const list = el(ordered ? 'ol' : 'ul', { className: 'recipe-list' });
  list.append(...items.map(item => el('li', { textContent: item })));
  parent.append(el('h3', { textContent: title }), list);
}
function openRecipe(recipe, focusTarget) {
  const { day } = recipe;
  dialogReturnFocus = focusTarget;

  const doorPane = el('div', { className: 'recipe-door' });
  const doorPanel = el('div', { className: 'door-panel' });
  const doorArt = el('img', { src: `doors/door${day}.png`, alt: `Door illustration for day ${day}` });
  doorArt.addEventListener('error', () => doorPane.remove());
  const knob = el('span', { className: 'door-knob' });
  knob.setAttribute('aria-hidden', 'true');
  doorPanel.append(doorArt, knob);
  doorPane.append(doorPanel);
  const dayLabel = el('p', { className: 'door-day' });
  dayLabel.append(el('span', { textContent: 'Day' }), el('strong', { textContent: day }));
  const head = el('div', { className: 'recipe-head' });
  head.append(doorPane, dayLabel);

  const photo = el('div', { className: 'recipe-photo' });
  const photoImg = el('img', { alt: recipe.name });
  const photoFiles = [`door${day}.jpeg`, `door${day}.jpg`, `door${day}.png`, `dessert${day}.jpeg`, `dessert${day}.jpg`];
  const tryPhoto = () => { const file = photoFiles.shift(); if (file) photoImg.src = `desserts/${file}`; else photo.remove(); };
  photoImg.addEventListener('error', tryPhoto);
  tryPhoto();
  photo.append(photoImg);

  const left = el('div', { className: 'recipe-left' });
  left.style.setProperty('--house', houseColor(day));
  left.append(head, photo, el('p', { className: 'recipe-meta', textContent: `${recipe.prepTime} · ${recipe.difficulty}` }));

  const body = el('div', { className: 'recipe-body' });
  body.append(
    el('h2', { id: 'recipe-title', className: 'recipe-heading', textContent: recipe.name }),
    el('p', { textContent: recipe.description })
  );
  appendList(body, 'Ingredients', recipe.ingredients);
  appendList(body, 'Instructions', recipe.instructions, true);

  const layout = el('div', { className: 'recipe-layout' });
  layout.append(left, body);
  recipeContent.replaceChildren(layout);
  dialog.showModal();
  dialog.scrollTop = 0;
}

$('#close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
  dialogReturnFocus = null;
});
for (const [id, action] of Object.entries(controlActions)) {
  document.getElementById(id).addEventListener('click', () => { if (!busy && sceneController?.is3D) action(); });
}
resetButton.addEventListener('click', () => {
  if (busy || !opened.size) return;
  opened.clear(); saveProgress();
  for (const day of fixedDayOrder) sceneController?.setOpened(day, false);
  updateProgress();
});

function makeSnow() {
  if (reducedMotion) return;
  const snow = $('#snow');
  for (let i = 0; i < 35; i++) {
    const flake = el('span', { className: 'flake', textContent: i % 3 === 0 ? '✳' : '❄' });
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.fontSize = `${7 + Math.random() * 12}px`;
    snow.append(flake);
    if (window.gsap) {
      window.gsap.fromTo(flake, { y: -30, opacity: 0 }, { y: window.innerHeight + 60, x: Math.random() * 70 - 35, opacity: .65, duration: 7 + Math.random() * 9, delay: Math.random() * -15, repeat: -1, ease: 'none' });
    } else {
      flake.style.animation = `snowfall ${7 + Math.random() * 9}s ${Math.random() * -15}s linear infinite`;
    }
  }
}
function enterCalendar() {
  enterButton.disabled = true;
  const finish = () => { welcome.remove(); page.inert = false; page.focus(); };
  if (reducedMotion) { finish(); return; }
  if (!window.gsap) { welcome.classList.add('leaving'); setTimeout(finish, 650); return; }
  window.gsap.timeline({ onComplete: finish })
    .to('.welcome-content', { opacity: 0, y: -20, duration: .18 })
    .to('.panel-left', { xPercent: -110, rotation: -3, duration: .62, ease: 'power2.inOut' }, '-=.05')
    .to('.panel-right', { xPercent: 110, rotation: 3, duration: .62, ease: 'power2.inOut' }, '<');
  welcome.style.background = 'transparent';
}
enterButton.addEventListener('click', enterCalendar);

async function init() {
  makeSnow();
  try {
    await loadRecipes();
  } catch (error) {
    console.error(error);
    $('#welcome-status').textContent = 'Could not load the recipes. Keep recipes.json and recipes.js next to index.html.';
    return;
  }
  $('#welcome-status').hidden = true;
  enterButton.disabled = false;
  try { await Promise.race([document.fonts.load('700 76px "Playfair Display"'), delay(1500)]); } catch {}
  await startScene();
}
init();
})();
