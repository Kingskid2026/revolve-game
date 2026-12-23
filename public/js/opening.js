// The opening: one sheet of washi with a lantern behind it. The story is brushed on line by
// line while the light follows the brush. A painted spire stands at the right with the serpent
// going round it. Two sparks climb the spire, and where they stop the paper burns through
// onto the street, which has been running underneath all along.
//
// Clicking its Skip button burns it away at once. Nothing else skips it: see skip.js.
import { OPENING_TEXT } from './story.js';
import { holdForSkip } from './skip.js';

const SPIRE_X = 0.79; // across the sheet
const WRITE_FROM = 0.75;
const WORD_TIME = 0.215;
const STANZA_GAP = 0.5;
const LINGER = 0.55;
const BURN_TIME = 1.75;
const SKIP_BURN = 0.24;

const VERT = 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}';

// Noise is only worked out once, into two textures. The game is still drawing underneath this
// during the burn, so the per-frame shader has to stay light on a laptop's GPU.
const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}
`;

const BAKE = `
precision highp float;
varying vec2 v;
uniform float uAsp, uWhich;
${NOISE}
void main(){
  vec2 p=vec2(v.x*uAsp,v.y);
  if(uWhich<.5){
    float cloud=fbm(p*3.2);
    // Washi: long fibres lying every which way, not a weave.
    vec2 a=mat2(.86,.5,-.5,.86)*p, b=mat2(.5,-.86,.86,.5)*p, c=mat2(.97,-.24,.24,.97)*p;
    float warp=fbm(p*5.)*2.4;
    float f1=smoothstep(.63,.86,vn(a*vec2(9.,120.)+warp));
    float f2=smoothstep(.63,.86,vn(b*vec2(9.,120.)-warp));
    float f3=smoothstep(.66,.9,vn(c*vec2(14.,190.)+warp*.6));
    float pulp=fbm(p*38.);
    float fibre=clamp(pulp*.72+(f1+f2+f3)*.13,0.,1.);
    float fleck=smoothstep(.76,.92,vn(a*vec2(30.,240.)));
    gl_FragColor=vec4(cloud,fibre,fleck,fbm(p*6.5+3.));
  } else {
    gl_FragColor=vec4(vn(p*vec2(22.,64.)),vn(p*vec2(70.,210.)),vn(p*vec2(40.,16.)),vn(p*170.));
  }
}`;

const FRAG = `
precision highp float;
varying vec2 v;
uniform float uAsp, uT, uRead, uFade, uBurn, uLampR, uSparkOn, uSpireX;
uniform vec2 uLamp, uOrigin, uSpark;
uniform sampler2D uInk, uReveal, uPaint, uN0, uN1;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}

void main(){
  vec2 p=vec2(v.x*uAsp,v.y);
  vec4 n0=texture2D(uN0,v);
  vec4 n1=texture2D(uN1,v);

  // Paper. In the dark it's a dusty teal. Near the lantern, warm and lit through.
  float dl=length(p-uLamp*vec2(uAsp,1.));
  float lit=exp(-dl*dl/(uLampR*uLampR));
  vec3 cool=vec3(.70,.695,.625)+(n0.r-.5)*.1;
  vec3 warm=vec3(.99,.94,.81);
  vec3 col=mix(cool,warm,clamp(lit*1.15,0.,1.));
  col*=1.+(n0.g-.42)*(.09+.1*lit);
  col+=n0.b*(.02+.05*lit);
  vec2 q=v-.5;
  col*=1.-smoothstep(.34,.95,length(q*vec2(1.,1.15)))*.44;

  // It's a sheet like the slips in the game, torn at its edges, on ink.
  vec2 fromEdge=min(v,1.-v)*vec2(uAsp,1.);
  float torn=min(fromEdge.x,fromEdge.y)-.012-(n0.a-.5)*.022-(n1.a-.5)*.005;
  col=mix(col,vec3(.97,.94,.86),smoothstep(.004,.0,torn)*.8);
  col=mix(vec3(.055,.05,.08),col,smoothstep(-.001,.001,torn));

  // The painting, baked once, with the brush's dryness on top of it.
  vec4 paint=texture2D(uPaint,v);
  vec3 painted=paint.rgb*(.8+.45*lit);
  col=mix(col,painted,paint.a*(.84+.16*n1.r));

  // Rain under the mist, around the spire only: the left of the sheet is for reading.
  float rainZone=smoothstep(.58,.68,v.x)*smoothstep(.5,.66,v.y);
  if(rainZone>0.){
    float rx=(p.x+p.y*.035)*260.;
    float column=floor(rx);
    float here=step(.86,h21(vec2(column,3.)));
    float fall=fract(p.y*2.1-uT*(1.2+h21(vec2(column,9.))*.8)+h21(vec2(column,5.)));
    float streak=here*smoothstep(.72,.98,fall)*smoothstep(.5,.2,abs(fract(rx)-.5));
    col=mix(col,vec3(.09,.1,.17),streak*rainZone*.42);
  }

  // The serpent. Seen from the side a helix is a sine wave, so this is one curve, not a loop
  // over vertebrae. It thins toward both ends, and passes behind the spire on the far side.
  float sy=clamp((v.y-.055)/.86,0.,1.);
  float cx=uSpireX*uAsp;
  float rad=.042+.122*pow(sy,1.5);
  float drad=.122*1.5*pow(max(sy,.001),.5)/.86;
  float turns=4.4;
  float ph=sy*turns*6.2832-uT*.62;
  float along=rad*sin(ph);
  float slope=drad*sin(ph)+rad*cos(ph)*turns*6.2832/.86;
  float ds=abs(p.x-cx-along)/sqrt(1.+slope*slope);
  if(ds<.05){
    float front=cos(ph);
    float taper=smoothstep(0.,.12,sy)*(1.-smoothstep(.8,.92,sy));
    float seg=fract(ph/6.2832*12.);
    float ribbed=.76+.24*smoothstep(.0,.3,seg)*smoothstep(1.,.62,seg);
    float w=(.0048+.0112*pow(sy,.8))*taper*ribbed*(front>0.?1.:.82);
    float rough=(n1.a-.5)*.0018;
    float body=smoothstep(w+.0014,w-.0006,ds+rough)*smoothstep(.02,.2,taper);
    float core=smoothstep(w*.72,w*.42,ds+rough);
    float gap=smoothstep(.0,.07,seg)*smoothstep(1.,.93,seg);
    float vis=front>0.?1.:.55*(1.-smoothstep(.1,.7,paint.a));
    vec3 bone=mix(vec3(.055,.05,.08),vec3(.96,.91,.79)*(.82+.3*lit),core*gap);
    col=mix(col,bone,body*vis);
  }

  // Two sparks on the climb.
  vec2 sa=p-uSpark*vec2(uAsp,1.)-vec2(.007,0.);
  vec2 sb=p-uSpark*vec2(uAsp,1.)+vec2(.007,0.);
  float sparks=(exp(-dot(sa,sa)*42000.)+exp(-dot(sb,sb)*42000.))*uSparkOn;
  float aura=exp(-dot(sa,sa)*900.)*uSparkOn;
  col=mix(col,vec3(1.,.9,.62),clamp(sparks*1.2,0.,1.));
  col+=vec3(1.,.55,.2)*aura*.24;

  // The ink goes on along the line, wet edge first.
  float cov=texture2D(uInk,v).r;
  if(cov>0.){
    float rv=texture2D(uReveal,v).r;
    float wet=uRead+(n1.b-.5)*.006;
    float down=smoothstep(rv-.009,rv,wet);
    col=mix(col,vec3(.063,.056,.094),cov*down*(.9+.1*n1.g));
  }

  // Burning through, from where the sparks stopped.
  float a=1.;
  if(uBurn>0.){
    vec2 o=(v-uOrigin)*vec2(uAsp,1.);
    float d=length(o)+(n0.a-.5)*.34;
    float r=uBurn*2.1-.12;
    a=smoothstep(r-.004,r+.004,d);
    float scorch=smoothstep(r+.2,r+.008,d);
    float ember=smoothstep(r+.042,r+.002,d);
    col=mix(col,vec3(.075,.045,.04),scorch*.94);
    col+=vec3(1.5,.62,.14)*ember*ember*(.7+.5*n1.g);
  }
  a*=uFade;
  gl_FragColor=vec4(col*a,a);
}`;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Half-width of the spire, as a share of the sheet's height, at a height down the sheet.
const spireHalf = (y) => 0.012 + 0.098 * Math.pow(Math.max(0, (y - 0.05) / 0.95), 1.45);

// Spire, far ridges, cloud bands and the roofs of the city. Done once, in washes.
function paintSheet(W, H, ratio) {
  const c = document.createElement('canvas');
  c.width = Math.round(W * ratio);
  c.height = Math.round(H * ratio);
  const g = c.getContext('2d');
  g.scale(ratio, ratio);
  const r = rng(11);
  const X = SPIRE_X * W;

  // Far ridges: pale washes either side, the only colour besides ink.
  const ridge = (base, rough, fill, from, to) => {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(from * W, H);
    for (let i = 0; i <= 28; i++) {
      const k = i / 28;
      const x = (from + (to - from) * k) * W;
      const hump = Math.sin(k * Math.PI);
      g.lineTo(x, H * (base - hump * rough * (0.6 + r() * 0.5)));
    }
    g.lineTo(to * W, H);
    g.closePath();
    g.fill();
  };
  g.filter = `blur(${(H * 0.004).toFixed(1)}px)`;
  ridge(0.92, 0.3, 'rgba(206,140,158,0.34)', 0.54, 1.05);
  ridge(0.96, 0.2, 'rgba(84,128,146,0.5)', 0.6, 1.05);
  g.filter = 'none';

  // The spire: a few overlapping washes, each a little narrower and darker.
  const wash = (grow, fill, jag) => {
    g.fillStyle = fill;
    g.beginPath();
    const steps = 54;
    const left = [];
    const right = [];
    for (let i = 0; i <= steps; i++) {
      const y = 0.035 + (i / steps) * 0.965;
      const w = spireHalf(y) * H * grow;
      left.push([X - w * (1 + (r() - 0.5) * jag), y * H]);
      right.push([X + w * (1 + (r() - 0.5) * jag), y * H]);
    }
    g.moveTo(left[0][0], left[0][1]);
    for (const p of left) g.lineTo(p[0], p[1]);
    for (const p of right.reverse()) g.lineTo(p[0], p[1]);
    g.closePath();
    g.fill();
  };
  g.filter = `blur(${(H * 0.0024).toFixed(1)}px)`;
  wash(1.34, 'rgba(58,66,92,0.5)', 0.28);
  g.filter = `blur(${(H * 0.001).toFixed(1)}px)`;
  wash(1.02, 'rgba(28,29,46,0.86)', 0.16);
  wash(0.62, 'rgba(14,13,24,0.8)', 0.12);
  g.filter = 'none';

  // Tiers: a curved roof every so often, wider than the spire, dipping at the middle.
  g.strokeStyle = 'rgba(12,11,20,0.94)';
  g.lineCap = 'round';
  for (let y = 0.075; y < 0.93; y += 0.042 + y * 0.016) {
    const w = spireHalf(y) * H * 1.36 + H * 0.007;
    const py = y * H;
    const lift = w * 0.17;
    g.lineWidth = Math.max(1.2, H * (0.0016 + y * 0.0034));
    g.beginPath();
    g.moveTo(X - w, py - lift);
    g.quadraticCurveTo(X - w * 0.55, py + lift * 0.3, X, py + lift * 0.1);
    g.quadraticCurveTo(X + w * 0.55, py + lift * 0.3, X + w, py - lift);
    g.stroke();
    // Lit windows under the eaves, amber and the street's teal.
    const n = Math.round(w / (H * 0.016));
    for (let i = 0; i < n; i++) {
      if (r() < 0.55) continue;
      const wx = X - w * 0.62 + (i / Math.max(1, n - 1)) * w * 1.24;
      g.fillStyle = r() < 0.72 ? 'rgba(255,184,104,0.9)' : 'rgba(92,232,232,0.82)';
      g.fillRect(wx, py + lift + H * 0.0035, H * 0.0034, H * 0.0058);
    }
  }

  // Cloud bands wipe across it: this is what no one has seen past.
  g.globalCompositeOperation = 'destination-out';
  const band = (y, thick, reach, strength) => {
    for (let i = 0; i < 26; i++) {
      const ox = X + (r() - 0.5) * reach * W;
      const oy = y * H + (r() - 0.5) * thick * H;
      const rx = (0.04 + r() * 0.1) * W;
      const ry = (0.009 + r() * 0.022) * H;
      g.save();
      g.translate(ox, oy);
      g.scale(rx, ry);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, `rgba(0,0,0,${strength})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  };
  band(0.27, 0.05, 0.5, 0.62);
  band(0.5, 0.075, 0.62, 0.84);
  band(0.71, 0.04, 0.6, 0.4);
  g.globalCompositeOperation = 'source-over';

  // The city at its foot: a dark rank of roofs along the bottom of the painting.
  g.fillStyle = 'rgba(14,13,24,0.95)';
  g.beginPath();
  let x = 0.56 * W;
  g.moveTo(x, H);
  while (x < W * 1.02) {
    const w = (0.018 + r() * 0.03) * W;
    const k = Math.min(1, (x - 0.56 * W) / (0.1 * W));
    const top = H * (1 - (0.02 + r() * 0.075) * k);
    g.lineTo(x, top);
    g.quadraticCurveTo(x + w * 0.5, top + H * 0.012, x + w, top - H * 0.004);
    g.lineTo(x + w, top + H * 0.02);
    x += w;
  }
  g.lineTo(W * 1.02, H);
  g.closePath();
  g.fill();
  for (let i = 0; i < 44; i++) {
    const wx = (0.62 + r() * 0.38) * W;
    g.fillStyle = r() < 0.5 ? 'rgba(92,232,232,0.72)' : r() < 0.6 ? 'rgba(255,92,190,0.66)' : 'rgba(255,184,104,0.84)';
    g.fillRect(wx, H * (0.955 + r() * 0.035), H * 0.0038, H * 0.0058);
  }

  // The maker's seal, low on the paper.
  const size = H * 0.042;
  const sx = 0.585 * W;
  const sy = 0.885 * H;
  g.fillStyle = '#d8402a';
  g.beginPath();
  g.moveTo(sx, sy + 1);
  g.lineTo(sx + size - 1, sy);
  g.lineTo(sx + size, sy + size - 1);
  g.lineTo(sx + 1, sy + size);
  g.closePath();
  g.fill();
  g.fillStyle = '#efe7d3';
  g.font = `${(size * 0.76).toFixed(1)}px 'Yuji Seal', 'Yuji Syuku', serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('廻', sx + size / 2, sy + size * 0.54);
  return c;
}

// The words, and when each line's brush starts and stops.
function layout(W, H) {
  const stanzas = OPENING_TEXT;
  const maxWidth = W * 0.54;
  const lines = [];
  const probe = document.createElement('canvas').getContext('2d');
  let size = Math.max(19, Math.min(H * 0.054, W * 0.031));
  const font = (s) => `${s.toFixed(1)}px 'Yuji Syuku', 'Noto Serif', Georgia, serif`;
  probe.font = font(size);
  const widest = Math.max(...stanzas.flat().map((l) => probe.measureText(l).width));
  if (widest > maxWidth) size *= maxWidth / widest;

  const lineH = size * 1.42;
  const gap = size * 1.3;
  const last = stanzas.length - 1;
  const lastSize = size * 1.22;
  const total = stanzas.reduce((sum, s, i) => sum + s.length * (i === last ? lastSize * 1.3 : lineH) + (i < last ? gap : 0), 0);
  let y = Math.max(H * 0.06, (H - total) * 0.42) + size;
  let t = WRITE_FROM;
  const left = W * 0.064;
  stanzas.forEach((stanza, si) => {
    const s = si === last ? lastSize : size;
    probe.font = font(s);
    if (si === last) y += size * 0.2;
    stanza.forEach((text) => {
      const width = probe.measureText(text).width;
      const words = text.split(' ').length;
      const dur = words * WORD_TIME + 0.08;
      lines.push({ text, x: left + si * W * 0.012, y, width, size: s, t0: t, t1: t + dur, stanza: si });
      t += dur;
      y += si === last ? s * 1.3 : lineH;
    });
    y += gap;
    t += si < last ? STANZA_GAP : 0;
  });
  return { lines, written: t, font };
}

function drawInk(W, H, ratio, plan) {
  const c = document.createElement('canvas');
  c.width = Math.round(W * ratio);
  c.height = Math.round(H * ratio);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.scale(ratio, ratio);
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  const r = rng(5);
  for (const l of plan.lines) {
    g.font = plan.font(l.size);
    // A hand doesn't sit on a ruler. Each word lands a hair off, with a little bleed.
    let x = l.x;
    for (const word of l.text.split(' ')) {
      const wy = l.y + (r() - 0.5) * l.size * 0.05;
      g.save();
      g.shadowColor = 'rgba(255,255,255,0.55)';
      g.shadowBlur = l.size * 0.05;
      g.translate(x, wy);
      g.rotate((r() - 0.5) * 0.012);
      g.fillText(word, 0, 0);
      g.restore();
      x += g.measureText(`${word} `).width;
    }
  }
  return c;
}

function drawReveal(W, H, plan, tMax) {
  const c = document.createElement('canvas');
  c.width = Math.round(W / 2);
  c.height = Math.round(H / 2);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.scale(0.5, 0.5);
  const grey = (t) => {
    const n = Math.round(Math.max(0, Math.min(1, t / tMax)) * 255);
    return `rgb(${n},${n},${n})`;
  };
  for (const l of plan.lines) {
    const grad = g.createLinearGradient(l.x, 0, l.x + l.width, 0);
    grad.addColorStop(0, grey(l.t0));
    grad.addColorStop(1, grey(l.t1));
    g.fillStyle = grad;
    g.fillRect(l.x - l.size, l.y - l.size * 1.05, l.width + l.size * 2, l.size * 1.5);
  }
  return c;
}

const smooth = (a, b, x) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

class PaperOpening {
  constructor({ onOpen, onDone, relock, paperVoice }) {
    this.onOpen = onOpen;
    this.onDone = onDone;
    this.relock = relock;
    this.paperVoice = paperVoice;
    this.rate = 1; // slower than 1 when the sheet is being read aloud
    this.t = 0;
    this.burn = -1;
    this.burnTime = BURN_TIME;
    this.active = false;
    this.opened = false;
    this.skipped = false;
    this.lamp = { x: 0.1, y: 0.2 };
  }

  // False if the browser won't give a second context: the game goes on without an opening.
  start() {
    const canvas = document.createElement('canvas');
    canvas.id = 'opening';
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return false;
    this.canvas = canvas;
    this.gl = gl;
    this.ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const prog = this.program(VERT, FRAG);
    this.bakeProg = this.program(VERT, BAKE);
    if (!prog || !this.bakeProg) return false;
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const name of ['uAsp', 'uT', 'uRead', 'uFade', 'uBurn', 'uLampR', 'uSparkOn', 'uSpireX', 'uLamp', 'uOrigin', 'uSpark', 'uInk', 'uReveal', 'uPaint', 'uN0', 'uN1']) {
      this.u[name] = gl.getUniformLocation(prog, name);
    }
    gl.uniform1i(this.u.uInk, 0);
    gl.uniform1i(this.u.uReveal, 1);
    gl.uniform1i(this.u.uPaint, 2);
    gl.uniform1i(this.u.uN0, 3);
    gl.uniform1i(this.u.uN1, 4);
    gl.uniform1f(this.u.uSpireX, SPIRE_X);
    this.tex = [0, 1, 2, 3, 4].map(() => gl.createTexture());
    this.fbo = gl.createFramebuffer();
    this.build();

    document.body.append(canvas);
    this.hold = holdForSkip({ onSkip: () => this.skip(), relock: this.relock });
    this.onResize = () => this.build();
    window.addEventListener('resize', this.onResize);
    this.active = true;
    this.last = performance.now();
    const loop = (now) => {
      if (!this.active) return;
      requestAnimationFrame(loop);
      this.frame(Math.min((now - this.last) / 1000, 0.05));
      this.last = now;
    };
    requestAnimationFrame(loop);
    // Read aloud if the voices are here: the brush keeps pace, and the sheet stays until they end.
    this.paperVoice?.()?.then?.((seconds) => {
      if (seconds > 0 && this.burn < 0) this.rate = Math.min(1, (this.burnAt - this.t) / seconds);
    }, () => {});
    return true;
  }

  program(vs, fs) {
    const gl = this.gl;
    const make = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(p));
      return null;
    }
    return p;
  }

  build() {
    const gl = this.gl;
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.canvas.width = Math.round(W * this.ratio);
    this.canvas.height = Math.round(H * this.ratio);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.uAsp, W / H);
    this.plan = layout(W, H);
    this.burnAt = this.plan.written + LINGER;
    this.tMax = this.burnAt + 1;
    this.W = W;
    this.H = H;
    const put = (i, source) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    put(0, drawInk(W, H, this.ratio, this.plan));
    put(1, drawReveal(W, H, this.plan, this.tMax));
    put(2, paintSheet(W, H, this.ratio));
    this.bake(3, 0);
    this.bake(4, 1);
    gl.useProgram(this.prog);
    gl.uniform1f(this.u.uLampR, 0.42);
  }

  bake(unit, which) {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.useProgram(this.bakeProg);
    gl.uniform1f(gl.getUniformLocation(this.bakeProg, 'uAsp'), this.W / this.H);
    gl.uniform1f(gl.getUniformLocation(this.bakeProg, 'uWhich'), which);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.tex[unit]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex[unit], 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // Where the brush is now, on the sheet.
  brush() {
    const { lines } = this.plan;
    let at = lines[0];
    for (const l of lines) if (this.t >= l.t0) at = l;
    const k = Math.max(0, Math.min(1, (this.t - at.t0) / (at.t1 - at.t0)));
    return { x: (at.x + at.width * k) / this.W, y: (at.y - at.size * 0.3) / this.H };
  }

  sparkY() {
    // They set off when "you" enters the story.
    const from = this.plan.lines.find((l) => l.stanza === OPENING_TEXT.length - 2)?.t0 ?? 0;
    const k = smooth(from, this.burnAt, this.t);
    return 0.965 + (0.47 - 0.965) * k;
  }

  frame(dt) {
    const gl = this.gl;
    this.t += dt * (this.burn < 0 ? this.rate : 1);
    const t = this.t;
    if (this.burn < 0 && t >= this.burnAt) this.ignite();
    if (this.burn >= 0) {
      this.burn += dt / this.burnTime;
      if (this.burn >= 1) {
        this.finish();
        return;
      }
    }

    // The light trails the brush, wandering a little, and goes to the sparks at the end.
    const b = this.brush();
    const spark = { x: SPIRE_X, y: this.sparkY() };
    const toSpark = smooth(this.plan.written - 0.1, this.burnAt, t);
    const wander = 0.012;
    const want = {
      x: b.x + (spark.x - b.x) * toSpark + Math.sin(t * 1.3) * wander,
      y: b.y + (spark.y - b.y) * toSpark + Math.sin(t * 1.9 + 1) * wander,
    };
    const k = 1 - Math.exp(-dt * 4.2);
    this.lamp.x += (want.x - this.lamp.x) * k;
    this.lamp.y += (want.y - this.lamp.y) * k;
    const flicker = 1 + Math.sin(t * 11.3) * 0.022 + Math.sin(t * 23.7 + 2) * 0.016 + Math.sin(t * 5.1) * 0.03;

    const fadeIn = smooth(0, 0.42, t);
    gl.uniform1f(this.u.uT, t);
    gl.uniform1f(this.u.uRead, t / this.tMax);
    gl.uniform1f(this.u.uFade, fadeIn);
    gl.uniform1f(this.u.uBurn, this.burn < 0 ? 0 : Math.max(0.0001, this.burn * this.burn * 0.35 + this.burn * 0.65));
    gl.uniform1f(this.u.uLampR, 0.44 * flicker);
    gl.uniform2f(this.u.uLamp, this.lamp.x, this.lamp.y);
    gl.uniform2f(this.u.uSpark, spark.x, spark.y);
    gl.uniform2f(this.u.uOrigin, this.origin?.x ?? spark.x, this.origin?.y ?? spark.y);
    gl.uniform1f(this.u.uSparkOn, smooth(0, 0.6, t - (this.plan.lines.find((l) => l.stanza === OPENING_TEXT.length - 2)?.t0 ?? 0)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  ignite(origin) {
    if (this.burn >= 0) return;
    this.burn = 0;
    this.origin = origin ?? { x: SPIRE_X, y: this.sparkY() };
    this.hold?.stop(); // it's going by itself now: nothing else should be swallowed
    if (!this.opened) {
      this.opened = true;
      this.onOpen?.(this.skipped);
    }
  }

  // At once: the sheet burns off in under a quarter second, from wherever the light is.
  skip() {
    if (!this.active || this.skipped) return;
    this.skipped = true;
    this.burnTime = Math.min(this.burn < 0 ? SKIP_BURN : this.burnTime, SKIP_BURN);
    this.ignite({ x: this.lamp.x, y: this.lamp.y });
    window.removeEventListener('resize', this.onResize);
  }

  finish() {
    if (!this.active) return;
    this.active = false;
    this.hold?.stop();
    window.removeEventListener('resize', this.onResize);
    this.canvas.remove();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.onDone?.();
  }

  // True while the paper hides everything: the game needn't draw what no one can see.
  get covering() {
    return this.active && this.burn < 0 && this.t > 0.45;
  }

  // For tests.
  state() {
    return { t: this.t, burn: this.burn, active: this.active, skipped: this.skipped, opened: this.opened, burnAt: this.burnAt };
  }
}

// The one way in. Everything else only knows: it starts, it calls onOpen when play should begin
// to show through, and it calls onDone when it's gone. Returns null if nothing could start.
export function startOpening(hooks) {
  const opening = new PaperOpening(hooks);
  return opening.start() ? opening : null;
}
