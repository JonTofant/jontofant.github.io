/* ============================================================
   The 3D scene behind the opening and the closing of the page.

   Everything is generated here: the robot (proportions taken from the
   CAD render), the wet asphalt, the sky dome. Motion comes from
   window.robot (js/pendulum.js). The camera is driven by scroll: each
   element with data-shot is one framing in SHOTS, and the camera
   interpolates between the two nearest ones.
   ============================================================ */
import * as THREE from "./vendor/three.module.min.js";

const stage = document.getElementById("stage");
const shots = [...document.querySelectorAll("[data-shot]")];
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* az: degrees from side-on, el: elevation, d: distance, y: height looked at,
   sx/sy: where the robot sits, as a fraction of the screen from centre.
   m: overrides for tall, narrow screens. */
const SHOTS = {
  open:   { az: 33,  el: 3.0, d: 4.3, y: 0.46, fov: 30, sx: 0.20, sy: -0.14, night: 0, m: { d: 5.6, sx: 0.02, sy: -0.20 } },
  legs:   { az: 58,  el: 2.0, d: 2.25, y: 0.42, fov: 32, sx: -0.22, sy: -0.02, night: 0, m: { d: 3.6, sx: 0, sy: 0.22 } },
  wheels: { az: 20,  el: 4.0, d: 1.55, y: 0.20, fov: 32, sx: 0.24, sy: -0.06, night: 0, m: { d: 2.6, sx: 0, sy: 0.24 } },
  brain:  { az: 38,  el: 34,  d: 2.3, y: 0.55, fov: 32, sx: -0.22, sy: 0.02, night: 0, m: { d: 3.6, sx: 0, sy: 0.22 } },
  lab:    { az: 9,   el: 5.0, d: 6.2, y: 0.50, fov: 30, sx: 0, sy: -0.02, night: 0, m: { d: 7.2, sx: 0, sy: -0.02 } },
  end:    { az: -32, el: 2.6, d: 4.4, y: 0.46, fov: 30, sx: 0.22, sy: -0.12, night: 1, m: { d: 5.8, sx: 0, sy: -0.20 } }
};

const DAWN = {
  glow: "#fff0cf", mist: "#ecd9ba",
  sun: "#ffd9a0", sunI: 5.2, fill: "#a9c6d6", fillI: 0.75, env: 0.85, stars: 0, at: [-0.44, 0.185, -0.9]
};
const NIGHT = {
  glow: "#b9603c", mist: "#2c3c49",
  sun: "#ff9560", sunI: 3.2, fill: "#a4b6c6", fillI: 0.8, env: 0.9, stars: 1, at: [0.62, 0.115, -0.8]
};

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
} catch (e) {
  document.documentElement.classList.add("no-webgl");   // shows the still image instead
}
if (renderer) start();

function start() {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 900);
  const SUN = new THREE.Vector3();

  /* deterministic noise, so the poster image matches the live scene */
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const NOISE = `
    float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
      return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= .5; } return s; }`;

  /* ---------------- sky and city: a panorama rendered offline by tools/city.c,
     with this scene's sun, wrapped round a dome ---------------- */
  const col = () => ({ value: new THREE.Color() });
  const U = { glow: col(), mist: col(), pano: { value: null }, hot: { value: 0 },
              stars: { value: 0 }, time: { value: 0 }, sun: { value: SUN } };
  const PANO = `uniform sampler2D pano;
    vec3 backdrop(vec3 n){ return texture2D(pano, vec2(atan(n.x, -n.z)/6.2831853 + .5, clamp((asin(clamp(n.y, -1., 1.))*57.29578 + 10.)/52., .001, .999))).rgb; }`;
  const plain = new THREE.DataTexture(new Uint8Array([200, 205, 192, 255]), 1, 1);
  plain.colorSpace = THREE.SRGBColorSpace; plain.needsUpdate = true;
  const panos = [plain, plain];
  U.pano.value = plain;

  const world = new THREE.Group();          // follows the robot; the city never arrives
  scene.add(world);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(850, 64, 40),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: U,
      vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `varying vec3 d; uniform vec3 glow, mist, sun; uniform float stars, time, hot; ${PANO} ${NOISE}
        void main(){
          vec3 n = normalize(d), c = backdrop(n);
          float s = max(dot(n, sun), 0.), az = atan(n.x, -n.z);
          c += hot * glow * 9. * smoothstep(.996, .999, s);            /* only for lighting the robot */
          vec2 g = vec2(az, asin(n.y))*90.; float r = h21(floor(g));
          c += .6 * stars * step(.985, r) * smoothstep(.16, .02, length(fract(g)-.5)) * smoothstep(.35, .6, n.y) * (r-.98)*30.;
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
          gl_FragColor.rgb += (h21(gl_FragCoord.xy + fract(time)*61.) - .5) * .014;      /* grain: no banding in the gradients */
        }`
    }));
  sky.renderOrder = -10;
  world.add(sky);

  /* ---------------- ground: damp asphalt ---------------- */
  const tex = (size, paint, srgb) => {
    const c = document.createElement("canvas"); c.width = c.height = size;
    paint(c.getContext("2d"), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const grit = tex(1024, (c, n) => {
    c.fillStyle = "#777"; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 52000; i++) {
      const v = 60 + rnd() * 150 | 0, r = 0.6 + rnd() * 1.9;
      c.fillStyle = `rgb(${v},${v},${v})`;
      c.beginPath(); c.arc(rnd() * n, rnd() * n, r, 0, 7); c.fill();
    }
  });
  const DECK = window.course.deck, TILE = 1.6, DW = DECK.x1 - DECK.x0, DD = DECK.z1 - DECK.z0;
  grit.repeat.set(DW / TILE, DD / TILE);
  /* the puddles are real mirrors: the scene is drawn once more from below */
  const mirror = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 2 });
  const mirrorCam = new THREE.PerspectiveCamera(), mirrorVP = new THREE.Matrix4();
  const groundMat = new THREE.MeshStandardMaterial({ color: "#59605f", map: grit, bumpMap: grit, bumpScale: 0.7, roughness: 1 });
  groundMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {  uMirror: { value: mirror.texture }, uMVP: { value: mirrorVP } });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 wp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nwp = (modelMatrix * vec4(position, 1.)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 wp; uniform sampler2D uMirror; uniform mat4 uMVP; ${NOISE}
        float wet(){ return smoothstep(.47, .60, fbm(wp.xz*vec2(.42, .75) + 3.7)); }`)
      .replace("#include <map_fragment>", `#include <map_fragment>
        float far = length(wp - cameraPosition), w = mix(wet(), .55, smoothstep(35., 150., far)); diffuseColor.rgb *= mix(1., .42, w) * (.8 + .4*fbm(wp.xz*.9));
        /* the seam between two pours, like the yard it was filmed in */
        float seam = abs(wp.z + 1.9 + wp.x*.22 + .05*vn(wp.xz*4.));
        diffuseColor.rgb *= mix(.35, 1., smoothstep(.02, .06, seam));`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(.86, .13, w);")
      .replace("#include <normal_fragment_maps>", "vec3 flatN = normal;\n#include <normal_fragment_maps>\nnormal = normalize(mix(normal, flatN, w*.93));")
      .replace("#include <tonemapping_fragment>", `#include <tonemapping_fragment>
        vec3 dir = wp - cameraPosition; float dist = length(dir);
        vec4 mp = uMVP * vec4(wp, 1.);
        vec2 ripple = (vec2(vn(wp.xz*vec2(7., 22.)), vn(wp.zx*vec2(22., 7.) + 9.)) - .5) * .007;
        vec3 seen = texture2D(uMirror, mp.xy/mp.w*.5 + .5 + ripple).rgb;
        float graze = pow(1. - clamp(-dir.y/dist, 0., 1.), 3.);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, seen, w*mix(.12, .86, graze));
`);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(DW, DD), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((DECK.x0 + DECK.x1) / 2, 0, (DECK.z0 + DECK.z1) / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  /* painted ticks: every half metre, long at whole metres, cross at home */
  const paint = new THREE.MeshStandardMaterial({ color: "#d9dcd2", roughness: 0.8, transparent: true, opacity: 0.62, polygonOffset: true, polygonOffsetFactor: -2 });
  const flat = (w, h) => new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2);
  const TICKS = 81, ticks = new THREE.InstancedMesh(flat(0.022, 1), paint, TICKS);
  ticks.receiveShadow = true; ticks.frustumCulled = false; scene.add(ticks);
  const homeMark = new THREE.Group();
  [[0.5, 0.045, 0], [0.045, 0.5, 0]].forEach(([w, h]) => {
    const m = new THREE.Mesh(flat(w, h), new THREE.MeshStandardMaterial({ color: "#dfe14a", roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.receiveShadow = true; homeMark.add(m);
  });
  homeMark.position.y = 0.002; scene.add(homeMark);

  /* ---------------- robot ---------------- */
  const std = (color, roughness, metalness = 0, extra) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const M = {
    plate: std("#1b1f21", 0.38, 0.3), link: std("#23282a", 0.34, 0.4), motor: std("#262b2d", 0.5, 0.3),
    rubber: std("#161818", 0.8), steel: std("#aeb4b5", 0.28, 0.95), yellow: std("#c9cc22", 0.42, 0.15),
    pcb: std("#1d6b45", 0.5), white: std("#dfe3e2", 0.5), red: std("#c22a1c", 0.4), gold: std("#d9a92c", 0.35, 0.7),
    led: new THREE.MeshBasicMaterial({ color: "#9dffb8" })
  };
  const mesh = (g, m, x = 0, y = 0, z = 0, parent) => {
    const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true;
    if (parent) parent.add(o); return o;
  };
  const disc = (r, h, seg = 48) => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2);
  const extrude = (shape, depth, bevel = 0.004) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 20 });
    g.translate(0, 0, -depth / 2 + bevel); return g;
  };
  const hole = (x, y, r) => new THREE.Path().absarc(x, y, r, 0, Math.PI * 2, true);
  const slot = (x, y, w, h) => { const p = new THREE.Path(), r = h / 2;
    p.absarc(x + w / 2 - r, y, r, -Math.PI / 2, Math.PI / 2, false); p.absarc(x - w / 2 + r, y, r, Math.PI / 2, Math.PI * 1.5, false); return p; };

  /* tapered link from (0,0) along +x */
  const linkGeo = (len, r0, r1, t) => {
    const a = Math.acos((r0 - r1) / len), s = new THREE.Shape();
    s.absarc(0, 0, r0, a, Math.PI * 2 - a, false);
    s.absarc(len, 0, r1, -a, a, false);
    s.closePath();
    for (let i = 0; i < 5; i++) { const q = i * Math.PI * 2 / 5; s.holes.push(hole(Math.cos(q) * r0 * 0.62, Math.sin(q) * r0 * 0.62, 0.005)); }
    return extrude(s, t);
  };
  const UP = 0.24, LOW = 0.42, HIP = 0.17, SIDE = 0.245;

  const robot = new THREE.Group(); robot.rotation.order = "YXZ"; scene.add(robot);      // origin at the axle, pitched by theta
  const body = new THREE.Group(); robot.add(body);        // origin at hip height

  { /* top plate with its perforations and cable slots */
    const s = new THREE.Shape(), a = 0.335, b = 0.27, c = 0.03;
    s.moveTo(-a + c, -b); s.lineTo(a - c, -b); s.lineTo(a, -b + c); s.lineTo(a, b - c); s.lineTo(a - c, b); s.lineTo(-a + c, b); s.lineTo(-a, b - c); s.lineTo(-a, -b + c); s.closePath();
    for (let i = 0; i < 5; i++) for (let j = 0; j < 7; j++) s.holes.push(hole(0.05 + i * 0.047, -0.14 + j * 0.047, 0.016));
    s.holes.push(slot(-0.13, 0.075, 0.2, 0.05), slot(-0.13, -0.045, 0.2, 0.05));
    const g = extrude(s, 0.018); g.rotateX(-Math.PI / 2);
    mesh(g, M.plate, 0, 0.135, 0, body);
    mesh(new THREE.BoxGeometry(0.012, 0.004, 0.36), M.white, -0.285, 0.146, 0, body);
    const bolt = disc(0.008, 0.006, 6).rotateX(Math.PI / 2);
    for (const x of [-0.25, 0, 0.25]) for (const z of [-0.24, 0.24]) mesh(bolt, M.steel, x, 0.147, z, body);
  }
  for (const side of [-1, 1]) {
    /* side plate: a beam with a belly between the two hips */
    const s = new THREE.Shape();
    s.moveTo(-0.33, 0.125); s.lineTo(0.33, 0.125); s.lineTo(0.33, 0.06); s.lineTo(0.27, 0.045); s.lineTo(0.235, -0.06);
    s.lineTo(0.12, -0.125); s.lineTo(-0.12, -0.125); s.lineTo(-0.235, -0.06); s.lineTo(-0.27, 0.045); s.lineTo(-0.33, 0.06); s.closePath();
    for (const x of [-0.06, 0.06]) for (const y of [-0.08, 0.0, 0.07]) s.holes.push(hole(x, y, 0.008));
    mesh(extrude(s, 0.03), M.plate, 0, 0, side * SIDE, body);
    for (const x of [-HIP, HIP]) {
      mesh(disc(0.092, 0.085), M.motor, x, 0, side * (SIDE - 0.062), body);
      mesh(disc(0.072, 0.02), M.link, x, 0, side * (SIDE - 0.112), body);
      const rib = new THREE.BoxGeometry(0.02, 0.012, 0.075);
      for (let i = 0; i < 16; i++) { const q = i * Math.PI / 8, o = mesh(rib, M.motor, x + Math.cos(q) * 0.092, Math.sin(q) * 0.092, side * (SIDE - 0.062), body); o.rotation.z = q + Math.PI / 2; }
    }
  }
  /* what is inside */
  mesh(new THREE.BoxGeometry(0.42, 0.014, 0.4), M.plate, 0, -0.1, 0, body);
  mesh(new THREE.BoxGeometry(0.34, 0.075, 0.13), M.white, 0.05, -0.05, 0, body);
  mesh(new THREE.BoxGeometry(0.3, 0.006, 0.22), M.pcb, 0, 0.055, 0, body);
  mesh(new THREE.BoxGeometry(0.05, 0.012, 0.05), M.motor, -0.05, 0.064, 0.02, body);
  for (const z of [-0.08, 0.08]) mesh(new THREE.BoxGeometry(0.16, 0.018, 0.012), M.gold, -0.02, 0.066, z, body);
  mesh(new THREE.BoxGeometry(0.05, 0.03, 0.06), M.gold, 0.13, 0.07, 0.03, body);
  for (const x of [-0.29, 0.29]) { const g = new THREE.CylinderGeometry(0.009, 0.009, SIDE * 2, 12).rotateX(Math.PI / 2); mesh(g, M.steel, x, 0.09, 0, body); }
  [[0.1, M.red, 0], [0.13, M.red, 0.03], [0.09, M.rubber, -0.04], [0.12, M.gold, -0.07]].forEach(([h, m, z]) => {
    const c = new THREE.CatmullRomCurve3([[0.2, -0.05, z], [0.285, -0.02, z + 0.02], [0.27, h - 0.04, z + 0.05], [0.13, 0.07, z + 0.03]].map(p => new THREE.Vector3(...p)));
    mesh(new THREE.TubeGeometry(c, 24, 0.0075, 8), m, 0, 0, 0, body);
  });
  const led = mesh(new THREE.SphereGeometry(0.009, 12, 8), M.led, 0.2, 0.064, -0.07, body);
  led.castShadow = false;

  /* legs: a five-bar per side, two driven links meeting at the wheel */
  const upperGeo = linkGeo(UP, 0.062, 0.05, 0.026), lowerGeo = linkGeo(LOW, 0.05, 0.058, 0.026);
  const legs = [], wheels = [], hubs = [];
  const lathe = [[0.052, -0.05], [0.112, -0.05], [0.128, -0.046], [0.136, -0.03], [0.1385, 0], [0.136, 0.03], [0.128, 0.046], [0.112, 0.05], [0.052, 0.05]].map(p => new THREE.Vector2(...p));
  const tyreGeo = new THREE.LatheGeometry(lathe, 96).rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    for (const fore of [-1, 1]) {
      const zU = side * (SIDE + 0.032), zL = side * (SIDE + (fore > 0 ? 0.062 : 0.004));
      const upper = mesh(upperGeo, M.link, 0, 0, zU, robot);
      const lower = mesh(lowerGeo, M.link, 0, 0, side * (SIDE + 0.062), robot);
      lower.position.z = fore > 0 ? side * (SIDE + 0.062) : side * (SIDE + 0.09);
      if (fore < 0) { upper.position.z = side * (SIDE + 0.034); }
      const knee = new THREE.Group(); robot.add(knee);
      mesh(disc(0.054, 0.014), fore > 0 ? M.yellow : M.link, 0, 0, side * (SIDE + (fore > 0 ? 0.083 : 0.11)), knee);
      mesh(disc(0.044, 0.02), fore > 0 ? M.yellow : M.motor, 0, 0, side * (SIDE + 0.047), knee);
      mesh(disc(0.02, 0.026, 24), M.motor, 0, 0, side * (SIDE + (fore > 0 ? 0.083 : 0.11)), knee);
      mesh(disc(0.009, 0.034, 6), M.steel, 0, 0, side * (SIDE + (fore > 0 ? 0.083 : 0.11)), knee);
      legs.push({ side, fore, upper, lower, knee });
    }
    const w = new THREE.Group(); w.position.z = side * (SIDE + 0.175); robot.add(w);
    mesh(tyreGeo, M.rubber, 0, 0, 0, w);
    const lug = new THREE.BoxGeometry(0.010, 0.012, 0.058), N = 40;
    const tread = new THREE.InstancedMesh(lug, M.rubber, N * 2), o = new THREE.Object3D();
    for (let i = 0; i < N * 2; i++) {
      const half = i % 2 ? 1 : -1, q = (i >> 1) / N * Math.PI * 2 + (half > 0 ? 0.03 : 0);
      o.rotation.set(0, 0, 0); o.position.set(Math.cos(q) * 0.1335, Math.sin(q) * 0.1335, half * 0.025);
      o.rotation.order = "ZXY"; o.rotation.z = q + Math.PI / 2; o.rotation.y = half * 0.55; o.rotation.x = -half * 0.13; o.updateMatrix(); tread.setMatrixAt(i, o.matrix);
    }
    tread.castShadow = true; w.add(tread);
    mesh(disc(0.106, 0.088), M.motor, 0, 0, 0, w);
    mesh(disc(0.05, 0.106), M.link, 0, 0, 0, w);
    const dots = new THREE.InstancedMesh(disc(0.0042, 0.004, 10), M.plate, 36);
    for (let i = 0; i < 36; i++) { const q = i / 36 * Math.PI * 2; o.rotation.set(0, 0, 0); o.position.set(Math.cos(q) * 0.093, Math.sin(q) * 0.093, side * 0.0445); o.updateMatrix(); dots.setMatrixAt(i, o.matrix); }
    w.add(dots);
    for (let i = 0; i < 5; i++) { const q = i / 5 * Math.PI * 2; mesh(disc(0.0065, 0.004, 6), M.steel, Math.cos(q) * 0.032, Math.sin(q) * 0.032, side * 0.054, w); }
    hubs.push(mesh(disc(0.062, 0.012), M.yellow, 0, 0, side * (SIDE + 0.112), robot));
    wheels.push(w);
  }

  /* ---------------- crane: origin where the slings meet the top plate ---------------- */
  const rig = new THREE.Group(); rig.visible = false; scene.add(rig);
  {
    const rod = (a, b, t, m) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), o = mesh(new THREE.CylinderGeometry(t, t, A.distanceTo(B), 10), m, 0, 0, 0, rig);
      o.position.copy(A).add(B).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize());
    };
    for (const x of [-0.25, 0.25]) for (const z of [-0.24, 0.24]) { rod([x, 0, z], [0, 0.42, 0], 0.007, M.red); mesh(new THREE.SphereGeometry(0.016, 12, 8), M.steel, x, 0, z, rig); }
    mesh(new THREE.TorusGeometry(0.04, 0.012, 10, 28, 4.6), M.steel, 0, 0.45, 0, rig).rotation.z = -1.4;
    mesh(new THREE.BoxGeometry(0.17, 0.2, 0.1), M.yellow, 0, 0.6, 0, rig);
    mesh(disc(0.06, 0.12), M.motor, 0, 0.62, 0, rig);
    for (const x of [-0.035, 0.035]) rod([x, 0.7, 0], [x, 9, 0], 0.008, M.motor);
  }

  /* ---------------- light ---------------- */
  const sun = new THREE.DirectionalLight("#fff", 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.2, bottom: -1.6, near: 1, far: 22 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012; sun.shadow.radius = 3;
  const key = new THREE.DirectionalLight("#fff", 1);
  const fill = new THREE.HemisphereLight("#fff", "#3a3a34", 1);
  scene.add(sun, sun.target, key, key.target, fill);

  /* ---------------- drifting motes, catching the light ---------------- */
  const MN = 170, motePos = new Float32Array(MN * 3), moteS = [];
  for (let i = 0; i < MN; i++) { motePos.set([(rnd() - 0.5) * 9, rnd() * 2.4, (rnd() - 0.6) * 9], i * 3); moteS.push(rnd() * 7); }
  const moteGeo = new THREE.BufferGeometry(); moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
  const dot = tex(64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "#fff"); g.addColorStop(0.3, "rgba(255,255,255,.5)"); g.addColorStop(1, "rgba(255,255,255,0)"); c.fillStyle = g; c.fillRect(0, 0, 64, 64); }, true);
  const moteMat = new THREE.PointsMaterial({ map: dot, size: 0.03, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const motes = new THREE.Points(moteGeo, moteMat); motes.frustumCulled = false; scene.add(motes);

  /* ---------------- dawn and dusk ---------------- */
  const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene();
  const ca = new THREE.Color(), cb = new THREE.Color();
  const blend = (target, k, t) => target.copy(ca.set(DAWN[k])).lerp(cb.set(NIGHT[k]), t);
  const num = (k, t) => DAWN[k] + (NIGHT[k] - DAWN[k]) * t;
  const envs = [null, null];
  /* desktops get the large panorama (index.html preloads the first one) */
  const file = matchMedia("(pointer: fine)").matches && renderer.capabilities.maxTextureSize >= 8192 ? "" : "-small";
  let ready = false, hour = 0;
  function fetchPano(t, then) {
    new THREE.TextureLoader().load(new URL(`../assets/scene/city-${t ? "dusk" : "dawn"}${file}.webp`, import.meta.url).href, x => {
      x.colorSpace = THREE.SRGBColorSpace; x.wrapS = THREE.RepeatWrapping; x.generateMipmaps = false; x.minFilter = THREE.LinearFilter;
      renderer.initTexture(x); panos[t] = x;
      setTime(t); U.hot.value = 1; envScene.add(sky);
      envs[t] = pmrem.fromScene(envScene, 0, 1, 900).texture;      // the sky also lights the robot
      U.hot.value = 0; world.add(sky); setTime(hour); then();
    }, undefined, then);
  }
  fetchPano(0, () => { ready = true; setTimeout(fetchPano, 2500, 1, () => {}); });
  world.add(sky); sky.renderOrder = -10;
  function setTime(t) {
    U.pano.value = panos[t > 0.5 ? 1 : 0];
    for (const k of ["glow", "mist"]) blend(U[k].value, k, t);
    SUN.set(...(t > 0.5 ? NIGHT : DAWN).at).normalize();
    U.stars.value = num("stars", t);
    blend(sun.color, "sun", t); sun.intensity = num("sunI", t);
    blend(fill.color, "fill", t); fill.intensity = num("fillI", t);
    blend(key.color, "fill", t); key.intensity = 3.4 + 2.2 * t;
    blend(moteMat.color, "glow", t);
    scene.environment = envs[t > 0.5 ? 1 : 0];
    scene.environmentIntensity = num("env", t);
  }

  /* ---------------- obstacle course (layout in js/course.js) ---------------- */
  const course3d = new THREE.Group(); course3d.visible = false; scene.add(course3d);
  const wood = tex(512, (c, n) => {
    c.fillStyle = "#b88a57"; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 900; i++) {
      c.strokeStyle = `rgba(${rnd() > 0.5 ? "70,42,18" : "235,196,140"},${0.05 + rnd() * 0.13})`; c.lineWidth = 0.5 + rnd() * 1.6;
      const y = rnd() * n, b = (rnd() - 0.5) * 14; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(n * 0.3, y + b, n * 0.7, y - b, n, y); c.stroke();
    }
    c.strokeStyle = "rgba(40,22,8,.75)"; c.lineWidth = 5; c.strokeRect(2, 2, n - 4, n - 4);
  }, true);
  const ply = std("#ffffff", 0.62, 0, { map: wood }), beamMat = std("#e4e7df", 0.5);
  for (const s of window.course.solids) {
    if (s.kind === "wall") continue;                       // part of the roof, below
    const g = new THREE.Group(); g.position.set(s.x, 0, s.z); g.rotation.y = s.a; course3d.add(g);
    if (s.kind === "ramp") {
      const sh = new THREE.Shape(); sh.moveTo(-s.l / 2, 0); sh.lineTo(s.l / 2, 0); sh.lineTo(s.l / 2, s.h); sh.closePath();
      mesh(new THREE.ExtrudeGeometry(sh, { depth: s.w, bevelEnabled: false }).translate(0, 0, -s.w / 2), ply, 0, 0, 0, g);
      const tilt = Math.atan2(s.h, s.l);                   // painted run-up stripes
      for (const z of [-1, 1]) { const m = mesh(new THREE.BoxGeometry(Math.hypot(s.l, s.h), 0.006, 0.05), M.yellow, 0, s.h / 2 + 0.002, z * (s.w / 2 - 0.05), g); m.rotation.z = tilt; }
    } else if (s.kind === "beam") {
      mesh(new THREE.BoxGeometry(s.l, 0.09, s.w), beamMat, 0, s.h - 0.045, 0, g);
      for (const z of [-1, 1]) mesh(new THREE.BoxGeometry(s.l + 0.06, s.h, 0.1), M.yellow, 0, s.h / 2 - 0.002, z * (s.w / 2 - 0.05), g);
    } else {
      mesh(new THREE.BoxGeometry(s.l, s.h, s.w), ply, 0, s.h / 2, 0, g);
    }
  }
  const spoolMeshes = window.course.spools.map(() => {
    const g = new THREE.Group(); course3d.add(g);
    const cyl = (r, h, y, m) => mesh(new THREE.CylinderGeometry(r, r, h, 40), m, 0, y, 0, g);
    cyl(0.17, 0.012, 0.006, M.motor); cyl(0.17, 0.012, 0.114, M.motor); cyl(0.12, 0.1, 0.06, M.red); cyl(0.045, 0.004, 0.121, M.steel);
    return g;
  });
  const pulleyMeshes = window.course.pulleys.map(q => {
    const g = new THREE.Group(); g.position.set(q.x, q.y, q.z); course3d.add(g);
    const lit = std("#dfe14a", 0.4, 0.1, { emissive: "#dfe14a", emissiveIntensity: 0.55 });
    const s = new THREE.Shape(); s.absarc(0, 0, 0.17, 0, Math.PI * 2, false); s.holes.push(hole(0, 0, 0.06));
    for (let i = 0; i < 5; i++) s.holes.push(hole(Math.cos(i * 1.2566) * 0.113, Math.sin(i * 1.2566) * 0.113, 0.022));
    mesh(extrude(s, 0.05), lit, 0, 0, 0, g);
    return g;
  });
  function poseCourse(p, dt) {
    const C = window.course;
    C.origin.x = C.origin.z = 0;
    course3d.position.set(C.origin.x, 0, C.origin.z);
    course3d.visible = !!cam && cam.night > 0.5;
    if (!course3d.visible) return;
    C.spools.forEach((q, i) => { spoolMeshes[i].position.set(q.x, 0, q.z); spoolMeshes[i].rotation.y = q.a; });
    C.pulleys.forEach((q, i) => {
      const g = pulleyMeshes[i];
      if (!calm) g.rotation.y += dt * 1.6;
      const size = Math.max(0, Math.min(1, g.scale.x + (q.got ? -5 : 5) * dt)) || 1e-4;
      g.scale.setScalar(size); g.visible = size > 0.01;
    });
  }

  /* ---------------- the roof ---------------- */
  const roof = new THREE.Group(); scene.add(roof);
  const concrete = tex(512, (c, n) => {
    c.fillStyle = "#8f908b"; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 5200; i++) { const v = 95 + rnd() * 90 | 0; c.fillStyle = `rgba(${v},${v},${v - 5},${0.05 + rnd() * 0.16})`; const q = 1 + rnd() * rnd() * 26; c.fillRect(rnd() * n, rnd() * n, q, q * (0.4 + rnd())); }
    for (let i = 0; i < 70; i++) { const x = rnd() * n, g = c.createLinearGradient(0, 0, 0, n * (0.3 + rnd() * 0.7)); g.addColorStop(0, "rgba(30,30,28,.28)"); g.addColorStop(1, "rgba(30,30,28,0)"); c.fillStyle = g; c.fillRect(x, 0, 1 + rnd() * 7, n); }
    c.fillStyle = "rgba(20,20,20,.55)"; c.fillRect(0, 0, 3, n);                     // panel joint
  }, true);
  const wallMat = std("#a9aaa4", 0.92, 0, { map: concrete }), steel = std("#6b7275", 0.45, 0.6), dark = std("#23282a", 0.7);
  const glow = new THREE.MeshBasicMaterial({ color: "#ffd9a0", toneMapped: false });
  const slab = (l, h, w, m, x, y, z, across = 2.4) => {    // box whose texture keeps its scale
    const g = new THREE.BoxGeometry(l, h, w), uv = g.attributes.uv, k = [w, w, l, l, l, l];
    for (let i = 0; i < 24; i++) uv.setX(i, uv.getX(i) * k[i >> 2] / across);
    return mesh(g, m, x, y, z, roof);
  };
  for (const s of window.course.solids) {
    if (s.part === "parapet") {
      slab(s.l, s.h, s.w, wallMat, s.x, s.h / 2, s.z);
      slab(s.l + 0.12, 0.05, s.w + 0.12, steel, s.x, s.h + 0.025, s.z);                 // coping
      const n = Math.round(Math.max(s.l, s.w) / 2), post = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.018, 0.4, 8), steel, n + 1), m = new THREE.Matrix4(), along = s.l > s.w;
      for (let i = 0; i <= n; i++) { const o = (i / n - 0.5) * Math.max(s.l, s.w); post.setMatrixAt(i, m.makeTranslation(s.x + (along ? o : 0), s.h + 0.22, s.z + (along ? 0 : o))); }
      roof.add(post);
      const rail = mesh(new THREE.CylinderGeometry(0.024, 0.024, Math.max(s.l, s.w), 10), steel, s.x, s.h + 0.42, s.z, roof);
      if (along) rail.rotation.z = Math.PI / 2; else rail.rotation.x = Math.PI / 2;
    } else if (s.part === "stairs") {
      slab(s.l, s.h, s.w, wallMat, s.x, s.h / 2, s.z); slab(s.l + 0.3, 0.14, s.w + 0.3, dark, s.x, s.h + 0.07, s.z);
      const f = s.z + s.w / 2;
      slab(1.05, 2.1, 0.06, std("#5c6a55", 0.6, 0.2), s.x - 1.1, 1.05, f + 0.01); slab(1.25, 2.2, 0.03, dark, s.x - 1.1, 1.1, f + 0.01);
      slab(0.5, 0.09, 0.14, glow, s.x - 1.1, 2.42, f + 0.07);
      slab(1.3, 0.7, 0.05, dark, s.x + 1.1, 1.9, f + 0.01); for (let i = 0; i < 6; i++) slab(1.24, 0.03, 0.09, steel, s.x + 1.1, 1.62 + i * 0.11, f + 0.02);
      mesh(new THREE.CylinderGeometry(0.02, 0.03, 3.4, 8), steel, s.x + 1.9, s.h + 1.7, s.z - 1, roof);
    } else if (s.part === "plant") {
      slab(s.l, s.h - 0.25, s.w, std("#9ca3a3", 0.55, 0.35), s.x, s.h / 2 + 0.125, s.z);
      for (const x of [-0.4, 0.4]) slab(0.12, 0.25, s.w * 0.9, dark, s.x + x * s.l, 0.125, s.z);
      for (let i = 0; i < 9; i++) slab(s.l * 0.42, 0.035, 0.05, dark, s.x - s.l * 0.24, 0.55 + i * (s.h - 0.85) / 9, s.z + s.w / 2 + 0.02);
      slab(s.l * 0.4, s.h - 0.7, 0.02, std("#8b9394", 0.5, 0.4), s.x + s.l * 0.25, s.h / 2 + 0.12, s.z + s.w / 2 + 0.01);
      for (const x of [-0.25, 0.25]) { const c = mesh(new THREE.CylinderGeometry(s.w * 0.36, s.w * 0.36, 0.2, 32), dark, s.x + x * s.l, s.h + 0.1, s.z, roof); c.castShadow = false; }
    }
  }
  /* lamp posts: lit at dusk */
  const lampGlass = new THREE.MeshBasicMaterial({ color: "#ffd9a0", toneMapped: false }), lampLights = [];
  window.course.lamps.forEach(([x, z], i) => {
    mesh(new THREE.CylinderGeometry(0.05, 0.075, 4.4, 14), dark, x, 2.2, z, roof); slab(0.34, 0.24, 0.34, wallMat, x, 0.12, z);
    slab(0.16, 0.07, 1.0, dark, x, 4.42, z + 0.4); slab(0.13, 0.02, 0.6, lampGlass, x, 4.375, z + 0.56);
    if (i && i < 4) { const l = new THREE.PointLight("#ffb566", 0, 16, 1.6); l.position.set(x, 4.2, z + 0.56); roof.add(l); lampLights.push(l); }
  });
  /* painted bays along both long sides */
  const white = new THREE.MeshStandardMaterial({ color: "#c9ccc3", roughness: 0.8, transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -2 });
  { const at = []; for (let x = -28; x <= 38; x += 2.75) { if (x < 1 || x > 9) at.push([x, -15.6]); at.push([x, 12.9]); }
    const lines = new THREE.InstancedMesh(flat(0.1, 5), white, at.length), m = new THREE.Matrix4();
    at.forEach(([x, z], i) => lines.setMatrixAt(i, m.makeTranslation(x, 0.0018, z))); lines.receiveShadow = true; roof.add(lines); }
  /* one mesh per material: far fewer draws, and the mirror draws everything twice */
  const byMat = new Map();
  for (const o of [...roof.children]) if (o.isMesh && !o.isInstancedMesh) { o.updateMatrix(); byMat.set(o.material, [...(byMat.get(o.material) || []), o]); roof.remove(o); }
  byMat.forEach((list, m) => {
    const pos = [], nor = [], uv = [], idx = [];
    for (const o of list) {
      const g = o.geometry.clone().applyMatrix4(o.matrix), base = pos.length / 3;
      for (const v of g.attributes.position.array) pos.push(v); for (const v of g.attributes.normal.array) nor.push(v); for (const v of g.attributes.uv.array) uv.push(v);
      for (const v of g.index.array) idx.push(v + base);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    mesh(g, m, 0, 0, 0, roof);
  });
  const lightRoof = () => {
    const t = hour > 0.5 ? 1 : 0;
    lampGlass.color.set(t ? "#ffe2b4" : "#8f9391"); glow.color.set(t ? "#ffd9a0" : "#c9c6b8");
    for (const l of lampLights) l.intensity = 26 * t;
  };
  lightRoof();

  /* ---------------- pose ---------------- */
  const knee = (hx, hy, fore) => {                       // circle intersection, bent outwards
    const d = Math.min(Math.hypot(hx, hy), UP + LOW - 1e-4), a = (LOW * LOW - UP * UP + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, LOW * LOW - a * a)), ux = hx / d, uy = hy / d;
    return [ux * a + fore * uy * h, uy * a - fore * ux * h];
  };
  let camX = 0, camZ = 0;
  function pose(dt) {
    const p = window.robot.pose();
    robot.position.set(p.x, 0.14 + p.axle, p.z);
    robot.rotation.z = -p.th;
    robot.rotation.y = p.yaw; robot.rotation.x = p.roll;
    body.position.y = p.leg;
    for (const L of legs) {
      const foot = -L.side * p.flex / 2, hx = L.fore * HIP, [kx, k] = knee(hx, p.leg - foot, L.fore), ky = k + foot;
      L.upper.position.x = hx; L.upper.position.y = p.leg; L.upper.rotation.z = Math.atan2(ky - p.leg, kx - hx);
      L.lower.position.x = kx; L.lower.position.y = ky; L.lower.rotation.z = Math.atan2(foot - ky, -kx);
      L.knee.position.set(kx, ky, 0);
    }
    wheels.forEach((w, i) => { w.rotation.z = -p.phi - (i ? 1 : -1) * p.turn + p.th; w.position.y = hubs[i].position.y = (i ? -1 : 1) * p.flex / 2; });
    M.led.color.set(p.phase === "balancing" ? "#9dffb8" : "#ff4a30");

    camX += (p.x - camX) * (1 - Math.exp(-dt * 3.2));
    camZ += (p.z - camZ) * (1 - Math.exp(-dt * 3.2));
    world.position.set(camX, 0, camZ);
    poseCourse(p, dt);
    const away = 1 - p.crane;
    rig.visible = p.crane > 0;
    rig.position.set(p.x + Math.sin(p.th) * (p.leg + 0.146), 0.14 + p.axle + Math.cos(p.th) * (p.leg + 0.146) + 3.2 * away * away, p.z);
    homeMark.position.x = p.home;
    const m = new THREE.Matrix4(), base = Math.round(camX);
    for (let i = 0; i < TICKS; i++) {
      const x = base + (i - 40) * 0.5, long = Math.abs(x % 1) < 0.01, h = long ? 0.3 : 0.14;
      m.makeScale(1, 1, h).setPosition(x, 0.0015, 0.95 + h / 2);
      ticks.setMatrixAt(i, m);
    }
    ticks.instanceMatrix.needsUpdate = true;
    const wide = course3d.visible;                         // take in the obstacles around the robot
    sun.target.position.set(p.x, 0.3, p.z + 0.3); sun.position.copy(sun.target.position).addScaledVector(SUN, wide ? 26 : 11);
    if (wide !== sun.shadow.wide) {
      sun.shadow.wide = wide;
      Object.assign(sun.shadow.camera, wide ? { left: -9, right: 9, top: 4, bottom: -4, far: 60 } : { left: -2.6, right: 2.6, top: 2.2, bottom: -1.6, far: 22 });
      sun.shadow.camera.updateProjectionMatrix();
    }
  }

  /* ---------------- camera from scroll ---------------- */
  const KEYS = ["az", "el", "d", "y", "fov", "sx", "sy", "night"];
  const narrow = () => innerWidth < 760 || innerWidth / innerHeight < 0.9;
  const shot = el => { const s = SHOTS[el.dataset.shot]; return narrow() ? { ...s, ...s.m } : s; };
  function wanted() {
    const c = innerHeight / 2, mids = shots.map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 - c; });
    let i = mids.findIndex(v => v > 0);
    if (i === -1) i = shots.length;
    if (i === 0) return shot(shots[0]);
    if (i === shots.length) return shot(shots[i - 1]);
    /* no blending across the opaque part of the page */
    if (shots[i].dataset.shot === "end") return shot(Math.abs(mids[i]) < innerHeight ? shots[i] : shots[i - 1]);
    let t = -mids[i - 1] / (mids[i] - mids[i - 1]); t = Math.max(0, Math.min(1, (t - 0.12) / 0.76)); t = t * t * (3 - 2 * t);
    const a = shot(shots[i - 1]), b = shot(shots[i]), o = {};
    for (const k of KEYS) o[k] = a[k] + (b[k] - a[k]) * t;
    return o;
  }
  let cam = null, W = 0, H = 0, ratio = Math.min(devicePixelRatio || 1, 2);
  const rad = Math.PI / 180, robotScreen = new THREE.Vector3();
  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    renderer.setPixelRatio(ratio); renderer.setSize(W, H, false);
    mirror.setSize(Math.ceil(W * ratio * 0.6), Math.ceil(H * ratio * 0.6));
  }
  const look = new THREE.Vector3(), eye = new THREE.Vector3(), chaseEye = new THREE.Vector3(), chaseLook = new THREE.Vector3();
  let live = false;
  let chase = 0, chaseYaw = 0, ox = 0, oy = 0;
  let arrive = calm ? 0 : 1;                               // opening move: the camera drifts in
  function aim(dt, time) {
    const w = wanted();
    if (!cam || Math.abs(cam.night - w.night) > 0.5) { cam = { ...w }; setTime(hour = w.night); lightRoof(); }   // a cut, not a move
    const k = calm ? 1 : 1 - Math.exp(-dt * 5);
    for (const q of KEYS) cam[q] += (w[q] - cam[q]) * k;
    const sway = calm ? 0 : 1, az = (cam.az + Math.sin(time * 0.17) * 1.6 * sway) * rad, el = (cam.el + Math.sin(time * 0.23) * 0.35 * sway) * rad;
    if (live) arrive *= Math.exp(-dt * 1.3);
    const p = window.robot.pose(), up = p.driving ? 0 : p.crane * p.crane * (3 - 2 * p.crane);
    const y = cam.y, d = cam.d * (1 + 0.16 * arrive + 0.14 * up);      // step back for the crane
    look.set(camX, y, camZ);
    eye.set(camX + Math.sin(az) * Math.cos(el) * d, Math.max(0.07, y + Math.sin(el) * d - (el < 0.1 ? 0.12 : 0)), camZ + Math.cos(az) * Math.cos(el) * d);
    /* driving: swing round behind the robot and follow it */
    chase = Math.max(0, Math.min(1, chase + (p.driving ? dt / 1.4 : -1)));
    if (!chase) chaseYaw = p.yaw;
    chaseYaw += (p.yaw - chaseYaw) * (1 - Math.exp(-dt * 3.5));
    const c = calm && chase ? 1 : chase * chase * (3 - 2 * chase), fx = Math.cos(chaseYaw), fz = -Math.sin(chaseYaw);
    /* follow the body, not the wheels: they dart back a little to start a lean */
    const lean = 0.6 * Math.sin(p.th), bx = p.x + Math.cos(p.yaw) * lean, bz = p.z - Math.sin(p.yaw) * lean;
    chaseEye.set(bx - fx * 3.5, 1.45 + p.axle * 0.7, bz - fz * 3.5);
    chaseLook.set(bx + fx * 1.4, 0.45 + p.axle * 0.7, bz + fz * 1.4);
    camera.position.lerpVectors(eye, chaseEye, c);
    look.lerp(chaseLook, c);
    camera.lookAt(look);
    camera.fov = cam.fov + (46 - cam.fov) * c; camera.aspect = W / H;
    ox = -cam.sx * W * (1 - c); oy = ((cam.sy - 0.09 * up) * (1 - c) + 0.07 * c) * H;
    camera.setViewOffset(W, H, ox, oy, W, H);
    key.intensity = 3.4 + 2.2 * cam.night + 6 * c;
    key.position.set(camera.position.x - 2, 3.5, camera.position.z + 1); key.target.position.set(camX, 0.4, camZ);
    robotScreen.set(p.x, 0.5, p.z).project(camera);
  }

  function reflect() {
    mirrorCam.fov = camera.fov; mirrorCam.aspect = camera.aspect; mirrorCam.near = camera.near; mirrorCam.far = camera.far;
    mirrorCam.setViewOffset(W, H, ox, -oy, W, H);      // same framing, upside down
    mirrorCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
    mirrorCam.lookAt(look.x, -look.y, look.z); mirrorCam.updateMatrixWorld();
    mirrorVP.multiplyMatrices(mirrorCam.projectionMatrix, mirrorCam.matrixWorldInverse);
    ground.visible = ticks.visible = homeMark.visible = motes.visible = false;
    renderer.setRenderTarget(mirror); renderer.render(scene, mirrorCam); renderer.setRenderTarget(null);
    ground.visible = ticks.visible = homeMark.visible = motes.visible = true;
  }

  /* ---------------- shoving ---------------- */
  const near = ev => {
    const x = (robotScreen.x + 1) / 2 * innerWidth, y = (1 - robotScreen.y) / 2 * innerHeight;
    const r = Math.max(130, Math.min(innerHeight * 0.42, 1.1 / cam.d * innerHeight));
    return Math.hypot(ev.clientX - x, ev.clientY - y) < r ? (ev.clientX < x ? 1 : -1) : 0;
  };
  const busy = t => t.closest("a, button, input, select, summary, label, .panel, h1, h2, p, li");
  for (const area of document.querySelectorAll(".film, .finale")) {
    area.addEventListener("click", ev => { if (cam && !busy(ev.target)) { const d = near(ev); if (d && window.robot.shove(d)) ring(ev); } });
    area.addEventListener("pointermove", ev => { if (cam && ev.pointerType === "mouse") area.style.cursor = !busy(ev.target) && near(ev) ? "pointer" : ""; });
  }
  function ring(ev) {
    if (calm) return;
    const r = document.createElement("i"); r.className = "ring"; r.style.left = ev.clientX + "px"; r.style.top = ev.clientY + "px";
    document.body.append(r); r.addEventListener("animationend", () => r.remove());
  }

  /* ---------------- driving: keyboard and heads-up display ---------------- */
  const finale = document.querySelector(".finale"), startBtn = document.getElementById("drive"), stopBtn = document.getElementById("drive-stop"), hud = document.querySelector(".hud");
  const KEY = { KeyW: ["fwd", 1], KeyS: ["fwd", -1], KeyA: ["turn", 1], KeyD: ["turn", -1],
                ArrowUp: ["fwd", 1], ArrowDown: ["fwd", -1], ArrowLeft: ["turn", 1], ArrowRight: ["turn", -1] };
  const held = new Set();
  let driving = false;
  function setDriving(on) {
    if (on === driving) return;
    driving = on; held.clear();
    window.robot.drive(on);
    document.documentElement.classList.toggle("driving", on);
    if (on) { finale.scrollIntoView({ block: "end", behavior: "instant" }); hud.focus({ preventScroll: true }); }
    else startBtn.focus({ preventScroll: true });
  }
  function apply() {
    const k = window.robot.keys; k.fwd = k.turn = 0;
    for (const c of held) if (KEY[c]) k[KEY[c][0]] += KEY[c][1];
    k.fwd = Math.sign(k.fwd); k.turn = Math.sign(k.turn); k.jump = held.has("Space");
  }
  startBtn.addEventListener("click", () => setDriving(true));
  stopBtn.addEventListener("click", () => setDriving(false));
  addEventListener("keydown", ev => {
    if (!driving || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.code === "Escape") return setDriving(false);
    if (ev.code === "KeyR") return window.robot.restart();
    if (KEY[ev.code] || ev.code === "Space") { ev.preventDefault(); held.add(ev.code); apply(); }
  });
  addEventListener("keyup", ev => {
    if (!driving) return;
    if (ev.code === "Space") ev.preventDefault();          // or it would press the focused button
    held.delete(ev.code); apply();
  });
  addEventListener("blur", () => { held.clear(); if (driving) apply(); });
  addEventListener("scroll", () => { if (driving && finale.getBoundingClientRect().bottom > innerHeight * 1.5) setDriving(false); }, { passive: true });

  /* ---------------- loop: draws only while the scene can be seen ---------------- */
  const areas = [...document.querySelectorAll(".film, .finale")], onscreen = new Set();
  const watch = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? onscreen.add(e.target) : onscreen.delete(e.target)));
  areas.forEach(a => watch.observe(a));
  let stale = false;                                       // resizing clears the canvas, so do it right before a draw
  new ResizeObserver(() => { stale = true; }).observe(stage);
  stage.append(renderer.domElement); resize();

  let last = performance.now(), slow = 0, count = 0, warm = 0, steady = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000, dt = Math.min(raw, 0.05); last = now;
    if (!onscreen.size) { count = slow = 0; return; }
    if (stale) { stale = false; resize(); }
    const time = now / 1000;
    U.time.value = calm ? 0 : time;
    pose(dt); aim(dt, time);
    if (!calm) {
      for (let i = 0; i < MN; i++) { motePos[i * 3 + 1] += Math.sin(time * 0.4 + moteS[i]) * 0.0006; motePos[i * 3] += 0.0009; if (motePos[i * 3] > 4.5) motePos[i * 3] -= 9; }
      moteGeo.attributes.position.needsUpdate = true;
    }
    motes.position.set(camX, 0, camZ);
    reflect();
    renderer.shadowMap.autoUpdate = false;                 // the mirror pass already drew them
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = true;
    document.documentElement.classList.toggle("lifting", rig.visible);
    /* the first frames compile shaders and stutter: fade in once they run evenly */
    if (!live) {
      if (!ready) return;
      steady = raw < 0.05 ? steady + 1 : 0;
      if (++warm < 20 && steady < 4) return;
      live = true; stage.classList.add("live"); document.documentElement.classList.add("can-drive");
    }
    /* trade resolution for frame rate on slow machines */
    slow += raw; if (++count === 50) { if (slow / count > 0.024 && ratio > 0.8) { ratio = Math.max(0.75, ratio * 0.8); stale = true; } count = slow = 0; }
  }
  requestAnimationFrame(frame);
}
