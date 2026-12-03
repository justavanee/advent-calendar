// The Christmas Dessert Village — wrapped in a function so nothing collides with window globals.
(() => {
'use strict';

// 01 — State and utilities
const calendar = document.querySelector('#calendar');
const welcome = document.querySelector('#welcome');
const enterButton = document.querySelector('#enter-button');
const dialog = document.querySelector('#recipe-dialog');
const recipeContent = document.querySelector('#recipe-content');
const page = document.querySelector('#calendar-page');
const status = document.querySelector('#loading-status');
const dayList = document.querySelector('#day-list');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const STORAGE_KEY = 'dessert-village-opened-v1';
const SHOW_DOOR_NUMBERS = false; // small day number on each door
const THREE_URLS = [
  'https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.js',
  'https://unpkg.com/three@0.160.1/build/three.module.js',
  'https://esm.sh/three@0.160.1'
];
// Pictures shown inside a house once its door is open. Drop a real photo at the path to replace the drawn picture.
const DOOR_IMAGES = {};
const COLORS = ['#ac515e', '#56827b', '#cc8c91', '#72864f', '#b88643', '#5685a0'];
// Bottom to top: 8 + 7 + 5 + 3 + 1 = 24 houses. Day 1 is the top house, day 24 the last house on the bottom tier.
const fixedDayOrder = [17, 18, 19, 20, 21, 22, 23, 24, 10, 11, 12, 13, 14, 15, 16, 5, 6, 7, 8, 9, 2, 3, 4, 1];
// House colour for a day (same colours the 3D houses use), so the recipe card can show the door on its own colour.
function houseColor(day) {
  const i = fixedDayOrder.indexOf(day);
  return i === 23 ? '#a74356' : COLORS[i % COLORS.length];
}
const tiers = [
  { count: 8, radius: 3.72, platform: 4.65, offset: 0.10 },
  { count: 7, radius: 2.99, platform: 3.83, offset: 0.32 },
  { count: 5, radius: 2.13, platform: 2.98, offset: -0.12 },
  { count: 3, radius: 1.25, platform: 2.08, offset: 0.12 },
  { count: 1, radius: 0, platform: 1.02, offset: 0 }
];
let recipes = [];
let opened = new Set();
let sceneController = null;
let busy = false;
let dialogReturnFocus = null;
const dayButtons = new Map();
// Text count of opened houses (also announced to screen readers).
const progressCount = document.createElement('p');
progressCount.id = 'progress-count'; progressCount.className = 'progress-count';
progressCount.setAttribute('role', 'status'); progressCount.setAttribute('aria-live', 'polite');
const progressHint = document.createElement('p');
progressHint.className = 'scene-hint'; progressHint.textContent = "Click on a door to find out what's behind it!";
document.querySelector('.scene-card')?.append(progressCount, progressHint);
const controlIds = ['rotate-left', 'rotate-right', 'pan-up', 'pan-down', 'zoom-in', 'zoom-out', 'reset-view'];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) opened = new Set(saved.filter(day => Number.isInteger(day) && day >= 1 && day <= 24));
  } catch { /* works without storage */ }
}
function saveProgress() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...opened])); } catch { /* session-only progress */ }
}
function updateProgress() {
  progressCount.textContent = `${opened.size} of 24 opened`;
  progressHint.classList.toggle('is-hidden', opened.size > 0); // the tip fades away once a door has been opened
  document.querySelector('#reset-progress').disabled = !opened.size || busy;
  for (const [day, button] of dayButtons) {
    button.setAttribute('aria-label', `Day ${day}, ${opened.has(day) ? 'discovered, view recipe' : 'open house'}`);
  }
}
function makeDayList() {
  dayList.replaceChildren();
  for (const recipe of recipes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = recipe.day;
    button.addEventListener('click', () => revealRecipe(recipe.day, button, true));
    dayButtons.set(recipe.day, button);
    dayList.append(button);
  }
  updateProgress();
}
function showMessage(text) { status.textContent = text; status.hidden = !text; }

// 02 — Load recipes.json (falls back to recipes.js when fetch is unavailable, e.g. file://)
async function loadRecipes() {
  let data = null;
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

// 03 — Three.js scene. All models are built with JavaScript geometry.
function createVillage(THREE) {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D village. Use left and right arrow keys to rotate, up and down to move the view, plus and minus to zoom.');
  calendar.replaceChildren(canvas);

  const camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 80);
  const village = new THREE.Group();
  scene.add(village);
  scene.add(new THREE.HemisphereLight(0xfffaf1, 0x91a9ae, 2.0));
  const sun = new THREE.DirectionalLight(0xfff1d9, 2.35);
  sun.position.set(-8, 15, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 8, bottom: -8, near: 1, far: 35 });
  sun.shadow.normalBias = .035;
  sun.target.position.set(0, 3.5, 0);
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xd8edff, .7);
  fill.position.set(6, 7, -8);
  scene.add(fill);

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
  const ribbon = material('#ac414d');
  const windowMat = new THREE.MeshStandardMaterial({ color: '#ffd488', emissive: '#ffb14d', emissiveIntensity: .18, roughness: .6 });
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const sphere = new THREE.SphereGeometry(1, 10, 7);
  const cone = new THREE.ConeGeometry(1, 1, 14);
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 64);
  const smallCylinder = new THREE.CylinderGeometry(1, 1, 1, 20);
  const torus = new THREE.TorusGeometry(1, .17, 8, 24);
  const houses = new Map();
  let angle = .20;
  const DEFAULT_ZOOM = 1; // starting zoom
  let zoom = DEFAULT_ZOOM;
  let panY = 0; // moves the view up (+) and down (-) the village
  let width = 1, height = 1;
  let raf = 0, disposed = false, motionId = 0;
  const target = new THREE.Vector3(0, 3.75, 0);

  function mesh(parent, geometry, mat, x, y, z, sx = 1, sy = 1, sz = 1, shadows = true) {
    const object = new THREE.Mesh(geometry, mat);
    object.position.set(x, y, z);
    object.scale.set(sx, sy, sz);
    object.castShadow = shadows;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  }
  const box = (p, mat, x, y, z, sx, sy, sz, shadows = true) => mesh(p, cube, mat, x, y, z, sx, sy, sz, shadows);
  const ball = (p, mat, x, y, z, sx, sy, sz, shadows = false) => mesh(p, sphere, mat, x, y, z, sx, sy, sz, shadows);
  function ring(p, mat, x, y, z, size) { return mesh(p, torus, mat, x, y, z, size, size, size, false); }
  function shade(color, amount) { return new THREE.Color(color).multiplyScalar(amount); }

  // A flat triangular shape becomes a solid gable when extruded in Z.
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-.59, 0); gableShape.lineTo(.59, 0); gableShape.lineTo(0, .57); gableShape.closePath();
  const gableGeometry = new THREE.ExtrudeGeometry(gableShape, { depth: .98, bevelEnabled: false });
  gableGeometry.translate(0, 0, -.49);

  // Door face. If doors/door<day>.png exists it fills the whole door (so the number is part of the drawing);
  // otherwise the door is the house colour with a small number.
  function createDoorTexture(day, color) {
    const art = document.createElement('canvas');
    art.width = 520; art.height = 500; // same shape as the (wider) door panel
    const ctx = art.getContext('2d');
    const texture = new THREE.CanvasTexture(art);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    function plainDoor() {
      ctx.fillStyle = color; ctx.fillRect(0, 0, art.width, art.height);
      ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(0, 0, art.width, art.height);
      if (SHOW_DOOR_NUMBERS) {
        ctx.fillStyle = '#fff5df';
        ctx.font = 'bold 120px "Playfair Display", Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(day), art.width / 2, art.height * .52);
      }
      texture.needsUpdate = true; invalidate();
    }
    ctx.fillStyle = color; ctx.fillRect(0, 0, art.width, art.height); // colour shows until the drawing loads
    // The drawing is loaded from the path doors/door<day>.png and placed on top of the coloured door.
    const sources = [`doors/door${day}.png`];
    const tryNext = () => {
      const src = sources.shift();
      if (!src) { plainDoor(); return; }
      const drawing = new Image();
      drawing.onload = () => {
        try {
          ctx.clearRect(0, 0, art.width, art.height);
          ctx.fillStyle = color; ctx.fillRect(0, 0, art.width, art.height); // house colour stays underneath
          ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(0, 0, art.width, art.height);
          const dw = art.height * drawing.width / drawing.height; ctx.drawImage(drawing, (art.width - dw) / 2, 0, dw, art.height); // drawing sits on top, stretched to the whole door
          ctx.getImageData(0, 0, 1, 1); // throws if the browser blocks the file
          texture.needsUpdate = true; invalidate();
        } catch (error) { tryNext(); }
      };
      drawing.onerror = tryNext;
      drawing.src = src;
    };
    tryNext();
    return texture;
  }
  // Picture inside the house: a drawn illustration first, replaced by the photo if the image file exists.
  function drawDessertArt(ctx, w, h) {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const bg = ctx.createRadialGradient(w / 2, h * .42, 20, w / 2, h * .5, h * .75);
    bg.addColorStop(0, '#fbeccd'); bg.addColorStop(1, '#d9a86c');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b9895a'; ctx.fillRect(0, h * .80, w, h * .20);
    ctx.fillStyle = '#c99d6b'; ctx.fillRect(0, h * .80, w, 5);
    const glass = (cx, top, bottom, topW, botW) => {
      const shape = () => { ctx.beginPath(); ctx.moveTo(cx - topW / 2, top); ctx.lineTo(cx + topW / 2, top); ctx.lineTo(cx + botW / 2, bottom); ctx.lineTo(cx - botW / 2, bottom); ctx.closePath(); };
      ctx.save(); shape(); ctx.clip();
      const H = bottom - top;
      const layer = (from, to, color) => { ctx.fillStyle = color; ctx.fillRect(cx - topW, top + H * from, topW * 2, H * (to - from) + 1); };
      layer(.70, 1, '#8a5a34'); layer(.46, .70, '#fbf3e3'); layer(.34, .46, '#8a5a34'); layer(.08, .34, '#fbf3e3');
      for (let i = 0; i < 90; i++) { // crumb speckles
        const y = rnd() < .5 ? top + H * (.70 + rnd() * .30) : top + H * (.34 + rnd() * .12);
        ctx.fillStyle = rnd() < .5 ? '#a8723f' : '#6b4226';
        ctx.beginPath(); ctx.arc(cx + (rnd() - .5) * botW * .95, y, 1.5 + rnd() * 2.6, 0, 7); ctx.fill();
      }
      ctx.restore();
      ctx.lineWidth = 4; ctx.strokeStyle = '#ffffffcc'; shape(); ctx.stroke();
      ctx.fillStyle = '#ffffff55'; ctx.fillRect(cx - topW / 2 + 12, top + 10, 9, H - 22);
    };
    glass(w * .30, h * .42, h * .80, w * .31, w * .24);
    glass(w * .70, h * .42, h * .80, w * .31, w * .24);
    // cream dollops
    ctx.fillStyle = '#fffaf0';
    for (const cx of [w * .30, w * .70]) { ctx.beginPath(); ctx.ellipse(cx, h * .405, w * .125, h * .035, 0, 0, 7); ctx.fill(); }
    // gingerbread man standing in the left cup
    const gx = w * .30, gy = h * .275;
    ctx.fillStyle = '#a8683a';
    ctx.beginPath(); ctx.arc(gx, gy - 28, 17, 0, 7); ctx.fill();
    ctx.fillRect(gx - 14, gy - 14, 28, 44);
    ctx.fillRect(gx - 38, gy - 10, 76, 15);
    ctx.fillRect(gx - 14, gy + 26, 11, 30); ctx.fillRect(gx + 3, gy + 26, 11, 30);
    ctx.fillStyle = '#fffaf0';
    for (const [x, y] of [[-6, -31], [6, -31], [0, -4], [0, 10]]) { ctx.beginPath(); ctx.arc(gx + x, gy + y, 2.6, 0, 7); ctx.fill(); }
    ctx.strokeStyle = '#fffaf0'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(gx, gy - 24, 7, .2, Math.PI - .2); ctx.stroke();
    // biscuit crumbs and a star on the right cup
    ctx.fillStyle = '#8a5a34';
    for (let i = 0; i < 16; i++) { ctx.beginPath(); ctx.arc(w * .70 + (rnd() - .5) * w * .20, h * .395 + (rnd() - .5) * 8, 2 + rnd() * 3, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#d5a453'; ctx.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 9 : 20; ctx.lineTo(w * .70 + Math.cos(a) * r, h * .30 + Math.sin(a) * r); }
    ctx.closePath(); ctx.fill();
    // soft snow dots
    ctx.fillStyle = '#ffffffaa';
    for (let i = 0; i < 26; i++) { ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h * .72, 1.5 + rnd() * 2.5, 0, 7); ctx.fill(); }
  }
  function createPictureTexture(day) {
    const art = document.createElement('canvas'); art.width = 496; art.height = 512;
    const ctx = art.getContext('2d');
    drawDessertArt(ctx, art.width, art.height);
    const texture = new THREE.CanvasTexture(art);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const photo = new Image();
    photo.onload = () => {
      try {
        const scale = Math.max(art.width / photo.width, art.height / photo.height); // "cover" crop
        const w = photo.width * scale, h = photo.height * scale;
        ctx.drawImage(photo, (art.width - w) / 2, (art.height - h) / 2, w, h);
        ctx.getImageData(0, 0, 1, 1); // throws if the canvas is tainted (e.g. opened from file://)
        texture.needsUpdate = true; invalidate();
      } catch (error) {
        console.warn('Photo for day', day, 'needs a web server; keeping the drawn picture.', error);
        drawDessertArt(ctx, art.width, art.height); texture.needsUpdate = true; invalidate();
      }
    };
    photo.src = DOOR_IMAGES[day];
    return texture;
  }
  function createHouse(recipe, color, theta, isTop) {
    const house = new THREE.Group();
    house.userData.day = recipe.day;
    const wall = material(color);
    const darker = new THREE.MeshStandardMaterial({ color: shade(color, .72), roughness: .8 });
    // Hollow front: two side jambs, upper lintel, back and side walls.
    box(house, wall, -.515, .52, 0, .15, 1.04, 1.0);
    box(house, wall, .515, .52, 0, .15, 1.04, 1.0);
    box(house, wall, 0, .52, -.445, 1.04, 1.04, .11);
    box(house, wall, 0, 1.0, .445, 1.04, .08, .11);
    box(house, wall, -.48, .5, .445, .07, 1.0, .11);
    box(house, wall, .48, .5, .445, .07, 1.0, .11);
    box(house, wall, 0, .055, .445, 1.04, .11, .11);
    box(house, darker, 0, .06, 0, 1.03, .1, .85);
    mesh(house, gableGeometry, wall, 0, 1.04, 0);
    // A warm backing becomes visible when the hinge opens.
    const glow = new THREE.MeshStandardMaterial({ color: '#d8aa72', emissive: '#ffb950', emissiveIntensity: .02 });
    box(house, glow, 0, .535, .29, .89, .85, .035);
    let picture = null; // dessert picture, revealed when the door opens
    if (DOOR_IMAGES[recipe.day]) {
      picture = new THREE.Mesh(new THREE.PlaneGeometry(.62, .64), new THREE.MeshBasicMaterial({ map: createPictureTexture(recipe.day), toneMapped: false }));
      picture.position.set(0, .535, .3085); picture.visible = false; house.add(picture);
    }
    box(house, cream, 0, .16, .41, .88, .09, .17);
    // Door frame and left-hand hinge. Door coordinates are local to the hinge.
    box(house, cream, -.45, .535, .52, .045, .87, .055);
    box(house, cream, .45, .535, .52, .045, .87, .055);
    box(house, cream, 0, .965, .52, .94, .045, .055);
    const hinge = new THREE.Group(); hinge.position.set(-.43, .535, .555); house.add(hinge);
    box(hinge, darker, .43, 0, 0, .86, .83, .065);
    const doorTexture = createDoorTexture(recipe.day, color);
    const doorMat = new THREE.MeshStandardMaterial({ map: doorTexture, emissive: '#ffffff', emissiveMap: doorTexture, emissiveIntensity: .32, roughness: .9 });
    mesh(hinge, new THREE.PlaneGeometry(.84, .81), doorMat, .43, 0, .034, 1, 1, 1, false);
    ball(hinge, gold, .78, .02, .065, .035, .035, .035);
    // Two pitched roof panels, each with a raised snow layer.
    const pitch = Math.atan2(.57, .59);
    const slope = Math.hypot(.59, .57) + .16;
    for (const side of [-1, 1]) {
      const roof = new THREE.Group();
      roof.position.set(side * .335, 1.31, 0); roof.rotation.z = -side * pitch; house.add(roof);
      box(roof, darker, 0, 0, 0, slope, .09, 1.20);
      box(roof, snow, 0, .075, 0, slope + .035, .10, 1.22);
      for (let n = 0; n < 5; n++) ball(roof, snow, -.37 + n * .18, .036, .62, .105, .08, .055);
    }
    const lightMat = windowMat.clone(); // inner glow when a door opens
    // Day number where the round window used to be.
    const numCanvas = document.createElement('canvas'); numCanvas.width = numCanvas.height = 256;
    const nctx = numCanvas.getContext('2d');
    nctx.fillStyle = '#fff5df'; nctx.textAlign = 'center'; nctx.textBaseline = 'middle';
    nctx.font = '900 190px "Playfair Display", Georgia, serif';
    nctx.strokeStyle = '#fff5df'; nctx.lineWidth = 9; nctx.lineJoin = 'round'; // extra thickness
    nctx.strokeText(String(recipe.day), 128, 140);
    nctx.fillText(String(recipe.day), 128, 140);
    const numTexture = new THREE.CanvasTexture(numCanvas);
    numTexture.colorSpace = THREE.SRGBColorSpace;
    const numPlane = new THREE.Mesh(new THREE.PlaneGeometry(.44, .44), new THREE.MeshBasicMaterial({ map: numTexture, transparent: true, toneMapped: false }));
    numPlane.position.set(0, 1.22, .497); house.add(numPlane);
    if (recipe.day % 2 === 0 || isTop) {
      box(house, wall, .30, 1.52, -.20, .20, .46, .22);
      box(house, snow, .30, 1.77, -.20, .26, .08, .27);
    }
    if (isTop) {
      // A small gold star distinguishes the top house.
      const star = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 ? .095 : .22;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (!i) star.moveTo(x, y); else star.lineTo(x, y);
      }
      star.closePath();
      mesh(house, new THREE.ExtrudeGeometry(star, { depth: .045, bevelEnabled: false }), gold, 0, 1.98, .04);
    }
    houses.set(recipe.day, { house, hinge, lightMat, glow, picture, theta });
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

  // 04 — Arrange the houses on five circular platforms.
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
      const nextRadius = tiers[level + 1].platform * .65;
      mesh(village, cylinder, wood, 0, y + .84, 0, nextRadius, 1.55, nextRadius);
    }
    for (let i = 0; i < tier.count; i++) {
      const day = fixedDayOrder[index];
      const theta = i * Math.PI * 2 / tier.count + tier.offset;
      const recipe = recipes.find(r => r.day === day);
      const top = tier.count === 1;
      const house = createHouse(recipe, top ? '#a74356' : COLORS[index % COLORS.length], theta, top);
      house.position.set(Math.sin(theta) * tier.radius, y + .065, Math.cos(theta) * tier.radius);
      house.rotation.y = theta; // Face away from the center of the village.
      village.add(house);
      if (!top) {
        const treeAngle = theta + Math.PI / tier.count;
        const tree = createTree(.95 + (i % 3) * .14);
        const treeRadius = tier.radius + .18;
        tree.position.set(Math.sin(treeAngle) * treeRadius, y + .07, Math.cos(treeAngle) * treeRadius);
        village.add(tree);
      }
      index++;
    }
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.ShadowMaterial({ opacity: .16 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -.265; ground.receiveShadow = true; scene.add(ground);

  // 05 — Camera, rendering and input. Render only when something changes.
  function render() {
    raf = 0;
    if (disposed) return;
    const aspect = width / height;
    const halfH = Math.max(5.9, 5.2 / aspect) / zoom;
    camera.left = -halfH * aspect; camera.right = halfH * aspect;
    camera.top = halfH; camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    const distance = 20;
    const ty = target.y + panY;
    camera.position.set(Math.sin(angle) * distance, ty + 5.5, Math.cos(angle) * distance);
    camera.lookAt(target.x, ty, target.z);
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
  const PAN_MIN = -3.8, PAN_MAX = 4.6; // bottom platform .. star on the top house
  function movePan(delta) { panY = clamp(panY + delta, PAN_MIN, PAN_MAX); invalidate(); }
  function resetView() { zoom = DEFAULT_ZOOM; panY = 0; return turnTo(.20); }
  function setOpened(day, value) {
    const item = houses.get(day); if (!item) return;
    item.hinge.rotation.y = value ? -Math.PI * .62 : 0;
    item.lightMat.emissiveIntensity = value ? 1.2 : .18;
    item.glow.emissiveIntensity = value ? .65 : .02;
    if (item.picture) item.picture.visible = value;
    invalidate();
  }
  async function openDoor(day) {
    const item = houses.get(day); if (!item) return;
    const from = item.hinge.rotation.y;
    item.lightMat.emissiveIntensity = 1.2; item.glow.emissiveIntensity = .65;
    if (item.picture) item.picture.visible = true;
    await tween(620, t => { item.hinge.rotation.y = from + (-Math.PI * .62 - from) * t; });
  }
  function focusDay(day) { return turnTo(houses.get(day)?.theta ?? angle, 580); }
  for (const day of opened) setOpened(day, true);

  // Raycasting identifies the nearest visible house under the pointer.
  const raycaster = new THREE.Raycaster(); const pointer = new THREE.Vector2();
  function hitDay(event) {
    if (raf) { cancelAnimationFrame(raf); render(); }
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(village, true)[0];
    if (!hit) return null;
    let object = hit.object;
    while (object && object !== village) {
      if (object.userData.day) return object.userData.day;
      object = object.parent;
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
    if (!gesture || event.pointerId !== gesture.id) { if (!gesture) hover(event); return; }
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (Math.hypot(dx, dy) > 7) gesture.dragged = true;
    if (gesture.dragged) {
      canvas.classList.add('dragging'); angle = gesture.angle - dx * .012;
      const halfH = Math.max(5.9, 5.2 / (width / height)) / zoom; // drag up/down moves the view up/down
      panY = clamp(gesture.panY + dy * (2 * halfH / height) / .96, PAN_MIN, PAN_MAX); invalidate();
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const dragged = gesture.dragged; gesture = null; canvas.classList.remove('dragging');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (!dragged) {
      const day = hitDay(event);
      if (day) revealRecipe(day, canvas, false);
    }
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
  // Render once immediately so initialization errors are caught by startScene().
  render();
  return {
    focusDay, openDoor, setOpened, resetView,
    rotate: direction => turnTo(angle + direction * .42),
    zoom: changeZoom, pan: movePan,
    is3D: true
  };
}

// 06 — Accessible fallback: same 24 houses, without WebGL or external libraries.
function createFallbackVillage() {
  const root = document.createElement('div'); root.className = 'fallback-village';
  const buttons = new Map(); let index = 0;
  for (const tier of tiers) {
    const row = document.createElement('div'); row.className = 'fallback-tier';
    for (let i = 0; i < tier.count; i++) {
      const day = fixedDayOrder[index];
      const button = document.createElement('button'); button.type = 'button'; button.className = 'fallback-house';
      button.style.setProperty('--house', tier.count === 1 ? '#a74356' : COLORS[index % COLORS.length]);
      const door = document.createElement('span'); door.className = 'fallback-door'; door.setAttribute('aria-hidden', 'true'); door.textContent = '';
      button.append(door);
      button.addEventListener('click', () => revealRecipe(day, button, false));
      buttons.set(day, button); row.append(button); index++;
    }
    root.append(row);
  }
  calendar.replaceChildren(root);
  function setOpened(day, value) {
    const button = buttons.get(day); if (!button) return;
    button.classList.toggle('is-open', value);
    button.setAttribute('aria-label', `Day ${day}, ${value ? 'discovered, view recipe' : 'open house'}`);
  }
  for (const day of fixedDayOrder) setOpened(day, opened.has(day));
  return { is3D: false, setOpened, focusDay: async () => {}, openDoor: async day => setOpened(day, true) };
}
function setControlsEnabled(enabled) {
  for (const id of controlIds) document.getElementById(id).disabled = !enabled || busy;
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
    const THREE = await importThree();
    sceneController = createVillage(THREE);
    showMessage('');
    setControlsEnabled(true);
  } catch (error) {
    console.error('3D scene unavailable:', error);
    sceneController = createFallbackVillage();
    showMessage('3D could not start (see the browser console). Showing the flat village instead.');
    setControlsEnabled(false);
  }
}

// 07 — Reveal a house, save progress, and show the recipe dialog.
async function revealRecipe(day, focusTarget, turnFirst) {
  const recipe = recipes.find(r => r.day === day);
  if (!recipe || busy || dialog.open) return;
  busy = true; updateProgress(); setControlsEnabled(Boolean(sceneController?.is3D));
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
    busy = false; updateProgress(); setControlsEnabled(Boolean(sceneController?.is3D));
  }
}
function appendList(parent, title, items, ordered = false) {
  const heading = document.createElement('h3'); heading.textContent = title;
  const list = document.createElement(ordered ? 'ol' : 'ul'); list.className = 'recipe-list';
  items.forEach(item => { const li = document.createElement('li'); li.textContent = item; list.append(li); });
  parent.append(heading, list);
}
function openRecipe(recipe, focusTarget) {
  if (dialog.open) return;
  dialogReturnFocus = focusTarget;
  recipeContent.replaceChildren();
  const layout = document.createElement('div'); layout.className = 'recipe-layout';
  const left = document.createElement('div'); left.className = 'recipe-left';
  left.style.setProperty('--house', houseColor(recipe.day));
  const body = document.createElement('div'); body.className = 'recipe-body';

  // Top left: a small door (drawing + knob) with "Day N" beside it.
  const head = document.createElement('div'); head.className = 'recipe-head';
  const doorPane = document.createElement('div'); doorPane.className = 'recipe-door';
  const doorPanel = document.createElement('div'); doorPanel.className = 'door-panel';
  const doorArt = document.createElement('img'); doorArt.src = `doors/door${recipe.day}.png`; doorArt.alt = `Door illustration for day ${recipe.day}`;
  doorArt.addEventListener('error', () => doorPane.remove()); // no drawing yet for this day
  const knob = document.createElement('span'); knob.className = 'door-knob'; knob.setAttribute('aria-hidden', 'true');
  doorPanel.append(doorArt, knob); doorPane.append(doorPanel);
  const dayLabel = document.createElement('p'); dayLabel.className = 'door-day';
  const dayWord = document.createElement('span'); dayWord.textContent = 'Day';
  const dayNum = document.createElement('strong'); dayNum.textContent = recipe.day;
  dayLabel.append(dayWord, dayNum);
  head.append(doorPane, dayLabel);

  // Below it: the dessert photo (desserts/door<day>.jpeg) on a frame in the door's colour.
  const photo = document.createElement('div'); photo.className = 'recipe-photo';
  const photoImg = document.createElement('img'); photoImg.alt = recipe.name;
  const photoFiles = [`door${recipe.day}.jpeg`, `door${recipe.day}.jpg`, `door${recipe.day}.png`, `dessert${recipe.day}.jpeg`, `dessert${recipe.day}.jpg`];
  const tryPhoto = () => { const file = photoFiles.shift(); if (file) photoImg.src = `desserts/${file}`; else photo.remove(); };
  photoImg.addEventListener('error', tryPhoto);
  tryPhoto();
  photo.append(photoImg);
  left.append(head, photo);
  layout.append(left, body);

  // Right side: the recipe.
  const meta = document.createElement('p'); meta.className = 'recipe-meta';
  meta.textContent = `${recipe.prepTime} · ${recipe.difficulty}`;
  const title = document.createElement('h2'); title.id = 'recipe-title'; title.className = 'recipe-heading'; title.textContent = recipe.name;
  const description = document.createElement('p'); description.textContent = recipe.description;
  left.append(meta); // time and difficulty sit under the photo
  body.append(title, description);
  appendList(body, 'Ingredients', recipe.ingredients);
  appendList(body, 'Instructions', recipe.instructions, true);
  recipeContent.append(layout);
  dialog.showModal(); dialog.scrollTop = 0;
}
document.querySelector('#close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
  dialogReturnFocus = null;
});
for (const [id, action] of Object.entries({
  'rotate-left': () => sceneController.rotate(-1), 'rotate-right': () => sceneController.rotate(1),
  'pan-up': () => sceneController.pan(.8), 'pan-down': () => sceneController.pan(-.8), 'zoom-in': () => sceneController.zoom(.15), 'zoom-out': () => sceneController.zoom(-.15), 'reset-view': () => sceneController.resetView()
})) document.getElementById(id).addEventListener('click', () => { if (!busy && sceneController?.is3D) action(); });
document.querySelector('#reset-progress').addEventListener('click', () => {
  if (busy || !opened.size) return;
  opened.clear(); saveProgress();
  for (const day of fixedDayOrder) sceneController?.setOpened(day, false);
  updateProgress();
});

// 08 — Welcome animation and falling snow
function makeSnow() {
  if (reducedMotion) return;
  const snow = document.querySelector('#snow');
  for (let i = 0; i < 35; i++) {
    const flake = document.createElement('span'); flake.className = 'flake'; flake.textContent = i % 3 === 0 ? '✳' : '❄';
    flake.style.left = `${Math.random() * 100}%`; flake.style.fontSize = `${7 + Math.random() * 12}px`;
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
    document.querySelector('#welcome-status').textContent = 'Could not load the recipes. Keep recipes.json and recipes.js next to index.html.';
    return;
  }
  document.querySelector('#welcome-status').hidden = true;
  enterButton.disabled = false;
  // Let the serif font finish loading so the door numbers use it (skipped after 1.5s).
  try { await Promise.race([document.fonts.load('700 76px "Playfair Display"'), delay(1500)]); } catch { /* Georgia is used instead */ }
  // Build the scene while the welcome screen is still showing, so the village is ready on entry.
  await startScene();
}
init();
})();
