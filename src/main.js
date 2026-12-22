import { fitsWindow } from './town-window.js';
import { regionCache } from './region-cache.js';
import {goal,input,clampView,pointers,zoomAnim,stepZoom,rebase,world,home,maxH} from './controls.js';
import { isTracks } from './camins.js';
import {copyProgram,extendSurface,linkTiles,padTexture,mergePalette} from './neighbours.js';
import {HOME,homeView} from './home-view.js';
import {region,openRegion,isRegion,targetId,anticipateRegion,cancelRegionPreview,isMedium} from './region.js';
import { createRivers } from './rivers.js';
import FlatWorker from './flat-worker.js?worker&inline';
import { focusCovers, covers } from './focus.js';
import * as THREE from 'three';
import { createPost, OPT } from './post.js';
import { slug } from './places.js';
import { mapUrl } from './map-search.js';
import { STYLES, CLS, OWN_MODES } from './styles.js';
import { cloudGLSL, groundVert, groundFrag, groundPreInfoFrag, treesFrag, flatVert, flatFrag, buildVert, buildFrag, depthVert, depthFrag, groundInfoFrag, flatInfoVert, flatInfoFrag, treesInfoFrag, buildInfoFrag, treeHVert, treeHFrag } from './shaders.js';

import { redChannel, supportsRedBitmap } from './red-channel.js';
import { tileQueue } from './tile-queue.js';
import { batchBuildings, visibleRange } from './building-batches.js';
import { openMap } from './map-data.js';
import { createShore } from './shore.js';
import { seesSea, loadCoast, paintSea } from './mar.js';
import { halfH, tileWindow, initialCamera, DETAIL_SHOW } from './tile-window.js';

window.__atlasModuleReady?.();
delete window.__atlasModuleReady;
performance.mark('map-module');
let initialId = region.initial?.id ?? new URLSearchParams(location.search).get('map');
if (window.__atlasIndex) {
  const path = location.pathname.split('/')[2];
  const map = (await window.__atlasIndex)?.find(m => slug(m.name) === path);
  if (!map) {
    document.querySelector('#loader .lt-msg').textContent = 'No s’ha trobat el municipi. Torna a la portada.';
    const home = document.createElement('a');
    home.href = '/'; home.textContent = 'Obre l’atles';
    document.querySelector('#loader .lt-meta').append(home);
    throw Error('Municipi desconegut');
  }
  initialId = map.id;
  window.__mapRequest = window.__firstPack?.(initialId,new URLSearchParams(location.search),location.hash,true);
  window.__showOpening?.();
}
history.replaceState({map:initialId},'');
let running = false;
let anticipated;
function anticipateMap(url) {
  anticipated?.request.controller.abort();
  anticipated = null;
  if (!running || !url || navigator.connection?.saveData || document.hidden) return;
  const request = window.__firstPack?.(url.searchParams.get('map'), url.searchParams, url.hash);
  if (request) anticipated = { href: url.href, aspect: innerWidth / innerHeight, request };
}
// El municipi del centre i l'origen UTM de les malles poden ser diferents.
let centerTown;
function currentTownId() { return centerTown?.[0] ?? active.id; }
function currentTownView() {
  if (!running) return null;
  if (!centerTown) return goal;
  const {e,n,h} = world();
  return {x:e-centerTown[4], z:centerTown[5]-n, h};
}
region.search = {current: () => running ? currentTownId() : initialId, go: (url, permanent) => {
  if (running) navigate(url, true, permanent);
  else location.assign(permanent);
}, anticipateMap, view: currentTownView};
document.body.classList.add('search-enabled');
let firstMap = isRegion(initialId)?openRegion(initialId):openMap(initialId, window.__mapRequest?.mapController, window.__mapRequest);
delete window.__mapRequest;
const canvas = document.getElementById('scene');
// mida del llenç (o finestra), mai zero: una pestanya que es carrega amagada o una finestra minimitzada donen 0 × 0, i la
// relació d'aspecte (0 / 0 = NaN) deixava la càmera i el zoom en NaN per sempre
const VW = () => Math.max(1, canvas.clientWidth || innerWidth), VH = () => Math.max(1, canvas.clientHeight || innerHeight);
const isMobile = matchMedia('(pointer: coarse)').matches || VW() < 700;

// ---------- Renderer i càmera zenital ----------
const renderer = new THREE.WebGLRenderer({ canvas, alpha:true, antialias: false, powerPreference: 'high-performance' }); // l'antialiàsing el fa el MSAA de la textura de post
const directRed = supportsRedBitmap(renderer.getContext());
// El detall de carrers, teulades i capçades depèn de la pantalla. Limitem
// només el llenç de render, sense canviar de resolució a mig gest.
const BUDGET = isMobile ? 3.8e6 : 6.5e6;
const MAX_DPR = isMobile ? 3 : 2;
let resScale = 1, moving = false;
const MIN_SCALE = isMobile ? 0.5 : 0.7;
const fullDpr = () => THREE.MathUtils.clamp(Math.sqrt(BUDGET / (VW() * VH())), 1, Math.min(devicePixelRatio, MAX_DPR));
const FIXRES = new URLSearchParams(location.search).has('fixres');
function pickDpr() {
  const full = fullDpr();
  if (isMobile || FIXRES || full < 1.5) return full * resScale;
  // A 2×, les passades a pantalla completa saturaven la GPU des del primer
  // gest. Comencem almenys a 1,5× i deixem marge a l'ajust adaptatiu.
  const budget = Math.sqrt(2.6e6 / (VW() * VH()));
  return Math.max(1.5, Math.min(full, budget)) * resScale;
}
let dpr = pickDpr();
renderer.setPixelRatio(dpr);
renderer.setSize(VW(), VH(), false);
const BG_HEX = '#000000'; // fons fora del terme: negre a tots els estils
const BG = new THREE.Color(BG_HEX);
let dirty = true; // cal tornar a dibuixar (càrrega, estil, mida)
// un canvi real en el contingut (no només la vista): cal redibuixar i la memòria cau del pla ja no val
let panGen = 0;
// canvi només de graella (escala del mapa d'ombres o de l'alçada de capçades): la imatge és pràcticament igual, però la
// memòria cau del desplaçament (que ha de ser exacta) ja no hi casa; la del zoom (aproximada) sí que es pot fer servir
let latGen = 0;
let shadowGrow = 1; // marge extra de la caixa del sol mentre es fa zoom (la còpia del zoom en surt una mica)
// Tot canvi de contingut (peces que arriben, detall que s'encén, estil, resolució) es fon amb la imatge anterior dins la
// passada antiparpelleig: cap element apareix ni desapareix de cop. FADE_TAU: constant de temps; FADE_MS: quan ja no es veu.
const FADE_TAU = 90, FADE_MS = 460;
let fadeUntil = 0;
const fadeIn = () => { fadeUntil = performance.now() + FADE_MS; };
const touch = () => { dirty = true; panGen++; fadeIn(); };
// (diagnosi: window.__ev = [] recull què es fa a cada fotograma, per trobar els fotogrames lents; scripts/bench-session.mjs)
const ev = (k) => { if (window.__ev) window.__ev.push(k); };

const scene = new THREE.Scene();
const FOV = 26;
const camera = new THREE.PerspectiveCamera(FOV, VW() / VH(), 10, 60000);
camera.up.set(0, 0, -1); // nord amunt
// Capa 1: tot el que és pla (sòl, carrers, arbres) i, per tant, es pot desar a la memòria cau del desplaçament;
// capa 0: els volums (edificis, cobertes, mobiliari), que es dibuixen sempre perquè fan perspectiva.
const PLANAR = 1;
camera.layers.enable(PLANAR);

// Sol: cada estil en tria l'azimut i l'altura
const toSun = new THREE.Vector3(), shadowVec = new THREE.Vector2();
function setSun(azDeg, elDeg) {
  const az = THREE.MathUtils.degToRad(azDeg), el = THREE.MathUtils.degToRad(elDeg);
  toSun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  shadowVec.set(-toSun.x, -toSun.z).normalize().multiplyScalar(1 / Math.tan(el));
}
setSun(238, 40);

// si la càrrega inicial falla del tot, es diu (abans la barra es quedava aturada per sempre)
const loadFailed = () => {
  if (document.body.classList.contains('ready')) return;
  const loader = document.getElementById('loader');
  loader.querySelector('.lt-bg img')?.remove();
  loader.classList.remove('country');
  loader.querySelector('.lt-msg').textContent = "No s'ha pogut carregar el mapa. Torna a carregar la pàgina.";
};
addEventListener('unhandledrejection', loadFailed);
addEventListener('error', loadFailed);
const flatWorkers = [], flatWait = new Map();
let flatSeq = 0;
function decoder(index) {
  if (!flatWorkers[index]) {
    const worker = new FlatWorker();
    worker.onmessage = ({ data }) => {
      const job = flatWait.get(data.id);
      if (!job) return;
      job.cleanup();
      if (data.err) job.reject(new Error(data.err));
      else job.resolve(data);
    };
    worker.onerror = worker.onmessageerror = event => {
      worker.terminate();
      flatWorkers[index] = null;
      for (const job of flatWait.values()) {
        if (job.worker !== worker) continue;
        job.cleanup();
        job.reject(new Error(event.message));
      }
    };
    flatWorkers[index] = worker;
  }
  return flatWorkers[index];
}
function workerDecode(source, buf, options) {
  const id = ++flatSeq;
  const worker = decoder(id % (isMobile ? 2 : 3));
  const { signal } = source;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      flatWait.delete(id);
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      cleanup();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    flatWait.set(id, { resolve, reject, worker, cleanup });
    try {
      worker.postMessage({ id, buf, ...options }, [buf]);
    } catch (err) {
      cleanup();
      reject(err);
    }
  });
}

// Escalfa el primer descodificador mentre arriben les dades.
decoder(1);
let active = await firstMap;
performance.mark('map-metadata');
firstMap = null;
let meta = active.meta;
let SIZE = meta.size;
const credits = document.querySelector('.credits');
const originalCredits = credits.cloneNode(true);
let attributionUrl;
function showCredits() {
  document.body.classList.toggle('regional',!!active.regional);
  const name = meta.atlas?.name ?? 'Sant Cugat';
  document.title = active.regional?'Atles de Catalunya — Mapa 3D dels 947 municipis':name + ' des de dalt';
  document.querySelector('meta[name="description"]').content = meta.atlas ? document.title :
    'Sant Cugat del Vallès i Collserola vistos des de dalt, reconstruïts a partir de dades obertes.';
  document.querySelector('meta[name="apple-mobile-web-app-title"]').content = name;
  if (attributionUrl) URL.revokeObjectURL(attributionUrl);
  if (!meta.atlas) {
    credits.replaceChildren(...originalCredits.cloneNode(true).childNodes);
    return;
  }
  const sources = document.createElement('a');
  const attribution = [document.title, ...meta.atlas.credits, active.url('map.json')].join('\n\n');
  attributionUrl = URL.createObjectURL(new Blob([attribution], { type: 'text/plain;charset=utf-8' }));
  sources.href = attributionUrl;
  sources.target = '_blank';
  sources.rel = 'noopener';
  sources.textContent = 'Fonts i crèdits';
  sources.title = meta.atlas.credits.join(' · ');
  credits.replaceChildren('© ', credits.querySelector('a'), ' · ', sources);
}
showCredits();
if (meta.atlas) document.querySelector('#loader .lt-msg').textContent = meta.atlas.name;

// ---------- Mapa d'ombres ----------
const SM = isMobile ? 2048 : 4096;
// (només se'n llegeix la profunditat: el color, obligatori, d'un sol byte per píxel; abans RGBA, 67 MB a l'escriptori)
const shadowRT = new THREE.WebGLRenderTarget(SM, SM, { depthBuffer: true, format: THREE.RedFormat, type: THREE.UnsignedByteType });
shadowRT.depthTexture = new THREE.DepthTexture(SM, SM, THREE.UnsignedIntType);
// comparació per maquinari: cada lectura ja fa un PCF bilineal de 2×2 (vores suaus, sense esglaons)
shadowRT.depthTexture.minFilter = shadowRT.depthTexture.magFilter = THREE.LinearFilter;
shadowRT.depthTexture.compareFunction = THREE.LessEqualCompare;
const lightCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 100, 9000);
lightCam.up.set(0, 0, -1);
const shadowScene = new THREE.Scene();
const lightVP = new THREE.Matrix4(), shadowM = new THREE.Matrix4();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

// paleta dels carrers en una textura (n × 1, RG = rol i modulació): admet tantes entrades com calgui
function paletteTexture() {
  const data = new Float32Array(Math.max(1, meta.palette.length) * 4);
  meta.palette.forEach(([role, value], i) => {
    data[i * 4] = role;
    data[i * 4 + 1] = value ?? 1;
    // Desempat de coplanars, independent de l'ordre d'arribada de les peces.
    const name = meta.roles[role];
    data[i * 4 + 2] = name?.startsWith('marking') ? 2 : name === 'cycleway' ? 1 : 0;
  });
  const texture = new THREE.DataTexture(data, data.length / 4, 1, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

// alçada de càmera a partir de la qual cada via menor es comença a fondre amb el sòl (quan ja seria més prima que un píxel)
// (alçada a partir de la qual alguna via de la capa base — no de la de detall — ja és fosa a la passada d'informació:
// vFade > 0,5 vol dir per sobre d'1,8 × el seu llindar; amb marge)
const FADE_BASE_ROLES = ['path', 'footway', 'cycleway', 'track', 'sidewalk'];
const FADE = { sleeper: 230, railsteel: 520, marking: 1100, markingy: 1100, markingg: 1100, markingb: 1100, kerb: 1400, gutter: 1400, path: 2600, footway: 2600, cycleway: 2800, track: 3400, sidewalk: 5200 };
const FADE_BASE = Math.min(...FADE_BASE_ROLES.map((r) => FADE[r])) * 1.7;
const shared = {
  tNearShore: {value:null}, uNearShore: {value:new THREE.Vector4(0,0,0,1)},
  tShore: {value:null}, uShore: {value:new THREE.Vector4(0,0,0,1)}, uMarineOrigin: {value:new THREE.Vector2()},
  uSize: { value: SIZE }, uBorder: {value:0},
  uAtlasRect:{value:new THREE.Vector3()},uAtlasMask:{value:null},
  uAtlasCover:{value:null},uAtlasFx:{value:null},
  uSun: { value: toSun },
  uShadow: { value: shadowVec },
  uBg: { value: BG },
  uYR: { value: meta.yRange },
  uH: { value: 9000 },
  uPx: { value: 1 }, // metres per píxel a terra (càmera zenital: és el mateix a tota la pantalla)
  uSunCol: { value: new THREE.Color() },
  uAmb: { value: new THREE.Color() },
  uShadowStr: { value: 1 },
  uShadowMap: { value: shadowRT.depthTexture },
  uShadowM: { value: shadowM },
  uShadowSoft: { value: new THREE.Vector2(1 / SM, 1 / SM) },
  uShadowBias: { value: 0.0002 }, uShadowTexel: { value: 1 },
  uShadowFade: { value: 1 },
  uShadowWin: { value: new THREE.Vector4(0, 0, 1, 1) },
  uLightVP: { value: lightVP },
  uInfoOn: { value: 0 }, // 1 = la passada de color escriu també la d'informació (segona sortida, vegeu post.mrt)
  uTime: { value: 0 }, uCloud: { value: 0.3 }, uCloudOff: { value: new THREE.Vector2() }, uCloudTex: { value: null }, uCloudRect: { value: new THREE.Vector3() },
  uLampTex: { value: null }, uLampPx: { value: 0 }, uLampList: { value: null }, uLampListOn: { value: 0 },
  // sòl
  uCls: { value: Array.from({ length: 16 }, () => new THREE.Color()) },
  uUnder: { value: new THREE.Color() },
  uGrain: { value: 1 }, uLush: { value: 0 }, uHill: { value: 1 }, uAO: { value: 0.7 },
  uContour: { value: 0 }, uContourStep: { value: 10 }, uContourCol: { value: new THREE.Color() },
  uClassEdge: { value: 0 }, uClassEdgeCol: { value: new THREE.Color() },
  uCrowns: { value: !!meta.atlas?.crowns }, uCoverPx: { value: meta.px }, uHeightPx: { value: 1 },
  // arbres
  uTreeA: { value: new THREE.Color() }, uTreeB: { value: new THREE.Color() }, uTreeC: { value: new THREE.Color() },
  uTreeFlat: { value: 0 }, uTreeShadow: { value: 1 }, uTreeOn: { value: 1 }, uTreeScale: { value: 1 },
  uTreeH: { value: null }, uTHRect: { value: new THREE.Vector4() }, uTHUV: { value: new THREE.Vector2(1, 1) },
  // carrers
  uRole: { value: Array.from({ length: 32 }, () => new THREE.Color()) },
  uRoleEx: { value: Array.from({ length: 32 }, (_, i) => new THREE.Vector2(0, FADE[meta.roles[i]] || 0)) },
  uPal: { value: paletteTexture() },
  uGardenRole: { value: meta.roles.indexOf('garden') },
  uRailFx: { value: new THREE.Vector4(...['sleeper', 'railsteel', 'railtrack', 'rail'].map((n) => meta.roles.indexOf(n))) },
  uLamps: { value: 0 }, uLampCol: { value: new THREE.Color() },
  // edificis
  uRoof: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
  uRoofVar: { value: 0.1 }, uWall: { value: new THREE.Color() }, uWallMix: { value: 0.25 },
  uBuildMode: { value: 0 }, uRamp: { value: Array.from({ length: 5 }, () => new THREE.Color()) }, uRampMax: { value: 40 },
  uUse: { value: Array.from({ length: 7 }, () => new THREE.Color()) },
  uRoofAz: { value: meta.roofAz ? 1 : 0 }, // les dades porten la direcció del pendent de cada cara de coberta
  uWindows: { value: 0 }, uWindowCol: { value: new THREE.Color() }, uBuildFlat: { value: 0 }, uRoofReal: { value: 0.85 }, uPoolCol: { value: new THREE.Color() }, uRimCol: { value: new THREE.Color() },
};

// ---------- Núvols: la cobertura es calcula un cop per fotograma en una textura que cobreix la vista ----------
const CLOUD_PX = isMobile ? 256 : 768; // (es refà poc sovint: pot ser més fina)
const cloudRT = new THREE.WebGLRenderTarget(CLOUD_PX, CLOUD_PX, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
shared.uCloudTex.value = cloudRT.texture;
const cloudRectNext = new THREE.Vector3();
const cloudScene = new THREE.Scene();
cloudScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { ...shared, uRect: { value: cloudRectNext } }, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
${cloudGLSL}
uniform vec3 uRect; varying vec2 vUv;
void main() { gl_FragColor = vec4(cloudField(uRect.xy + vUv * uRect.z), 0., 0., 1.); }`,
})));
cloudScene.children[0].frustumCulled = false;
const cloudCam = new THREE.Camera();
// La cobertura es calcula per a una zona més gran que la vista i es reaprofita: el vent només la desplaça (es mou el
// rectangle, exacte i continu) i la forma canvia tan a poc a poc que n'hi ha prou de refer-la cada ~0,2 s, o quan la
// vista surt de la zona o la mida ja no hi escau. Abans era una passada de 512² amb 18 octaves de soroll a cada fotograma.
const cloudLast = { t: -1e9, ox: 0, oz: 0 };
function updateClouds(now, busy = false) {
  const need = Math.max(halfH * view.h * camera.aspect, halfH * view.h) * 2 + 300;
  const r = shared.uCloudRect.value, off = shared.uCloudOff.value;
  const sx = r.x + (off.x - cloudLast.ox), sz = r.y + (off.y - cloudLast.oz);
  const inside = r.z > 0 && view.x - need / 2 >= sx && view.x + need / 2 <= sx + r.z && view.z - need / 2 >= sz && view.z + need / 2 <= sz + r.z;
  if (inside && r.z <= need * 2.2 && (busy || now - cloudLast.t < 200)) { r.x = sx; r.y = sz; cloudLast.ox = off.x; cloudLast.oz = off.y; return; }
  const size = need * 1.6;
  cloudRectNext.set(view.x - size / 2, view.z - size / 2, size);
  ev('clouds');
  renderer.setRenderTarget(cloudRT);
  renderer.render(cloudScene, cloudCam);
  renderer.setRenderTarget(null);
  r.copy(cloudRectNext);
  cloudLast.t = now; cloudLast.ox = off.x; cloudLast.oz = off.y;
}

// ---------- Alçada de les capçades a mitja resolució (per a l'ombra que es fan els arbres) ----------
// Una sola avaluació de la capçada per texel (un quart dels píxels) en lloc de quatre per píxel dins el shader dels arbres.
// Mida del texel en salts de 2^¼ i origen enganxat a la graella: amb el balanceig no tremola.
const treeHRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
shared.uTreeH.value = treeHRT.texture;
const TH_PAD = 256; // texels de marge a cada costat: l'ombra més llarga (17 m) hi cap fins al zoom màxim
const treeHScene = new THREE.Scene();
const treeHMat = new THREE.ShaderMaterial({ vertexShader: treeHVert, fragmentShader: treeHFrag, uniforms: shared, depthTest: false, depthWrite: false });
treeHScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), treeHMat));
treeHScene.children[0].frustumCulled = false;
// El contingut només depèn de la zona coberta i de l'escala dels arbres (les capçades no es mouen): amb el balanceig,
// l'origen enganxat a la graella només canvia un parell de cops per segon, i la resta de fotogrames es reaprofita.
const PAN_PAD = 256; // píxels de marge de la memòria cau del pla, a cada costat de la pantalla
const thLast = { x: NaN, z: NaN, w: 0, h: 0, s: 0 };
const bufSize = new THREE.Vector2();
function sizeTreeH() {
  // mida per a la resolució de repòs; en moviment només se n'omple la part que cal (viewport)
  const d = fullDpr();
  treeHRT.setSize(Math.ceil(VW() * d / 2) + 2 * TH_PAD, Math.ceil(VH() * d / 2) + 2 * TH_PAD);
  thLast.x = NaN;
}
sizeTreeH();
function updateTreeH() {
  const R = shared.uTHRect.value, s = shared.uTreeScale.value;
  const bh = renderer.getDrawingBufferSize(bufSize).y;
  const mpp = (2 * halfH * view.h) / bh;
  shared.uPx.value = mpp;
  // de lluny el shader dels arbres ja no calcula l'ombra (px > 2 × escala)
  // (també sense ombres d'arbres si hi ha vehicles a la vista: les capçades els han de tapar)
  const forCars = carsWanted && cssMpp() < CAR_MPP;
  if (shared.uTreeOn.value < 0.5 || (shared.uTreeShadow.value <= 0 && !forCars) || (mpp > 2 * s && !forCars)) { R.z = 0; thLast.x = NaN; return; }
  const t = Math.pow(2, Math.ceil(Math.log2(mpp * 2) * 4) / 4);
  // Es calcula tota la textura (la vista més el marge de TH_PAD texels a cada costat) i es reaprofita mentre la vista,
  // amb el marge de l'ombra més llarga (17 m), hi càpiga: en arrossegar el mapa només es refà cada pocs centenars de
  // píxels, no a cada fotograma (abans era ~2,5 ms per fotograma en moviment).
  const M = 17 * s;
  const nx = treeHRT.width, ny = treeHRT.height, W = nx * t, H = ny * t;
  const hw = halfH * view.h * camera.aspect + M, hh = halfH * view.h + M;
  const L = thLast;
  if (L.s !== s) panGen++; else if (L.w !== W) latGen++; // capçades a una altra escala: la del desplaçament ja no hi casa
  if (L.w === W && L.h === H && L.s === s && view.x - hw >= L.x && view.x + hw <= L.x + W && view.z - hh >= L.z && view.z + hh <= L.z + H) return;
  R.set(Math.floor((view.x - W / 2) / t) * t, Math.floor((view.z - H / 2) / t) * t, W, H);
  treeHRT.viewport.set(0, 0, nx, ny);
  shared.uTHUV.value.set(1, 1);
  L.x = R.x; L.z = R.y; L.w = W; L.h = H; L.s = s;
  ev('treeH');
  renderer.setRenderTarget(treeHRT);
  renderer.render(treeHScene, cloudCam);
  renderer.setRenderTarget(null);
}

// la zona (amb el marge de l'ombra més llarga) té l'alçada de capçades precalculada, o no en cal
function treeCovers(x0, z0, x1, z1) {
  const R = shared.uTHRect.value;
  if (R.z === 0) return true;
  const M = 17 * shared.uTreeScale.value;
  return x0 - M >= R.x && x1 + M <= R.x + R.z && z0 - M >= R.y && z1 + M <= R.y + R.w;
}

// ---------- Càrrega ----------
// (la pantalla de càrrega és a index.html: encén una peça de 2 km del terme per cada tros de progrés)
let progress = 0;
const bump = (v) => { progress = Math.min(1, progress + v); window.__loader?.set(progress); };
// textures de dades: sense conversió de color ni premultiplicació (els valors són classes i alçades)
async function loadTexture(source, name, exact = false) {
  const img = await source.bitmap(name);
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  if (exact) { t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  else t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.needsUpdate = true;
  if (source === active) bump(0.12);
  return t;
}
// textura d'un sol canal (els shaders només en llegeixen .r): 1 byte per píxel a la GPU en lloc de 4 (la coberta del
// sòl, 3000², passa de 36 a 9 MB)
async function loadTextureR(source, name, exact = false) {
  const img = await source.bitmap(name);
  const W = img.width, H = img.height;
  let t;
  const direct = await directRed;
  if (source.signal.aborted) { img.close(); throw source.signal.reason; }
  if (direct) {
    t = new THREE.Texture(img);
    t.format = THREE.RedFormat;
    t.flipY = false;
    t.generateMipmaps = false;
    // Si es cancel·la el canvi de municipi abans del primer dibuix, també cal tancar el bitmap.
    const release = () => {
      source.signal.removeEventListener('abort', release);
      t.removeEventListener('dispose', release);
      t.onUpdate = null;
      img.close();
    };
    source.signal.addEventListener('abort', release, { once: true });
    t.addEventListener('dispose', release);
    t.onUpdate = release;
  } else {
    let r;
    if (typeof OffscreenCanvas !== 'undefined' && !source.canvasFallback) {
      try {
        const result = await workerDecode(source, img, { red: true });
        r = result.pixels;
      } catch (error) {
        img.close();
        if (source.signal.aborted) throw error;
        source.canvasFallback = true;
        return loadTextureR(source, name, exact);
      }
    } else {
      r = redChannel(img, document.createElement('canvas'));
    }
    t = new THREE.DataTexture(r, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  }
  t.unpackAlignment = 1;
  t.userData.width = W; t.userData.height = H; // el bitmap es tanca en pujar-lo
  t.colorSpace = THREE.NoColorSpace;
  if (exact) t.minFilter = t.magFilter = THREE.NearestFilter;
  else { t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); }
  t.needsUpdate = true;
  if (source === active) {
    // Solapa la pujada inicial amb la descodificació de les peces visibles.
    if (direct && !running) renderer.initTexture(t);
    bump(0.12);
  }
  return t;
}
// un cop a la GPU, la còpia a la memòria de JavaScript ja no serveix (si es perd el context es torna a carregar la
// pàgina): s'allibera. Al mòbil és la meitat de la memòria de la pestanya.
function freeAfterUpload(geo) {
  const bufs = new Set();
  for (const a of Object.values(geo.attributes)) bufs.add(a.isInterleavedBufferAttribute ? a.data : a);
  if (geo.index) bufs.add(geo.index);
  for (const b of bufs) b.onUpload(function () { this.array = null; });
}
// fanals reals: opcional (si no hi és, no hi ha bassals de llum)
const emptyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1); emptyTex.needsUpdate = true;
shared.uLampTex.value = emptyTex;
shared.uLampList.value = emptyTex;
// llista de fanals veïns per cel·la (vegeu lampsAt a shaders.js), calculada un cop en carregar els fanals
function lampList(img) {
  const W = img.width, H = img.height;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const src = g.getImageData(0, 0, W, H).data; // fila 0 = fila de textura 0 (el mapa de bits ja ve girat)
  const has = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) has[i] = src[i * 4 + 2] > 0 ? 1 : 0;
  // cel·la c (x, y) ↔ fila de textura H - 1 - y
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : has[(H - 1 - y) * W + x]);
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0, v = 0;
    for (let j = -2; j <= 2 && n <= 5; j++) for (let i = -2; i <= 2; i++) {
      if (!at(x + i, y + j)) continue;
      if (n === 5) { n = 7; break; }
      v |= ((j + 2) * 5 + (i + 2)) << (3 + 5 * n); n++;
    }
    if (n === 7) v = 7; else v |= n;
    const o = ((H - 1 - y) * W + x) * 4;
    out[o] = v & 255; out[o + 1] = (v >>> 8) & 255; out[o + 2] = (v >>> 16) & 255; out[o + 3] = (v >>> 24) & 255;
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
function loadLamps(source) {
  if (source.regional || source.lampsRequested) return;
  source.lampsRequested = true;
  source.bitmap('lamps.webp').then((img) => {
    if (source !== active) { img.close(); return; }
    const t = new THREE.Texture(img);
    t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    shared.uLampTex.value = t; shared.uLampPx.value = img.width;
    // En termes grans el shader consulta els veïns directament i estalvia una segona textura.
    if (img.width <= 2048 && OPT.lamplist !== false) {
      shared.uLampList.value = lampList(img);
      shared.uLampListOn.value = 1;
    }
    touch();
  }).catch(() => { source.lampsRequested = false; });
}
// fx en dues parts: R (densitat d'arbres, sense pèrdua) i G/B (relleu i oclusió, amb pèrdua). Es combinen a la GPU.
async function loadFx(source, focus = false) {
  // Si només el relleu era parcial, R i A ja contenen els dos canals
  // complets de vegetació. Una finestra de ràster sí que obliga a renovar-los.
  const reuse = !focus && source.focused && !source.rasterWindow && source.fxTarget;
  const [trees, relief] = await Promise.allSettled([
    reuse ? null : loadTexture(source, source.meta.atlas?.crowns ? 'crowns.webp' : 'fx_r.webp', true),
    loadTexture(source, focus ? 'focus.webp' : 'fx_gb.webp', true),
  ]);
  const r = trees.value, gb = relief.value;
  function releaseInputs() {
    for (const t of [r, gb]) {
      if (!t) continue;
      t.dispose();
      t.image.close();
    }
  }
  if (trees.status === 'rejected' || relief.status === 'rejected' || source.signal.aborted) {
    releaseInputs();
    source.signal.throwIfAborted();
    if (focus) return loadFx(source);
    if (source.meta.atlas?.compact) throw trees.reason ?? relief.reason;
    return loadTexture(source, 'fx.webp');
  }
  const { width: w, height: h } = reuse || r.image;
  const rt = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  rt.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const rect = source.meta.atlas?.focus;
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: {
      a: { value: r }, b: { value: gb }, oldFx: { value: source.fxTarget?.texture },
      crop: { value: rect && new THREE.Vector4(rect.left, rect.top, rect.width, rect.height) },
      small: { value: rect?.small },
    }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: focus ? `
      uniform sampler2D a, b;
      uniform vec4 crop;
      uniform float small;
      void main() {
        ivec2 size = textureSize(a, 0);
        ivec2 pixel = ivec2(gl_FragCoord.xy);
        vec2 p = vec2(pixel.x, size.y - 1 - pixel.y) - crop.xy;
        bool inside = all(greaterThanEqual(p, vec2(0.))) && all(lessThan(p, crop.zw));
        vec2 at = inside ? vec2(p.x, float(textureSize(b, 0).y - 1) - p.y)
                         : floor(gl_FragCoord.xy * small / vec2(size));
        gl_FragColor = vec4(texelFetch(a, pixel, 0).r, texelFetch(b, ivec2(at), 0).gb, texelFetch(a, pixel, 0).g);
      }` : source.focused ? `
      uniform sampler2D a, b, oldFx;
      uniform vec4 crop;
      varying vec2 u;
      void main() {
        vec2 p = vec2(gl_FragCoord.x, float(textureSize(oldFx, 0).y) - gl_FragCoord.y) - crop.xy;
        vec2 edge = min(p, crop.zw - p);
        float keep = smoothstep(0., 32., min(edge.x, edge.y));
        vec2 trees = ${reuse ? 'texelFetch(oldFx, ivec2(gl_FragCoord.xy), 0).ra' : 'texture2D(a, u).rg'};
        gl_FragColor = vec4(trees.r, mix(texture2D(b, u).gb, texture2D(oldFx, u).gb, keep), trees.g);
      }` : 'uniform sampler2D a, b; varying vec2 u; void main(){ gl_FragColor = vec4(texture2D(a, u).r, texture2D(b, u).gb, texture2D(a, u).g); }',
  }));
  const sc = new THREE.Scene(); sc.add(q);
  try {
    // Mentre es desplaça la càmera, evita pujar capçades, relleu i
    // cobertura sencers al mateix fotograma. La substitució continua junta.
    if (source.expanding && moving) {
      for (const t of [r, gb]) {
        if (!t) continue;
        source.signal.throwIfAborted();
        renderer.initTexture(t);
        await new Promise(requestAnimationFrame);
      }
      source.signal.throwIfAborted();
    }
    renderer.setRenderTarget(rt);
    renderer.render(sc, new THREE.Camera());
  } catch (error) {
    rt.dispose();
    throw error;
  } finally {
    renderer.setRenderTarget(null);
    releaseInputs();
    q.geometry.dispose();
    q.material.dispose();
  }
  if (source.signal.aborted) rt.dispose();
  else {
    const dispose = () => rt.dispose();
    source.signal.addEventListener('abort', dispose, { once: true });
    rt.addEventListener('dispose', () => source.signal.removeEventListener('abort', dispose));
    source.fxTarget = rt;
    source.focused = focus;
  }
  return rt.texture;
}
function styleIndex(hash) {
  const idx = STYLES.findIndex(st => st.id === hash.slice(1));
  return idx >= 0 ? idx : Math.max(0, STYLES.findIndex(st => st.id === 'daurada'));
}

async function decode(source, tile) {
  const buf = await (tile.other||source).binary(tile.local||tile.f, tile.pack);
  if (source.signal.aborted) throw source.signal.reason;
  const qmax = Math.ceil((tile.other||source).meta.size / 500) * 65536 - 1;
  const stride = source.blocks.has(tile) || source.roofs.has(tile) ? 12 : 8;
  const water = stride === 8 && !tile.d ? (tile.other || source).water : null;
  // La geometria i la paleta encara són locals abans de traslladar la peça veïna.
  const owner = tile.other || source;
  const pools = tile.d || source.blocks.has(tile) ? null : (owner.poolInfo ??= {
    id: owner.meta.atlas?.id,
    colors: Object.fromEntries(owner.meta.palette.flatMap(([role, tone], i) => {
      const name = owner.meta.roles[role];
      if (name === 'poolrim') return [[i, 'rim']];
      return name === 'pool' ? [[i, tone === 0.78 ? 'base' : 'inset']] : [];
    })),
  });
  const result = await workerDecode(source, buf, { qmax, stride, water, pools, offset:tile.offset });
  source.decodeMs += result.decodeMs;
  return result;
}

function addTown(source, other) {
  const {meta:m} = other, {meta:base} = source;
  const {palette, remap} = mergePalette(base,m);
  const offset = {
    dx:m.bbox.minE-base.bbox.minE, dz:base.bbox.maxN-m.bbox.maxN,
    size:base.size, side:m.size, yr:m.yRange/base.yRange, remap,
  };
  other.water = m.palette.flatMap(([role], i) => m.roles[role] === 'water' ? [i] : []);
  linkTiles(source,other,offset);
  base.palette = palette;
  return offset;
}

function borderPixels(m) {
  const available = Math.floor((renderer.capabilities.maxTextureSize-m.px)/4)*2;
  return Math.max(0,Math.min(available,2*Math.ceil(1000*m.px/m.size)));
}

function padGround(source, cover, mask) {
  const m = source.meta, border = borderPixels(m);
  if (!border) return {cover,mask,pad:0};
  const next = padTexture(THREE,renderer,cover,border);
  const outline = padTexture(THREE,renderer,mask,border/2);
  source.originalMask = mask;
  cover.dispose();
  return {cover:next, mask:outline, pad:border*m.size/m.px};
}

async function townSurface(other) {
  const results = await Promise.allSettled([
    loadTextureR(other,'mask.webp'),
    loadTextureR(other,other.meta.atlas.surface?'surface.webp':'cover.webp',true),
  ]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) {
    for (const result of results) result.value?.dispose();
    throw failure.reason;
  }
  return results.map(result => result.value);
}

function copyTown(cover,mask,pad,land,outline,offset) {
  extendSurface(renderer,cover,mask,land,outline,{...offset,
    dx:offset.dx+pad,dz:offset.dz+pad,size:offset.size+2*pad});
}

// Cada petició i cada descodificació pertanyen a un únic paquet immutable.
async function prepare(source, url, follow = false) {
  source.water = source.meta.palette.flatMap(([role], i) => source.meta.roles[role] === 'water' ? [i] : []);
  const { flatTiles = [], chunks, roofChunks = [] } = source.meta;
  const aspect = VW() / VH();
  const {e,n,h} = world();
  const start = follow ? {x:e-source.meta.bbox.minE,z:source.meta.bbox.maxN-n,h}
    : source === active && region.initial ? homeView(source.meta.bbox)
    : source.regional ? {x:147000,z:145000,h:maxH()} : initialCamera(source.meta, url.searchParams, aspect);
  if (source === active) updateShore(source.meta.bbox, start, halfH * start.h * Math.max(1,aspect));
  const visible = tileWindow(start, aspect, STYLES[styleIndex(url.hash)].sun);
  source.base = [...flatTiles.filter(t => !t.d), ...chunks];
  source.roofs = new Set(roofChunks);
  source.blocks = new Set(chunks);
  source.withDetail = [...source.base, ...flatTiles.filter(t => t.d)];
  source.baseWithRoofs = [...source.base, ...roofChunks];
  source.withRoofs = [...source.withDetail, ...roofChunks];
  source.asked = new Set();
  source.decodeMs = source.uploadMs = 0;
  source.resident = new Map();
  source.bytes = 0;
  source.failures = 0;
  // Si la finestra ha de canviar, conserva també els veïns compartits.
  // El fotograma anterior segueix visible fins que el nou conté les dues bandes.
  const carry = [];
  if (follow && !source.regional && active.links) {
    const shared = region.nearby(null).filter(({town:[id]}) => id !== source.id && active.links.has(id));
    const others = await Promise.all(shared.map(({town:[id]}) => openMap(id, source.controller, null, true)));
    for (const other of others) {
      other.prefetchTexture('mask.webp');
      other.prefetchTexture(other.meta.atlas.surface?'surface.webp':'cover.webp');
      carry.push({other,offset:addTown(source,other)});
    }
  }
  const withRoofs = follow && roofOn && start.h < roofH() * 1.08;
  const withDetail = start.h < detailHeight() * (follow && detailShown ? 1.08 : 1);
  // En entrar, els camins de l'ICGC arriben després: són un fitxer a part i no han de retardar el mapa.
  const tiles = visible((withRoofs ? (withDetail ? source.withRoofs : source.baseWithRoofs)
    : (withDetail ? source.withDetail : source.base)).filter(t => follow || !isTracks(t.f)));
  // Descodifiquem mentre es baixen les textures. Les cobertes fines es demanen en apropar-se.
  async function firstTiles() {
    const meshes = [];
    let next = 0;
    // Diversos descodificadors poden esperar el mateix fitxer. Solapa les
    // descàrregues dels grups que ja sabem que calen a la primera vista.
    const groups = [...new Set(tiles.filter(t => !t.other && t.pack && !source.hasStart(t.f)).map(t => t.pack[0]))];
    // El paquet inicial pot haver ocupat els primers descodificadors.
    // En pantalles més amples, inicia també els grups laterals necessaris.
    for (const group of groups.slice(0, 4)) source.prefetchGroup(group);
    let upcoming = 0;
    function anticipate(tile) {
      if (tile.pack && tile.pack[0] === groups[upcoming]) {
        upcoming++;
        for (let i = upcoming; i < Math.min(groups.length, upcoming + 3); i++) {
          source.prefetchGroup(groups[i]);
        }
      }
    }
    async function worker() {
      while (next < tiles.length) {
        const tile = tiles[next++];
        const loading = decode(source, tile);
        anticipate(tile);
        const geometry = await loading;
        meshes.push({ tile, geometry });
        source.asked.add(tile.f);
        if (source === active) bump(0.42 / tiles.length);
      }
    }
    await Promise.all(Array.from({ length: isMobile ? 4 : 6 }, worker));
    return batchBuildings(meshes, source.blocks);
  }
  // La costa es demana de seguida, en paral·lel amb el paquet. Si fa tard, el mapa no l'espera.
  const sea = (source.regional || carry.length || seesSea(source.meta)) ? loadCoast().catch(() => null) : null;
  let [cover, fx, mask, meshes] = await Promise.all([
    loadTextureR(source, source.meta.atlas?.surface ? 'surface.webp' : 'cover.webp', true), loadFx(source, focusCovers(source, start, aspect)), loadTextureR(source, 'mask.webp'), firstTiles(),
  ]);
  let pad = 0;
  if (carry.length) {
    ({cover, mask, pad} = padGround(source,cover,mask));
    source.links = new Set([source.id]);
    source.seaExtended = true;
    // Només un parell de ràsters temporals alhora, fins i tot en cruïlles.
    try {
      for (const {other,offset} of carry) {
        const [outline,land] = await townSurface(other);
        try {
          copyTown(cover,mask,pad,land,outline,offset);
          source.links.add(other.id);
        } finally { outline.dispose(); land.dispose(); }
      }
    } catch (error) {
      cover.dispose(); mask.dispose(); source.originalMask?.dispose();
      throw error;
    }
  }
  if (sea) {
    const fill = (rings) => {
      if (rings && !source.signal.aborted && !source.sea) source.sea = paintSea(renderer, mask, rings, source.meta, pad);
      return source.sea;
    };
    const late = Symbol(), rings = await Promise.race([sea, new Promise((r) => setTimeout(r, 400, late))]);
    if (rings !== late) fill(rings);
    else sea.then((r) => { if (fill(r) && source === active) { post.uniforms.uSea.value = 1; touch(); } });
  }
  source.signal.throwIfAborted();
  return { cover, fx, mask, meshes, start, pad, withRoofs, withDetail };
}

// El sòl ocupa 148 kB. Arriba independentment dels edificis, les capçades
// i el relleu regional, també quan la petició d'un veí queda aturada.
async function loadLand() {
  const source = await openRegion('cat', new AbortController(), true);
  const [mask, cover, rings] = await Promise.all([loadTextureR(source, 'mask.webp'), loadTextureR(source, 'surface.webp', true),loadCoast().catch(()=>null)]);
  if (rings) paintSea(renderer,mask,rings,source.meta);
  return { source, next: {mask, cover, fx: emptyTex} };
}
const hasLand = !active.regional && document.documentElement.hasAttribute('data-land');
let earlyLand = hasLand && !region.initial ? loadLand().catch(() => null) : null;
if (!region.initial) region.startIndex();
const updateShore = createShore(shared, isMobile, () => { dirty = true; });
let preparing = prepare(active, new URL(location.href));
const rivers = createRivers(renderer);
const post = createPost(renderer, shared, rivers.uniforms);
Object.assign(rivers.uniforms, { tNearShore:shared.tNearShore, uNearShore:shared.uNearShore, tShore:shared.tShore, uShore:shared.uShore });

// ---------- Capes planes: sòl, carrers, arbres ----------
function makePlane() {
  // Keep the original central triangles exactly. Extra strips cover neighbours.
  const extent = SIZE * 1.3;
  const ground = new THREE.PlaneGeometry(extent * 3, extent * 3, 3, 3);
  const position = ground.attributes.position;
  // The atlas must remain visible past the loaded window during a fast pan.
  const edge = Math.max(extent * 1.5, 310000);
  for (let i=0;i<position.count;i++) {
    if (i%4===0) position.setX(i,-edge);
    if (i%4===3) position.setX(i,edge);
    if (i<4) position.setY(i,edge);
    if (i>=12) position.setY(i,-edge);
  }
  ground.rotateX(-Math.PI / 2);
  ground.translate(SIZE / 2, 0, SIZE / 2);
  return ground;
}
let plane = makePlane();
// l'alçada del terreny només es baixa quan un estil dibuixa corbes de nivell
const heightTex = { value: emptyTex };
let heightLoading = false;
const needsRelief = (st) => /reliefShadow/.test(OWN_MODES[st.id]?.glsl || '');
function needsHeight(st) { return st.contour[0] > 0 || /elevAt|reliefShadow|heightAt/.test(OWN_MODES[st.id]?.glsl || ''); }
async function loadHeight(source) {
  const { atlas, px, size } = source.meta;
  if (!atlas?.grid) return loadTexture(source, 'height.webp', true);
  const width = px / 2;
  const buf = await source.binary('grid.bin');
  const { pixels } = await workerDecode(source, buf, { grid: atlas.grid, width, size });
  const texture = new THREE.DataTexture(pixels, width, width);
  texture.needsUpdate = true;
  return texture;
}

function ensureHeight() {
  if (heightLoading) return;
  heightLoading = true;
  const source = active;
  loadHeight(source).then(t => {
    if (source !== active) { t.image.close?.(); t.dispose(); return; }
    heightTex.value = t;
    shared.uHeightPx.value = t.image.width;
    post.bakeRelief(needsRelief(STYLES[current]));
    touch();
  }).catch(() => { if (source === active) heightLoading = false; });
}
const groundUniforms = { ...shared, uWaterAlpha: { value: false }, uCover: { value: null }, uFx: { value: null }, uHeight: heightTex, uMask: { value: null } };
treeHMat.uniforms = groundUniforms; // la passada prèvia necessita la densitat d'arbres (uFx), com el shader dels arbres
// escena paral·lela per a la passada d'informació (mateixes geometries, materials que escriuen dades)
const infoScene = new THREE.Scene();
const infoUniforms = groundUniforms;
// Passada d'informació de davant cap enrere amb prova de profunditat: volums, arbres, carrers i sòl (cadascun per
// davant del següent), i cada píxel s'ombreja un sol cop. Abans s'hi pintaven les quatre capes una sobre l'altra
// (les capçades es calculaven també sota els edificis): el resultat és el mateix i costa una fracció.
function infoLayer(geo, mat, order) {
  mat.depthTest = true; mat.depthWrite = true;
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = order; m.frustumCulled = false;
  m.layers.set(PLANAR);
  infoScene.add(m);
  return m;
}
// les capes planes es dibuixen després dels edificis i amb prova de profunditat: on hi ha un volum, la GPU
// descarta el píxel del sòl, dels carrers i dels arbres abans d'ombrejar-lo (abans s'ombrejaven tots i després es tapaven)
function flatLayer(mesh, order) {
  mesh.material.depthTest = true;
  mesh.material.depthWrite = false;
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  mesh.layers.set(PLANAR);
  scene.add(mesh);
}
const groundMat = new THREE.ShaderMaterial({ vertexShader: groundVert, fragmentShader: groundFrag, uniforms: groundUniforms });
infoLayer(plane, new THREE.ShaderMaterial({ vertexShader: groundVert, fragmentShader: groundInfoFrag, uniforms: infoUniforms }), 3);
flatLayer(new THREE.Mesh(plane, groundMat), 1); // després de la capa plana: on hi ha carrers el sòl no s'ombreja
// (vegeu groundPreInfoFrag: només es fa visible durant la passada amb MRT de lluny)
const groundPreInfo = new THREE.Mesh(plane, new THREE.ShaderMaterial({ vertexShader: groundVert, fragmentShader: groundPreInfoFrag, uniforms: groundUniforms,
  blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }));
flatLayer(groundPreInfo, -0.5);
groundPreInfo.visible = false;
// ---------- Capa plana (carrers, voreres, marques, piscines…), en peces de 1,2 km ----------
// Cada vèrtex porta el seu nivell de pintat (profunditat): les peces es poden dibuixar en qualsevol ordre i retallar-se
// fora de la vista, i el sòl (que es dibuixa després) no s'ombreja sota els carrers. Les de detall (marques, vorades,
// travesses) només es baixen i es dibuixen de prop.
// Un detall de 60 cm es percep a mig píxel. Conserva el llindar històric
// a les pantalles petites i amplia'l a les d'alta resolució.
function detailHeight() {
  return THREE.MathUtils.clamp(0.6 * VH() * fullDpr() / halfH, DETAIL_SHOW, 4200);
}
// (mescla només per a la segona sortida, la informació: vegeu flatInfo a shaders.js; el color porta alfa 1)
const flatMat = new THREE.ShaderMaterial({ vertexShader: flatVert, fragmentShader: flatFrag, side: THREE.DoubleSide, uniforms: groundUniforms,
  transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
const flatInfoMat = new THREE.ShaderMaterial({ vertexShader: flatInfoVert, fragmentShader: flatInfoFrag, side: THREE.DoubleSide, uniforms: infoUniforms });
const detailMeshes = [];
let detailShown = false;

// En moviment, prioritza les pujades visibles dins del pressupost per fotograma.
// Limitem també la geometria descodificada que espera la GPU.
let queuedBytes = 0;
const uploadQ = [];
let loopOn = false; // (abans de començar el bucle, durant la càrrega, es fa tot de seguida)
function enqueue(tile, bytes, fn, layer = '') {
  if (!loopOn) return fn();
  queuedBytes += bytes;
  uploadQ.push({ tile, bytes, fn, layer });
}
function takeUpload(index) {
  const [item] = uploadQ.splice(index, 1);
  queuedBytes -= item.bytes;
  return item;
}
function drainUploads(busy) {
  if (!busy) { takeUpload(0).fn(); return true; }
  const hw = halfH * view.h * camera.aspect * 1.2, hh = halfH * view.h * 1.2;
  const k = uploadQ.findIndex(({ tile, layer }) =>
    (layer !== 'detail' || detailShown) &&
    Math.abs(tile.x - view.x) < hw + tile.r && Math.abs(tile.z - view.z) < hh + tile.r);
  if (k < 0) return false;
  takeUpload(k).fn();
  return true;
}
// Pressupost tou: les peces visibles i els seus projectors d'ombra
// tenen prioritat sobre el límit, encara que un sol enquadrament el superi.
const geometryBudget = (isMobile ? 64 : 144) * 1024 * 1024;
function retain(tile, bytes, ...meshes) {
  active.resident.set(tile, { bytes, meshes });
  active.bytes += bytes;
}
function trimGeometry(source, layers, select) {
  if (source.bytes <= geometryBudget) return;
  const keep = new Set(select(layers));
  const stale = [...source.resident.keys()].filter(tile => !keep.has(tile) && !tile.parts?.some(part => keep.has(part)));
  const distance = tile => Math.hypot(tile.x - view.x, tile.z - view.z);
  stale.sort((a, b) => distance(b) - distance(a));
  for (const tile of stale) {
    if (source.bytes <= geometryBudget * 0.85) break;
    const { bytes, meshes } = source.resident.get(tile);
    for (const mesh of meshes) mesh.removeFromParent();
    meshes[0].geometry.dispose();
    source.bytes -= bytes;
    source.resident.delete(tile);
    for (const part of tile.parts ?? [tile]) source.asked.delete(part.f);
    if (tile.parts || source.blocks.has(tile)) buildings.splice(buildings.indexOf(meshes[0]), 1);
    else if (tile.d) detailMeshes.splice(detailMeshes.findIndex(d => d.t === tile), 1);
    if (meshes.length === 3) shadowDirty = true;
    touch();
  }
}
function addFlatTile(t, { v, idx, flow, triangles }) {
  if (!idx.length) return; // Peça formada només per línies saturades al marc.
  ev(t.d ? 'flatD' : 'flat');
  const geo = new THREE.BufferGeometry();
  const ib = new THREE.InterleavedBuffer(v, 8);
  geo.setAttribute('aPosQ', new THREE.InterleavedBufferAttribute(ib, 4, 0, false)); // (un sol búfer: la posició es refà al shader)
  geo.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 1, 4, false));
  geo.setAttribute('aTile', new THREE.InterleavedBufferAttribute(ib, 2, 5, false));
  geo.setAttribute('aLevel', new THREE.InterleavedBufferAttribute(ib, 1, 7, false));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(t.x, 0, t.z), t.r);
  freeAfterUpload(geo);
  const m = new THREE.Mesh(geo, flatMat), im = new THREE.Mesh(geo, flatInfoMat);
  // el detall (marques, vorades…), després del sòl: amb la informació a la mateixa passada, una marca fosa deixa la
  // informació del que té a sota, sigui carrer o sòl (el sòl no s'ombreja a sota de les vies de la capa base)
  m.renderOrder = t.d ? 1.5 : 0; im.renderOrder = 2;
  m.layers.set(PLANAR); im.layers.set(PLANAR);
  const bytes = v.byteLength + idx.byteLength + (flow ? flow.byteLength + triangles.byteLength : 0);
  enqueue(t, bytes, () => {
    rivers.add(geo, flow, triangles, t.offset);
    retain(t, bytes, m, im);
    scene.add(m); infoScene.add(im);
    if (t.d) { m.visible = im.visible = detailShown; detailMeshes.push({ t, m, im }); }
    // puja la geometria a la GPU ara (i no al primer fotograma que es veu, que s'aturava)
    // (les primeres peces arriben abans que existeixi la textura d'escalfament: aquelles no cal escalfar-les)
    if (loopOn) { const v = m.visible; m.visible = true; warm(m); m.visible = v; }
    touch();
  }, t.d ? 'detail' : '');
}
// arbres per sobre dels carrers (els de carrer tapen la calçada)
let treeColorMat;
{
  // (just per davant de la capa plana: els arbres de carrer tapen la calçada)
  const m = new THREE.ShaderMaterial({ vertexShader: groundVert.replace('gl_Position.w * .99999', 'gl_Position.w * .99993'), fragmentShader: treesFrag, uniforms: groundUniforms, transparent: true,
    // color: mescla normal (alfa = cobertura de la capçada). Informació (segona sortida): alfa 1 on hi ha capçada (la
    // substitueix) i 0 on no (la deixa). L'alfa desat es queda el de sota a totes dues: 1 al color, 0 a la informació,
    // com si no hi hagués mescla (sota un arbre mai no hi ha un edifici)
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  treeColorMat = m;
  flatLayer(new THREE.Mesh(plane, m), 2);
  infoLayer(plane, new THREE.ShaderMaterial({ vertexShader: groundVert.replace('gl_Position.w * .99999', 'gl_Position.w * .99993'), fragmentShader: treesInfoFrag, uniforms: infoUniforms }), 1);
}

// ---------- Edificis per peces: es carreguen primer els de més a prop ----------
const buildInfoMat = new THREE.ShaderMaterial({ vertexShader: buildVert, fragmentShader: buildInfoFrag, uniforms: shared, side: THREE.DoubleSide });
const depthMat = new THREE.ShaderMaterial({ vertexShader: depthVert, fragmentShader: depthFrag, uniforms: shared, side: THREE.DoubleSide });
const buildings = [];
let shadowDirty = true;
// En afegir volums, la prova de profunditat conserva els oclusors anteriors.
// Una capa temporal permet pintar tots els nous junts sense esborrar el mapa.
const NEW_CASTERS = 2;
const newCasters = [];
// detall de cobertes (r_*: careners, ràfecs, xemeneies, aparells dels terrats): una capa a part que només es dibuixa
// de prop; els tres grups (color, ombres, informació) s'encenen i s'apaguen alhora
const roofLayer = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
for (const g of roofLayer) g.visible = false;
scene.add(roofLayer[0]); shadowScene.add(roofLayer[1]); infoScene.add(roofLayer[2]);
let roofOn = false;
// El detall es mostra mentre un píxel fa menys de ~0,85 m a terra (tanques, bardisses i coronaments de piscina, d'un
// metre o menys, ja ocupen un sol píxel quan apareixen o desapareixen). Abans era a 2.500 m fixos: en una pantalla
// densa encara feien dos píxels i es veia el salt. Al mòbil, com abans.
// (amb la resolució completa, no la del moviment: el detall no ha d'aparèixer i desaparèixer en començar a moure's)
// (al mòbil, ara que es dibuixa a la resolució real, el detall de cobertes també arriba més amunt: abans només per sota
// de 1.300 m i, més amunt, les teulades es veien planes; la vista vertical del mòbil és estreta i n'hi caben poques)
const roofH = () => THREE.MathUtils.clamp((0.85 * VH() * fullDpr()) / (2 * halfH), isMobile ? 1300 : 2500, isMobile ? 2600 : 4200);
function roofLod() {
  const hOn = roofH();
  const on = roofOn ? view.h < hOn * 1.08 : view.h < hOn;
  if (on === roofOn) return;
  // Canvi conjunt de color, profunditat i ombra. Cap espera per peces de fora de la vista.
  if (on && !active.failures) {
    const select = tileWindow(view, camera.aspect, STYLES[current].sun);
    if (select(active.roofs).some(tile => !active.resident.has(tile))) return;
  }
  roofOn = on;
  touch();
  ev('roofLod');
  for (const g of roofLayer) g.visible = on;
  // En encendre-les només s'afegeixen al mapa d'ombres; en treure-les sí que s'ha de refer.
  if (on) newCasters.push(...roofLayer[1].children); else shadowDirty = true;
}
// puja la geometria a la GPU (i compila el programa si cal) en una textura d'1 px, fora de la vista: així el primer
// fotograma que la mostra no s'atura
let warming = false;
const warmRT = new THREE.WebGLRenderTarget(1, 1), warmScene = new THREE.Scene();
function warm(...meshes) {
  const prevRT = renderer.getRenderTarget();
  renderer.setRenderTarget(warmRT);
  warming = true;
  for (const m of meshes) {
    const parent = m.parent, fc = m.frustumCulled;
    warmScene.add(m); m.frustumCulled = false;
    // Un triangle activa la pujada del búfer complet sense processar tota la malla dues vegades.
    const { start, count } = m.geometry.drawRange;
    m.geometry.setDrawRange(0, 3);
    renderer.render(warmScene, camera);
    m.geometry.setDrawRange(start, count);
    m.frustumCulled = fc; parent.add(m);
  }
  warming = false;
  renderer.setRenderTarget(prevRT);
}
// un sol material per a tots els volums (abans un per peça: el mateix programa, però en canviar de peça three tornava
// a passar per tots els uniforms compartits, uns 90, a cada peça i a cada passada)
const buildMat = new THREE.ShaderMaterial({ vertexShader: buildVert, fragmentShader: buildFrag, uniforms: shared, side: THREE.DoubleSide });
// Un grup de peces pot fer més d'un quilòmetre: de prop s'enviaven a la GPU centenars de milers de triangles de fora de
// la pantalla. Les ombres sí que els necessiten: el tram es restaura després de cada dibuix.
function trimToView(mesh, ranges) {
  const geo = mesh.geometry;
  mesh.onBeforeRender = () => {
    if (warming) return;
    const hh = halfH * view.h + 3, hw = halfH * view.h * camera.aspect + 3;
    geo.setDrawRange(...(visibleRange(ranges, view.x - hw, view.z - hh, view.x + hw, view.z + hh) ?? [0, 0]));
  };
  mesh.onAfterRender = () => { if (!warming) geo.setDrawRange(0, Infinity); };
}
function addChunk(ch, { v, idx }, roof = false) {
  ev(roof ? 'roofChunk' : 'chunk');
  const geo = new THREE.BufferGeometry();
  const ib = new THREE.InterleavedBuffer(v, 12);
  geo.setAttribute('aPosA', new THREE.InterleavedBufferAttribute(ib, 4, 0, false)); // (un sol búfer: la posició es refà al shader)
  geo.setAttribute('aPosB', new THREE.InterleavedBufferAttribute(ib, 2, 4, false));
  geo.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 4, 6, true));
  geo.setAttribute('aTile', new THREE.InterleavedBufferAttribute(ib, 2, 10, false));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(ch.x, ch.h / 2, ch.z), ch.r + ch.h);
  freeAfterUpload(geo);
  const mesh = new THREE.Mesh(geo, buildMat);
  mesh.renderOrder = -1; // primer els volums: omplen la profunditat
  const d = new THREE.Mesh(geo, depthMat);
  const im = new THREE.Mesh(geo, buildInfoMat);
  const ranges = ch.ranges ?? (ch.bounds && [{ bounds: ch.bounds, start: 0, end: idx.length }]);
  if (ranges) { trimToView(mesh, ranges); trimToView(im, ranges); }
  im.renderOrder = -1; // (es retalla a la vista com les altres: abans la passada d'informació dibuixava sempre les 21 peces)
  enqueue(ch, v.byteLength + idx.byteLength, () => {
    retain(ch, v.byteLength + idx.byteLength, mesh, d, im);
    if (roof) { roofLayer[0].add(mesh); roofLayer[1].add(d); roofLayer[2].add(im); warm(mesh, d); }
    else { scene.add(mesh); shadowScene.add(d); infoScene.add(im); buildings.push(mesh); if (loopOn) warm(mesh, d); }
    if (!roof || roofOn) newCasters.push(d);
    touch();
  }, roof ? 'roof' : '');
}
function attach(tile, geometry) {
  if (tile.parts || active.blocks.has(tile)) addChunk(tile, geometry);
  else if (active.roofs.has(tile)) addChunk(tile, geometry, true);
  else addFlatTile(tile, geometry);
}

// on anirà la vista d'aquí a ~0,8 s (velocitat suavitzada): les peces es demanen per davant del moviment
const ahead = { x: 0, z: 0, px: NaN, pz: NaN, t: 0 };
function trackAhead(now) {
  if (!isNaN(ahead.px) && now > ahead.t) {
    const k = Math.min(1, (now - ahead.t) / 120), dt = now - ahead.t;
    ahead.x += (((view.x - ahead.px) / dt) * 800 - ahead.x) * k;
    ahead.z += (((view.z - ahead.pz) / dt) * 800 - ahead.z) * k;
    const R = halfH * view.h * 1.5, l = Math.hypot(ahead.x, ahead.z); // com a molt una pantalla i mitja
    if (l > R) { ahead.x *= R / l; ahead.z *= R / l; }
  }
  if (navigator.connection?.saveData) ahead.x = ahead.z = 0;
  ahead.px = view.x; ahead.pz = view.z; ahead.t = now;
}
// Recalcula la cua després de moure la càmera. Només es reserven les peces que
// ja s'estan baixant, de manera que un canvi de direcció descarta la cua antiga.
let pending;
const streamLimit = isMobile ? 4 : 6;
const uploadsFull = () => uploadQ.length >= streamLimit * 5 || queuedBytes >= geometryBudget / 8;
function streamQueue(source) {
  return tileQueue(streamLimit,
    () => active === source && (!pending || following) && !document.hidden && !uploadsFull(),
    async tile => {
      source.asked.add(tile.f);
      const geometry = await decode(source, tile);
      if (source === active) attach(tile, geometry);
    },
    (tile, error) => {
      if (source !== active) return;
      source.failures++;
      console.warn('Peça no carregada', tile.f, error);
      setTimeout(() => {
        source.failures--;
        source.asked.delete(tile.f);
        source.settled = null;
      }, 8000);
    });
}
// El paquet de mòbil reté els píxels exactes fins més enllà del marc.
// Quan el marge es redueix, recuperem les capes completes una sola vegada.
function terrainReady(source) {
  return (!source.rasterWindow || covers(source.meta, source.rasterWindow, view, camera.aspect)) &&
    (!source.focused || focusCovers(source, view, camera.aspect));
}
function expandTerrain(source, now, force = false) {
  if (source.expanding || now < source.retryAt || (!force && terrainReady(source))) return;
  source.expanding = true;
  source.settled = null;
  const previous = source.fxTarget;
  if (source.rasterWindow) {
    source.prefetchTexture(source.meta.atlas?.crowns ? 'crowns.webp' : 'fx_r.webp');
    source.prefetchTexture('fx_gb.webp');
  }
  const complete = source.rasterWindow
    ? loadTextureR(source, source.meta.atlas?.surface ? 'surface.webp' : 'cover.webp', true)
    : Promise.resolve(null);
  // La textura anterior continua activa fins que les dues noves estan llestes.
  complete.then(async nextCover => {
    try {
      const texture = await loadFx(source);
      if (active !== source) return;
      if (nextCover) {
        cover.dispose();
        groundUniforms.uCover.value = cover = nextCover;
        nextCover = null;
      }
      source.rasterWindow = null;
      groundUniforms.uFx.value = post.uniforms.tFx.value = fx = texture;
    } finally {
      nextCover?.dispose();
    }
    previous.dispose();
    touch();
  }).catch(error => {
    if (source.signal.aborted) return;
    console.warn('Relleu complet pendent', error);
    source.retryAt = performance.now() + 8000;
  }).finally(() => { source.expanding = false; });
}

// Comença els veïns durant el gest. L'espera o l'error d'un municipi no
// pot bloquejar els altres ni desactivar el que ja és a la GPU.
function neighbours(source, now) {
  if (source.regional || pending) return;
  if (moving && !source.wasMoving) source.checkAfter = 0;
  source.wasMoving = moving;
  if (now < source.checkAfter) return;
  const links = source.links ??= new Set([source.id ?? HOME.id]);
  const loading = source.linking ??= new Set();
  const failed = source.linkFailures ??= new Map();
  const margin = navigator.connection?.saveData ? null : ahead;
  source.checkAfter = now + (moving ? 85 : 300);
  const key = [view.x,view.z,view.h,camera.aspect].join('/');
  if (!moving && source.checked === key && !failed.size && !loading.size) return;
  const nearby = region.nearby(margin);
  source.visibleTowns = nearby.filter(t=>t.visible).map(t=>t.town[0]);
  source.checked = !moving && nearby.length && source.visibleTowns.every(id => links.has(id)) ? key : null;
  for (const {town:[id], visible} of nearby) {
    if (links.has(id) || loading.has(id) || now < failed.get(id)) continue;
    if (loading.size >= (visible ? 3 : 1)) break;
    if (!visible && links.size >= (isMobile ? 4 : 7)) break;
    if (source.rasterWindow) {
      // Una superfície parcial no es pot ampliar després d'haver-hi
      // copiat un veí: es perdria la còpia.
      if (visible || moving) expandTerrain(source, now, true);
      break;
    }
    loading.add(id);
    linkTown(source,id);
  }
}
async function linkTown(source,id) {
  const {links,linking,linkFailures} = source;
  const controller=new AbortController();
  const stop=()=>controller.abort();
  source.signal.addEventListener('abort',stop,{once:true});
  let land,outline;
  try {
    const other=await openMap(id,controller,null,true);
    const m=other.meta;
    const dx=m.bbox.minE-meta.bbox.minE,dz=meta.bbox.maxN-m.bbox.maxN;
    if (source !== active) return;
    // Solapa els primers grups visibles amb les dues textures.
    const local = {x:view.x-dx,z:view.z-dz,h:view.h};
    const select = tileWindow(local,camera.aspect,STYLES[current].sun);
    const groups = new Set();
    for (const t of select([...m.flatTiles.filter(t=>!t.d),...m.chunks])) {
      if (t.pack) groups.add(t.pack[0]);
      if (groups.size === 3) break;
    }
    for (const group of groups) other.prefetchGroup(group);
    [outline,land] = await townSurface(other);
    if(source!==active)return;
    if(!source.originalMask) {
      const padded = padGround(source,cover,mask);
      groundUniforms.uCover.value=cover=padded.cover;
      groundUniforms.uMask.value=post.uniforms.tMask.value=mask=padded.mask;
      shared.uBorder.value=padded.pad;
    }
    const pad=shared.uBorder.value;
    if (!source.seaExtended && pad) {
      source.seaExtended=true;
      const padded = mask;
      loadCoast().then(rings => {
        if (source !== active || padded !== mask) return;
        if (paintSea(renderer,padded,rings,source.meta,pad)) {
          source.sea = true;
          post.uniforms.uSea.value = 1;
          touch();
        }
      }).catch(() => {source.seaExtended=false;});
    }
    copyTown(cover,mask,pad,land,outline,{dx,dz,size:SIZE,side:m.size});
    const oldLength = meta.palette.length;
    addTown(source,other);
    if (meta.palette.length !== oldLength) {
      shared.uPal.value.dispose();
      shared.uPal.value = paletteTexture();
    }
    // Només han arribat metadades. updateShadow ja comprova la mida de
    // la finestra i addChunk afegeix els nous volums quan són a la GPU.
    casters = shadowBounds();
    links.add(id);
    linkFailures.delete(id);
    performance.mark('atlas-neighbour',{detail:id});
    touch();
  } catch(error) {
    if(!source.signal.aborted)console.warn('Municipi adjacent',id,error);
    linkFailures.set(id,performance.now()+3000);
    controller.abort();
    source.signal.removeEventListener('abort',stop);
  } finally {
    land?.dispose();outline?.dispose();linking.delete(id);
    source.checkAfter=0;
  }
}
function streamTiles(now) {
  const show = view.h < detailHeight() * (detailShown ? 1.08 : 1);
  if (show !== detailShown) {
    detailShown = show;
    for (const d of detailMeshes) d.m.visible = d.im.visible = show;
    touch();
  }
  if (document.hidden || (pending && !following)) return;
  const source = active;
  if (source.regional) {
    window.__ready = !pending;
    return;
  }
  expandTerrain(source, now);
  neighbours(source,now);
  const approaching = zoomAnim.on ? Math.min(view.h, zoomAnim.h1) : view.h;
  const loadRoofs = roofOn || approaching < roofH();
  let layers = loadRoofs ? source.baseWithRoofs : source.base;
  const loadDetail = detailShown || approaching < detailHeight();
  if (loadDetail) layers = loadRoofs ? source.withRoofs : source.withDetail;
  const key = [view.x, view.z, view.h, camera.aspect, current, loadRoofs, loadDetail].join(':');
  const waiting = source.visibleTowns?.some(id => !source.links.has(id));
  if (source.settled === key && !source.expanding) {
    window.__ready = !pending && !waiting;
    return;
  }
  const select = tileWindow(view, camera.aspect, STYLES[current].sun, ahead);
  // En girar mentre s'arrossega el mapa, una cua plena de peces de fora
  // de la vista no pot impedir que arribin les de la direcció nova.
  if (moving && uploadsFull()) {
    const wanted = new Set(select(layers));
    for (let i = uploadQ.length - 1; i >= 0; i--) {
      if (!wanted.has(uploadQ[i].tile)) source.asked.delete(takeUpload(i).tile.f);
    }
  }
  source.queue ??= streamQueue(source);
  const missing = select(layers, source.asked);
  // No esperis que acabin tots els descodificadors d'un mateix grup
  // abans de començar la següent petició visible.
  if (!navigator.connection?.saveData && !uploadsFull()) {
    const groups = new Set();
    for (const tile of missing) {
      if (!tile.pack || source.hasStart(tile.f)) continue;
      const owner = tile.other || source;
      const key = owner.id + '/' + tile.pack[0];
      if (groups.has(key)) continue;
      groups.add(key);
      owner.prefetchGroup(tile.pack[0]);
      if (groups.size === 3) break;
    }
  }
  source.queue.replace(missing);
  trimGeometry(source, layers, select);
  const ready = source.queue.idle && !source.expanding && terrainReady(source) &&
    !source.failures && !uploadQ.length;
  window.__ready = ready && !pending && !waiting;
  source.settled = ready ? key : null;
}

// Amb la xarxa en curs ja sabem quins programes calen. Les malles temporals
// només descriuen els materials. No es dibuixen ni pugen geometria a la GPU.
{
  const mode = STYLES[styleIndex(location.hash)].mode;
  renderer.setRenderTarget(post.colorTarget);
  if (post.MODES[mode].color) {
    const flat = new THREE.Mesh(plane, flatMat), building = new THREE.Mesh(plane, buildMat);
    scene.add(flat, building);
    renderer.compile(scene, camera);
    scene.remove(flat, building);
  }
  // Prepara la còpia abans del primer gest, també si la portada de mòbil
  // encara no conté cap municipi adjacent.
  try { copyProgram(renderer.getContext()); }
  catch (error) { console.warn('Còpia de municipis pendent', error); }
  post.precompile(mode);
  renderer.setRenderTarget(null);
}
let first = await preparing;
preparing = null;
performance.mark('map-data', { detail: { decodeMs: active.decodeMs, inflateMs: active.inflateMs, packedBytes: active.packedBytes } });
let { cover, fx, mask } = first;

groundUniforms.uCover.value = cover;
groundUniforms.uFx.value = fx;
groundUniforms.uMask.value = mask;

// ---------- Controls: només desplaçar i fer zoom ----------
const view = { ...first.start };
rebase(meta.bbox, region.initial ? world() : {e:meta.bbox.minE+view.x,n:meta.bbox.maxN-view.z,h:view.h});
// darrera interacció: mentre se'n produeixen (i un moment després) el mapa compta com a «en moviment» (sense antiparpelleig)
let lastInput = -1e9;
const markInput = () => {
  lastInput = performance.now();
  if (!active.input) {
    active.input = true;
    performance.mark('map-input');
  }
};
// Ajusta la càmera del sol a la zona visible: caixa ajustada a la vista vista des del sol (amb el sol baix, la
// vista s'escurça en aquella direcció i així no es perden texels). Mides en passos de √2 i posició enganxada a la
// graella de texels: entre redibuixats les ombres no tremolen. Només es torna a dibuixar quan la vista surt de la caixa.
const lastShadow = { u0: 0, u1: 0, v0: 0, v1: 0, SU: 0, SV: 0 };
const right = new THREE.Vector3(), upv = new THREE.Vector3(), tmpC = new THREE.Vector3(), corner = new THREE.Vector3();
const step2 = (x) => Math.pow(2, Math.ceil(Math.log2(x) * 2) / 2);
// Alçada del volum més alt que pot fer ombra dins la vista: la caixa del sol ha d'arribar fins allà. (Abans eren 45 m
// fixos: una torre de 92 m perdia la punta de l'ombra, i a la resta del terme — volums de 15 a 30 m — la caixa era més
// gran del que calia i les ombres menys nítides.) Incloem també les torres sense peça de coberta.
function shadowBounds() {
  const boxes = [...active.roofs, ...active.blocks].map(c => [c, c.r]).sort(([a], [b]) => b.h - a.h);
  return { boxes, height: Math.max(10, boxes[0]?.[0].h || 0) };
}
let casters = shadowBounds();
function casterHeight(hw, hh, cot) {
  let H = 8;
  for (const [c, half] of casters.boxes) {
    if (c.h <= H) break;
    const reach = half + c.h * cot + 60;
    if (Math.abs(c.x - view.x) < hw + reach && Math.abs(c.z - view.z) < hh + reach) H = c.h;
  }
  return H;
}
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
// la zona del món (rectangle a terra, fins a 8 m d'alçada) cau dins el mapa d'ombres actual, amb marge per a la penombra
function shadowCovers(x0, z0, x1, z1) {
  if (!lastShadow.SU) return false;
  const m = Math.max(lastShadow.SU, lastShadow.SV) * 0.01;
  for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [0, 8]) {
    corner.set(x, y, z);
    const u = corner.dot(right), v = corner.dot(upv);
    if (u < lastShadow.u0 + m || u > lastShadow.u1 - m || v < lastShadow.v0 + m || v > lastShadow.v1 - m) return false;
  }
  return true;
}
// Mapa d'ombres circular: la càmera del sol només es desplaça dins el seu pla (profunditat amb un origen fix), i la
// textura es fa servir com un anell (adreçament REPEAT). En moure la vista només es dibuixa la franja de texels nous;
// abans, cada cop que la vista sortia de la caixa, es tornava a dibuixar sencer (4096², tots els volums): era el salt
// més gran en arrossegar. Només es refà sencer quan canvia la mida de la caixa (zoom) o el contingut (peces noves).
const S_DFIX = 30000, S_NEAR = 1000, S_FAR = 60000;
shadowRT.depthTexture.wrapS = shadowRT.depthTexture.wrapT = THREE.RepeatWrapping;
const sWin = { ok: false, i0: 0, j0: 0 };
function shadowPaint(i0, i1, j0, j1, tu, tv, append = false) {
  if (i1 <= i0 || j1 <= j0) return;
  for (let a = i0; a < i1;) {
    const ka = ((a % SM) + SM) % SM, n = Math.min(i1 - a, SM - ka);
    for (let b = j0; b < j1;) {
      const kb = ((b % SM) + SM) % SM, m = Math.min(j1 - b, SM - kb);
      lightCam.position.copy(toSun).multiplyScalar(S_DFIX);
      lightCam.lookAt(0, 0, 0);
      lightCam.near = S_NEAR; lightCam.far = S_FAR;
      lightCam.left = a * tu; lightCam.right = (a + n) * tu; lightCam.bottom = b * tv; lightCam.top = (b + m) * tv;
      lightCam.updateProjectionMatrix(); lightCam.updateMatrixWorld();
      lightVP.multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse); // (el shader de profunditat la fa servir)
      shadowRT.viewport.set(ka, kb, n, m); shadowRT.scissor.copy(shadowRT.viewport); shadowRT.scissorTest = true;
      renderer.setRenderTarget(shadowRT);
      if (!append && !renderer.autoClear) renderer.clear();
      renderer.render(shadowScene, lightCam);
      b += m;
    }
    a += n;
  }
  renderer.setRenderTarget(null);
}
function updateShadow() {
  // A escala regional no hi ha edificis que projectin ombres. El pla
  // llunyà de la càmera municipal tallaria la llum en diagonal.
  if(active.regional){if(!sWin.ok){renderer.initRenderTarget(shadowRT);sWin.ok=true;}shared.uShadowWin.value.set(1,1,0,0);return;}
  lightCam.position.copy(toSun).multiplyScalar(4000);
  lightCam.lookAt(0, 0, 0);
  lightCam.updateMatrixWorld();
  right.setFromMatrixColumn(lightCam.matrixWorld, 0);
  upv.setFromMatrixColumn(lightCam.matrixWorld, 1);
  const hw = halfH * view.h * camera.aspect * 1.03 * shadowGrow + 30, hh = halfH * view.h * 1.03 * shadowGrow + 30;
  const sinEl = Math.max(toSun.y, 0.03), cot = Math.sqrt(1 - sinEl * sinEl) / sinEl;
  const Hc = casterHeight(hw, hh, cot);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [sx, sz] of CORNERS) for (let j = 0; j < 2; j++) {
    corner.set(view.x + sx * hw, j * Hc, view.z + sz * hh);
    const u = corner.dot(right), v = corner.dot(upv);
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  let SU = step2((u1 - u0) * 1.12), SV = step2((v1 - v0) * 1.12);
  // histèresi: només s'encongeix si sobra molt (evita salts de nitidesa)
  if (lastShadow.SU && SU < lastShadow.SU && SU > lastShadow.SU / 2.9) SU = lastShadow.SU;
  if (lastShadow.SV && SV < lastShadow.SV && SV > lastShadow.SV / 2.9) SV = lastShadow.SV;
  const tu = SU / SM, tv = SV / SM;
  // zona necessària, en texels (amb 2 de marge per a la penombra)
  const ni0 = Math.floor(u0 / tu) - 2, ni1 = Math.ceil(u1 / tu) + 2, nj0 = Math.floor(v0 / tv) - 2, nj1 = Math.ceil(v1 / tv) + 2;
  const full = !sWin.ok || shadowDirty || SU !== lastShadow.SU || SV !== lastShadow.SV;
  if (!full && newCasters.length) {
    ev('shadowAppend');
    const autoClear = renderer.autoClear, mask = lightCam.layers.mask;
    try {
      for (const mesh of newCasters) mesh.layers.enable(NEW_CASTERS);
      lightCam.layers.set(NEW_CASTERS);
      renderer.autoClear = false;
      shadowPaint(sWin.i0, sWin.i0 + SM, sWin.j0, sWin.j0 + SM, tu, tv, true);
    } finally {
      renderer.autoClear = autoClear;
      lightCam.layers.mask = mask;
      for (const mesh of newCasters) mesh.layers.disable(NEW_CASTERS);
    }
  }
  newCasters.length = 0;
  // El zoom pot canviar sense canviar la graella. La penombra i el biaix
  // han de dependre de la vista actual i no del darrer redibuixat complet.
  const texel = Math.max(tu, tv);
  // penombra: 3×3 lectures separades com a molt ~1,3 texels (si no, la vora de l'ombra es veu repetida en bandes)
  const soft = THREE.MathUtils.clamp(view.h * 0.0013, texel * 1.65, texel * 2.6);
  shared.uShadowSoft.value.set(soft / SU, soft / SV);
  shared.uShadowTexel.value = THREE.MathUtils.clamp(texel, .12, 1.2);
  shared.uShadowBias.value = (0.7 + Math.max(soft, texel) * 1.2) / (S_FAR - S_NEAR);
  if (!full && ni0 >= sWin.i0 && ni1 <= sWin.i0 + SM && nj0 >= sWin.j0 && nj1 <= sWin.j0 + SM) return;
  if (full) {
    // contingut nou o una altra escala: la memòria cau del pla ja no hi coincideix
    if (shadowDirty) panGen++; else if (SU !== lastShadow.SU || SV !== lastShadow.SV) latGen++;
    fadeIn(); // una altra graella d'ombres: la nitidesa canvia una mica
    sWin.i0 = Math.floor((ni0 + ni1) / 2) - SM / 2; sWin.j0 = Math.floor((nj0 + nj1) / 2) - SM / 2; sWin.ok = true;
    ev(shadowDirty ? 'shadowFullDirty' : 'shadowFullScale');
    shadowPaint(sWin.i0, sWin.i0 + SM, sWin.j0, sWin.j0 + SM, tu, tv);
    // si un texel és massa gran, les ombres de les cases no es resolen: s'esvaeixen una mica, però no del tot
    shared.uShadowFade.value = 1 - THREE.MathUtils.smoothstep(texel, 3, 8) * 0.5;
    // per llegir: coordenada de textura = u / SU (l'anell fa la resta), profunditat amb el mateix origen fix
    lightCam.position.copy(toSun).multiplyScalar(S_DFIX); lightCam.lookAt(0, 0, 0);
    lightCam.near = S_NEAR; lightCam.far = S_FAR;
    lightCam.left = 0; lightCam.right = SU; lightCam.bottom = 0; lightCam.top = SV;
    lightCam.updateProjectionMatrix(); lightCam.updateMatrixWorld();
    shadowM.multiplyMatrices(BIAS, lightVP.multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse));
  } else {
    // la finestra avança el mínim per cobrir la vista, més una mica de marge cap on va; només s'hi dibuixa el que és nou
    const lead = Math.floor((SM - (ni1 - ni0)) / 3), leadJ = Math.floor((SM - (nj1 - nj0)) / 3);
    let i0 = sWin.i0, j0 = sWin.j0;
    if (ni0 < i0) i0 = ni0 - lead; else if (ni1 > i0 + SM) i0 = ni1 + lead - SM;
    if (nj0 < j0) j0 = nj0 - leadJ; else if (nj1 > j0 + SM) j0 = nj1 + leadJ - SM;
    const k0 = Math.max(i0, sWin.i0), k1 = Math.min(i0 + SM, sWin.i0 + SM), l0 = Math.max(j0, sWin.j0), l1 = Math.min(j0 + SM, sWin.j0 + SM);
    ev('shadowStrip');
    if (k1 <= k0 || l1 <= l0) shadowPaint(i0, i0 + SM, j0, j0 + SM, tu, tv);
    else {
      shadowPaint(i0, i0 + SM, j0, l0, tu, tv); shadowPaint(i0, i0 + SM, l1, j0 + SM, tu, tv);
      shadowPaint(i0, k0, l0, l1, tu, tv); shadowPaint(k1, i0 + SM, l0, l1, tu, tv);
    }
    sWin.i0 = i0; sWin.j0 = j0;
  }
  // finestra vàlida, en coordenades de textura (amb 2 texels de marge perquè la penombra no llegeixi l'altra banda)
  shared.uShadowWin.value.set((sWin.i0 + 2) / SM, (sWin.j0 + 2) / SM, (sWin.i0 + SM - 2) / SM, (sWin.j0 + SM - 2) / SM);
  Object.assign(lastShadow, { u0: (sWin.i0 + 2) * tu, u1: (sWin.i0 + SM - 2) * tu, v0: (sWin.j0 + 2) * tv, v1: (sWin.j0 + SM - 2) * tv, SU, SV });
  shadowDirty = false;
}

// ---------- Memòria cau del pla per desplaçar el mapa ----------
// La càmera mira recte avall i el sòl, els carrers i els arbres són plans: en arrossegar el mapa la seva imatge només
// es trasllada, píxel a píxel. Mentre es desplaça, aquesta capa es desa en una textura circular (pantalla + marge) i
// només s'ombregen les franges que entren a la vista; els volums (que fan perspectiva) i la passada final es
// dibuixen a cada fotograma com sempre. La vista s'ajusta a la graella de píxels: la còpia és exacta (sense filtrar).
const pan = { W: 0, H: 0, rt: null, irt: null, ok: false, gen: -1, h: -1, mx: 0, mz: 0, i0: 0, i1: 0, j0: 0, j1: 0, info: false, color: true };
const panCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000);
panCam.up.set(0, 0, -1);
panCam.layers.set(PLANAR);
const panU = { t: { value: null }, uOff: { value: new THREE.Vector2() }, uSz: { value: new THREE.Vector2() }, uBufH: { value: 1 } };
const panScene = new THREE.Scene(), panQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  // (amb la prova de profunditat apagada, WebGL tampoc no l'escriu: es deixa encesa amb «sempre»)
  uniforms: panU, depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true,
  vertexShader: 'void main() { gl_Position = vec4(position.xy, .99999, 1.); }', // a la profunditat del sòl
  // (la textura de color té dues sortides, color i informació: un shader que només n'escriu una fa fallar el dibuix
  // sencer — «missing fragment shader outputs» — i la còpia no s'hi feia: sota els edificis hi quedava el fotograma
  // anterior i es multiplicaven en arrossegar el mapa al mòbil)
  fragmentShader: `uniform sampler2D t; uniform ivec2 uOff, uSz; uniform int uBufH;
layout(location = 1) out highp vec4 pc_info;
int wrap(int a, int n) { int m = a % n; return m < 0 ? m + n : m; }
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  int i = uOff.x + f.x, j = uOff.y + (uBufH - 1 - f.y);
  gl_FragColor = texelFetch(t, ivec2(wrap(i, uSz.x), uSz.y - 1 - wrap(j, uSz.y)), 0);
  pc_info = vec4(0.);
}`,
}));
panQuad.frustumCulled = false; panScene.add(panQuad);
const panBuf = new THREE.Vector2();
function panAlloc(withInfo) {
  cachesFreed = false;
  renderer.getDrawingBufferSize(panBuf);
  const W = panBuf.x + 2 * PAN_PAD, H = panBuf.y + 2 * PAN_PAD;
  if (pan.W !== W || pan.H !== H) {
    pan.rt?.dispose(); pan.irt?.dispose(); pan.irt = null;
    const half = post.colorTarget.texture.type;
    pan.rt = new THREE.WebGLRenderTarget(W, H, { type: half, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    pan.W = W; pan.H = H; pan.ok = false;
  }
  if (withInfo && !pan.irt) { pan.irt = new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true }); pan.ok = false; }
}
// dibuixa el rectangle de la graella [i0, i1) × [j0, j1) (en píxels del món) a la textura circular
function panPaint(i0, i1, j0, j1) {
  if (i1 <= i0 || j1 <= j0) return;
  for (let a = i0; a < i1;) {
    const ka = ((a % pan.W) + pan.W) % pan.W, n = Math.min(i1 - a, pan.W - ka);
    for (let b = j0; b < j1;) {
      const kb = ((b % pan.H) + pan.H) % pan.H, m = Math.min(j1 - b, pan.H - kb);
      const x0 = a * pan.mx, x1 = (a + n) * pan.mx, z0 = b * pan.mz, z1 = (b + m) * pan.mz;
      panCam.left = -(x1 - x0) / 2; panCam.right = (x1 - x0) / 2; panCam.top = (z1 - z0) / 2; panCam.bottom = -(z1 - z0) / 2;
      panCam.position.set((x0 + x1) / 2, 3000, (z0 + z1) / 2);
      panCam.lookAt((x0 + x1) / 2, 0, (z0 + z1) / 2);
      panCam.updateProjectionMatrix(); panCam.updateMatrixWorld();
      for (const [rt, sc, clear, alpha] of [...(pan.color ? [[pan.rt, scene, BG, 1]] : []), ...(pan.info ? [[pan.irt, infoScene, 0x000000, 0]] : [])]) {
        rt.viewport.set(ka, pan.H - kb - m, n, m); rt.scissor.copy(rt.viewport); rt.scissorTest = true;
        renderer.setRenderTarget(rt);
        renderer.setClearColor(clear, alpha);
        renderer.clear();
        renderer.render(sc, panCam);
      }
      b += m;
    }
    a += n;
  }
  renderer.setRenderTarget(null);
}
// fotograma en moviment amb la memòria cau. Primer s'enganxa la vista a la graella de píxels (l'objectiu també:
// en deixar-ho no hi ha cap salt) i després, amb les ombres i les capçades ja al dia, s'hi dibuixa el que falta.
let panSI = 0, panSJ = 0, panBW = 1, panBH = 1;
function panSnap() {
  renderer.getDrawingBufferSize(panBuf);
  const bw = panBW = panBuf.x, bh = panBH = panBuf.y;
  const mx = (2 * halfH * view.h * camera.aspect) / bw, mz = (2 * halfH * view.h) / bh;
  if (pan.gen !== panGen || pan.lat !== latGen || pan.h !== view.h || pan.mx !== mx || pan.mz !== mz) pan.ok = false;
  pan.gen = panGen; pan.lat = latGen; pan.h = view.h; pan.mx = mx; pan.mz = mz;
  const si = Math.round((view.x - (bw / 2) * mx) / mx), sj = Math.round((view.z - (bh / 2) * mz) / mz);
  // L'ajust al píxel és només per a la còpia del fotograma. Desar-lo
  // a goal acumulava desplaçament en cada gest i canvi de resolució.
  view.x = (si + bw / 2) * mx; view.z = (sj + bh / 2) * mz;
  panSI = si; panSJ = sj;
}
function panUpdate(withColor, withInfo) {
  const bw = panBW, bh = panBH, mx = pan.mx, mz = pan.mz, si = panSI, sj = panSJ;
  if (pan.info !== withInfo || pan.color !== withColor || pan.gen !== panGen || pan.lat !== latGen) pan.ok = false; // (una càrrega a mig fotograma)
  pan.info = withInfo; pan.color = withColor; pan.gen = panGen; pan.lat = latGen;
  panAlloc(withInfo);
  const ni0 = si, ni1 = si + bw, nj0 = sj, nj1 = sj + bh;
  if (!pan.ok) {
    pan.i0 = ni0; pan.i1 = ni0; pan.j0 = nj0; pan.j1 = nj0; pan.ok = true;
  }
  // nova zona vàlida: la unió de l'antiga i la vista, retallada a la mida de la textura pel costat que queda enrere
  let i0 = Math.min(pan.i0, ni0), i1 = Math.max(pan.i1, ni1), j0 = Math.min(pan.j0, nj0), j1 = Math.max(pan.j1, nj1);
  if (pan.i1 <= pan.i0) { i0 = ni0; i1 = ni1; j0 = nj0; j1 = nj1; }
  if (i1 - i0 > pan.W) { if (ni1 >= pan.i1) i0 = i1 - pan.W; else i1 = i0 + pan.W; }
  if (j1 - j0 > pan.H) { if (nj1 >= pan.j1) j0 = j1 - pan.H; else j1 = j0 + pan.H; }
  panGrow(i0, i1, j0, j1);
  // i, amb el pressupost que sobra, s'avança el marge (fins a PAN_PAD a cada costat) on hi ha ombres i capçades a punt
  let budget = bw * bh * 0.08;
  const tgt = [ni0 - PAN_PAD, ni1 + PAN_PAD, nj0 - PAN_PAD, nj1 + PAN_PAD];
  const STEP = 48;
  // primer el costat cap on va la vista
  const order = Math.abs(ahead.x) > Math.abs(ahead.z) ? (ahead.x > 0 ? [1, 3, 2, 0] : [0, 2, 3, 1]) : (ahead.z > 0 ? [3, 1, 0, 2] : [2, 0, 1, 3]);
  for (const pass of order) {
    if (budget <= 0) break;
    const [a0, a1, b0, b1] = [pan.i0, pan.i1, pan.j0, pan.j1];
    const cand = [
      [Math.max(tgt[0], a0 - STEP), a1, b0, b1], [a0, Math.min(tgt[1], a1 + STEP), b0, b1],
      [a0, a1, Math.max(tgt[2], b0 - STEP), b1], [a0, a1, b0, Math.min(tgt[3], b1 + STEP)],
    ][pass];
    const area = (cand[1] - cand[0]) * (cand[3] - cand[2]) - (a1 - a0) * (b1 - b0);
    if (area <= 0 || cand[1] - cand[0] > pan.W || cand[3] - cand[2] > pan.H) continue;
    if (!shadowCovers(cand[0] * mx, cand[2] * mz, cand[1] * mx, cand[3] * mz) || !treeCovers(cand[0] * mx, cand[2] * mz, cand[1] * mx, cand[3] * mz)) continue;
    panGrow(...cand);
    budget -= area;
    break; // un sol creixement per fotograma: cada franja és un recorregut de tota l'escena (i de la d'informació)
  }
  return true;
}
// passa de la zona vàlida actual a [i0, i1) × [j0, j1), dibuixant només el que hi entra de nou
function panGrow(i0, i1, j0, j1) {
  const k0 = Math.max(i0, pan.i0), k1 = Math.min(i1, pan.i1), l0 = Math.max(j0, pan.j0), l1 = Math.min(j1, pan.j1);
  if (k1 <= k0 || l1 <= l0) panPaint(i0, i1, j0, j1);
  else {
    panPaint(i0, i1, j0, l0); panPaint(i0, i1, l1, j1); // franges de dalt i de baix
    panPaint(i0, k0, l0, l1); panPaint(k1, i1, l0, l1); // i les dels costats
  }
  pan.i0 = i0; pan.i1 = i1; pan.j0 = j0; pan.j1 = j1;
}
// copia la capa plana de la memòria cau a la textura de destí (color o informació)
function panBlit(rt, target) {
  panU.t.value = rt.texture; panU.uOff.value.set(panSI, panSJ); panU.uSz.value.set(pan.W, pan.H); panU.uBufH.value = target.height;
  renderer.setRenderTarget(target);
  renderer.render(panScene, cloudCam);
}

// ---------- Memòria cau del zoom ----------
// En fer zoom la capa plana no es torna a ombrejar a cada fotograma: es dibuixa des d'una còpia feta a una escala
// propera (com a molt ±0,32 octaves), remostrejada amb Catmull-Rom (la informació, al píxel més proper). Mentrestant,
// en franges i amb un pressupost per fotograma, es prepara una segona còpia a l'escala cap on va el zoom; quan és a
// punt, s'intercanvien. Els volums i la passada final són exactes a cada fotograma, i en parar es torna a dibuixar tot.
// ?nozc la desactiva per comparar.
OPT.grow = !new URLSearchParams(location.search).has('nogrow');
// Memòria cau del zoom: fent zoom ensenyava una còpia remostrejada (imatge aproximada, menys nítida) i en parar es tornava
// a dibuixar exacta: un canvi de qualitat a cada gest. Ara sempre es dibuixa exacta (?zc la torna a activar, per proves).
OPT.zc = new URLSearchParams(location.search).has('zc');
const ZC_MARGIN = 1.16, ZC_FRAMES = 6, ZC_RANGE = 0.32, ZC_AHEAD = 0.15;
const zcMake = () => ({ rt: null, irt: null, W: 0, H: 0, x0: 0, z0: 0, mx: 0, mz: 0, h: 0, gen: -1, row: -1, info: false, done: false });
const zc = { a: zcMake(), b: zcMake(), dir: 0, lastH: 0, stats: {} };
const zstat = (k) => { zc.stats[k] = (zc.stats[k] || 0) + 1; };
const zcU = { t: { value: null }, uScr: { value: new THREE.Vector4() }, uRect: { value: new THREE.Vector4() }, uSz: { value: new THREE.Vector2() }, uBufH: { value: 1 }, uNear: { value: 0 } };
const zcScene = new THREE.Scene();
{
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: zcU, depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, .99999, 1.); }', // a la profunditat del sòl
    fragmentShader: `uniform sampler2D t; uniform vec4 uScr, uRect; uniform vec2 uSz; uniform float uBufH, uNear;
layout(location = 1) out highp vec4 pc_info; // (dues sortides: vegeu la còpia del desplaçament)
// Catmull-Rom amb 9 lectures bilineals: nítid, sense l'estovament del filtre bilineal
vec4 cr(vec2 uv) {
  vec2 sp = uv * uSz, tp = floor(sp - .5) + .5, f = sp - tp;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2, a = (tp - 1.) / uSz, d = (tp + 2.) / uSz, b = (tp + w2 / w12) / uSz;
  vec4 r = texture2D(t, vec2(a.x, a.y)) * w0.x * w0.y + texture2D(t, vec2(b.x, a.y)) * w12.x * w0.y + texture2D(t, vec2(d.x, a.y)) * w3.x * w0.y
    + texture2D(t, vec2(a.x, b.y)) * w0.x * w12.y + texture2D(t, b) * w12.x * w12.y + texture2D(t, vec2(d.x, b.y)) * w3.x * w12.y
    + texture2D(t, vec2(a.x, d.y)) * w0.x * w3.y + texture2D(t, vec2(b.x, d.y)) * w12.x * w3.y + texture2D(t, vec2(d.x, d.y)) * w3.x * w3.y;
  return max(r, 0.);
}
void main() {
  // centre del píxel al món (la fila 0 de la pantalla és dalt) i la seva posició a la còpia (en texels)
  vec2 w = vec2(uScr.x + gl_FragCoord.x * uScr.z, uScr.y + (uBufH - gl_FragCoord.y) * uScr.w);
  vec2 tx = vec2((w.x - uRect.x) / uRect.z, uSz.y - (w.y - uRect.y) / uRect.w);
  if (uNear > .5) gl_FragColor = texelFetch(t, clamp(ivec2(floor(tx)), ivec2(0), ivec2(uSz) - 1), 0);
  else gl_FragColor = cr(tx / uSz);
  pc_info = vec4(0.);
}`,
  }));
  q.frustumCulled = false; zcScene.add(q);
}
// En repòs llarg (15 s sense tocar el mapa) les còpies del desplaçament i del zoom s'alliberen: són uns quants centenars
// de MB de memòria de vídeo a pantalla completa; es tornen a crear (ràpid) a la propera interacció.
function freeCaches() {
  for (const c of [zc.a, zc.b]) { c.rt?.dispose(); c.irt?.dispose(); Object.assign(c, zcMake()); }
  pan.rt?.dispose(); pan.irt?.dispose(); pan.rt = pan.irt = null; pan.W = pan.H = 0; pan.ok = false;
  post.freeOtherSizes();
}
let cachesFreed = true;
// (també amb un temporitzador: quiet, el mapa no dibuixa cap fotograma i la comprovació del bucle no arribava mai)
setInterval(() => {
  if (pointers.size || zoomAnim.on || performance.now() - lastInput < 15000) return;
  if (!cachesFreed) { freeCaches(); cachesFreed = true; }
  post.freeOtherSizes(); // (un canvi de resolució no marca les còpies com a fetes: es mira sempre)
}, 2000);
function zcAlloc(c, W, H, withInfo) {
  cachesFreed = false;
  if (c.W !== W || c.H !== H) {
    c.rt?.dispose(); c.irt?.dispose(); c.irt = null;
    c.rt = new THREE.WebGLRenderTarget(W, H, { type: post.colorTarget.texture.type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
    c.W = W; c.H = H;
  }
  if (withInfo && !c.irt) c.irt = new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
}
// comença una còpia nova a l'escala cap on va el zoom, centrada a la vista
function zcStart(c, withInfo, bw, bh) {
  const h = view.h * Math.pow(2, zc.dir * ZC_AHEAD);
  const W = Math.ceil(bw * ZC_MARGIN), H = Math.ceil(bh * ZC_MARGIN);
  zcAlloc(c, W, H, withInfo);
  c.h = h; c.mx = (2 * halfH * h * camera.aspect) / bw; c.mz = (2 * halfH * h) / bh;
  c.x0 = view.x - (W / 2) * c.mx; c.z0 = view.z - (H / 2) * c.mz;
  c.gen = panGen; c.row = 0; c.info = withInfo; c.done = false;
}
// dibuixa unes quantes files de la còpia en construcció (amb l'escala i el detall de la còpia, no els de la vista)
function zcPaint(c, rows) {
  const r0 = c.row, r1 = Math.min(c.H, r0 + rows);
  if (r1 <= r0) return;
  const x0 = c.x0, x1 = c.x0 + c.W * c.mx, z0 = c.z0 + r0 * c.mz, z1 = c.z0 + r1 * c.mz;
  if (!shadowCovers(x0, z0, x1, z1)) { zstat('abortShadow'); c.row = -1; return; }
  if (!treeCovers(x0, z0, x1, z1)) { zstat('abortTree'); c.row = -1; return; } // ja no hi cap: es torna a començar
  const pPx = shared.uPx.value, pH = shared.uH.value;
  shared.uPx.value = c.mz; shared.uH.value = c.h;
  panCam.left = -(x1 - x0) / 2; panCam.right = (x1 - x0) / 2; panCam.top = (z1 - z0) / 2; panCam.bottom = -(z1 - z0) / 2;
  panCam.position.set((x0 + x1) / 2, 3000, (z0 + z1) / 2);
  panCam.lookAt((x0 + x1) / 2, 0, (z0 + z1) / 2);
  panCam.updateProjectionMatrix(); panCam.updateMatrixWorld();
  for (const [rt, sc, clear, alpha] of [[c.rt, scene, BG, 1], ...(c.info ? [[c.irt, infoScene, 0x000000, 0]] : [])]) {
    rt.viewport.set(0, c.H - r1, c.W, r1 - r0); rt.scissor.copy(rt.viewport); rt.scissorTest = true;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(clear, alpha);
    renderer.clear();
    renderer.render(sc, panCam);
  }
  renderer.setRenderTarget(null);
  shared.uPx.value = pPx; shared.uH.value = pH;
  c.row = r1;
  if (r1 >= c.H) { c.done = true; zstat('built'); }
}
// fotograma de zoom: torna true si la capa plana surt de la còpia (i ja l'ha copiada a les textures de destí)
function zcFrame(mode, bw, bh) {
  const withInfo = !!mode.info;
  if (view.h !== zc.lastH && zc.lastH) zc.dir = view.h < zc.lastH ? -1 : 1;
  zc.lastH = view.h;
  // la còpia en construcció: continua (o comença) i, si s'acaba, passa al davant
  const b = zc.b;
  if (b.row < 0 || b.gen !== panGen || b.info !== withInfo || b.W !== Math.ceil(bw * ZC_MARGIN) || Math.abs(Math.log2(view.h / b.h)) > ZC_RANGE) zcStart(b, withInfo, bw, bh);
  // sense cap còpia útil al davant (primer fotograma del zoom): es fa sencera ara i es fa servir de seguida
  const front = zc.a, frontOk = front.done && front.gen === panGen && front.info === withInfo && Math.abs(Math.log2(view.h / front.h)) <= ZC_RANGE;
  zcPaint(b, frontOk ? Math.ceil(b.H / ZC_FRAMES) : b.H);
  if (b.done) { zc.b = zc.a; zc.a = b; zc.b.row = -1; }
  // la còpia del davant serveix si és d'aquest contingut, d'una escala propera i cobreix tota la pantalla
  const a = zc.a;
  if (!a.done) { zstat('noFront'); return false; }
  if (a.gen !== panGen) { zstat('gen'); return false; }
  if (a.info !== withInfo || Math.abs(Math.log2(view.h / a.h)) > ZC_RANGE) { zstat('range'); return false; }
  const mx = (2 * halfH * view.h * camera.aspect) / bw, mz = (2 * halfH * view.h) / bh;
  const sx0 = view.x - (bw / 2) * mx, sz0 = view.z - (bh / 2) * mz;
  if (sx0 < a.x0 + 2 * a.mx || sz0 < a.z0 + 2 * a.mz || sx0 + bw * mx > a.x0 + (a.W - 2) * a.mx || sz0 + bh * mz > a.z0 + (a.H - 2) * a.mz) { zstat('cover'); return false; }
  zstat('ok');
  zcU.uScr.value.set(sx0, sz0, mx, mz); zcU.uRect.value.set(a.x0, a.z0, a.mx, a.mz); zcU.uSz.value.set(a.W, a.H); zcU.uBufH.value = bh;
  if (mode.color) { zcU.t.value = a.rt.texture; zcU.uNear.value = 0; renderer.setRenderTarget(post.colorTarget); renderer.render(zcScene, cloudCam); }
  if (withInfo) { zcU.t.value = a.irt.texture; zcU.uNear.value = 1; renderer.setRenderTarget(post.infoTarget); renderer.render(zcScene, cloudCam); }
  return true;
}

// ---------- Bucle: només es dibuixa quan canvia alguna cosa ----------
dirty = true;
const prev = { x: 0, z: 0, h: 0 }, prev0 = { h: -1 };
// mesura del ritme real de fotogrames mentre es dibuixa seguit
const perf = { last: 0, ema: 16, n: 0, changed: 0, drew: false };
function adaptResolution(now, measure) {
  if (FIXRES) return;
  if (isMobile) return adaptMobile(now, measure);
  // Només compta l'interval entre dos tics de pantalla seguits que s'han dibuixat tots dos (com al mòbil). Abans es
  // mesurava entre dibuixos: un tic sense dibuix (el ratolí quiet a mig arrossegar, un gest lent) semblava un fotograma
  // lent, i la resolució baixava i pujava sense motiu (i cada canvi tornava a crear totes les textures de render: un salt).
  const prevTick = tk.cur === now ? tk.prev : tk.cur;
  if (!measure || !prevTick || lastDraw !== prevTick) return;
  perf.ema = perf.ema * 0.9 + Math.min(now - prevTick, 60) * 0.1;
  if (++perf.n < 24 || now - perf.changed < 1200) return;
  // esglaons fixos (0,82^k): pujar i baixar torna sempre a les mateixes mides, que ja són a la memòria de post.js
  let next = resScale;
  if (perf.ema > 34 && resScale > MIN_SCALE) next = Math.max(MIN_SCALE, resScale * 0.82);
  else if (perf.ema < 18 && resScale < 1) next = Math.min(1, resScale / 0.82);
  proposeRes(now, next);
}
// Si pujar la resolució ja ha obligat a tornar-la a baixar, l'aparell no hi arriba: abans pujava i baixava sense parar i
// la nitidesa canviava a cada gest. Cada intent fallit allarga l'espera fins al següent.
const resTry = { up: -1e9, wait: 15000, until: 0 };
function proposeRes(now, next) {
  if (Math.abs(next - 1) < 0.01) next = 1;
  if (Math.abs(next - resScale) < 0.01) { resPending = 0; return; }
  if (next > resScale) {
    if (now < resTry.until) return;
    resTry.up = now;
  } else if (now - resTry.up < 30000) {
    resTry.wait = Math.min(600000, resTry.wait * 4);
    resTry.until = now + resTry.wait;
  }
  // es canvia quan el mapa queda quiet: tornar a crear les textures de render a mig gest era un salt de mig segon
  resPending = next; perf.changed = now; perf.n = 0;
}
let resPending = 0;
function applyPendingRes(busy) {
  if (!resPending || busy) return;
  resScale = resPending; resPending = 0;
  setRes();
}
// canvi de resolució sense tocar l'ombra ni la textura de capçades (les textures de post ja estan guardades per mida)
function setRes() {
  ev('setRes');
  dpr = pickDpr();
  renderer.setPixelRatio(dpr);
  renderer.setSize(VW(), VH(), false);
  post.resize();
  touch();
}
// ---------- Mòbil: la resolució real de la pantalla, i més baixa només si el telèfon de debò no hi arriba ----------
// Ritme real: cada tic de pantalla es marca amb un rAF a part (el bucle principal no dibuixa si res no canvia) i només
// compta l'interval entre dos tics seguits que s'han dibuixat tots dos. Abans també comptaven els tics sense dibuix (el
// dit quiet a sobre de la pantalla, un gest lent): semblava lentitud i la resolució baixava fins a 1× sense motiu.
const tk = { prev: 0, cur: 0 };
const mob = { sum: 0, samples: 0, mean: 0 };
{ const f = (t) => { if (t !== tk.cur) { tk.prev = tk.cur; tk.cur = t; } requestAnimationFrame(f); }; requestAnimationFrame(f); } // (també a l'ordinador: adaptResolution)
function adaptMobile(now, measure) {
  const prevTick = tk.cur === now ? tk.prev : tk.cur;
  if (!measure || !prevTick || lastDraw !== prevTick) return;
  // Reuse the draws requested by real gestures. Never synchronously drain
  // the GPU with readPixels, or allocate a new framebuffer mid-gesture.
  mob.sum += Math.min(50, now - prevTick);
  if (++mob.samples < 20) return;
  mob.mean = mob.sum / mob.samples;
  mob.samples = mob.sum = 0;
  if (now - perf.changed < 1100) return;
  const next = mob.mean > 23 ? Math.max(MIN_SCALE, resScale * .82)
    : mob.mean < 18 ? Math.min(1, resScale / .82) : resScale;
  proposeRes(now, next);
}
// ?hud: resolució i temps reals (per provar-ho al telèfon)
if (new URLSearchParams(location.search).has('hud')) {
  const el = document.createElement('div'), b = new THREE.Vector2();
  el.style.cssText = 'position:fixed;left:8px;top:calc(env(safe-area-inset-top) + 8px);z-index:99;font:11px/1.35 ui-monospace,monospace;color:#fff;background:#000b;padding:4px 7px;border-radius:5px;pointer-events:none;white-space:pre';
  document.body.append(el);
  setInterval(() => { renderer.getDrawingBufferSize(b); el.textContent = `${dpr.toFixed(2)}× (pantalla ${devicePixelRatio}×) · ${b.x}×${b.y}\nmovent ${mob.mean.toFixed(1)} ms`; }, 500);
}
// El teclat del mòbil i la barra d'adreces disparen «resize» sense canviar el llenç: refer-ho tot era una pantallada.
let sized = [VW(), VH(), devicePixelRatio].join();
function applySize() {
  const size = [VW(), VH(), devicePixelRatio].join();
  if (size === sized) return;
  sized = size;
  camera.aspect = VW() / VH();
  dpr = pickDpr();
  renderer.setPixelRatio(dpr);
  renderer.setSize(VW(), VH(), false);
  post.resize();
  sizeTreeH();
  shadowDirty = true;
  touch();
}
// captures automàtiques (?quiet o navegador automatitzat): el mapa no es redibuixa sol (núvols quiets)
const quiet = navigator.webdriver || new URLSearchParams(location.search).has('quiet');
let lastNow = 0, lastDraw = 0, lastWind = 0, settle = 0;
const camZ = new THREE.Vector3();
// antiparpelleig temporal (desactivable amb ?notaa per comparar)
const TAA = !new URLSearchParams(location.search).has('notaa');
const usesClouds = (st) => st.clouds > 0 || (typeof st.mode === 'string' && post.MODES[st.mode].glsl.includes('cloudCover'));
// ?nocache: sense la memòria cau del pla (per comparar)
// Memòria cau del pla en desplaçar: a l'ordinador, omplir-ne les franges i tornar-la a crear feia més batzegades del que
// estalviava (la GPU dibuixa la vista sencera a 60 fps); al mòbil sí que compensa (?cache / ?nocache per forçar-ho)
OPT.pan = new URLSearchParams(location.search).has('cache') || (isMobile && !new URLSearchParams(location.search).has('nocache'));
OPT.mips = true;
OPT.mrt = !new URLSearchParams(location.search).has('nomrt'); // ?nomrt: la informació en una passada a part, com abans
OPT.lamplist = !new URLSearchParams(location.search).has('nolamplist');
// (proves) torna la passada d'informació a l'ordre antic: capes una sobre l'altra, sense profunditat
function infoOrder(fast) {
  infoScene.traverse((o) => {
    if (!o.isMesh) return;
    o.userData.ro ??= o.renderOrder; o.userData.dt ??= o.material.depthTest; o.userData.dw ??= o.material.depthWrite;
    const planar = o.layers.mask === 1 << PLANAR, flat = o.material.vertexShader.includes('aLevel');
    if (fast) { o.renderOrder = o.userData.ro; o.material.depthTest = o.userData.dt; o.material.depthWrite = o.userData.dw; return; }
    const ro = o.userData.ro; o.renderOrder = ro === 3 ? 0 : ro === 2 ? 1 : ro === 1 ? 2 : ro === -1 ? 4 : ro;
    if (planar && !flat) { o.material.depthTest = false; o.material.depthWrite = false; }
  });
}
let lastSceneKey = '';
let simT = performance.now(); // rellotge de les animacions (núvols, aigua): s'atura mentre es toca el mapa
// (diagnosi: window.__fcost = [] recull el temps de CPU de cada fotograma)
function frame(now = performance.now()) {
  const start = window.__fcost && performance.now();
  frameInner(now);
  window.__fcost?.push(performance.now() - start);
  if (active.input && !active.responded) {
    active.responded = true;
    performance.mark('map-response');
  }
  if (!active.converged && window.__ready && !settle && !dirty && !moving &&
      (!needsHeight(STYLES[current]) || heightTex.value !== emptyTex)) {
    active.converged = true;
    performance.mark('map-converged', { detail: {
      decodeMs: active.decodeMs, inflateMs: active.inflateMs, uploadMs: active.uploadMs,
      geometryBytes: active.bytes, packedBytes: active.packedBytes,
    } });
  }
}
function frameInner(now) {
  if (window.__ev) window.__ev.push('|');
  if (uploadQ.length) {
    const busy = pointers.size > 0 || zoomAnim.on || now - lastInput < 220;
    const startUpload = performance.now();
    const deadline = startUpload + (isMobile ? 2 : 4) * (busy ? .65 : 1);
    let remaining = busy ? (isMobile ? 4 : 7) : 24;
    do {
      if (!drainUploads(busy)) break;
    } while (--remaining && uploadQ.length && performance.now() < deadline);
    active.uploadMs += performance.now() - startUpload;
  }
  const dt = Math.min(250, now - (lastNow || now));
  lastNow = now;
  stepZoom(now);
  const busy = pointers.size > 0 || zoomAnim.on || now - lastInput < 220;
  applyPendingRes(busy);
  if (!busy && !cachesFreed && now - lastInput > 15000) { freeCaches(); cachesFreed = true; }
  moving = busy;
  clampView(goal);
  // mentre es toca el mapa, les animacions s'aturen: la capa plana desada i la que es dibuixa de nou casen exactament
  if (!busy && settle === 0 && now >= fadeUntil) simT += dt; // (i fins que la imatge s'ha assentat)
  const t = simT / 1000;
  // sense balanceig d'helicòpter: la vista és exactament l'objectiu (imatge quieta, nítida i sense despesa en repòs)
  view.x = goal.x; view.z = goal.z; view.h = goal.h;
  followView(busy,now);
  updateShore(meta.bbox, view, halfH * view.h * Math.max(1,camera.aspect));
  trackAhead(now);
  roofLod();
  streamTiles(now);
  // En repòs només es redibuixa per les ombres dels núvols (uns 8 px per segon: n'hi ha prou amb 6 fotogrames per
  // segon, passos d'un píxel i escaig amb vores suaus) o pels estils animats (30 fps). Al mòbil i a les captures, mai.
  const st0 = STYLES[current];
  // (i si la pestanya és amagada, res)
  // (amb cotxes a la vista, les ombres dels núvols s'aturen: cada fotograma complet costa ~25 ms i feia anar els cotxes a
  // batzegades; de tan a prop, el núvol gairebé no es mou)
  const waterShown = TAA && rivers.update(view, halfH * view.h * camera.aspect, halfH * view.h, cssMpp());
  const carsShown = carsVisible() && traffic.ready; // (carsVisible també demana lanes.bin en acostar-s'hi)
  const idleEvery = !quiet && document.hidden ? 0 : st0.animate ? 31 : !quiet && !isMobile && usesClouds(st0) && !carsShown && !waterShown ? 166 : 0;
  // en parar de moure's, uns quants fotogrames més perquè l'antiparpelleig i l'oclusió convergeixin; després, res
  // (també després de cada canvi: una peça que arriba, un canvi d'estil)
  let force = false;
  if (busy) settle = 14; else if (dirty && settle < 8) settle = 8;
  if (!busy && settle > 0) { settle--; force = true; }
  if (now < fadeUntil && post.hasFinal) force = true; // la fosa ha d'acabar, també amb el dit quiet a la pantalla
  const dirtyNow = dirty || force; // canvi real (càrrega, estil, mida)
  if (force) dirty = true;
  const moved = view.x !== prev.x || view.z !== prev.z || view.h !== prev.h;
  // trànsit: mentre res més no canvia, els cotxes es mouen sobre la darrera imatge acabada (sense refer l'escena)
  const carsOn = !quiet && !document.hidden && carsShown;
  // a cada fotograma de la pantalla (el moviment és llis): còpia de la imatge acabada + una crida instanciada
  // (també amb el dit o el ratolí a sobre sense moure'l: l'antiparpelleig sempre deixa una imatge acabada de la vista
  // actual, així que mai no s'aturen)
  const carsIdle = () => {
    if (!carsOn) {
      if (!quiet && !document.hidden && waterShown && rivers.animate && post.hasFinal && rivers.due(now)) {
        post.present();
        drawWater(now);
      }
      return;
    }
    if (!post.hasFinal) { dirty = true; return; }
    if (now < lastCars) lastCars = now;
    if (now - lastCars >= carsEvery) carsFrame(now);
  };
  if (!dirty && !moved && !(idleEvery && now - lastDraw >= idleEvery)) { carsIdle(); return; }
  if (!busy && !dirtyNow && !moved && now - lastDraw < idleEvery) { carsIdle(); return; }
  adaptResolution(now, busy);
  ev('draw');
  const fade = now < fadeUntil ? Math.exp(-Math.max(4, Math.min(25, now - lastDraw)) / FADE_TAU) : 0;
  lastDraw = now;
  prev.x = view.x; prev.z = view.z; prev.h = view.h; dirty = false; perf.drew = true;
  if (!busy) pan.ok = false; // en repòs els núvols avancen: la propera arrossegada torna a començar la memòria cau
  shared.uTime.value = t;
  // vent: uns 8 px per segon a qualsevol zoom (mínim 12 m/s), en direcció ESE
  const wind = busy || window.__nowind ? 0 : Math.max(18, view.h * 0.009) * (Math.min(250, now - (lastWind || now)) / 1000);
  lastWind = now;
  // desplaçament pur (sense zoom ni animació): la capa plana surt de la memòria cau
  const stC = STYLES[current], modeC = post.MODES[stC.mode];
  // (també els estils animats: mentre es toca el mapa el rellotge de les animacions està aturat)
  const useCache = OPT.pan && busy && view.h === prev0.h && !zoomAnim.on;
  if (useCache) panSnap();
  prev0.h = view.h;
  shared.uCloudOff.value.x += wind * 0.93; shared.uCloudOff.value.y += wind * 0.37;

  camera.position.set(view.x, view.h, view.z);
  camera.lookAt(view.x, 0, view.z);
  // el pla proper no pot tallar el volum més alt (amb h/2, al zoom màxim desapareixia tot el que passa de 70 m)
  camera.near = Math.max(2, Math.min(view.h * 0.5, view.h - casters.height - 12));
  camera.far = view.h * 1.5;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  shared.uH.value = view.h;

  // la cobertura genèrica de núvols només es recalcula si l'estil la fa servir (estalvia una passada de 512² per fotograma)
  const st = STYLES[current];
  if (usesClouds(st)) updateClouds(now, busy);
  // fent zoom, la caixa del sol abraça també el marge de la còpia del zoom (ombres una mica menys fines, només en moviment)
  shadowGrow = OPT.zc && busy && !useCache && OPT.grow && zc.dir > 0 ? 1.45 : 1; // (només allunyant-se: acostant-s'hi la còpia nova és més petita que la vista)
  updateShadow();
  updateTreeH();
  const mode = post.MODES[STYLES[current].mode];
  // Res de l'escena no ha canviat (els fotogrames d'assentament després d'aturar-se: només convergeix l'antiparpelleig):
  // el render il·luminat i el d'informació del fotograma anterior encara valen, només es refà la passada final.
  const key = view.x + ',' + view.z + ',' + view.h + ',' + panGen + ',' + latGen + ',' + simT + ',' + current;
  const reuse = key === lastSceneKey && !busy;
  lastSceneKey = key;
  const useZoom = OPT.zc && busy && !useCache;
  if (reuse) { /* res */ } else if (useZoom && zcFrame(mode, renderer.getDrawingBufferSize(panBuf).x, panBuf.y)) {
    post.useMRT(false);
    // zoom: la capa plana ve de la còpia remostrejada; els volums, exactes a sobre
    camera.layers.disable(PLANAR);
    renderer.autoClear = false;
    if (mode.color) { renderer.setRenderTarget(post.colorTarget); renderer.render(scene, camera); }
    if (mode.info) { renderer.setRenderTarget(post.infoTarget); renderer.render(infoScene, camera); }
    renderer.autoClear = true;
    camera.layers.enable(PLANAR);
    lastSceneKey = ''; // imatge aproximada: el primer fotograma en repòs es torna a dibuixar sencer
  } else if (useCache) {
    // la capa plana surt de la memòria cau (només s'ombregen les franges noves); a sobre, els volums
    post.useMRT(false);
    panUpdate(!!mode.color, !!mode.info);
    camera.layers.disable(PLANAR);
    renderer.autoClear = false;
    if (mode.color) {
      panBlit(pan.rt, post.colorTarget);
      renderer.setRenderTarget(post.colorTarget); // (la còpia ja hi ha posat la profunditat del sòl)
      renderer.render(scene, camera);
    }
    if (mode.info) {
      panBlit(pan.irt, post.infoTarget);
      renderer.setRenderTarget(post.infoTarget);
      renderer.render(infoScene, camera);
    }
    renderer.autoClear = true;
    camera.layers.enable(PLANAR);
  } else {
    // color i informació en una sola passada de l'escena (dues sortides), si es pot
    const mrt = OPT.mrt && mode.color && mode.info && post.mrt;
    post.useMRT(mrt);
    // les mipmaps de la informació només les fan servir els estils que hi llegeixen amb infoLod
    const infoMips = !OPT.mips || /infoLod|textureLod\(\s*tInfo/.test(mode.glsl || '');
    if (mode.color) {
      if (mrt) post.mrtInfo.generateMipmaps = infoMips;
      shared.uInfoOn.value = mrt ? 1 : 0;
      // de lluny, quan camins i voreres ja es fonen (no compten a la informació), abans de la capa plana s'escriu la
      // informació del sòl: així a sota d'una via fosa hi queda la del sòl
      groundPreInfo.visible = mrt && view.h > FADE_BASE;
      renderer.setRenderTarget(post.colorTarget);
      renderer.setClearColor(BG, 1);
      renderer.clear();
      // la informació es neteja a zero (fora de la geometria no n'hi ha; abans era una textura a part)
      if (mrt) renderer.getContext().clearBufferfv(renderer.getContext().COLOR, 1, [0, 0, 0, 0]);
      renderer.autoClear = false; // (ja s'ha netejat: si no, render() ho tornava a fer, i la informació amb el color de fons)
      renderer.render(scene, camera);
      renderer.autoClear = true;
      shared.uInfoOn.value = 0;
      groundPreInfo.visible = false;
    }
    if (mode.info && !mrt) {
      post.infoTarget.texture.generateMipmaps = infoMips;
      renderer.setRenderTarget(post.infoTarget);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.autoClear = false;
      renderer.render(infoScene, camera);
      renderer.autoClear = true;
    }
  }
  camZ.set(camera.near, camera.far, view.h);
  const withCars = carsVisible() && traffic.ready;
  post.uniforms.uGrainPx.value = Math.max(1, renderer.domElement.height / VH());
  post.render(STYLES[current].mode, view, halfH * view.h * camera.aspect, halfH * view.h, t, camZ, STYLES[current].ssao, TAA, !withCars, fade, !busy && !moved && !st.animate); // antiparpelleig sempre (amb reprojecció): la imatge és la mateixa quieta o en moviment
  if (waterShown && !withCars) drawWater(now);
  if (withCars) carsFrame(now, false, true); // (també mentre es mou el mapa: els cotxes no s'aturen; la imatge la posa a la pantalla carsFrame)
}
// ---------- trànsit ----------
// Visibles quan un cotxe fa uns quants píxels (≤ 1,3 m per píxel de pantalla); lanes.bin es baixa una mica abans.
const CAR_MPP = 1.3;
let carsWanted = (() => { try { return localStorage.getItem('cotxes') !== '0'; } catch { return true; } })();
let lastCars = 0;
const cssMpp = () => (2 * halfH * view.h) / VH();
let carsQuiet = false; // (proves A/B)
function carsVisible() {
  if (carsQuiet || !carsWanted || quiet || STYLES[current].cars === false) return false; // (a les captures automàtiques, mai)
  const m = cssMpp();
  if (m < CAR_MPP * 1.25) {
    if (!traffic) loadTraffic();
    traffic?.ensure();
  }
  return !!traffic && m < CAR_MPP;
}
const _res = new THREE.Vector2(), _tint = new THREE.Vector3(1, 1, 1);
// Al mòbil, si el dispositiu no arriba a fer els fotogrames dels cotxes a 60 per segon (en salta algun de tant en tant),
// es passa a 30 regulars: els cotxes es mouen igual de llisos (la simulació s'interpola) i la imatge no va a batzegades.
function drawWater(now) {
  rivers.draw(camera, post, mask, SIZE, now, shared.uBorder.value);
}
let carsEvery = 4, carsEma = 16.7, carsN = 0;
function carsFrame(now, frozen = false, afterFull = false) {
  const gap = now - lastCars;
  const dt = lastCars ? Math.max(0, Math.min(0.25, gap / 1000)) : 0;
  lastCars = now;
  if (isMobile && !afterFull && carsEvery < 30 && gap < 100) {
    carsEma = carsEma * 0.95 + gap * 0.05;
    if (++carsN > 90 && carsEma > 21) carsEvery = 30;
  }
  ev(afterFull ? 'cars' : 'carsIdle');
  traffic.update(frozen ? 0 : dt, view, halfH * view.h * camera.aspect, halfH * view.h);
  // la imatge acabada es posa a la pantalla amb un dibuix (no amb el blit de l'antiparpelleig, que alguns navegadors
  // esborren en dibuixar-hi a sobre); en moviment (sense antiparpelleig) ja s'hi ha dibuixat directament
  if (!afterFull || post.hasFinal) post.present();
  drawWater(now);
  const st = STYLES[current], mode = post.MODES[st.mode];
  renderer.getDrawingBufferSize(_res);
  // cada estil pot ajustar els cotxes: cars: false (cap), o { sat, tint, night }; de nit (fanals o «nit» al nom), llums
  const cs = st.cars || {};
  const night = cs.night ?? (st.lamps[0] > 0 || /nit|espai/.test(st.id) ? 1 : 0);
  _tint.set(1, 1, 1);
  if (cs.tint) { _c.set(cs.tint); _tint.set(_c.r, _c.g, _c.b); }
  traffic.draw(camera, {
    depth: mode.color ? post.colorTarget.depthTexture : null, res: _res, px: shared.uPx.value, shadow: shared.uShadow.value,
    night, shade: st.shadow, tint: _tint, sat: cs.sat ?? 1,
    // apareixen de mica en mica en acostar-s'hi (res d'aparició de cop al llindar)
    alpha: Math.min(1, Math.max(0, (CAR_MPP - cssMpp()) / (CAR_MPP * 0.3))),
    // les capçades dels arbres tapen els vehicles (si l'estil té arbres i n'hi ha l'alçada calculada)
    trees: shared.uTreeOn.value > 0.5 ? { tex: shared.uTreeH.value, rect: shared.uTHRect.value, uv: shared.uTHUV.value, scale: shared.uTreeScale.value } : null,
    // retall al terme municipal (la mateixa màscara que post.js)
    mask: active.originalMask||mask, size: SIZE,
  });
}
function setCars(on) {
  carsWanted = on;
  try { localStorage.setItem('cotxes', on ? '1' : '0'); } catch {}
  carsBtn?.classList.toggle('is', on);
  if (!on) traffic?.reset();
  dirty = true;
}
addEventListener('resize', applySize);
visualViewport?.addEventListener('resize', applySize);
// la finestra passa a una pantalla amb una altra densitat de píxels: no sempre hi ha «resize»
{
  const watchDpr = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { applySize(); watchDpr(); }, { once: true });
  watchDpr();
}
// Si la GPU perd el context (portàtil que dorm, controlador que es reinicia), es deixa recuperar i es torna a carregar:
// les textures calculades (ombres, densitat d'arbres, detall) no es poden refer una per una de manera fiable.
canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());

// ---------- Estils ----------
// Carrega la simulació fora del camí crític. Si es canvia de municipi
// durant la importació, crea la simulació amb les dades del mapa vigent.
let traffic, createTraffic, importingTraffic = false;
function loadTraffic() {
  if (active.regional || traffic || importingTraffic) return;
  if (createTraffic) {
    traffic = createTraffic({ renderer, fetchBin: active.binary, fgc: !meta.atlas, signal: active.signal });
    return;
  }
  importingTraffic = true;
  import('./traffic.js').then(module => {
    importingTraffic = false;
    createTraffic = module.createTraffic;
    loadTraffic();
    if (carsVisible()) touch();
    whenIdle(() => traffic?.precompile(camera));
  }).catch(error => {
    console.warn('Trànsit pendent', error);
    setTimeout(() => { importingTraffic = false; }, 10000);
  });
}
const carsBtn = document.getElementById('cars');
post.uniforms.tFx.value = fx;
post.uniforms.tMask.value = mask;
post.uniforms.uSea.value = active.sea ? 1 : 0;
post.uniforms.tHeight = heightTex;
const _c = new THREE.Color(), _rgb = {};
const srgb = (v, hex) => { _c.set(hex).getRGB(_rgb, THREE.SRGBColorSpace); v.set(_rgb.r, _rgb.g, _rgb.b); };
let current = 0;
function applyStyle(i) {
  const previousStyle = current;
  current = (i + STYLES.length) % STYLES.length;
  const st = STYLES[current];
  const U = shared;
  // Sense tInfo, guardem la llera al mateix color de la capa plana.
  // Una capçada hi suma la seva opacitat i un pont la tapa del tot.
  const alpha = !post.MODES[st.mode].info;
  groundUniforms.uWaterAlpha.value = alpha;
  flatMat.blending = alpha ? THREE.NoBlending : THREE.CustomBlending;
  treeColorMat.blending = alpha ? THREE.NormalBlending : THREE.CustomBlending;
  BG.set(BG_HEX); U.uBg.value = BG;
  setSun(st.sun[0], st.sun[1]);
  U.uSunCol.value.set(st.sun[2]).multiplyScalar(st.sun[3]);
  U.uAmb.value.set(st.amb[0]).multiplyScalar(st.amb[1]);
  U.uShadowStr.value = st.shadow;
  U.uCloud.value = st.clouds;
  CLS.forEach((k, j) => U.uCls.value[j].set(st.cls[k]));
  U.uUnder.value.set(st.under);
  U.uGrain.value = st.grain; U.uLush.value = st.lush; U.uHill.value = st.hill; U.uAO.value = st.ao;
  U.uContour.value = st.contour[0]; U.uContourStep.value = st.contour[1]; U.uContourCol.value.set(st.contour[2]);
  if (needsHeight(st)) ensureHeight();
  if (st.lamps[0] > 0 || /lampsAt|uLamp/.test(OWN_MODES[st.id]?.glsl || '')) loadLamps(active);
  U.uClassEdge.value = st.classEdge[0]; U.uClassEdgeCol.value.set(st.classEdge[1]);
  const t = st.tree;
  U.uTreeOn.value = t.on; U.uTreeA.value.set(t.a); U.uTreeB.value.set(t.b); U.uTreeC.value.set(t.c);
  U.uTreeFlat.value = t.flat; U.uTreeShadow.value = t.shadow; U.uTreeScale.value = t.scale;
  meta.roles.forEach((name, j) => { U.uRole.value[j].set(name === 'water' ? st.cls.water : st.roles[name] || '#808080'); U.uRoleEx.value[j].x = st.emit[name] || 0; });
  U.uLamps.value = st.lamps[0]; U.uLampCol.value.set(st.lamps[1]);
  st.roof.forEach((h, j) => U.uRoof.value[j].set(h));
  U.uRoofVar.value = st.roofVar; U.uWall.value.set(st.wall); U.uWallMix.value = st.wallMix;
  U.uBuildMode.value = st.buildMode; st.ramp.forEach((h, j) => U.uRamp.value[j].set(h)); U.uRampMax.value = st.rampMax;
  st.use.forEach((h, j) => U.uUse.value[j].set(h));
  U.uWindows.value = st.windows[0]; U.uWindowCol.value.set(st.windows[1]); U.uBuildFlat.value = st.buildFlat; U.uRoofReal.value = st.roofReal; U.uPoolCol.value.set(st.roles.pool); U.uRimCol.value.set(st.roles.poolrim);
  // passada final (colors en sRGB, tal qual)
  const P = post.uniforms, p = st.post;
  P.uExposure.value = p.exposure; P.uContrast.value = p.contrast; P.uSat.value = p.sat; srgb(P.uTint.value, p.tint);
  P.uGrain.value = p.grain; P.uVignette.value = p.vignette;
  srgb(P.uBgD.value, BG_HEX);
  st.sea.forEach((hex, j) => srgb(P.uSeaC.value[j], hex));
  for (let j = 0; j < 12; j++) srgb(P.uC.value[j], st.colors[j] || '#000000');
  for (let j = 0; j < 8; j++) P.uP.value[j] = st.params[j] ?? 0;
  P.uLight.value.set(toSun.x, -toSun.z).normalize();
  // interfície
  document.body.classList.toggle('ui-light', st.ui === 'light');
  document.documentElement.style.setProperty('--bg', BG_HEX);
  styleName.textContent = st.name;
  styleSub.textContent = st.sub;
  styleNum.textContent = num(current) + ' / ' + STYLES.length;
  for (const [j, b] of styleButtons.entries()) b.classList.toggle('active', j === current);
  for (const p of plates) p.el.classList.toggle('on', p.j === current);
  refreshMarks();
  history.replaceState({map:currentTownId()}, '', '#' + st.id);
  try { localStorage.setItem('estil', st.id); } catch {}
  shadowDirty = true;
  thLast.x = NaN; // les capçades depenen de l'estil (escala, pins)
  post.bakeRelief(needsRelief(st)); // horitzó del relleu per a aquest sol
  touch();
  if (!running || previousStyle !== current) prewarmStyles();
}
// Les passades finals dels dos estils veïns es compilen quan el navegador no té feina: en passar d'estil amb les
// fletxes ja no hi ha l'aturada de compilar el shader al primer fotograma.
const whenIdle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 300);
function prewarmStyles() {
  whenIdle(() => {
    for (const d of [1, -1]) {
      const st = STYLES[(current + d + STYLES.length) % STYLES.length];
      try { post.precompile(st.mode); } catch (e) { console.warn('estil amb error:', st.id, e); }
    }
  });
}

// selector d'estils, amb preferits i descartats (es desen al navegador)
const styleName = document.getElementById('style-name');
const styleSub = document.getElementById('style-sub');
const styleNum = document.getElementById('style-num');
const styleItems = document.getElementById('style-items');
const favBtn = document.getElementById('fav'), outBtn = document.getElementById('out');
// Preferits i descartats: el servidor en guarda la llista (la mateixa a qualsevol adreça i dispositiu); el
// localStorage només és la còpia per pintar-los a l'instant i per no perdre un canvi fet sense connexió.
let marks = {};
try { marks = JSON.parse(localStorage.getItem('valoracio') || '{}'); } catch {}
const MARKS_URL = import.meta.env.MODE === 'pages' ? null :
  import.meta.env.DEV ? 'https://sant-cugat-des-de-dalt.netlify.app/api/valoracio' : '/api/valoracio';
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let marksTimer = 0;
function pushMarks(keepalive = false) {
  clearTimeout(marksTimer); marksTimer = 0;
  return fetch(MARKS_URL, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(marks), keepalive })
    .then((r) => { if (r.ok) lsSet('valoracio-pend', '0'); }).catch(() => {});
}
function saveMarks() {
  lsSet('valoracio', JSON.stringify(marks));
  if (!MARKS_URL) return;
  lsSet('valoracio-pend', '1'); // es treu quan el servidor ho confirma
  clearTimeout(marksTimer);
  marksTimer = setTimeout(pushMarks, 400);
}
addEventListener('pagehide', () => { if (marksTimer) pushMarks(true); });
if (MARKS_URL) fetch(MARKS_URL, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())).then((srv) => {
  if (lsGet('valoracio-pend') === '1') { pushMarks(); return; } // hi ha un canvi local que no hi va arribar
  marks = srv && typeof srv === 'object' ? srv : {};
  lsSet('valoracio', JSON.stringify(marks));
  refreshMarks();
}).catch(() => {});
let filter = 'all';
const num = (j) => String(j + 1).padStart(2, '0');
const styleButtons = STYLES.map((st, j) => {
  const it = document.createElement('div');
  it.className = 'item';
  it.innerHTML = `<button class="pick" role="option"><span>${num(j)}</span><b>${st.name}</b></button><button class="fav" title="Preferit">&#9733;</button><button class="out" title="Descarta">&#10005;</button>`;
  it.querySelector('.pick').addEventListener('click', () => { applyStyle(j); document.body.classList.remove('list-open'); });
  it.querySelector('.fav').addEventListener('click', () => mark(j, 'fav'));
  it.querySelector('.out').addEventListener('click', () => mark(j, 'out'));
  // capçalera de categoria a la primera de cada grup (la llista és una graella: ocupa tota la fila)
  if (j === 0 || STYLES[j - 1].cat !== st.cat) {
    const h = document.createElement('h3');
    h.className = 'cat'; h.textContent = st.cat; h.dataset.cat = st.cat;
    styleItems.appendChild(h);
  }
  styleItems.appendChild(it);
  return it;
});
// Mateix ordre que el catàleg públic.
const PLATES = STYLES.map(style => style.id);
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
// una icona geomètrica per estil (blanca, 24 × 24): sol que surt amb halo; camps; sol de llevant a la cantonada;
// sol de ponent (el mateix, a l'altra banda); sol que es pon i el seu reflex
const ICONS = {
  campanya: '<circle cx="7" cy="7" r="4.6"/><circle cx="17" cy="7" r="4.6"/><circle cx="7" cy="17" r="4.6"/><circle cx="17" cy="17" r="4.6"/>',
  'daurada-mati': '<path d="M2 22V5a17 17 0 0 1 17 17z"/><circle cx="19.5" cy="4.5" r="2.5"/>',
  daurada: '<path d="M22 22H5A17 17 0 0 1 22 5z"/><circle cx="4.5" cy="4.5" r="2.5"/>',
  'posta-de-foc': '<path d="M3 11a9 9 0 0 1 18 0z"/><path d="M3 13.2a9 9 0 0 0 18 0z"/>',
};
const dock = document.querySelector('.dock-actions');
const plates = PLATES.map((id) => STYLES.findIndex((st) => st.id === id)).filter((j) => j >= 0).map((j, k) => {
  const st = STYLES[j], el = document.createElement('button');
  el.className = 'plate';
  el.setAttribute('aria-keyshortcuts', String(k + 1));
  el.setAttribute('aria-label', `Làmina ${ROMAN[k]}: ${st.name}`);
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[st.id] || ''}</svg>`;
  el.addEventListener('click', () => applyStyle(j));
  dock.appendChild(el);
  return { el, j };
});
function refreshMarks() {
  STYLES.forEach((st, j) => {
    const m = marks[st.id], it = styleButtons[j];
    it.querySelector('.fav').classList.toggle('is', m === 'fav');
    it.querySelector('.out').innerHTML = m === 'out' ? '&#8634;' : '&#10005;';
    it.querySelector('.out').title = m === 'out' ? 'Recupera' : 'Descarta';
    it.hidden = filter === 'all' ? m === 'out' : m !== filter;
  });
  // les capçaleres d'un grup sense cap estil visible s'amaguen
  for (const h of styleItems.querySelectorAll('h3.cat')) h.hidden = !styleButtons.some((it, j) => STYLES[j].cat === h.dataset.cat && !it.hidden);
  const m = marks[STYLES[current]?.id];
  favBtn.classList.toggle('is', m === 'fav');
  favBtn.innerHTML = m === 'fav' ? '&#9733;' : '&#9734;';
  outBtn.innerHTML = m === 'out' ? '&#8634;' : '&#10005;';
  outBtn.title = m === 'out' ? 'Recupera' : 'Descarta';
}
function mark(j, kind) {
  const id = STYLES[j].id;
  marks[id] = marks[id] === kind ? undefined : kind;
  if (!marks[id]) delete marks[id];
  saveMarks();
  // en descartar l'estil actual, es passa al següent que no estigui descartat
  if (kind === 'out' && marks[id] === 'out' && j === current) step(1);
  refreshMarks();
}
// fletxes: salten els descartats (i, amb el filtre de preferits, només van pels preferits)
function step(d) {
  for (let k = 1; k <= STYLES.length; k++) {
    const j = (current + d * k + STYLES.length * k) % STYLES.length, m = marks[STYLES[j].id];
    if (m === 'out' && filter !== 'out') continue;
    if (filter !== 'all' && m !== filter) continue;
    return applyStyle(j);
  }
}
document.querySelectorAll('.list-bar [data-f]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.f;
  document.querySelectorAll('.list-bar [data-f]').forEach((x) => x.classList.toggle('on', x === b));
  refreshMarks();
}));
document.getElementById('copy').addEventListener('click', async (e) => {
  const list = (k) => STYLES.map((st, j) => (marks[st.id] === k ? `${num(j)} ${st.name}` : null)).filter(Boolean).join(', ') || '—';
  const txt = `Preferits: ${list('fav')}\nDescartats: ${list('out')}`;
  try { await navigator.clipboard.writeText(txt); e.target.textContent = 'Copiat ✓'; } catch { prompt('Copia la tria:', txt); }
  setTimeout(() => (e.target.textContent = 'Copia la tria'), 1600);
});
favBtn.addEventListener('click', () => mark(current, 'fav'));
outBtn.addEventListener('click', () => mark(current, 'out'));
document.getElementById('prev').addEventListener('click', () => step(-1));
document.getElementById('next').addEventListener('click', () => step(1));
document.getElementById('style-toggle').addEventListener('click', () => document.body.classList.toggle('list-open'));
// ---------- Comparativa (tecla punt): el que es veu, en quadrat, al costat de la foto aèria real del mateix lloc ----------
// Ortofoto de l'ICGC (25 cm, vol vigent) demanada per WMS amb exactament el mateix rectangle UTM: es pot comparar píxel a
// píxel. (Les imatges de satèl·lit de Google necessiten una clau d'API amb facturació.)
const cmp = { el: null, open: false };
function captureSquare() {
  touch(); frame(); // dibuixa ara mateix: el llenç només es pot llegir en la mateixa tasca que el dibuix
  const W = canvas.width, H = canvas.height, side = Math.min(W, H);
  const c = document.createElement('canvas');
  c.width = c.height = side;
  c.getContext('2d').drawImage(canvas, (W - side) / 2, (H - side) / 2, side, side, 0, 0, side, side);
  const meters = (side * 2 * halfH * view.h) / H; // costat del quadrat, a terra
  return { url: c.toDataURL('image/jpeg', 0.92), side, meters };
}
function orthoUrl(meters, px) {
  const B = meta.bbox, E = B.minE + view.x, N = B.maxN - view.z, r = meters / 2;
  const q = new URLSearchParams({ REQUEST: 'GetMap', SERVICE: 'WMS', VERSION: '1.3.0', LAYERS: 'ortofoto_color_vigent', STYLES: '', CRS: 'EPSG:25831',
    BBOX: [E - r, N - r, E + r, N + r].map((v) => v.toFixed(2)).join(','), WIDTH: px, HEIGHT: px, FORMAT: 'image/jpeg' });
  return 'https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?' + q;
}
function closeCompare() { cmp.open = false; cmp.el?.remove(); cmp.el = null; }
function openCompare() {
  if (meta.atlas && meta.atlas.crs !== 'EPSG:25831') return;
  if (cmp.open) return closeCompare();
  cmp.open = true;
  const shot = captureSquare(), st = STYLES[current];
  const px = Math.min(2048, Math.max(800, shot.side));
  const el = cmp.el = document.createElement('div');
  el.id = 'compare';
  const km = shot.meters >= 1000 ? (shot.meters / 1000).toFixed(shot.meters >= 10000 ? 0 : 1).replace('.', ',') + ' km' : Math.round(shot.meters) + ' m';
  el.innerHTML = `<div class="cmp-row">
      <figure><img class="a" alt="El mapa"><figcaption><b></b><span>${num(current)} · ${st.name}</span></figcaption></figure>
      <figure><div class="ph"><img class="b" alt="Ortofoto"><i>Carregant la foto aèria…</i></div><figcaption><b>Foto aèria</b><span>Ortofoto de l'ICGC</span></figcaption></figure>
    </div>
    <div class="cmp-bar"><span>Mateix quadrat de ${km} de costat</span><button class="save">Desa la imatge</button><button class="close" aria-label="Tanca">Tanca · Esc</button></div>`;
  el.querySelector('figcaption b').textContent = document.title;
  el.querySelector('.a').src = shot.url;
  const img = el.querySelector('.b');
  img.crossOrigin = 'anonymous';
  img.onload = () => el.querySelector('.ph i')?.remove();
  img.onerror = () => { const i = el.querySelector('.ph i'); if (i) i.textContent = 'No s\'ha pogut carregar la foto aèria'; };
  img.src = orthoUrl(shot.meters, px);
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('.close')) closeCompare(); });
  el.querySelector('.save').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!img.complete || !img.naturalWidth) return;
    const a = el.querySelector('.a'), S = Math.min(a.naturalWidth, 1600), G = Math.round(S * 0.03), F = Math.round(S * 0.035);
    const c = document.createElement('canvas'); c.width = S * 2 + G * 3; c.height = S + G * 2 + F * 2;
    const g = c.getContext('2d');
    g.fillStyle = '#111316'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(a, G, G, S, S); g.drawImage(img, S + G * 2, G, S, S);
    g.fillStyle = '#f3efe6'; g.font = `500 ${F}px Inter, system-ui, sans-serif`;
    g.fillText(`${document.title} · ${st.name}`, G, S + G + F * 1.3);
    g.fillText('Foto aèria · Ortofoto © ICGC', S + G * 2, S + G + F * 1.3);
    c.toBlob((b) => { const u = URL.createObjectURL(b), l = document.createElement('a'); l.href = u; l.download = `${active.id ?? 'sant-cugat'}-${st.id}-vs-foto.png`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); }, 'image/png');
  });
  document.body.appendChild(el);
}
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
  if (/^[1-4]$/.test(e.key) && (e.target.id === 'municipality' ||
      !(e.target.isContentEditable || e.target.closest?.('input,textarea,select,[role=textbox]')))) {
    e.preventDefault();
    const plate = plates[Number(e.key) - 1];
    if (!cmp.open && !e.repeat && plate && plate.j !== current) applyStyle(plate.j);
    return;
  }
  if (e.target.isContentEditable || e.target.closest?.('input,textarea,select,[role=textbox],#map-search')) return;
  if (e.key === '.' || e.code === 'NumpadDecimal') {
    e.preventDefault();
    if (!e.repeat) openCompare();
  } else if (cmp.open && e.key === 'Escape') closeCompare();
});
// avís breu a la part de dalt
let toastEl = null, toastT = 0;
function toast(msg) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.id = 'toast'; document.body.appendChild(toastEl); }
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), 2200);
}
applyStyle(styleIndex(location.hash));
addEventListener('hashchange', () => {
  const j = STYLES.findIndex((st) => st.id === location.hash.slice(1));
  if (j >= 0 && j !== current) applyStyle(j);
});

// els edificis de la vista abans de treure la pantalla de càrrega (i els programes compilats amb ells)
for (const { tile, geometry } of first.meshes) attach(tile, geometry);
// La portada és interior. La base territorial no ha de competir amb la
// primera vista de Sant Cugat. Els enllaços directes la demanen abans.
if (hasLand && region.initial) earlyLand = loadLand().catch(() => null);
let baseMap=active.id==='cat'?{source:active,next:first}:null;
let land = earlyLand && !region.initial ? await Promise.race([
  earlyLand, new Promise(resolve=>setTimeout(resolve,800,null)),
]) : null;
const recent = regionCache((isMobile || navigator.deviceMemory <= 4 ? 16 : 56) * 1024 * 1024);
let retryAt=0,following,approachingTown;
let groundBox, groundRequest, nextGroundCheck = 0;
function groundArea(e,n,margin) {
  return {minE:e-margin, maxE:e+margin, minN:n-margin, maxN:n+margin};
}
function refreshGround(now) {
  if (active.regional || (!land && !baseMap) || document.hidden) return;
  const {e,n,h} = world();
  const radius = halfH * h * Math.max(1,camera.aspect);
  if (groundBox && Math.min(e-groundBox.minE,groundBox.maxE-e,n-groundBox.minN,groundBox.maxN-n) < radius+300) {
    bindAtlas();
  }
  if (groundRequest || now < nextGroundCheck || navigator.connection?.saveData) return;
  nextGroundCheck = now + 250;
  if (!groundBox && recent.covering(groundArea(e,n,radius+300))) bindAtlas();
  if (recent.covering(groundArea(e,n,radius+6800))) return;
  const id = region.fineWindow(e,n,2*radius+2400);
  if (!id || recent.has(id)) return;
  // El paquet de 36 m cobreix uns 46 km. Es conserva en travessar
  // municipis i entra al mateix pressupost que les altres finestres.
  const controller = new AbortController();
  groundRequest = controller;
  openRegion(id,controller).then(async source=>{
    const next = await prepare(source,new URL(location.href));
    if (source.signal.aborted || active.id === id || !recent.keep(source,next.cover,next.mask,next.fx)) {
      controller.abort();
      next.cover.dispose(); next.mask.dispose();
      nextGroundCheck = performance.now() + 5000;
      return;
    }
    bindAtlas();
  }).catch(()=>{
    controller.abort();
    nextGroundCheck = performance.now() + 5000;
  }).finally(()=>{ groundRequest = null; });
}
function clearRecent() {
  groundRequest?.abort();
  recent.clear();
  bindAtlas();
}
addEventListener('pagehide', clearRecent);
function bindAtlas(){
  groundBox = null;
  const rect=shared.uAtlasRect.value;
  rect.set(0,0,0);
  if((!baseMap && !land)||active.id==='cat') {
    shared.uAtlasMask.value = shared.uAtlasCover.value = shared.uAtlasFx.value = null;
    return;
  }
  const {e,n,h}=world();
  const fine = !active.regional && recent.covering(groundArea(e,n,halfH*h*Math.max(1,camera.aspect)+300));
  if (fine) groundBox = fine.source.meta.bbox;
  const {next, source} = fine || baseMap || land;
  const box = source.meta.bbox;
  shared.uAtlasMask.value=next.mask;
  shared.uAtlasCover.value=next.cover;
  shared.uAtlasFx.value=next.fx;
  rect.set(meta.bbox.minE-box.minE,box.maxN-meta.bbox.maxN,1/source.meta.size);
  touch();
}
function releaseLand(item) {
  item.source.controller.abort();
  item.next.mask.dispose();
  item.next.cover.dispose();
}
if (earlyLand && !land) earlyLand.then(item => {
  if (!item) return ensureAtlas();
  if (baseMap) return releaseLand(item);
  land = item;
  bindAtlas();
});
bindAtlas();
let atlasLoading = false, atlasRetry = 0;
function ensureAtlas() {
  if (baseMap || atlasLoading || performance.now() < atlasRetry) return;
  atlasLoading = true;
  openRegion('cat').then(async source=>{
    const next=await prepare(source,new URL(location.href));
    if(baseMap){source.controller.abort();next.cover.dispose();next.mask.dispose();return;}
    baseMap={source,next};bindAtlas();
    if (land) { releaseLand(land); land = null; }
  }).catch(error => {
    atlasRetry = performance.now() + 5000;
    console.warn('Vista regional pendent', error);
  }).finally(() => { atlasLoading = false; });
}
if (!region.initial || !earlyLand) ensureAtlas();
first = null;
renderer.setRenderTarget(post.colorTarget);
groundPreInfo.visible = true; // (que també es compili)
const initialMode = post.MODES[STYLES[current].mode];
const separateInfo = initialMode.info && !(OPT.mrt && initialMode.color && post.mrt);
const programs = [];
if (initialMode.color) programs.push(renderer.compileAsync(scene, camera));
if (separateInfo) programs.push(renderer.compileAsync(infoScene, camera));
await Promise.all(programs);
performance.mark('map-shaders');
groundPreInfo.visible = false;
renderer.setRenderTarget(null);
bump(1);
carsBtn?.classList.toggle('is', carsWanted);
carsBtn?.addEventListener('click', () => setCars(!carsWanted));
loopOn = true;
region.connected = true;
input.notify=markInput;
input.cancelNavigation = () => {
  pending?.abort();
  pending = null;
  following = null;
  approachingTown?.controller.abort();
  approachingTown = null;
  cancelRegionPreview();
  anticipateMap(null);
  retryAt = 0;
  toastEl?.classList.remove('on');
};
input.reset = push => {
  const root = new URL('/' + location.hash, location.href);
  if (active.id === HOME.id || active.id === null) {
    centerTown = null;
    home();
    if (push && (location.pathname !== '/' || location.search)) history.pushState({map:active.id}, '', root);
    return;
  }
  const url = new URL(root);
  url.search = new URLSearchParams({map:HOME.id, x:8188, z:6088, h:HOME.h});
  navigate(url, push, root);
};
renderer.setAnimationLoop(frame);
// El primer fotograma ja té ombres. L'antiparpelleig convergeix durant l'esvaïment.
await new Promise(requestAnimationFrame);
// La primera vista pot tocar municipis que encara s'estan baixant: es veien uns quadrats grossos i, al cap d'un segon, el
// detall. Si hi ha captura al davant, s'hi queda fins que hi són tots, fins al primer gest o com a molt 2,5 s.
const poster = document.querySelector('#loader.country .lt-bg img, #loader.show-map .lt-bg img');
if (poster) document.body.classList.add('settling');
document.body.classList.add('ready');
performance.mark('map-ready', {detail: world()});
running = true;
window.dispatchEvent(new Event('atlas-ready'));
addEventListener('popstate', e => {
  const url = new URL(location.href);
  if (url.pathname === '/' && !url.search) {input.cancelNavigation();input.reset(false);return;}
  if (e.state?.map) url.searchParams.set('map', e.state.map);
  if (!url.searchParams.has('map') && !url.searchParams.has('x') && !url.searchParams.has('original')) home();
  else navigate(url, false);
});
document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG_HEX);
// es treu del DOM un cop esvaït: a Safari d'iOS 26 un fixed invisible encara tenyia les barres del seu color de fons
{
  const since = performance.now(), gestures = ['pointerdown', 'wheel', 'keydown'];
  let touched = false;
  const onGesture = () => { touched = true; }; // també als botons: un canvi d'estil s'ha de veure de seguida
  for (const g of gestures) addEventListener(g, onGesture, { capture: true, passive: true });
  const reveal = () => {
    const now = performance.now();
    if (poster && !touched && !(window.__ready && now >= fadeUntil) && now - since < 2500) return requestAnimationFrame(reveal);
    for (const g of gestures) removeEventListener(g, onGesture, { capture: true });
    document.body.classList.remove('settling');
    performance.mark('map-revealed');
    setTimeout(() => document.getElementById('loader')?.remove(), 310);
  };
  requestAnimationFrame(reveal);
}
// (el programa dels vehicles, compilat ara que la pantalla de càrrega ja no hi és i no hi ha res a fer)
if (!separateInfo) whenIdle(() => renderer.compile(infoScene, camera));
whenIdle(() => post.warm());
if (carsWanted && !quiet) whenIdle(loadTraffic);

// El mapa anterior continua visible mentre es prepara la primera vista del següent.
// Si es fan dues cerques seguides, només la darrera pot canviar l'escena i l'URL.
// En l'últim pas de zoom, anticipem només el municipi del centre. Les mateixes
// promeses passen a prepare; no creem geometries ni textures GPU especulatives.
function anticipateTown() {
  const h = zoomAnim.on ? zoomAnim.h1 : goal.h;
  const town = active.regional && h < 17000 && !navigator.connection?.saveData &&
    !document.hidden && region.town();
  if (approachingTown?.id === town?.[0]) return;
  approachingTown?.controller.abort();
  approachingTown = null;
  if (!town) return;
  const id = town[0], controller = new AbortController();
  const ready = openMap(id, controller).then(source => {
    const { atlas, flatTiles = [], chunks = [] } = source.meta;
    source.prefetchTexture('mask.webp');
    source.prefetchTexture(atlas.surface ? 'surface.webp' : 'cover.webp');
    source.prefetchTexture(atlas.crowns ? 'crowns.webp' : 'fx_r.webp');
    const aspect = VW() / VH();
    const params = region.target(town).searchParams;
    params.set('h', Math.min(8400, goal.h));
    const cameraView = initialCamera(source.meta, params, aspect);
    if (focusCovers(source, cameraView, aspect)) source.prefetchTexture('focus.webp');
    const visible = tileWindow(cameraView, aspect, STYLES[current].sun);
    const tiles = visible([...flatTiles.filter(tile => !tile.d), ...chunks]);
    for (const tile of tiles.slice(0, 3)) if (tile.pack) source.prefetchGroup(tile.pack[0]);
    return source;
  });
  ready.catch(() => {
    if (approachingTown?.controller === controller) {
      controller.abort();
      approachingTown = null;
    }
  });
  approachingTown = { id, controller, ready };
}
function followView(busy,now){
  if (busy || pending || groundBox) refreshGround(now);
  if (!baseMap && !atlasLoading && ((!land && !earlyLand) || active.regional || navigator.connection?.saveData && busy)) ensureAtlas();
  if (!busy && !pending && !following && !retryAt && active.regional &&
      view.h >= 90000 && !dirty && view.h === prev.h && view.x === prev.x && view.z === prev.z) return;
  const id=targetId(active.id, following);
  if (following && following !== id) {
    pending?.abort();
    pending = following = null;
  }
  if (!active.regional && !isRegion(id) && active.id && !pending) {
    const changed = id !== currentTownId();
    if (changed && id === active.id) {
      centerTown = null;
      history.replaceState({map:id},'',mapUrl(id,location.href));
      window.dispatchEvent(new Event('atlas-switch'));
    }
    if (id !== active.id) {
      const town = region.town();
      const padding = shared.uBorder.value || borderPixels(meta)*SIZE/meta.px;
      // Canviar el nom del municipi no ha de destruir edificis, ombres,
      // peticions ni capes que encara són a la pantalla.
      if (fitsWindow(view,camera.aspect,SIZE,padding) && !active.linkFailures?.has(id)) {
        if (changed) {
          centerTown = town;
          history.replaceState({map:id},'',mapUrl(id,location.href));
          window.dispatchEvent(new Event('atlas-switch'));
          active.checkAfter = 0;
        }
        return;
      }
    }
  }
  if (!pending && busy) {
    const outward = (zoomAnim.on ? zoomAnim.h1 : goal.h) > prev.h;
    if (outward) cancelRegionPreview();
    else if (id === active.id && active.regional && (zoomAnim.on || goal.h !== prev.h || pointers.size))
      anticipateRegion(active.id, recent);
    if (!outward) anticipateTown();
    else if (approachingTown) {
      approachingTown.controller.abort();
      approachingTown = null;
    }
  }
  // Suppress intermediate requests when several taps cross more than one LOD.
  if (zoomAnim.on && zoomAnim.h1 < goal.h && isRegion(id) && id !== active.id) {
    const endWidth = 2 * halfH * zoomAnim.h1 * Math.max(1, camera.aspect);
    if ((isMedium(id) && endWidth < 35000) || (zoomAnim.h1 < 8500 && region.town())) return;
  }
  if (retryAt && now >= retryAt) retryAt = 0;
  if(id===active.id||pending||retryAt)return false;
  const wide=isRegion(id);
  const cached = wide && (id === 'cat' ? baseMap : recent.take(id));
  // Go straight back to the resident window instead of displaying the
  // country overview for one frame and decoding the same pack again.
  if (cached) {
    cancelRegionPreview();
    const {e,n,h}=world();
    const {source,next}=cached;
    next.start={x:e-source.meta.bbox.minE,z:source.meta.bbox.maxN-n,h};
    history.replaceState({map:id},'','/'+location.hash);
    activate(source,next,current,true);
    window.__ready = true;
    window.dispatchEvent(new Event('atlas-switch'));
    return false;
  }
  // A mar obert la base ja és al fons del municipi. No desmuntis
  // l'escena per una escala intermèdia mentre arriba la finestra regional.
  // Les capes regionals cobreixen tot el tram. Només cal estabilitzar el centre
  // quan la finestra inicial depèn del carrer o del municipi concret.
  if (!wide && (zoomAnim.on || now - lastInput < 55)) return false;
  const url=wide?mapUrl(id,location.href):region.target(region.town());
  following=id;
  const change = navigate(url,false,url,true);
  const started = pending;
  change.finally(()=>{if(following===id && (!pending || pending===started))following=null;});
  return false;
}
async function navigate(url, push, permanent = url, follow=false) {
  if(!follow)following=null;
  if (!follow || !isRegion(url.searchParams.get('map'))) cancelRegionPreview();
  pending?.abort();
  const id = url.searchParams.get('map');
  const warm = follow && approachingTown?.id === id ? approachingTown : null;
  if (!warm) approachingTown?.controller.abort();
  approachingTown = null;
  const controller = warm?.controller ?? new AbortController();
  pending = controller;
  if (id === active.id && !push) {
    centerTown = null;
    const target = initialCamera(meta, url.searchParams, camera.aspect);
    Object.assign(goal, target);
    applyStyle(styleIndex(url.hash));
    pending = null;
    toastEl?.classList.remove('on');
    return;
  }
  window.__ready = false;
  if (!follow) toast('Carregant el mapa…');
  clearTimeout(toastT);
  let source, next;
  try {
    const hit = anticipated?.href === url.href && anticipated.aspect === innerWidth / innerHeight;
    if (!hit) anticipateMap(null);
    const request = isRegion(id)||warm?null:anticipated?.request ?? window.__firstPack?.(id, url.searchParams, url.hash);
    anticipated = null;
    source = warm ? await warm.ready : isRegion(id) ? await openRegion(id,controller) : await openMap(id, controller, request, follow);
    if (controller.signal.aborted) return;
    if(follow&&targetId(active.id, following)!==id){controller.abort();if(pending===controller)pending=null;return;}
    next = await prepare(source, url, follow);
  } catch (error) {
    if (controller.signal.aborted) return;
    controller.abort();
    pending = null;
    if(follow)retryAt=performance.now()+4000;
    console.warn('Canvi de mapa', error);
    if (!push && !follow) history.replaceState(null, '', mapUrl(active.id, location.href));
    toast("No s'ha pogut carregar el mapa. Torna-ho a provar.");
    return;
  }
  if (controller.signal.aborted) return;
  pending = null;
  if (push) {
    permanent.hash = location.hash;
    history.pushState({map:id}, '', permanent);
  }
  if (follow) {
    if (targetId(active.id, following)!==id) {
      controller.abort();
      source.originalMask?.dispose(); next.mask.dispose(); next.cover.dispose();
      return;
    }
    const {e,n,h}=world();
    next.start={x:e-source.meta.bbox.minE,z:source.meta.bbox.maxN-n,h};
    history.replaceState({map:id},'',isRegion(id)?'/'+location.hash:mapUrl(id,location.href));
  }
  if(id==='cat'){if(baseMap&&baseMap.source!==source){baseMap.source.controller.abort();baseMap.next.mask.dispose();baseMap.next.cover.dispose();}baseMap={source,next};}
  activate(source, next, follow?current:styleIndex(url.hash),follow);
  window.dispatchEvent(new Event('atlas-switch'));
  toastEl?.classList.remove('on');
}

function activate(source, next, style, follow=false) {
  const from = active.meta.bbox, to = source.meta.bbox;
  if (follow) post.shiftHistory(from.minE - to.minE, to.maxN - from.maxN);
  else post.dissolve();
  const keep=active.id==='cat' || (active.regional && recent.keep(active, cover, mask, fx));
  if(!keep)active.controller.abort();
  closeCompare();
  freeCaches();
  uploadQ.length = queuedBytes = 0;
  buildings.length = 0;
  detailMeshes.length = 0;
  newCasters.length = 0;
  lastShadow.SU = lastShadow.SV = 0;
  sWin.ok = false;
  active.originalMask?.dispose();
  shared.uBorder.value=next.pad || 0;
  for (const texture of [...(keep?[]:[cover,mask]), shared.uPal.value, shared.uLampTex.value, shared.uLampList.value, heightTex.value]) {
    if (texture === emptyTex) continue;
    texture.image?.close?.();
    texture.dispose();
  }
  if (!fx.isRenderTargetTexture) { fx.image?.close?.(); fx.dispose(); }
  active = source;
  centerTown = null;
  meta = active.meta;
  SIZE = meta.size;
  casters = shadowBounds();
  const ground = makePlane();
  const retired = new Set();
  for (const layer of [scene, shadowScene, infoScene, ...roofLayer]) {
    for (const mesh of [...layer.children]) {
      if (mesh.geometry === plane) mesh.geometry = ground;
      else if (mesh.isMesh) {
        retired.add(mesh.geometry);
        layer.remove(mesh);
      }
    }
  }
  plane.dispose();
  plane = ground;
  for (const geometry of retired) geometry.dispose();
  ({ cover, fx, mask } = next);
  groundUniforms.uCover.value = cover;
  groundUniforms.uFx.value = post.uniforms.tFx.value = fx;
  groundUniforms.uMask.value = post.uniforms.tMask.value = mask;
  post.uniforms.uSea.value = active.sea ? 1 : 0;
  shared.uPal.value = paletteTexture();
  shared.uSize.value = SIZE;
  bindAtlas();
  shared.uYR.value = meta.yRange;
  shared.uCoverPx.value = meta.px;
  shared.uCrowns.value = !!meta.atlas?.crowns;
  shared.uRoofAz.value = meta.roofAz ? 1 : 0;
  shared.uGardenRole.value = meta.roles.indexOf('garden');
  shared.uRailFx.value.set(...['sleeper', 'railsteel', 'railtrack', 'rail'].map(n => meta.roles.indexOf(n)));
  shared.uRoleEx.value.forEach((role, i) => { role.y = FADE[meta.roles[i]] || 0; });
  shared.uLampTex.value = shared.uLampList.value = emptyTex;
  shared.uLampPx.value = shared.uLampListOn.value = 0;
  heightLoading = false;
  heightTex.value = emptyTex;
  shared.uHeightPx.value = 1;
  traffic = null;
  if (createTraffic) loadTraffic();
  if(!follow){pointers.clear();zoomAnim.on = false;}
  rebase(meta.bbox);
  Object.assign(view, next.start);
  Object.assign(goal, view);
  Object.assign(ahead, { x: 0, z: 0, px: NaN, pz: NaN, t: 0 });
  roofOn = !!next.withRoofs && view.h < roofH() * 1.08;
  for (const group of roofLayer) group.visible = roofOn;
  detailShown = view.h < detailHeight() * (next.withDetail ? 1.08 : 1);
  loopOn = false;
  for (const { tile, geometry } of next.meshes) attach(tile, geometry);
  loopOn = true;
  showCredits();
  applyStyle(style);
  performance.mark('map-switch', { detail: { decodeMs: active.decodeMs, inflateMs: active.inflateMs, geometryBytes: active.bytes } });
}

// mesura: temps mitjà per fotograma complet (escena + informació + passada final)
// (full: també l'escena i la informació; sense, només la passada final, perquè l'escena no ha canviat)
// (full = 'drag' / 'zoom': com un fotograma en moviment, arrossegant uns píxels o fent un pas de zoom)
let benchK = 0;
function bench(n = 30, full = false) {
  const gl = renderer.getContext(), px = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const go = () => {
    benchK++;
    if (full === 'drag') { markInput(); goal.x += (benchK % 40 < 20 ? 4 : -4) * (2 * halfH * goal.h) / VH(); }
    else if (full === 'zoom') { markInput(); goal.h *= benchK % 40 < 20 ? 1.012 : 1 / 1.012; }
    else if (full) lastSceneKey = '';
    dirty = true; frame(performance.now()); sync();
  };
  go();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) go();
  return (performance.now() - t0) / n;
}
if (import.meta.env.DEV || import.meta.env.VITE_DEBUG) window.__app = { rivers, drawWater, navigate, get active() { return active; }, bench, cur: () => current, touch, setCarsQuiet(q) { carsQuiet = q; }, THREE, renderer, view, goal, camera, scene, shared, buildings, frame, applyStyle, post, STYLES, treeHScene, infoScene, pan, zc, OPT, infoOrder, shadowPaint, sWin, shadowScene, lightCam, SM, setTime(ms) { simT = ms; lastSceneKey = ""; }, get panGen() { return panGen; }, get traffic() { return traffic; } };
