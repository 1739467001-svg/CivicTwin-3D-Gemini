// 数图 · CivicTwin 3D —— 3D 城市数据孪生沙盘
// 真实浙江 11 地市版图挤出 + 领域堆叠六棱柱 + 省级数据总枢 + 粒子数据流 + 治理扫描波 + 溯源飞线
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { project, geoBounds, ringToShape, ringToPoints, ringArea } from "./geo.js";

// ── 视觉规范 ────────────────────────────────────────────────────────────────
export const DOMAIN_COLORS = {
  基层治理: "#2dd4bf",
  民生保障: "#38bdf8",
  企服资质: "#818cf8",
  生态环保: "#4ade80",
  交通基建: "#fbbf24",
  文体旅游: "#f472b6",
  商贸流通: "#a78bfa",
  医疗健康: "#fb7185",
  综合政务: "#94a3b8",
};

const C = {
  bg: 0x040810,
  plateCleanTop: 0x12324a,
  plateCleanSide: 0x0f5257,
  plateRawTop: 0x1c1614,
  plateRawSide: 0x3a2416,
  edgeClean: 0x2dd4bf,
  edgeRaw: 0xf59e0b,
  hubClean: 0x14b8a6,
  hubRaw: 0xef4444,
  rawColumn: 0x9a7446,
  linkA: 0xfcd34d,
  linkB: 0xf87171,
};

const HUB_Y = 5.9;
const HUB_X = 2.1;
const HUB_Z = -1.1;
const WAVE_DURATION = 2.1; // 秒

// ── 粒子着色器（数据流 / 风险云） ────────────────────────────────────────────
const PARTICLE_VS = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aCtrl;
  attribute vec3 aTo;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uMode;      // 0 = 治理前, 1 = 治理后
  uniform float uKind;      // 0 = 数据流, 1 = 风险云
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float t = fract(uTime * aSpeed + aPhase);
    float it = 1.0 - t;
    vec3 p = it * it * aFrom + 2.0 * it * t * aCtrl + t * t * aTo;

    float fade = smoothstep(0.0, 0.14, t) * smoothstep(0.96, 0.62, t);
    float size = aSize;

    if (uKind > 0.5) {
      // 风险云：治理前在总枢周围翻涌，治理后被吸入护盾并转为青色
      float pull = uMode;
      p = mix(p, aTo, pull * 0.85);
      fade = mix(fade, fade * 0.35, pull);
      size = mix(aSize * 1.35, aSize * 0.7, pull);
    }

    vColor = aColor;
    vAlpha = fade;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * uScale * uPixelRatio / max(0.1, -mv.z);
  }
`;

const PARTICLE_FS = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  uniform float uMode;
  uniform float uKind;
  uniform vec3 uRawColor;
  uniform vec3 uCleanColor;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    float glow = pow(core, 2.2);
    vec3 col = vColor;
    if (uKind > 0.5) {
      col = mix(uRawColor, uCleanColor, uMode);
    } else {
      // 数据流：治理前为琥珀脏色，治理后恢复可信青
      col = mix(uRawColor, vColor, uMode);
    }
    gl_FragColor = vec4(col * (0.45 + glow * 0.95), vAlpha * (0.12 + glow * 0.55));
  }
`;

// ── 溯源飞线着色器（沿管流动的高亮带） ──────────────────────────────────────
const ARC_VS = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ARC_FS = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uReveal;

  void main() {
    float band = fract(vUv.x * 2.5 - uTime * 0.55);
    float glow = smoothstep(0.0, 0.12, band) * smoothstep(0.42, 0.12, band);
    float reveal = smoothstep(uReveal, uReveal - 0.06, vUv.x);
    float a = (0.16 + glow * 0.95) * uOpacity * reveal;
    gl_FragColor = vec4(uColor * (0.55 + glow * 1.9), a);
  }
`;

// ── 地面全息底座着色器 ──────────────────────────────────────────────────────
const GROUND_VS = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPos = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GROUND_FS = /* glsl */ `
  varying vec2 vPos;
  uniform float uTime;
  uniform float uMode;
  uniform vec3 uTintClean;
  uniform vec3 uTintRaw;

  float gridLine(vec2 p, float cell, float width) {
    vec2 g = abs(fract(p / cell - 0.5) - 0.5) / fwidth(p / cell);
    return 1.0 - min(min(g.x, g.y) / width, 1.0);
  }

  void main() {
    float r = length(vPos);
    float fine = gridLine(vPos, 1.0, 1.0) * 0.35;
    float coarse = gridLine(vPos, 4.0, 1.4) * 0.6;
    float grid = max(fine, coarse);

    // 同心扫描环
    float ring = smoothstep(0.35, 0.0, abs(fract(r / 6.0 - uTime * 0.06) - 0.5) * 6.0) * 0.12;

    float fade = smoothstep(30.0, 9.0, r);
    vec3 tint = mix(uTintRaw, uTintClean, uMode);
    vec3 col = vec3(0.016, 0.030, 0.058) + tint * (grid * 0.22 + ring);
    gl_FragColor = vec4(col, fade * 0.95);
  }
`;

// 预分配调色板（每帧 lerp 用，避免重复创建对象）
const RAW_TOP = new THREE.Color(C.plateRawTop);
const CLEAN_TOP = new THREE.Color(C.plateCleanTop);
const RAW_SIDE = new THREE.Color(C.plateRawSide);
const CLEAN_SIDE = new THREE.Color(C.plateCleanSide);
const RAW_TOP_EM = new THREE.Color(0x3a1a08);
const CLEAN_TOP_EM = new THREE.Color(0x0b3a3d);
const RAW_SIDE_EM = new THREE.Color(0x8a3412);
const CLEAN_SIDE_EM = new THREE.Color(0x0f766e);
const RAW_EDGE = new THREE.Color(C.edgeRaw);
const CLEAN_EDGE = new THREE.Color(C.edgeClean);
const RAW_COL = new THREE.Color(C.rawColumn);
const RAW_CAP = new THREE.Color(0xf59e0b);
const CLEAN_CAP = new THREE.Color(0x5eead4);

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class TwinScene {
  constructor({ container, data, geo, onHover, onSelect, onReady }) {
    this.container = container;
    this.data = data;
    this.geo = geo;
    this.onHover = onHover || (() => {});
    this.onSelect = onSelect || (() => {});

    this.mode = "clean";
    this.modeT = 1; // 0 raw → 1 clean（全局动画进度）
    this.modeTarget = 1;
    this.waveP = 1;
    this.waveActive = false;
    this.waveDir = 1;
    this.domainFilter = null;
    this.selected = null;
    this.hovered = null;
    this.autoRotate = true;
    this.idleTimer = 0;

    this.cities = new Map();
    this.pickables = [];
    this.linkGroup = new THREE.Group();
    this.arcs = [];
    this.clock = new THREE.Clock();
    this.camAnim = null;

    this._init();
    this._buildGround();
    this._buildProvince();
    this._buildCities();
    this._buildHub();
    this._buildParticles();
    this._initInteraction();

    this.setMode("clean", false);
    this.flyToOverview(false);

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    this.resize();

    this.paused = false; // 全屏视图打开时暂停渲染，释放 GPU
    this.quality = 0; // 0 高 / 1 中 / 2 低 / 3 极简
    this.onQuality = null;
    this._ft = [];
    this._raf = null;
    this._loop();
    if (onReady) onReady(this);
  }

  // ───────────────────────────── 初始化 ─────────────────────────────
  _init() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(C.bg);
    this.scene.fog = new THREE.FogExp2(C.bg, 0.012);

    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 220);
    this.camera.position.set(0, 24, 34);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.container.appendChild(this.renderer.domElement);

    // 标签层（CSS2D，保证大屏投影下文字锐利）
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.className = "label-layer";
    this.container.appendChild(this.labelRenderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI / 2.08;
    this.controls.minPolarAngle = 0.18;
    this.controls.minDistance = 9;
    this.controls.maxDistance = 62;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.7;
    this.controls.target.set(0, 1.6, 0);
    this.controls.addEventListener("start", () => {
      this.autoRotate = false;
      this.idleTimer = 0;
      this.camAnim = null;
    });

    // 灯光
    this.scene.add(new THREE.AmbientLight(0x9fb8d8, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(14, 28, 18);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x2dd4bf, 0.55);
    rim.position.set(-18, 12, -16);
    this.scene.add(rim);

    // 后期：辉光
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.44, 0.5, 0.62);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.scene.add(this.linkGroup);
  }

  _buildGround() {
    const geo = new THREE.PlaneGeometry(120, 120, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.groundMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_VS,
      fragmentShader: GROUND_FS,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uMode: { value: 1 },
        uTintClean: { value: new THREE.Color(0x2dd4bf) },
        uTintRaw: { value: new THREE.Color(0xf59e0b) },
      },
    });
    const ground = new THREE.Mesh(geo, this.groundMat);
    ground.position.y = -0.02;
    ground.renderOrder = -2;
    this.scene.add(ground);

    // 省级版图光晕
    const b = geoBounds(this.geo);
    const size = Math.max(b.w, b.h) * 1.9;
    const tex = makeGlowTexture();
    this.glowMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(b.cx, 0.01, b.cz);
    glow.renderOrder = -1;
    this.scene.add(glow);
    this.bounds = b;
  }

  _buildProvince() {
    // 省域轮廓：发光描边 + 极暗底面，让版图有「体量」
    const group = new THREE.Group();
    this.provinceEdges = [];
    this.geo.outline.forEach((ring) => {
      const pts = ringToPoints(ring, 0.03);
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.5 })
      );
      group.add(line);
      this.provinceEdges.push(line);
    });

    const shapes = this.geo.outline.map((r) => ringToShape(r));
    const fillGeo = new THREE.ShapeGeometry(shapes);
    fillGeo.rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(
      fillGeo,
      new THREE.MeshBasicMaterial({ color: 0x0a2032, transparent: true, opacity: 0.95, depthWrite: false })
    );
    fill.position.y = 0.012;
    fill.renderOrder = -1;
    group.add(fill);
    this.scene.add(group);
  }

  _buildCities() {
    const regions = this.data.regions.filter((r) => !r.is_province);
    const maxTotal = Math.max(...regions.map((r) => r.total), 1);
    const hub = new THREE.Vector3(HUB_X, 0, HUB_Z);

    regions.forEach((reg) => {
      const g = this.geo.cities.find((c) => c.name === reg.name);
      if (!g) return;

      const group = new THREE.Group();
      const [cx, cz] = project(g.geo_centroid[0], g.geo_centroid[1]);
      const center = new THREE.Vector3(cx, 0, cz);

      // ── 版图挤出 ──
      const plateH = 0.24 + 0.5 * Math.pow(reg.total / maxTotal, 0.65);
      const shapes = g.rings.map((r) => ringToShape(r));
      const plateGeo = new THREE.ExtrudeGeometry(shapes, { depth: plateH, bevelEnabled: false, curveSegments: 1 });
      plateGeo.rotateX(-Math.PI / 2);

      const topMat = new THREE.MeshStandardMaterial({
        color: C.plateCleanTop,
        roughness: 0.55,
        metalness: 0.25,
        emissive: new THREE.Color(0x0b3a3d),
        emissiveIntensity: 0.55,
      });
      const sideMat = new THREE.MeshStandardMaterial({
        color: C.plateCleanSide,
        roughness: 0.4,
        metalness: 0.4,
        emissive: new THREE.Color(0x0f766e),
        emissiveIntensity: 0.5,
      });
      const plate = new THREE.Mesh(plateGeo, [topMat, sideMat]);
      plate.userData = { region: reg.name, kind: "plate" };
      group.add(plate);
      this.pickables.push(plate);

      // ── 版图描边 ──
      const edgeMat = new THREE.LineBasicMaterial({ color: C.edgeClean, transparent: true, opacity: 0.95 });
      const edges = [];
      g.rings.forEach((r) => {
        const line = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(ringToPoints(r, plateH + 0.012)),
          edgeMat
        );
        group.add(line);
        edges.push(line);
      });

      // ── 领域堆叠六棱柱 ──
      const colH = 0.7 + 3.7 * Math.pow(reg.total / maxTotal, 0.62);
      const radius = 0.4 + 0.22 * Math.pow(reg.total / maxTotal, 0.5);
      const segments = [];
      let acc = 0;
      const domains = this.data.matrix.domains;
      domains.forEach((dname, i) => {
        const cnt = reg.domains[dname] || 0;
        if (cnt <= 0) return;
        const h = (cnt / reg.total) * colH;
        const segGeo = new THREE.CylinderGeometry(radius, radius, h, 6, 1, false);
        segGeo.translate(0, acc + h / 2, 0);
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(DOMAIN_COLORS[dname] || "#94a3b8"),
          roughness: 0.48,
          metalness: 0.18,
          emissive: new THREE.Color(DOMAIN_COLORS[dname] || "#94a3b8"),
          emissiveIntensity: 0.16,
          transparent: true,
          opacity: 1,
        });
        const seg = new THREE.Mesh(segGeo, mat);
        seg.userData = { region: reg.name, kind: "column", domain: dname, index: i };
        seg.position.set(cx, plateH, cz);
        group.add(seg);
        this.pickables.push(seg);
        segments.push({ mesh: seg, mat, domain: dname, count: cnt, baseColor: new THREE.Color(DOMAIN_COLORS[dname] || "#94a3b8") });
        acc += h;
      });
      const colTop = new THREE.Vector3(cx, plateH + colH, cz);

      // ── 柱顶光点 ──
      const capMat = new THREE.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.5 });
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, 0.05, 6), capMat);
      cap.position.set(cx, plateH + colH + 0.06, cz);
      group.add(cap);

      // ── 标签 ──
      const labelEl = document.createElement("div");
      labelEl.className = "label-anchor";
      labelEl.innerHTML = `<div class="city-chip"><span class="cl-name">${reg.name.replace("市", "")}</span><span class="cl-num">${reg.total.toLocaleString("zh-CN")}</span></div>`;
      labelEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onSelect(reg.name);
      });
      labelEl.addEventListener("mouseenter", () => this.onHover(reg.name, null));
      labelEl.addEventListener("mouseleave", () => this.onHover(null, null));
      const label = new CSS2DObject(labelEl);
      label.position.set(cx, plateH + colH + 0.75, cz);
      group.add(label);

      this.scene.add(group);

      const city = {
        name: reg.name,
        data: reg,
        group,
        plate,
        topMat,
        sideMat,
        edgeMat,
        edges,
        segments,
        cap,
        capMat,
        label,
        labelEl,
        center,
        colTop,
        plateH,
        colH,
        radius,
        t: 1, // 0 raw → 1 clean
        dist: center.distanceTo(hub),
        pulse: 0,
      };
      this.cities.set(reg.name, city);
      this._applyCityVisual(city);
    });

    this.maxDist = Math.max(...[...this.cities.values()].map((c) => c.dist), 1);
  }

  _buildHub() {
    const g = new THREE.Group();
    g.position.set(HUB_X, HUB_Y, HUB_Z);

    // 核心
    this.hubCoreMat = new THREE.MeshStandardMaterial({
      color: 0x0f5f5a,
      roughness: 0.35,
      metalness: 0.25,
      emissive: new THREE.Color(C.hubClean),
      emissiveIntensity: 1.25,
      flatShading: true,
    });
    this.hubCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.78, 0), this.hubCoreMat);
    this.hubCore.userData = { region: "浙江省", kind: "hub" };
    g.add(this.hubCore);
    this.pickables.push(this.hubCore);

    // 三层轨道环
    this.hubRings = [];
    [
      { r: 1.32, tube: 0.04, tilt: [0.35, 0, 0.1], speed: 0.55 },
      { r: 1.72, tube: 0.03, tilt: [-0.5, 0.2, 0.4], speed: -0.38 },
      { r: 2.15, tube: 0.024, tilt: [1.2, 0, -0.3], speed: 0.26 },
    ].forEach((cfg) => {
      const mat = new THREE.MeshBasicMaterial({ color: C.hubClean, transparent: true, opacity: 0.85 });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(cfg.r, cfg.tube, 12, 96), mat);
      ring.rotation.set(cfg.tilt[0], cfg.tilt[1], cfg.tilt[2]);
      ring.userData = { speed: cfg.speed, base: ring.rotation.clone() };
      g.add(ring);
      this.hubRings.push(ring);
    });

    // 护盾穹顶（治理后）
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.0,
      wireframe: true,
      depthWrite: false,
    });
    this.shield = new THREE.Mesh(new THREE.SphereGeometry(2.25, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), this.shieldMat);
    g.add(this.shield);

    // 落地光柱
    const beamGeo = new THREE.CylinderGeometry(0.05, 0.17, HUB_Y, 20, 1, true);
    beamGeo.translate(0, -HUB_Y / 2, 0);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: C.hubClean,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    g.add(new THREE.Mesh(beamGeo, this.beamMat));

    // 标签
    const el = document.createElement("div");
    el.className = "label-anchor";
    const prov = this.data.regions.find((r) => r.is_province);
    el.innerHTML = `
      <div class="hub-chip">
        <div class="hl-tag">省级数据总枢 · 厅局直供</div>
        <div class="hl-main"><b>${prov.total.toLocaleString("zh-CN")}</b> 张表</div>
        <div class="hl-sub"><span class="hl-b">B 类受限 ${prov.b.toLocaleString("zh-CN")}</span><span class="hl-pct">${(100 - prov.a_pct).toFixed(1)}%</span></div>
      </div>
    `;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      this.onSelect("浙江省");
    });
    this.hubLabelEl = el;
    const label = new CSS2DObject(el);
    label.position.set(0, 3.05, 0);
    g.add(label);

    this.hub = g;
    this.hubPos = new THREE.Vector3(HUB_X, HUB_Y, HUB_Z);
    this.scene.add(g);
  }

  _buildParticles() {
    // ── 数据流：地市柱顶 → 省级总枢 ──
    const streamN = 950;
    const sFrom = new Float32Array(streamN * 3);
    const sCtrl = new Float32Array(streamN * 3);
    const sTo = new Float32Array(streamN * 3);
    const sPhase = new Float32Array(streamN);
    const sSpeed = new Float32Array(streamN);
    const sSize = new Float32Array(streamN);
    const sColor = new Float32Array(streamN * 3);

    const cities = [...this.cities.values()];
    const totalW = cities.reduce((a, c) => a + Math.sqrt(c.data.total), 0) || 1;
    let idx = 0;
    cities.forEach((city) => {
      const n = Math.max(18, Math.round((Math.sqrt(city.data.total) / totalW) * streamN));
      for (let i = 0; i < n && idx < streamN; i++, idx++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * city.radius * 0.9;
        sFrom[idx * 3] = city.colTop.x + Math.cos(a) * r;
        sFrom[idx * 3 + 1] = city.colTop.y + 0.1;
        sFrom[idx * 3 + 2] = city.colTop.z + Math.sin(a) * r;

        const ta = Math.random() * Math.PI * 2;
        const tr = 0.9 + Math.random() * 1.5;
        sTo[idx * 3] = HUB_X + Math.cos(ta) * tr;
        sTo[idx * 3 + 1] = HUB_Y - 0.5 + (Math.random() - 0.5) * 0.8;
        sTo[idx * 3 + 2] = HUB_Z + Math.sin(ta) * tr;

        // 控制点：向外向上拱起，形成好看的弧
        const midX = (sFrom[idx * 3] + sTo[idx * 3]) / 2;
        const midZ = (sFrom[idx * 3 + 2] + sTo[idx * 3 + 2]) / 2;
        const lift = 2.5 + Math.random() * 3.5;
        sCtrl[idx * 3] = midX * 1.12;
        sCtrl[idx * 3 + 1] = Math.max(sFrom[idx * 3 + 1], HUB_Y) + lift;
        sCtrl[idx * 3 + 2] = midZ * 1.12;

        sPhase[idx] = Math.random();
        sSpeed[idx] = 0.1 + Math.random() * 0.12;
        sSize[idx] = 0.9 + Math.random() * 1.5;
        const col = new THREE.Color(city.data.a_pct >= 99.9 ? "#5eead4" : "#fbbf24");
        sColor[idx * 3] = col.r;
        sColor[idx * 3 + 1] = col.g;
        sColor[idx * 3 + 2] = col.b;
      }
    });

    this.streamMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uMode: { value: 1 },
        uKind: { value: 0 },
        uScale: { value: 175 },
        uRawColor: { value: new THREE.Color(0xf59e0b) },
        uCleanColor: { value: new THREE.Color(0x2dd4bf) },
      },
    });
    this.streams = makePoints(streamN, { aFrom: sFrom, aCtrl: sCtrl, aTo: sTo, aPhase: sPhase, aSpeed: sSpeed, aSize: sSize, aColor: sColor }, this.streamMat);
    this.scene.add(this.streams);

    // ── 风险云：治理前在总枢周围与省域上空翻涌 ──
    const riskN = 900;
    const rFrom = new Float32Array(riskN * 3);
    const rCtrl = new Float32Array(riskN * 3);
    const rTo = new Float32Array(riskN * 3);
    const rPhase = new Float32Array(riskN);
    const rSpeed = new Float32Array(riskN);
    const rSize = new Float32Array(riskN);
    const rColor = new Float32Array(riskN * 3);

    for (let i = 0; i < riskN; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 2.5 + Math.random() * 9.5;
      const y = 1.2 + Math.random() * 7.5;
      rFrom[i * 3] = Math.cos(a) * rad;
      rFrom[i * 3 + 1] = y;
      rFrom[i * 3 + 2] = Math.sin(a) * rad;

      const a2 = a + (Math.random() - 0.5) * 2.4;
      const rad2 = 1.5 + Math.random() * 8;
      rCtrl[i * 3] = Math.cos(a2) * rad2;
      rCtrl[i * 3 + 1] = 2 + Math.random() * 8;
      rCtrl[i * 3 + 2] = Math.sin(a2) * rad2;

      rTo[i * 3] = HUB_X + (Math.random() - 0.5) * 1.2;
      rTo[i * 3 + 1] = HUB_Y;
      rTo[i * 3 + 2] = HUB_Z + (Math.random() - 0.5) * 1.2;

      rPhase[i] = Math.random();
      rSpeed[i] = 0.05 + Math.random() * 0.09;
      rSize[i] = 1.2 + Math.random() * 2.2;
      rColor[i * 3] = 1;
      rColor[i * 3 + 1] = 0.3;
      rColor[i * 3 + 2] = 0.3;
    }

    this.riskMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uMode: { value: 1 },
        uKind: { value: 1 },
        uScale: { value: 175 },
        uRawColor: { value: new THREE.Color(0xf87171) },
        uCleanColor: { value: new THREE.Color(0x2dd4bf) },
      },
    });
    this.risks = makePoints(riskN, { aFrom: rFrom, aCtrl: rCtrl, aTo: rTo, aPhase: rPhase, aSpeed: rSpeed, aSize: rSize, aColor: rColor }, this.riskMat);
    this.scene.add(this.risks);

    // ── 治理扫描波 ──
    const waveGeo = new THREE.RingGeometry(0.86, 1.0, 128);
    waveGeo.rotateX(-Math.PI / 2);
    this.waveMat = new THREE.MeshBasicMaterial({
      color: 0x5eead4,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.wave = new THREE.Mesh(waveGeo, this.waveMat);
    this.wave.position.set(HUB_X, 0.08, HUB_Z);
    this.wave.renderOrder = 5;
    this.scene.add(this.wave);
  }

  _initInteraction() {
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2(-99, -99);
    const dom = this.renderer.domElement;
    let downPos = null;

    dom.addEventListener("pointermove", (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this._pick(e.clientX - rect.left, e.clientY - rect.top);
    });
    dom.addEventListener("pointerleave", () => {
      this.pointer.set(-99, -99);
      this._setHover(null, null);
    });
    dom.addEventListener("pointerdown", (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });
    dom.addEventListener("pointerup", (e) => {
      if (!downPos) return;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (moved > 5) return;
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const hit = this._raycast();
      if (hit) this.onSelect(hit.region);
    });
  }

  _raycast() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (!hits.length) return null;
    const o = hits[0].object;
    return { region: o.userData.region, kind: o.userData.kind, domain: o.userData.domain, point: hits[0].point };
  }

  _pick(px, py) {
    const hit = this._raycast();
    if (!hit) {
      this._setHover(null, null);
      return;
    }
    this._setHover(hit.region, { x: px, y: py, domain: hit.domain, kind: hit.kind });
  }

  _setHover(region, info) {
    if (this.hovered !== region) {
      this.hovered = region;
      this.cities.forEach((c) => c.labelEl.classList.toggle("is-hover", c.name === region));
      this.renderer.domElement.style.cursor = region ? "pointer" : "grab";
    }
    this.onHover(region, info);
  }

  // ───────────────────────────── 状态切换 ─────────────────────────────
  setMode(mode, animate = true) {
    const target = mode === "clean" ? 1 : 0;
    this.mode = mode;
    this.modeTarget = target;
    if (!animate) {
      this.modeT = target;
      this.waveP = 1;
      this.waveActive = false;
      this.cities.forEach((c) => {
        c.t = target;
        this._applyCityVisual(c);
      });
      this._applyGlobalVisual();
      return;
    }
    this.waveP = 0;
    this.waveActive = true;
    this.waveDir = target === 1 ? 1 : -1;
  }

  setDomainFilter(domain) {
    this.domainFilter = domain || null;
    this.cities.forEach((c) => this._applyCityVisual(c));
  }

  selectRegion(name) {
    this.selected = name || null;
    this.cities.forEach((c) => {
      c.labelEl.classList.toggle("is-selected", c.name === name);
      c.pulse = c.name === name ? 1 : 0;
    });
    if (this.hubLabelEl) this.hubLabelEl.classList.toggle("is-selected", name === "浙江省");
  }

  pulseRegion(name) {
    const c = this.cities.get(name);
    if (c) c.pulse = 1;
  }

  _applyCityVisual(city, elapsed = 0) {
    const t = city.t;
    const sel = this.selected === city.name;
    const hov = this.hovered === city.name;
    const boost = sel ? 1 : hov ? 0.6 : 0;
    const breathe = sel || hov ? Math.sin(elapsed * 3.2) * 0.12 : 0;

    // 版图
    city.topMat.color.lerpColors(RAW_TOP, CLEAN_TOP, t);
    city.sideMat.color.lerpColors(RAW_SIDE, CLEAN_SIDE, t);
    city.topMat.emissive.lerpColors(RAW_TOP_EM, CLEAN_TOP_EM, t);
    city.topMat.emissiveIntensity = 0.42 + t * 0.12 + boost * 0.85 + city.pulse * 0.8 + breathe;
    city.sideMat.emissive.lerpColors(RAW_SIDE_EM, CLEAN_SIDE_EM, t);
    city.sideMat.emissiveIntensity = 0.38 + t * 0.1 + boost * 0.75 + city.pulse * 0.8 + breathe;
    city.edgeMat.color.lerpColors(RAW_EDGE, CLEAN_EDGE, t);
    city.edgeMat.opacity = 0.6 + t * 0.35 + boost * 0.3;

    // 堆叠柱：治理前褪成脏色，治理后恢复领域配色
    city.segments.forEach((s) => {
      const dim = this.domainFilter && this.domainFilter !== s.domain;
      const focus = this.domainFilter && this.domainFilter === s.domain;
      s.mat.color.lerpColors(RAW_COL, s.baseColor, t);
      s.mat.emissive.lerpColors(RAW_COL, s.baseColor, t);
      s.mat.emissiveIntensity = 0.09 + t * 0.07 + (focus ? 0.5 : 0) + boost * 0.2;
      s.mat.opacity = dim ? 0.13 : 1;
      s.mat.depthWrite = !dim;
    });

    city.capMat.color.lerpColors(RAW_CAP, CLEAN_CAP, t);
    city.capMat.opacity = this.domainFilter ? 0.25 : 0.5;
  }

  _applyGlobalVisual() {
    const t = this.modeT;
    this.groundMat.uniforms.uMode.value = t;
    this.streamMat.uniforms.uMode.value = t;
    this.riskMat.uniforms.uMode.value = t;
    this.glowMat.opacity = 0.1 + t * 0.09;

    const hubCol = new THREE.Color(C.hubRaw).lerp(new THREE.Color(C.hubClean), t);
    this.hubCoreMat.emissive.copy(hubCol);
    this.hubCoreMat.emissiveIntensity = 0.5 + t * 0.55;
    this.hubRings.forEach((r) => {
      r.material.color.copy(hubCol);
      r.material.opacity = 0.28 + t * 0.26;
    });
    this.beamMat.color.copy(hubCol);
    this.beamMat.opacity = 0.16 + t * 0.12;
    this.shieldMat.opacity = t * 0.1;
    this.provinceEdges.forEach((l) => {
      l.material.color.lerpColors(new THREE.Color(0xf59e0b), new THREE.Color(0x2dd4bf), t);
      l.material.opacity = 0.3 + t * 0.25;
    });
    if (this.hubLabelEl) this.hubLabelEl.classList.toggle("is-raw", t < 0.5);
  }

  // ───────────────────────────── 相机 ─────────────────────────────
  flyToOverview(animate = true) {
    const b = this.bounds;
    this._flyTo(
      new THREE.Vector3(b.cx + 3.4, 19.5, b.cz + 30.5),
      new THREE.Vector3(b.cx, 2.5, b.cz + 0.4),
      animate ? 1.5 : 0
    );
  }

  flyToRegion(name, animate = true) {
    if (name === "浙江省") {
      this._flyTo(new THREE.Vector3(HUB_X + 2.4, 15.5, HUB_Z + 23.5), new THREE.Vector3(HUB_X - 0.6, HUB_Y - 2.2, HUB_Z), animate ? 1.5 : 0);
      return;
    }
    const city = this.cities.get(name);
    if (!city) return;
    const d = 10.5 + city.colH * 0.95;
    this._flyTo(
      new THREE.Vector3(city.center.x + d * 0.42, city.colH + d * 0.52, city.center.z + d * 0.86),
      new THREE.Vector3(city.center.x, city.colH * 0.55, city.center.z),
      animate ? 1.35 : 0
    );
  }

  flyToPose(pose, duration = 1.5) {
    this._flyTo(new THREE.Vector3(...pose.pos), new THREE.Vector3(...pose.target), duration);
  }

  _flyTo(pos, target, duration) {
    if (duration <= 0) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.camAnim = null;
      return;
    }
    this.camAnim = {
      fromPos: this.camera.position.clone(),
      toPos: pos,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      t: 0,
      duration,
    };
    this.autoRotate = false;
    this.idleTimer = 0;
  }

  /** 画面整体上下偏移（像素），用于导览模式下避开底部字幕条 */
  setVerticalShift(px) {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this._shift = px || 0;
    if (this._shift) this.camera.setViewOffset(w, h, 0, this._shift, w, h);
    else this.camera.clearViewOffset();
  }

  setPaused(v) {
    this.paused = !!v;
  }

  setAutoRotate(v) {
    this.autoRotate = !!v;
    this.idleTimer = 0;
  }

  // ───────────────────────────── 溯源飞线 ─────────────────────────────
  setLinks(links) {
    // 清理
    while (this.linkGroup.children.length) {
      const o = this.linkGroup.children.pop();
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
    this.arcs = [];
    (links || []).forEach((lk, i) => {
      const a = lk.from === "浙江省" ? null : this.cities.get(lk.from);
      const b = lk.to === "浙江省" ? null : this.cities.get(lk.to);
      const p1 = a ? a.colTop.clone() : this.hubPos.clone();
      const p2 = b ? b.colTop.clone() : this.hubPos.clone();
      const color = lk.open_type === "A" ? C.linkA : C.linkB;

      if (p1.distanceTo(p2) < 0.4) {
        // 同源：原地光环
        const ringGeo = new THREE.TorusGeometry(0.72 + i * 0.18, 0.032, 10, 64);
        ringGeo.rotateX(Math.PI / 2);
        const ring = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
        );
        ring.position.copy(p1);
        ring.position.y += 0.15;
        this.linkGroup.add(ring);
        this.arcs.push({ mesh: ring, mat: ring.material, reveal: 1, isRing: true });
        return;
      }

      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const span = p1.distanceTo(p2);
      mid.y = Math.max(p1.y, p2.y) + 2.2 + span * 0.26 + i * 0.25;
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const mat = new THREE.ShaderMaterial({
        vertexShader: ARC_VS,
        fragmentShader: ARC_FS,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: 0.95 },
          uReveal: { value: 0 },
        },
      });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 72, 0.06, 8, false), mat);
      this.linkGroup.add(tube);
      this.arcs.push({ mesh: tube, mat, reveal: 0, curve, p1, p2 });

      // 端点光球
      [p1, p2].forEach((p) => {
        const s = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 12, 12),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
        );
        s.position.copy(p);
        this.linkGroup.add(s);
      });
    });
  }

  // ───────────────────────────── 渲染循环 ─────────────────────────────
  _loop() {
    this._raf = requestAnimationFrame(() => this._loop());
    if (this.paused) {
      this.clock.getDelta();
      return;
    }
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // 治理态全局过渡
    this.modeT += (this.modeTarget - this.modeT) * Math.min(1, dt * 3.2);

    // 扫描波
    if (this.waveActive) {
      this.waveP += dt / WAVE_DURATION;
      const p = clamp01(this.waveP);
      const radius = 0.6 + easeOutCubic(p) * (this.maxDist + 4.5);
      this.wave.scale.set(radius, 1, radius);
      this.waveMat.opacity = (1 - p) * 0.85;
      this.waveMat.color.set(this.modeTarget === 1 ? 0x5eead4 : 0xf87171);

      const front = p * (this.maxDist + 4.5);
      this.cities.forEach((c) => {
        const reached = this.waveDir === 1 ? front >= c.dist : front >= this.maxDist - c.dist + 3.5;
        if (reached) c.t += (this.modeTarget - c.t) * Math.min(1, dt * 7);
      });
      if (p >= 1) {
        this.waveActive = false;
        this.waveMat.opacity = 0;
        this.cities.forEach((c) => (c.t = this.modeTarget));
      }
    }

    this.cities.forEach((c) => {
      if (c.pulse > 0) c.pulse = Math.max(0, c.pulse - dt * 0.9);
      this._applyCityVisual(c, elapsed);
    });

    this._applyGlobalVisual();

    // 总枢动画
    this.hubCore.rotation.y = elapsed * 0.35;
    this.hubCore.rotation.x = elapsed * 0.18;
    this.hubRings.forEach((r) => {
      r.rotation.z += r.userData.speed * dt;
      r.rotation.x = r.userData.base.x + Math.sin(elapsed * 0.4 + r.userData.speed * 4) * 0.08;
    });
    const s = 1 + Math.sin(elapsed * (this.modeT > 0.5 ? 1.6 : 4.2)) * (this.modeT > 0.5 ? 0.03 : 0.09);
    this.hubCore.scale.setScalar(s);
    this.shield.rotation.y = -elapsed * 0.12;

    // 着色器时间
    this.groundMat.uniforms.uTime.value = elapsed;
    this.streamMat.uniforms.uTime.value = elapsed;
    this.riskMat.uniforms.uTime.value = elapsed;

    // 飞线
    this.arcs.forEach((a) => {
      if (a.mat.uniforms) {
        a.mat.uniforms.uTime.value = elapsed;
        if (a.reveal < 1) {
          a.reveal = Math.min(1, a.reveal + dt * 1.25);
          a.mat.uniforms.uReveal.value = a.reveal;
        }
      } else if (a.isRing) {
        a.mat.opacity = 0.6 + Math.sin(elapsed * 3) * 0.3;
      }
    });

    // 相机
    if (this.camAnim) {
      this.camAnim.t += dt / this.camAnim.duration;
      const k = easeInOutCubic(clamp01(this.camAnim.t));
      this.camera.position.lerpVectors(this.camAnim.fromPos, this.camAnim.toPos, k);
      this.controls.target.lerpVectors(this.camAnim.fromTarget, this.camAnim.toTarget, k);
      if (this.camAnim.t >= 1) {
        this.camAnim = null;
        this.idleTimer = 0;
      }
    } else if (this.autoRotate) {
      this.idleTimer += dt;
      if (this.idleTimer > 2.2) {
        const off = this.camera.position.clone().sub(this.controls.target);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.035);
        this.camera.position.copy(this.controls.target).add(off);
      }
    }

    this.controls.update();
    if (this.quality >= 3) this.renderer.render(this.scene, this.camera);
    else this.composer.render();
    this.labelRenderer.render(this.scene, this.camera);
    this._governQuality(dt);
  }

  /** 自适应画质：帧时间持续偏高时逐级降档（只降不升，避免抖动） */
  _governQuality(dt) {
    if (this.quality >= 3) return;
    this._ft.push(dt);
    if (this._ft.length < 90) return;
    const avg = this._ft.reduce((a, b) => a + b, 0) / this._ft.length;
    this._ft = [];
    if (avg < 0.03) return; // ≥ 33fps 视为流畅
    this.quality += 1;
    if (this.quality === 1) {
      this.renderer.setPixelRatio(1.5);
    } else if (this.quality === 2) {
      this.renderer.setPixelRatio(1);
      this.bloom.strength = 0.3;
    } else if (this.quality === 3) {
      this.renderer.setPixelRatio(1);
      this.risks.visible = false;
    }
    this.resize();
    if (this.onQuality) this.onQuality(this.quality, avg);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    if (this._shift) this.camera.setViewOffset(w, h, 0, this._shift, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    this.labelRenderer.setSize(w, h);
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.streamMat.uniforms.uPixelRatio.value = pr;
    this.riskMat.uniforms.uPixelRatio.value = pr;
  }

  dispose() {
    if (this._raf) cancelAnimationFrame(this._raf);
    window.removeEventListener("resize", this._onResize);
    this.renderer.dispose();
  }
}

// ───────────────────────────── 工具 ─────────────────────────────
function makePoints(count, attrs, material) {
  const geo = new THREE.BufferGeometry();
  // three 需要 position 属性才能正确计算包围球
  geo.setAttribute("position", new THREE.BufferAttribute(attrs.aFrom, 3));
  Object.entries(attrs).forEach(([k, v]) => {
    geo.setAttribute(k, new THREE.BufferAttribute(v, 3 === v.length / count ? 3 : 1));
  });
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), 60);
  const pts = new THREE.Points(geo, material);
  pts.frustumCulled = false;
  return pts;
}

function makeGlowTexture() {
  const size = 512;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(45,212,191,0.55)");
  g.addColorStop(0.35, "rgba(20,184,166,0.22)");
  g.addColorStop(0.7, "rgba(14,116,144,0.07)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
