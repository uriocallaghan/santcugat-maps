import * as THREE from 'three';

// La història del mapa aporta les ombres i el color de la làmina. La
// profunditat de la capa plana retalla ponts i edificis sense cap màscara nova.
const vertexShader = `
attribute vec3 flow;
varying vec4 v;
varying float remaining, bend;
varying vec2 world;
void main(){
  int hi=int(flow.x);
  world=(position.xy+vec2(float(hi&31),float((hi>>5)&31))*65536.)/32.-128.+modelMatrix[3].xz;
  float distanceM=(position.z+float(hi>>10)*65536.)/32.;
  int code=int(flow.y);
  float side=(gl_VertexID&1)==0 ? 1. : -1.;
  v=vec4(distanceM,side,float(code&1023)*.1,float(code>>10));
  remaining=floor(flow.z/256.)*.125;
  bend=mod(flow.z,256.)/255.;
  gl_Position=projectionMatrix*viewMatrix*vec4(world.x,0.,world.y,1.);
}`;
const waterGLSL = `
uniform sampler2D base, surface, mask, tShore;
uniform vec4 uShore;
uniform bool hasInfo;
uniform float cssPx;
uniform float time, size, px, border;
uniform int style;
float hash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise2(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
// El fons i les zones de ràpids resten fixos al terreny. Només les
// ondulacions i l'escuma avancen en coordenades longitudinals del curs.
vec3 riverSurface(vec3 c, float w, ivec2 uv, vec2 world, vec4 v, float bend) {
  float crossM = v.z<0. ? world.x : .5*w*v.y;
  float t = time;
  vec3 deep = vec3(.125,.232,.207), gravel = vec3(.53,.465,.354);
  vec3 sky = vec3(.65,.705,.73);
  // Velocitat, visibilitat del llit, reflex del cel i turbulència.
  vec4 state = vec4(1.05,.74,.20,.31);
  if(style==8) {
    deep=vec3(.09,.18,.18); sky=vec3(.55,.65,.76);
    state=vec4(.45,.16,.24,.08);
  } else if(style==9) {
    deep=vec3(.14,.26,.255); gravel=vec3(.53,.51,.435);
    state=vec4(1.85,.56,.27,.96);
  } else if(style==10) {
    deep=vec3(.19,.235,.22); sky=vec3(.88,.77,.63);
    state=vec4(.72,.33,.31,.22);
  } else if(style==11) {
    deep=vec3(.29,.259,.195); gravel=vec3(.51,.43,.315);
    state=vec4(1.52,.27,.19,.53);
  } else if(style==12) {
    deep=vec3(.135,.215,.255); sky=vec3(.78,.82,.86);
    state=vec4(1.21,.19,.41,.38);
  }

  float detail=1.-smoothstep(.20,.68,px);
  float bar=noise2(world*.068);
  // En allunyar-nos, filtrem el gra fi i mantenim relleu a escales
  // més grans, amb eixos creuats perquè no aflori la graella del soroll.
  float farMix=smoothstep(.85,3.5,px);
  float stones=farMix<1. ? noise2(world*.39+bar*2.) : .5;
  if(farMix>0.){
    vec2 p=mat2(.8,-.6,.6,.8)*world;
    float shoal=noise2(p*.032);
    float bed=noise2(mat2(.6,-.8,.8,.6)*p*.087+shoal*2.);
    bar=mix(bar,.54*shoal+.46*bar,farMix);
    stones=mix(stones,bed,farMix);
  }
  // En una llera ampla, el límit de la malla de corrent no és una riba.
  // El llit manté el mateix relleu als dos costats de la unió.
  float shallows=smoothstep(.25,.91,.64*bar+.36*stones);
  float riffles=smoothstep(.42,.82,.45*bar+.55*stones);
  // 13 combina el llit del 07 amb la turbulència del 09. La curvatura
  // prové de la línia real. Els baixos són una aproximació visual.
  float rapid=smoothstep(.15,.55,bend)*smoothstep(.42,.77,shallows)
    * smoothstep(.34,.74,stones)*(1.-smoothstep(.38,.84,abs(v.y)));
  if(style==13) state.w=mix(.25,.96,rapid);
  float d=v.x-state.x*t;
  vec2 q=vec2(crossM,d);
  float drift=noise2(q*vec2(.21,.105)+vec2(.055*t,0.))-.5;
  float eddy=noise2(q*vec2(.48,.31)+drift*1.7+vec2(0.,-.16*t))-.5;
  // Quan les ones ja són subpíxel en conservem la mitjana.
  float motion=1.-smoothstep(.75,2.6,px);
  drift*=motion;
  eddy*=motion;
  // Escales diferents i creuades per trencar les crestes quan canvia el cabal.
  vec2 p=q+vec2(1.8*drift+.56*eddy,1.1*eddy+.17*drift);
  float wave=detail==0. && style==13 ? .5+eddy : noise2(p*vec2(1.12,2.38)+vec2(.14*t,.25*t));
  float small=detail==0. ? wave : noise2(mat2(2.6,-1.8,1.5,4.1)*p+vec2(-.21*t,.38*t));
  float slope=mix(wave,.55*wave+.45*small,detail)-.5;
  if(style==13) slope=mix(eddy,slope,smoothstep(.0,.8,detail));
  float energy=state.w*(.32+.94*riffles);
  float exposure=smoothstep(.13,.395,dot(c,vec3(.24,.62,.14)));
  float sheen=clamp(state.z+(style==13 ? .21 : .13)*drift+.09*eddy+(.12+energy*.48)*slope,.02,.78);

  // Un fons de còdols visible sobretot als baixos, refractat per la superfície.
  float grit=detail==0. ? .5 : mix(.5,noise2((world+vec2(slope,eddy)*.28)*3.15),detail);
  float bed=state.y*clamp(.15+.86*shallows+.26*(stones-.5),0.,1.);
  vec3 water=mix(deep,gravel*(.67+.56*grit),bed);
  water=mix(water,sky,sheen);
  // Mostra propera de les capçades i els marges sobre el mateix mapa il·luminat.
  vec2 res=vec2(textureSize(base,0));
  vec2 offset=vec2(-3.3+2.7*slope,1.4+1.6*eddy)/px;
  vec3 nearBank=texture2D(base,(vec2(uv)+.5+offset)/res).rgb;
  float canopy=smoothstep(.015,.115,nearBank.g-nearBank.b);
  water=mix(water,nearBank,.41*canopy);
  float foam=energy*smoothstep(.59,.83,wave*.67+small*.33+.14*eddy)*detail;
  if(style==13){
    foam=.26*rapid*detail*smoothstep(.60,.82,wave*.67+small*.33+.14*eddy);
  }
  float sparkle=smoothstep(.23,.44,slope)*(.055+.24*energy)*detail;
  if(style==13) sparkle*=.34;
  if(style==10) {
    float sun=smoothstep(.25,.84,bar+.34*drift+.25*eddy);
    water+=vec3(1.,.72,.41)*sun*(.042+.38*smoothstep(.045,.40,slope)*detail);
  }
  water=mix(water,vec3(.81,.825,.79),min(.86,foam));
  water+=vec3(1.,.96,.89)*sparkle;
  return mix(c,water*(.43+.57*exposure),.88);
}
float waterCoverage(ivec2 uv, vec2 world){
  // L'alfa viatja amb la còpia del mapa durant el gest. Les làmines
  // que ja tenen tInfo identifiquen la classe 14 i el rol 0 directament.
  vec4 sampleAt=texelFetch(surface,uv,0);
  float coverage;
  if(hasInfo){
    int id=int(sampleAt.r*255.+.5);
    coverage=(id==15 || id==32) ? 1. : 0.;
  }else coverage=smoothstep(.12,.95,1.-sampleAt.a);
  if(coverage<=.001) return 0.;
  // La classe d'aigua dolça antiga pot arribar mar endins a les desembocadures.
  if(uShore.z>0. && textureLod(tShore,(world-uShore.xy)*uShore.z,0.).r>=.5) return 0.;
  vec2 local=(world+border)/(size+2.*border);
  vec2 mapUV=vec2(local.x,1.-local.y);
  return textureLod(mask,mapUV,0.).r<.5 ? 0. : coverage;
}
`;

// La còpia final ja visita tots els píxels. Hi resolem el llit, fins i
// tot si no hi ha cap eix carregat o si el corrent és massa fi per animar-lo.
export const waterCopyShader = `
${waterGLSL}
uniform vec4 viewRect;
varying vec2 vUv;
void main(){
  ivec2 uv=ivec2(gl_FragCoord.xy);
  vec3 c=texelFetch(base,uv,0).rgb;
  vec2 world=viewRect.xy+(2.*vUv-1.)*viewRect.zw*vec2(1.,-1.);
  float a=style>=7 ? waterCoverage(uv,world) : 0.;
  if(a>.001) {
    vec4 bed=vec4(world.y,0.,-1.,0.);
    c=mix(c,riverSurface(c,0.,uv,world,bed,0.),a);
  }
  gl_FragColor=vec4(c,1.);
}`;

const fragmentShader = `
${waterGLSL}
varying vec4 v;
varying float remaining, bend;
varying vec2 world;
void main(){
  ivec2 uv=ivec2(gl_FragCoord.xy);
  float coverage=waterCoverage(uv,world);
  if(coverage<=.001) discard;
  float w=v.z+2.*min(14.,v.z*1.6);
  float x=v.y, s=v.x;
  float visibility=smoothstep(4.,6.,v.z/cssPx)*(1.-smoothstep(1.25,1.6,cssPx));
  if(visibility<=.001) discard;
  vec3 c=texelFetch(base,uv,0).rgb;
  if(style>=7){
    float ends=smoothstep(0.,.65,min(s/v.z,remaining));
    float edge=1.-smoothstep(.35,1.,abs(x));
    gl_FragColor=vec4(riverSurface(c,w,uv,world,v,bend),ends*visibility*coverage*edge);
    return;
  }
  float bank=1.-smoothstep(.66,1.,abs(x));
  float t=time*(style==3 ? 2.8 : style==5 ? 1.1 : 1.9);
  float d=s-t;
  float u=x*w*.37+.46*sin(.21*d+2.*x)+.28*sin(.43*s-.32*t+3.*x);
  float veil=noise2(vec2(u*.55,d*.16));
  u+=1.3*veil;
  float flakes=noise2(vec2(u*2.7,d*.88+.22*sin(t)));
  float a=sin(3.1*u+.36*d+1.3*sin(.27*d+u));
  float b=sin(5.*u-.65*d+.8*sin(.51*s-.69*t+2.*u));
  float f=.35*veil+.26*flakes+.39*(.5+.25*(a+b));
  float ripple=sin(2.4*d+4.*x*x+1.7*a+.7*b);
  float fine=1.-smoothstep(.18,.7,px);
  float glint=smoothstep(.56,.86,f)*smoothstep(-.36,.96,ripple)*fine;
  vec3 tint=vec3(.20,.43,.48), sun=vec3(1.,.86,.59);
  float light=.12*f+.61*glint;
  if(style==2){
    tint=vec3(.05,.58,.36); sun=vec3(.62,1.,.84);
    light=.12*f+.13*smoothstep(.72,.99,a)*(.4+.6*f)+.33*glint;
  }else if(style==3){
    tint=vec3(.21,.41,.53); sun=vec3(.93,.98,1.);
    light=.09*f+fine*(.38*smoothstep(.67,1.,ripple)*f+.48*glint);
  }else if(style==4){
    tint=vec3(.43,.34,.36); sun=vec3(1.,.68,.3);
    light=(.14+.27*f+.54*glint)*(.6+.4*sin(.15*d+3.*x+b*.5));
  }else if(style==5){
    tint=vec3(.26,.32,.6); sun=vec3(.84,.78,1.);
    light=.06+.18*smoothstep(.25,.97,.5+.5*sin(u+.25*d+.6*a))+.32*glint;
  }else if(style==6){
    tint=vec3(.01,.17,.28); sun=vec3(.56,1.,.93);
    light=.09*f+.48*smoothstep(.62,.85,f)+.62*glint;
  }
  float lum=clamp(dot(c,vec3(.25,.6,.15))*2.7,.0,1.15);
  vec3 water=mix(c,tint*lum,style==6?.86:.64)*(.78+.22*bank)+sun*light*lum*(.18+.82*bank);
  gl_FragColor=vec4(water,smoothstep(0.,.65,min(s/v.z,remaining))*coverage*visibility*(1.-smoothstep(.25,1.,abs(x))));
}`;

// Grups de 12 segments com a màxim. Una caixa no pot unir rieres
// independents, perquè activaria l'animació a tot l'espai entre elles.
// Metres enters arrodonits cap enfora. El cinquè valor empaqueta
// l'amplada en decímetres i el nombre de segments.
export function riverBounds(flow, triangles) {
  function next(k) {
    let end = k + 6;
    while (end < triangles.length && end < k + 72 && triangles[end] === triangles[end-6] + 2) end += 6;
    return end;
  }
  let count = 0;
  for (let k = 0; k < triangles.length; k = next(k)) count++;
  const boxes = new Uint16Array(count * 5);
  for (let k = 0, i = 0; k < triangles.length; i += 5) {
    const end = next(k);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    const start = triangles[k] * 6;
    const stop = (triangles[end-1]+1) * 6;
    for (let h = start; h < stop; h += 6) {
      const high = flow[h+3];
      const x = (flow[h] + (high & 31) * 65536) / 32;
      const z = (flow[h+1] + ((high >> 5) & 31) * 65536) / 32;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, z); bottom = Math.max(bottom, z);
    }
    boxes[i] = Math.floor(left); boxes[i+1] = Math.ceil(right);
    boxes[i+2] = Math.floor(top); boxes[i+3] = Math.ceil(bottom);
    boxes[i+4] = (flow[start+4] & 1023) | (((end-k)/6) << 10);
    k = end;
  }
  return boxes;
}

function release() { this.array = null; }

export function createRivers(renderer, reduced = matchMedia('(prefers-reduced-motion: reduce)'), choice = Number(new URLSearchParams(location.search).get('aigua'))) {
  const scene = new THREE.Scene();
  const uniforms = Object.fromEntries(
    ['base', 'surface', 'hasInfo', 'cssPx', 'mask', 'time', 'size', 'border', 'px', 'style'].map((k) => [k, { value: null }]),
  );
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    forceSinglePass: true,
    depthTest: false,
    depthWrite: false,
  });
  uniforms.style.value = Number.isInteger(choice) && choice >= 1 && choice <= 13 ? choice : 13;
  uniforms.time.value = 0;
  let visible = false,
    key = null;
  function add(owner, flow, triangles, offset) {
    if (!flow) return;
    const geo = new THREE.BufferGeometry(),
      ib = new THREE.InterleavedBuffer(flow, 6);
    geo.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0));
    geo.setAttribute('flow', new THREE.InterleavedBufferAttribute(ib, 3, 3));
    geo.setIndex(new THREE.BufferAttribute(triangles, 1));
    const mesh = new THREE.Mesh(geo, material);
    if (offset) mesh.position.set(offset.dx, 0, offset.dz);
    mesh.frustumCulled = false;
    geo.boundingSphere = owner.boundingSphere;
    const boxes = riverBounds(flow, triangles);
    ib.onUpload(release);
    geo.index.onUpload(release);
    mesh.userData.boxes = boxes;
    scene.add(mesh);
    key = null;
    owner.addEventListener('dispose', () => {
      scene.remove(mesh);
      geo.dispose();
      key = null;
    });
  }
  function update(view, hw, hh, mpp) {
    if (key && key.x === view.x && key.z === view.z && key.hw === hw && key.hh === hh && key.mpp === mpp)
      return visible;
    key = { x: view.x, z: view.z, hw, hh, mpp };
    deadline = 0;
    visible = false;
    for (const mesh of scene.children) {
      const boxes = mesh.userData.boxes;
      let first = -1, last = 0;
      if (mpp < 1.6) {
        const x = view.x + 128 - mesh.position.x, z = view.z + 128 - mesh.position.z;
        for (let i = 0, offset = 0; i < boxes.length; i += 5) {
          const code = boxes[i+4], start = offset;
          offset += (code >> 10) * 6;
          const width = (code & 1023) * .1;
          // Fins i tot des de la riba d'un riu ample l'eix pot quedar fora
          // de pantalla. No ampliem la geometria ni el cost dels revolts.
          if (width <= 4*mpp) continue;
          const pad = Math.min(160, width * 16);
          if (uniforms.style.value >= 7 && boxes[i] < x+hw+pad && boxes[i+1] > x-hw-pad &&
              boxes[i+2] < z+hh+pad && boxes[i+3] > z-hh-pad) visible = true;
          if (boxes[i] >= x+hw || boxes[i+1] <= x-hw ||
              boxes[i+2] >= z+hh || boxes[i+3] <= z-hh) continue;
          if (first < 0) first = start;
          last = offset;
        }
      }
      mesh.visible = first >= 0;
      if (mesh.visible) mesh.geometry.setDrawRange(first, last-first);
      visible ||= mesh.visible;
    }
    return visible;
  }
  // Rellotge amb resta. A 60 Hz un llindar fix de 50 ms perd sovint
  // un fotograma sencer a causa de l'arrodoniment dels timestamps.
  let deadline = 0, lastTime;
  function due(now) {
    if (!visible || reduced.matches) return false;
    const interval = 1000 / (key.mpp < .55 ? 30 : 15);
    if (now + 1 < deadline) return false;
    deadline = (now - deadline >= interval ? now : deadline) + interval;
    return true;
  }
  function draw(camera, post, mask, size, now, border = 0) {
    if (!visible || !post.hasFinal) return;
    uniforms.base.value = post.finalTexture;
    const info = post.uniforms.tInfo.value;
    uniforms.hasInfo.value = !!info;
    uniforms.surface.value = info || post.uniforms.tColor.value;
    uniforms.cssPx.value = key.mpp;
    uniforms.px.value = post.uniforms.uMpp.value;
    uniforms.mask.value = mask;
    uniforms.size.value = size;
    uniforms.border.value = border;
    // En reprendre una pestanya, no recuperem de cop el temps que ha passat.
    if (!reduced.matches && lastTime != null)
      uniforms.time.value += Math.max(0, Math.min(100, now - lastTime)) * .001;
    lastTime = now;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = clear;
    }
  }
  return {
    add,
    update,
    due,
    draw,
    uniforms,
    get animate() {
      return visible && !reduced.matches;
    },
  };
}
