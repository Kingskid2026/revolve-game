// One painting at three times of mood. This holds what all three levels share: their settings,
// blended by height, the baked textures every surface reads, and the small GLSL pieces that
// world.js, sky.js, look.js and view.js include. Each level's own taste lives in levels/*.js.
//
// Two kinds of blending, and the difference matters:
//  - What belongs to a surface (palette, amount, which strokes) is chosen by the height of the
//    surface, so it never changes as the camera moves. Anything else would make strokes swim.
//  - What belongs to the air or the frame (dome, contour, canvas, bloom) is chosen by the height
//    of the camera, and only ever changes weights, never where a stroke is.
import * as THREE from 'three';
import { LEVELS } from './levels/index.js';
import { bakeStrokes, fillTile, makeRng, strokeSwirl, Strokes, TonePainter } from './brush.js';
import { AreaArt, MAP, SHEET_C } from './areas.js';
import { HALO } from './halo.js';

export { HALO };

export const STROKE_TILE = 8; // metres of wall or floor one stroke tile covers
const STROKE_SIZE = 1024;
const STROKE_UNIT = 512; // stroke sizes in levels/*.js are texels of a tile this wide, whatever the bake's size

// Where one level's paint gives way to the next: a surface's height, then a camera's.
// The second boundary sits at the cloud deck, because that's where the eye changes worlds,
// though shared/level.js starts the Open Sky zone at 112 for the objective text.
const BANDS = {
  surface: [[46, 58], [98, 104]],
  camera: [[46, 58], [100.5, 105]],
};

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const V3 = (a) => new THREE.Color(a[0], a[1], a[2]);

// Below the clouds, once the Coil is dead, every level slides to this: clear moonlit paint.
const OPEN_PAINT = { shadow: 0x18264e, light: 0xcfe0ff, cool: [0.8, 0.88, 1.16], warm: [1.08, 1.0, 0.9] };

// Uniforms every painted material can read. Added to the world's U before any material exists.
export function paintUniforms() {
  const list = (make) => ({ value: LEVELS.map(make) });
  return {
    strokes: { value: null },
    pTile: { value: STROKE_TILE },
    pFarOn: { value: 1 },
    pBand: { value: new THREE.Vector4(BANDS.surface[0][0], BANDS.surface[0][1], BANDS.surface[1][0], BANDS.surface[1][1]) },
    pShadow: list((l) => new THREE.Color(l.paint.shadow)),
    pLight: list((l) => new THREE.Color(l.paint.light)),
    pCool: list((l) => V3(l.paint.cool)),
    pWarm: list((l) => V3(l.paint.warm)),
    pK: list((l) => new THREE.Vector4(l.paint.amount, l.paint.tone, l.paint.hue, l.paint.ridge)),
    pK2: list((l) => new THREE.Vector4(l.paint.dark, l.paint.pastel, l.paint.dash, l.paint.fogBreak)),
    // Living paint: light breathing, a gust passing, rain running, reflections moving. See `live`.
    pLive: list((l) => new THREE.Vector4(...l.paint.live)),
    // The world painted once, and the color and value of each place. See areas.js.
    sheet: { value: null },
    sheetWalls: { value: null },
    mood: { value: null },
    // The same again, for what the camera is in right now.
    pAir: { value: 0 },
    pNowAmt: { value: 0 },
    pNowCool: { value: new THREE.Color(1, 1, 1) },
    pNowWarm: { value: new THREE.Color(1, 1, 1) },
    pNowLight: { value: new THREE.Color(1, 1, 1) },
    pSeaS: { value: new THREE.Color(1, 1, 1) },
    pSeaM: { value: new THREE.Color(1, 1, 1) },
    pSeaL: { value: new THREE.Color(1, 1, 1) },
    pSeaGain: { value: 1 },
    ceil: { value: null },
    ceilBelow: { value: 1 },
    domeA: { value: null },
    domeB: { value: null },
    domeW: { value: 0 },
    domeK: { value: 1 },
    domeP: { value: new THREE.Vector4() },
    dash: { value: null },
    dashK: { value: 0 },
    halo: { value: null },
  };
}

// ---------- GLSL for the lit world material ----------
// A level can run its own GLSL on the surfaces at its heights (`surface` in its file). Each piece
// sits in a block where pW is how much this surface belongs to the level.
const levelChunks = (key) => LEVELS.map((l, i) => (l.surface?.[key] ? `{float pW=${['(1.-pLA)*(1.-pLB)', 'pLA*(1.-pLB)', 'pLB'][i]};if(pW>.002){${l.surface[key]}}}` : '')).join('');
const levelUniforms = () => Object.assign({}, ...LEVELS.map((l) => l.surface?.uniforms ?? {}));

export const litPaintUniforms = (U) => ({ ...levelUniforms(), uStrokes: U.strokes, uPTile: U.pTile, uPFarOn: U.pFarOn, uPBand: U.pBand, uPShadow: U.pShadow, uPLight: U.pLight, uPCool: U.pCool, uPWarm: U.pWarm, uPK: U.pK, uPK2: U.pK2, uPLive: U.pLive, uSheet: U.sheet, uSheetW: U.sheetWalls, uMood: U.mood });

export const LIT_PAINT_HEAD = `
  uniform mediump sampler2DArray uStrokes,uSheet,uSheetW;uniform mediump sampler3D uMood;uniform float uPTile,uPFarOn;uniform vec4 uPBand;
  uniform vec3 uPShadow[3],uPLight[3],uPCool[3],uPWarm[3];uniform vec4 uPK[3],uPK2[3],uPLive[3];
  #define PMIX(u) mix(mix(u[0],u[1],pLA),u[2],pLB)
  ${LEVELS.map((l) => l.surface?.head ?? '').join('')}
`;

// The street reads the sheets and the mood by these too, so they're one piece of text.
const N = (x) => (Number.isInteger(x) ? `${x}.` : `${x}`);
export const MOOD_UV = (p) => `vec3(${p}.xz/(abs(${p}.xz)+${N(MAP.K)})*${SHEET_C.mood.toFixed(5)}*.5+.5,(${p}.y-(${N(MAP.y0)}))/${N(MAP.y1 - MAP.y0)})`;
export const SHEET_UP_UV = (p, layer) => `vec3((${p}.xz+vec2(sin(${p}.y*.1),cos(${p}.y*.13))*6.)/(abs(${p}.xz+vec2(sin(${p}.y*.1),cos(${p}.y*.13))*6.)+${N(MAP.K)})*${SHEET_C.ground.toFixed(5)}*.5+.5,(${layer})-2.)`;

// Runs at the end of the surface color. Expects vWPos, wn, an, nz and uCamP. Leaves pStroke (rgb:
// tone, ridge, warm), pM (the place's color and value), pAmt and pDash for what comes after.
// Lookups: the sheet, the mood, and within 38 m the fine tile, turned to follow the big stroke
// it sits in, and shifted by which big stroke that is, so its 8 m repeat never lines up.
export const LIT_PAINT_COLOR = `
  float pLA=smoothstep(uPBand.x,uPBand.y,vWPos.y),pLB=smoothstep(uPBand.z,uPBand.w,vWPos.y);
  vec4 pK=PMIX(uPK),pK2=PMIX(uPK2),pL=PMIX(uPLive);
  float pAmt=pK.x;
  vec3 pStroke;
  vec4 pM;
  bool pUp=an.y>.6;
  {
    vec2 su=pUp?(an.x>an.z?vWPos.zx:vWPos.xz):vec2(an.x>an.z?vWPos.z:vWPos.x,vWPos.y);
    vec2 sdx=dFdx(su),sdy=dFdy(su);
    // Which level's strokes: a stroke-shaped line between them, never a slide from one to the other.
    float py=vWPos.y+(nz.r-.5)*14.;
    float li=py<(uPBand.x+uPBand.y)*.5?0.:py<(uPBand.z+uPBand.w)*.5?1.:2.;
    vec3 sq;
    if(pUp)sq=${SHEET_UP_UV('vWPos', '2.+li')};
    else{
      bool xf=an.x>an.z;
      float wa=(xf?vWPos.z+vWPos.x*${MAP.shear}:vWPos.x+vWPos.z*${MAP.shear});
      sq=vec3(((xf?wn.x:wn.z)>0.?.25:.75)+.25*wa/(abs(wa)+${N(MAP.K)})*${SHEET_C.wall.toFixed(5)},(vWPos.y-(${N(MAP.y0)}))/${N(MAP.y1 - MAP.y0)},xf?0.:1.);
    }
    // Nudged a couple of texels by the grain, so a stroke's edge wanders instead of stepping.
    sq.xy+=(nz.rg-.5)*.0034;
    vec4 sh=pUp?texture(uSheet,sq):texture(uSheetW,sq);
    pStroke=sh.rgb;
    float pNear=1.-smoothstep(mix(9.,14.,uPFarOn),mix(22.,38.,uPFarOn),distance(uCamP,vWPos));
    if(pNear>.004){
      // Few steps, so neighbours that run the same way read the same part of it, and the fine marks
      // only break where the big strokes change direction.
      float pQ=floor(sh.a*12.+.5)/12.;
      float pC=cos((pQ-.5)*3.14159),pS=sin((pQ-.5)*3.14159);
      mat2 pR=mat2(pC,pS,-pS,pC);
      vec3 fine=textureGrad(uStrokes,vec3(pR*su/uPTile+vec2(pQ*17.,pQ*29.),li*2.+(pUp?1.:0.)),pR*sdx/uPTile,pR*sdy/uPTile).rgb;
      // A level can say how loud the fine marks are here (surface.fine): a quiet place needs them quiet.
      float pFine=1.;${levelChunks('fine')}
      pStroke=clamp(pStroke+(fine-.5)*vec3(.75,.9,.35)*pNear*pFine,0.,1.);
    }
    // The place, read a little out from the surface, and a little off by each big stroke, so where
    // one place gives way to the next it does so a stroke at a time. The big stroke only: the fine
    // marks fade with distance, and this must not change as you walk. It leans, slowly, in the air.
    vec3 mp=vWPos+wn*1.6+(sh.rgb-.5)*5.;
    mp.xz+=vec2(sin(uTime*.13+vWPos.y*.07),cos(uTime*.11+vWPos.x*.05))*pL.x*5.;
    pM=texture(uMood,${MOOD_UV('mp')});
  }
  diffuseColor.rgb*=max(1.+pAmt*((pStroke.r-.5)*pK.y+(pStroke.g-.5)*pK.w),.05);
  diffuseColor.rgb*=mix(vec3(1.),mix(PMIX(uPCool),PMIX(uPWarm),pStroke.b),pAmt*pK.z);
  // What the wet floors mirror breaks up along the strokes, into dashes.
  float pDash=mix(1.,smoothstep(.4,.62,pStroke.r)*1.7,pK2.z*pAmt);
  // What's mirrored moves: each dab holds a little more or less of it, on its own slow time.
  pDash*=1.+pL.w*sin(uTime*.43+pStroke.b*23.);
  ${levelChunks('color')}
`;

// Runs just before the frame color is written: paint in the dark, pastel in the light.
export const LIT_PAINT_GRADE = `
  {
    float pLum=dot(outgoingLight,vec3(.3,.59,.11));
    // Dark paint isn't black: its ridges still show, in the level's own shadow color.
    float pDark=1.-smoothstep(.0,.2,pLum);
    outgoingLight+=PMIX(uPShadow)*(.35+1.3*max(pStroke.g-.42,0.)+.5*max(pStroke.r-.5,0.))*pDark*pK2.x*pAmt;
    // Lit paint goes to pastel, a stroke at a time.
    float pHi=smoothstep(.28,.9,pLum+(pStroke.r-.5)*.3);
    outgoingLight=mix(outgoingLight,outgoingLight*.72+PMIX(uPLight)*(.2+.4*pStroke.g),pHi*pK2.y*pAmt);
    // Film squeezes the highlights flat, so a brightly lit wall needs its strokes pressed harder.
    outgoingLight*=1.+((pStroke.r-.5)+(pStroke.g-.5)*.8)*.6*pHi*pAmt;
  }
  ${levelChunks('light')}
  {
    vec3 pT=pM.rgb*2.;
    float pV=pM.a*2.-1.;
    // The place's color, taken up stroke by stroke: some dabs hold the level's own, as broken
    // color does, so this never reads as a filter laid over the top.
    float pBr=clamp(.8+(pStroke.r-.5)*1.1+(pStroke.b-.5)*.4,0.,1.)*pAmt;
    outgoingLight*=mix(vec3(1.),pT,pBr);
    // Light breathes, each part of the world at its own slow time. Dark is still.
    if(pV>.004){
      float pB=1.+pL.x*2.*sin(uTime*.37+dot(vWPos,vec3(.13,.07,.17)));
      outgoingLight+=pT*pV*pB*(diffuseColor.rgb*1.5+.07)*(.5+pStroke.r*.8+(pStroke.g-.5)*.8);
    }else{
      outgoingLight*=1.+pV*(.86+(pStroke.r-.5)*.5);
    }
    // A gust crossing: a slow wide band that the lighter strokes catch.
    float pG=sin(dot(vWPos.xz,vec2(.071,.047))+vWPos.y*.03-uTime*.21+nz.b*1.6);
    outgoingLight*=1.+pL.y*smoothstep(.35,1.,pG)*(pStroke.r-.32);
    // Rain running down a wall: a glint on the ridges, one column at a time.
    if(pL.z>.001&&!pUp){
      float pC=floor((an.x>an.z?vWPos.z:vWPos.x)*1.9);
      float pRn=sin(vWPos.y*.5+uTime*(.55+.4*fract(pC*.37))+pC*2.399);
      outgoingLight+=outgoingLight*pL.z*smoothstep(.93,1.,pRn)*max(pStroke.g-.46,0.)*5.;
    }
  }
`;

// Air, broken along the strokes instead of a smooth fade.
export const LIT_PAINT_FOG = `
  #ifdef USE_FOG
    float fogFactor=smoothstep(fogNear,fogFar,vFogDepth);
    fogFactor=clamp(fogFactor+(pStroke.r-.5)*pK2.w*pAmt*4.*fogFactor*(1.-fogFactor),0.,1.);
    gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor*mix(vec3(1.),pM.rgb*2.,.35),fogFactor);
  #endif
`;

// Far silhouettes, the giant: one lookup, strokes running up them, the air's own warm and cool.
export const SILHOUETTE_UNIFORMS = (U) => ({ uBrush: U.brush, uPAmt: U.pNowAmt, uPCool: U.pNowCool, uPWarm: U.pNowWarm });
export const SILHOUETTE_HEAD = 'uniform sampler2D uBrush;uniform float uPAmt;uniform vec3 uPCool,uPWarm;';
export const silhouetteChunk = (scale) => `
  {
    vec3 sB=texture2D(uBrush,vec2(vPP.x+vPP.z,vPP.y)/${scale}).rgb;
    gl_FragColor.rgb*=1.+uPAmt*((sB.r-.5)*.9+(sB.g-.5)*.8);
    gl_FragColor.rgb*=mix(vec3(1.),mix(uPCool,uPWarm,sB.b),uPAmt*.8);
  }`;

// ---------- the bakes ----------
// One tile per level for walls and one for what faces up, in one array.
function bakeStrokeArray(renderer) {
  const rt = new THREE.WebGLArrayRenderTarget(STROKE_SIZE, STROKE_SIZE, LEVELS.length * 2, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 2,
  });
  rt.texture.mipmapsAutoUpdate = false; // once, after the last layer, not after each
  LEVELS.forEach((l, i) => {
    const rnd = makeRng(9000 + i * 17);
    for (const [k, part] of [l.strokes.wall, l.strokes.ground].entries()) {
      if (i === LEVELS.length - 1 && k === 1) rt.texture.mipmapsAutoUpdate = true;
      const S = new Strokes(part.cap ?? 6000, rnd);
      fillTile(S, STROKE_UNIT, part.field, part.passes, part.hue ?? null);
      bakeStrokes(renderer, S, STROKE_SIZE, { clear: [0.5, 0.5, 0.5, 1], mode: 1, light: part.light ?? [-0.6, 0.8], into: rt, layer: i * 2 + k });
    }
  });
  return rt.texture;
}

// Short dashes for the reflections on wet ground. r: dashes along x. b: dashes along z. g: the
// ridge. A reader picks r or b by which way it's being looked at, so a dash stays across the view.
function bakeDashes(renderer) {
  const size = 512;
  const rnd = makeRng(3131);
  const S = new Strokes(7000, rnd);
  const rr = (a, b) => a + (b - a) * rnd();
  const lay = (ang, write) => {
    for (let n = 0; n < 2000; n++) {
      const u = rnd();
      const v = rnd();
      const on = rnd() < 0.62 ? 1 : 0;
      const l = rr(18, 58) / size;
      const w = rr(4, 10) / size;
      const a = ang + rr(-0.12, 0.12);
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          if (Math.abs(u + dx - 0.5) > 0.5 + l || Math.abs(v + dy - 0.5) > 0.5 + l) continue;
          write(u + dx, v + dy, a, l, w, on);
        }
      }
    }
  };
  // Two sets of marks can't share one target by blending alone, so each writes its own channel.
  const rtA = bakeStrokes(renderer, (lay(0, (x, y, a, l, w, on) => S.add(x, y, a, l, w, (rnd() - 0.5) * 0.3, 0.6, on, 0.5, 0.5)), S), size, { clear: [0.42, 0.5, 0.5, 1], mode: 1, wrap: true });
  const T = new Strokes(7000, rnd);
  lay(Math.PI / 2, (x, y, a, l, w, on) => T.add(x, y, a, l, w, (rnd() - 0.5) * 0.3, 0.6, on, 0.5, 0.5));
  const rtB = bakeStrokes(renderer, T, size, { clear: [0.42, 0.5, 0.5, 1], mode: 1, wrap: true });
  // Merge: r from the first, b from the second.
  const out = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 2,
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { a: { value: rtA }, b: { value: rtB } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'uniform sampler2D a,b;varying vec2 vUv;void main(){vec4 s=texture2D(a,vUv),t=texture2D(b,vUv);gl_FragColor=vec4(s.r,mix(s.g,t.g,.5),t.r,1.);}',
  }));
  q.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(q);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(out);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(prev);
  q.material.dispose();
  q.geometry.dispose();
  rtA.dispose();
  rtB.dispose();
  return out.texture;
}

// The atlas lamps and air are drawn from, four cells named in halo.js. r is the paint's value
// (already multiplied by its coverage), g its ridge, b how close it is to white-hot.
function bakeHalos(renderer) {
  const rnd = makeRng(777);
  const S = new Strokes(9000, rnd);
  const rings = (cx, cy, sx, sy) => {
    const list = [[0.226, 0.2, 0.012], [0.196, 0.5, 0.015], [0.158, 0.3, 0.014], [0.126, 0.78, 0.017], [0.09, 0.5, 0.016], [0.058, 1, 0.018]];
    for (const [R, v, thick] of list) {
      const n = Math.round(R * 150) + 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd() * 0.3;
        const jr = R * (0.94 + rnd() * 0.12);
        if (rnd() < (R > 0.15 ? 0.34 : 0.16)) continue; // broken, so it reads as strokes and not as a gradient
        const j = 0.75 + rnd() * 0.4;
        // Tangent, allowing for the stretch of a tall sign.
        const tx = -Math.sin(a) * sx;
        const ty = Math.cos(a) * sy;
        S.add(cx + Math.cos(a) * jr * sx, cy + Math.sin(a) * jr * sy, Math.atan2(ty, tx), (0.036 + rnd() * 0.022) * Math.max(sx, sy), thick * (0.75 + rnd() * 0.5), 0.2, 0.55, v * j, 0.5 + (rnd() - 0.5) * 0.3, R < 0.1 ? 1 : R < 0.13 ? 0.4 : 0);
      }
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * 6.28;
      S.add(cx + Math.cos(a) * 0.02 * sx, cy + Math.sin(a) * 0.02 * sy, a, 0.03, 0.016, 0.2, 0.3, 1, 0.5, 1);
    }
  };
  rings(0.25, 0.25, 1, 1);
  rings(0.75, 0.25, 0.68, 1.04);
  strokeSwirl(S, 0.25, 0.75, 0.232, 1, 3, 1500, 0.013, 0.045, (k, arm) => (0.14 + 0.5 * arm) * smooth(0, 0.3, k) * (1 - k * 0.3));
  for (let n = 0; n < 900; n++) {
    const a = rnd() * 6.28;
    const r = Math.sqrt(rnd()) * 0.235;
    const fade = 1 - r / 0.24;
    if (rnd() > fade + 0.2) continue;
    S.add(0.75 + Math.cos(a) * r, 0.75 + Math.sin(a) * r * 0.82, (rnd() - 0.5) * 0.22, 0.02 + rnd() * 0.035, 0.005 + rnd() * 0.006, 0, 0.5, (0.35 + rnd() * 0.65) * fade, 0.5, fade > 0.75 ? 0.5 : 0);
  }
  return bakeStrokes(renderer, S, 1024, { clear: [0, 0.5, 0, 0], mode: 1, clip: 1 });
}

// ---------- sprites: painted billboards a level hangs in its air ----------
// One draw call per level. Built at load, each stays where it was put.
export class PaintSprites {
  constructor(U) {
    this.U = U;
    this.list = [];
  }

  // cell is from HALO. color is any THREE color value. k is how strong it is. Everything here adds light.
  add(x, y, z, size, color, cell = HALO.LAMP, k = 1) {
    const c = new THREE.Color(color);
    this.list.push([x, y, z, size, c.r, c.g, c.b, k, cell]);
  }

  build() {
    const n = this.list.length;
    if (!n) return null;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(n * 4);
    const b = new Float32Array(n * 4);
    const c = new Float32Array(n);
    this.list.forEach(([x, y, z, s, r, gg, bb, k, cell], i) => {
      a.set([x, y, z, s], i * 4);
      b.set([r, gg, bb, k], i * 4);
      c[i] = cell;
    });
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aC', new THREE.InstancedBufferAttribute(b, 4));
    g.setAttribute('aK', new THREE.InstancedBufferAttribute(c, 1));
    g.instanceCount = n;
    this.count = n;
    this.geometry = g;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { tHalo: this.U.halo, uI: { value: 1 }, uTime: this.U.time },
      vertexShader: `
        attribute vec4 aP,aC;attribute float aK;uniform float uTime;varying vec2 vUv;varying vec3 vC;varying float vA;
        void main(){
          float hash=fract(aP.x*.137+aP.z*.311+aP.y*.073)*6.283;
          // A curl turns and drifts, so slowly you see it only if you stop. Rings of light breathe.
          float curl=step(abs(aK-2.),.5);
          vec3 at=aP.xyz+curl*aP.w*.06*vec3(sin(uTime*.06+hash),.5*sin(uTime*.045+hash*2.),cos(uTime*.05+hash*3.));
          vec4 mv=viewMatrix*vec4(at,1.);
          float d=-mv.z;
          float turn=hash+curl*uTime*.03*(hash>3.14?1.:-1.);
          float cr=cos(turn),sr=sin(turn);
          vec2 q=position.xy;
          // A sign's rings stay upright. The rest each sit at their own angle, so no two match.
          if(abs(aK-1.)>.5&&abs(aK-3.)>.5)q=vec2(q.x*cr-q.y*sr,q.x*sr+q.y*cr);
          mv.xy+=q*aP.w;
          vUv=(position.xy+.5+vec2(mod(aK,2.),floor(aK/2.)))*.5;
          vC=aC.rgb;
          vA=aC.a*smoothstep(1.5,aP.w*.6+4.,d)*(1.+(1.-curl)*.1*sin(uTime*.5+hash*5.));
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: `
        uniform sampler2D tHalo;uniform float uI;varying vec2 vUv;varying vec3 vC;varying float vA;
        void main(){
          vec4 s=texture2D(tHalo,vUv);
          gl_FragColor=vec4(mix(vC,vec3(1.,.96,.84),s.b)*s.r*(.65+.7*s.g)*vA*uI,1.);
        }`,
    }));
    m.frustumCulled = false;
    return m;
  }
}

// ---------- the system ----------
export class Painted {
  constructor(world, look, level) {
    this.U = world.U;
    this.world = world;
    this.look = look;
    this.level = level;
    this.quality = 0;
    this.groups = [];
    this.contour = new THREE.Color();
    this.ink = new THREE.Color();
    this.out = { canvas: 0, warp: 0, contour: 0, contourColor: this.contour, inkColor: this.ink, bloom: 1 };
    this.base = LEVELS.map((l) => ({
      shadow: new THREE.Color(l.paint.shadow), light: new THREE.Color(l.paint.light), cool: V3(l.paint.cool), warm: V3(l.paint.warm),
      ink: new THREE.Color(l.paint.ink), contour: new THREE.Color(l.paint.contourColor),
      seaS: V3(l.paint.sea[0]), seaM: V3(l.paint.sea[1]), seaL: V3(l.paint.sea[2]),
    }));
    this.open = { shadow: new THREE.Color(OPEN_PAINT.shadow), light: new THREE.Color(OPEN_PAINT.light), cool: V3(OPEN_PAINT.cool), warm: V3(OPEN_PAINT.warm) };
    this.lastOpen = -1;
    this.airNow = [1, 1, 1, 0];
    this.airTo = [1, 1, 1, 0];
    this.airTint = new THREE.Color(1, 1, 1);
    // The strokes of the whole world are laid out here, in numbers. The GPU draws them in bake().
    const t0 = performance.now();
    this.art = new AreaArt(LEVELS, level);
    this.art.paintSurfaces();
    this.art.writeAreas();
    // Everything a level adds goes in its own group, shown only near its own heights.
    this.ctxs = LEVELS.map((l, i) => {
      const group = new THREE.Group();
      world.group.add(group);
      const ctx = {
        U: world.U, level, spots: world.spots, group, sprites: new PaintSprites(world.U), rnd: makeRng(5150 + i),
        from: i ? LEVELS[i].from : -Infinity,
        to: i < LEVELS.length - 1 ? LEVELS[i + 1].from : Infinity,
      };
      l.dress?.(ctx);
      l.compose?.(this.art.painter(ctx), ctx);
      const sp = ctx.sprites.build();
      if (sp) group.add(sp);
      this.groups.push({ group, lo: l.showFrom ?? ctx.from - 8, hi: l.showTo ?? ctx.to + 8, ctx });
      return ctx;
    });
    this.artMs = performance.now() - t0;
  }

  // All of it, once, and waited for: a bake the GPU puts off lands on the first frame instead.
  bake(renderer) {
    const gl = renderer.getContext();
    const wait = () => { const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    wait();
    const t0 = performance.now();
    const U = this.U;
    U.strokes.value = bakeStrokeArray(renderer);
    this.art.bake(renderer, U);
    U.dash.value = bakeDashes(renderer);
    U.halo.value = bakeHalos(renderer);
    const domes = [];
    for (const l of LEVELS) {
      if (!l.dome) continue;
      const d = new TonePainter(l.dome.setup);
      l.dome.paint(d);
      domes.push(d.bake(renderer));
    }
    [U.domeA.value, U.domeB.value] = domes;
    for (const l of LEVELS) {
      if (!l.ceiling) continue;
      const d = new TonePainter({ ...l.ceiling.setup, planar: true });
      l.ceiling.paint(d);
      U.ceil.value = d.bake(renderer);
    }
    LEVELS.forEach((l, i) => l.bake?.(renderer, this.ctxs[i]));
    wait();
    if (typeof window !== 'undefined') {
      window.__paintBakeMs = Math.round(performance.now() - t0 + this.artMs);
      window.__areaLayMs = Math.round(this.artMs);
      window.__areaStrokes = this.art.strokeCount;
    }
  }

  setQuality(q) {
    this.quality = q;
    this.U.pFarOn.value = q >= 2 ? 0 : 1;
    LEVELS.forEach((l, i) => l.setQuality?.(q, this.ctxs[i]));
  }

  // The same for the air itself: the haze and the plain sky, which view.js keys by height. One call
  // a frame, after update() and before the world takes these numbers.
  tintAtmosphere(at, sky) {
    const T = this.airTint;
    const v = this.airValue;
    for (const c of [at.cloud, at.cloudMid, at.cloudLow, at.horizon]) c.multiply(T).multiplyScalar(v);
    at.fog.color.multiply(T).multiplyScalar(v);
    sky.top.value.multiply(T).multiplyScalar(v);
    sky.low.value.multiply(T).multiplyScalar(v);
  }

  // Once a frame. Every number here comes from the height of the camera and how open the sky is.
  update(y, open, dt, t) {
    const U = this.U;
    const a = smooth(BANDS.camera[0][0], BANDS.camera[0][1], y);
    const b = smooth(BANDS.camera[1][0], BANDS.camera[1][1], y);
    const blend = (get) => {
      const low = get(LEVELS[0].paint) + (get(LEVELS[1].paint) - get(LEVELS[0].paint)) * a;
      return low + (get(LEVELS[2].paint) - low) * b;
    };
    // Palettes drift to the opened sky's on the levels below it, all at once and only while it opens.
    const openK = open * open * (3 - 2 * open);
    if (openK !== this.lastOpen) {
      this.lastOpen = openK;
      for (let i = 0; i < 2; i++) {
        const B = this.base[i];
        U.pShadow.value[i].copy(B.shadow).lerp(this.open.shadow, openK);
        U.pLight.value[i].copy(B.light).lerp(this.open.light, openK);
        U.pCool.value[i].copy(B.cool).lerp(this.open.cool, openK);
        U.pWarm.value[i].copy(B.warm).lerp(this.open.warm, openK);
      }
      // Standing water goes with the rain.
      U.dashK.value = LEVELS[0].paint.dash * (1 - openK * 0.6);
    }
    const mix3 = (out, key) => out.copy(U[key].value[0]).lerp(U[key].value[1], a).lerp(U[key].value[2], b);
    const mixB = (out, key) => out.copy(this.base[0][key]).lerp(this.base[1][key], a).lerp(this.base[2][key], b);
    U.pNowAmt.value = blend((p) => p.amount);
    mix3(U.pNowCool.value, 'pCool');
    mix3(U.pNowWarm.value, 'pWarm');
    mix3(U.pNowLight.value, 'pLight');
    mixB(U.pSeaS.value, 'seaS');
    mixB(U.pSeaM.value, 'seaM');
    mixB(U.pSeaL.value, 'seaL');
    U.pSeaGain.value = blend((p) => p.seaGain);
    // The sky takes up the place you're standing in, a little, and only ever its color and how
    // bright: the mood where the camera is, followed slowly so walking between places is a slow change.
    this.art.moodAt(U.cam.value, this.airTo);
    for (const l of LEVELS) l.air?.(U.cam.value, this.airTo); // a level can say what its air takes up, apart from what its surfaces do
    const airK = 1 - Math.exp(-dt * 1.4);
    const nearK = blend((p) => p.moodAir) * (1 - openK);
    for (let i = 0; i < 4; i++) this.airNow[i] += (this.airTo[i] - this.airNow[i]) * airK;
    const T = this.airTint;
    T.setRGB(1 + (this.airNow[0] - 1) * nearK, 1 + (this.airNow[1] - 1) * nearK, 1 + (this.airNow[2] - 1) * nearK);
    U.pSeaS.value.multiply(T);
    U.pSeaM.value.multiply(T);
    U.pSeaL.value.multiply(T);
    U.pNowCool.value.multiply(T);
    U.pNowWarm.value.multiply(T);
    U.pNowLight.value.multiply(T);
    U.pSeaGain.value *= 1 + this.airNow[3] * 0.5 * nearK;
    this.airValue = 1 + this.airNow[3] * 0.6 * nearK;
    U.pAir.value = Math.max(blend((p) => p.air), U.high.value);
    // Which side of the sea you see. The swap happens inside the white of the deck.
    U.ceilBelow.value = y < 102 ? 1 : 0;
    U.domeW.value = a;
    U.domeK.value = blend((p) => p.domeAmount);
    U.domeP.value.set(blend((p) => p.domeValue), blend((p) => p.domeLight), blend((p) => p.domeHue), blend((p) => p.domeRidge));
    const O = this.out;
    O.canvas = blend((p) => p.canvas);
    O.warp = this.quality >= 2 ? 0 : blend((p) => p.warp);
    O.contour = blend((p) => p.contour);
    mixB(this.contour, 'contour');
    mixB(this.ink, 'ink');
    O.bloom = blend((p) => p.bloom);
    for (const g of this.groups) g.group.visible = y > g.lo && y < g.hi && open < 0.98;
    LEVELS.forEach((l, i) => { if (y > this.groups[i].lo && y < this.groups[i].hi) l.update?.(dt, t, this.ctxs[i], y); });
    return O;
  }
}

