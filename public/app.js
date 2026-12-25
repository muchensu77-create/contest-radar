import * as T from "./transition.js?v=20261112g";

/* 子页（总览、赛事清单、地域分布）、路由和详情抽屉。手记首页在 board.js。
   three.js 不在这里静态 import：首页 load 后空闲时、或直接打开总览时，initChart() 再动态加载并建场景（规格 5.2）。 */

// 先发请求。board.js 先执行，已经发过请求就复用
const dataFetch = window.__board?.data || fetch("data.json?v=20261225").then((r) => r.json());

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarse = matchMedia("(pointer: coarse)").matches;
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const pad2 = (n) => String(n).padStart(2, "0");
const html = document.documentElement;
const DOSSIER = T.DOSSIER;
const dossier = $("#dossier");
const idle = (fn, timeout) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout }) : setTimeout(fn, 1));

/* ---------- 日期 ---------- */
const today = new Date(); today.setHours(0, 0, 0, 0);
const DAY = 864e5, MAXOFF = 240;
let offset = 0;
const now = () => new Date(+today + offset * DAY);
const pd = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const daysTo = (s) => { const d = pd(s); return d ? Math.round((d - now()) / DAY) : null; };
const md = (s) => { const d = pd(s); if (!d) return "未定"; return (d.getFullYear() !== today.getFullYear() ? d.getFullYear() + " 年 " : "") + (d.getMonth() + 1) + " 月 " + d.getDate() + " 日"; };
const WEEK = "日一二三四五六";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateText = (d) => `${d.getFullYear() !== today.getFullYear() ? d.getFullYear() + "年" : ""}${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[d.getDay()]}`;
const enDate = (d) => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
const enDay = (s) => { const d = pd(s); return d ? `${d.getDate()} ${MON[d.getMonth()]}` : ""; };
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function nextDeadline(c) {
  const pick = (a) => a.filter((x) => x[1]).map(([k, d]) => ({ k, d, days: daysTo(d) })).filter((x) => x.days >= 0).sort((p, q) => p.days - q.days)[0] || null;
  return pick([["报名截止", c.reg_deadline], ["提交截止", c.submit_deadline]]) || pick([["开赛", c.event_start]]);
}
function isGone(c) {
  if (c.closed) return true; // 官网已关闭报名，但没写关闭日期
  const dl = [c.reg_deadline, c.submit_deadline].filter(Boolean);
  if (dl.length) return dl.every((d) => daysTo(d) < 0);
  return c.event_start ? daysTo(c.event_start) < 0 : false;
}
const tone = (c) => { const n = nextDeadline(c); return !n ? "none" : n.days <= 14 ? "hot" : ""; };

/* ---------- 打分 ---------- */
const DIMS = [["prize", "奖金"], ["travel", "差旅"], ["opportunity", "项目机会"], ["prestige", "含金量"], ["win", "获奖概率"], ["fit", "方向匹配"], ["effort", "投入天数"]];
const PRESETS = {
  "均衡": { prize: 3, travel: 3, opportunity: 3, prestige: 3, win: 3, fit: 3, effort: 2 },
  "看重奖金": { prize: 5, travel: 1, opportunity: 2, prestige: 2, win: 4, fit: 3, effort: 2 },
  "看重差旅": { prize: 2, travel: 5, opportunity: 2, prestige: 3, win: 2, fit: 2, effort: 1 },
  "看重履历": { prize: 2, travel: 2, opportunity: 5, prestige: 5, win: 2, fit: 3, effort: 1 },
};
const TRAVEL = { "全包机酒": 10, "部分报销/补贴": 6, "仅食宿": 5, "无": 1, "未知": 3 };
const HELPS = ["全包机酒", "部分报销/补贴", "仅食宿"];
let weights = store.get("radar-w2") || { ...PRESETS["均衡"] };

function dims(c) {
  const pv = Math.max(+c.top_prize_cny || 0, (+c.prize_pool_cny || 0) / 6);
  const s = c.scores || {};
  return {
    prize: pv > 0 ? clamp((Math.log10(pv) - 3) / (Math.log10(500000) - 3)) * 10 : 0,
    travel: c.format === "线上" ? 4 : TRAVEL[c.travel] ?? 3,
    opportunity: s.opportunity ?? 3, prestige: s.prestige ?? 5, win: s.win ?? 5, fit: s.fit ?? 5,
    effort: clamp(10 - 2.65 * Math.log(Math.max(1, +c.effort_days || 3)), 0, 10),
  };
}
function value(c) {
  const d = dims(c);
  const w = DIMS.reduce((a, [k]) => a + (weights[k] || 0), 0) || 1;
  return DIMS.reduce((a, [k]) => a + (weights[k] || 0) * d[k], 0) / (w * 10) * 100;
}

/* ---------- 度量：都折成 0 到 1 ---------- */
// 剩余天数用平方根刻度：近处拉开，远处压紧。0 在左，180 天以上和日期未定在最右
const DMAX = 180;
const dayT = (d) => Math.sqrt(clamp(d / DMAX));
const M = {
  days: { label: "剩余天数", pcFlip: true, ends: ["0 天", "180 天+"], t: (c) => { const n = nextDeadline(c); return n ? dayT(n.days) : 1; }, ticks: [[0, "0"], [dayT(7), "7"], [dayT(30), "30"], [dayT(90), "90"], [1, "180+"]] },
  value: { label: "比赛价值", lo: 25, hi: 80, ends: ["25", "80"], t(c) { return clamp((value(c) - this.lo) / (this.hi - this.lo)); }, ticks: [] },
  prize: { label: "奖金", ends: ["0", "50 万+"], t: (c) => dims(c).prize / 10, ticks: [[0, "0"], [.37, "1 万"], [.74, "10 万"], [1, "50 万+"]] },
  travel: { label: "差旅", ends: ["自费", "全包"], t: (c) => dims(c).travel / 10, ticks: [[.1, "自费"], [.4, "线上"], [.6, "报销"], [1, "全包"]] },
  opportunity: { label: "项目机会", ends: ["0 分", "10 分"], t: (c) => dims(c).opportunity / 10, ticks: [[0, "0"], [.5, "5"], [1, "10"]] },
  prestige: { label: "含金量", ends: ["0 分", "10 分"], t: (c) => dims(c).prestige / 10, ticks: [[0, "0"], [.5, "5"], [1, "10"]] },
  win: { label: "获奖概率", ends: ["低", "高"], t: (c) => dims(c).win / 10, ticks: [[0, "低"], [1, "高"]] },
  fit: { label: "方向匹配", ends: ["低", "高"], t: (c) => dims(c).fit / 10, ticks: [[0, "低"], [1, "高"]] },
  effort: { label: "投入天数", pcFlip: true, ends: ["1 天", "60 天"], t: (c) => clamp(Math.log(Math.max(1, +c.effort_days || 3)) / Math.log(60)), ticks: [[0, "1 天"], [.48, "7"], [.83, "30"], [1, "60"]] },
};
// 指标对比里两根天数轴倒过来画，上端是天数少
const pcT = (k, c) => (M[k].pcFlip ? 1 - M[k].t(c) : M[k].t(c));
function fitValueAxis() {
  const v = comps.filter((c) => !isGone(c)).map(value);
  if (!v.length) return false;
  const lo = Math.floor(Math.min(...v) / 5) * 5, hi = Math.max(Math.ceil(Math.max(...v) / 5) * 5, lo + 10);
  const same = lo === M.value.lo && hi === M.value.hi && M.value.ticks.length;
  M.value.lo = lo; M.value.hi = hi; M.value.ends = [String(lo), String(hi)];
  const step = hi - lo > 40 ? 20 : 10;
  M.value.ticks = [];
  for (let x = Math.ceil(lo / step) * step; x <= hi; x += step) M.value.ticks.push([(x - lo) / (hi - lo), String(x)]);
  return !same;
}
const axes = { x: "days", y: "value", z: "prize", size: "effort" };
const quadOn = () => axes.x === "days" && axes.y === "value";

/* ---------- 筛选 ---------- */
let comps = [];
const ui = { region: "全部", format: "全部", domain: "", travel: false, q: "", brush: {} };
function passes(c) {
  if (isGone(c)) return false;
  if (ui.domain && c.domain !== ui.domain) return false;
  if (ui.region !== "全部" && c.region !== ui.region) return false;
  if (ui.format === "线下" && c.format === "线上") return false;
  if (ui.format === "线上" && c.format === "线下") return false;
  if (ui.travel && !HELPS.includes(c.travel)) return false;
  const q = ui.q.trim().toLowerCase();
  if (q && !`${c.name} ${c.short} ${c.city || ""}`.toLowerCase().includes(q)) return false;
  for (const k in ui.brush) { const [a, b] = ui.brush[k]; const t = pcT(k, c); if (t < a || t > b) return false; }
  return true;
}
const money = (n) => (n >= 1e4 ? `${+(n / 1e4).toFixed(1)} 万` : `${Math.round(n)} 元`);
const prizeText = (c) => (c.top_prize_cny ? `头奖 ${money(c.top_prize_cny)}` : c.prize_pool_cny ? `奖池 ${money(c.prize_pool_cny)}` : "未公布");
/* 去掉括号里的场馆和州名缩写（英文地址“Stanford, CA”取逗号前），太长才截断加省略号，不在单词中间硬切到 10 个字 */
const place = (c) => {
  if (c.format === "线上") return "线上";
  const s = (c.city || "").replace(/（[^）]*）|\([^)]*\)/g, "").split(/[,;]/)[0].trim();
  return !s ? c.format : s.length > 16 ? s.slice(0, 15) + "…" : s;
};
const travelText = (c) => (c.format === "线上" ? "—" : { "全包机酒": "全包", "部分报销/补贴": "有补贴", "仅食宿": "管吃住", "无": "自费", "未知": "未知" }[c.travel] || "未知");

/* ---------- 三维（价值分布图） ----------
   第一版在模块顶层同步建场景、生成 PMREM，进 #map 时主线程有约 550ms 的长任务。现在分成几段，段与段之间让出主线程：
     首页：load 后 2.5 秒、再等空闲（timeout 2000ms）才 initChart()；02 号照片 pointerenter 时提前开始并 compileAsync
     子页：直接打开总览时马上 initChart()
   进 #map 时有转场在跑（html[data-vt]）就等 vt:done 后第一帧再开始渲染，没有转场立即渲染。
   初始化完成前图区显示 board/real/02.webp（透明度 .6），第一帧画出来后 250ms 淡出。 */
const canvas = $("#gl"), box = $("#chart");
let chart = null, chartP = null, activeC = null;
const timing = {}; // 各段耗时（ms），见 window.__radar.timing
const mark = (k, t0) => { timing[k] = Math.round((performance.now() - t0) * 10) / 10; };
// 让出主线程：空闲回调优先（首页），直接打开总览时用宏任务，不等空闲
const breathe = (fast) => new Promise((r) => (fast || !window.requestIdleCallback ? setTimeout(r, 0) : requestIdleCallback(r, { timeout: 300 })));
function initChart(fast = false) {
  return (chartP ??= (async () => {
    let t = performance.now();
    const [THREE, { OrbitControls }, { RoomEnvironment }] = await Promise.all([import("three"), import("./vendor/OrbitControls.js"), import("./vendor/RoomEnvironment.js")]);
    mark("import", t);
    chart = await buildChart(THREE, OrbitControls, RoomEnvironment, fast);
    return chart;
  })().catch((err) => { console.error(err); chartP = null; return null; }));
}
// 首页上提前准备：已建好就编译着色器（异步，不卡主线程），没建就开始建
function warmChart() {
  if (chart) chart.compile();
  else initChart().then((c) => c?.compile());
}
// 首页时总览是 display:none：临时显示（不可见）量一次图区尺寸再同步还原，中间不会画出来
function measureBox() {
  let w = box.clientWidth, h = box.clientHeight;
  if (w && h) return [w, h];
  // 只排 #map 这一节：同时临时藏起 01、03 两节，免得为量一个尺寸把整个总览页排一遍
  const show = [$("#pgOverview"), DOSSIER ? dossier : null].filter(Boolean), hide = [$("#picks"), $("#axes9")];
  const saved = [...show, ...hide].map((el) => [el, el.hidden, el.style.cssText]);
  for (const el of show) { el.hidden = false; el.style.setProperty("display", "block", "important"); el.style.visibility = "hidden"; }
  for (const el of hide) el.style.setProperty("display", "none", "important");
  w = box.clientWidth; h = box.clientHeight;
  for (const [el, hid, css] of saved) { el.hidden = hid; el.style.cssText = css; }
  return [w, h];
}

async function buildChart(THREE, OrbitControls, RoomEnvironment, fast) {
  let t = performance.now();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  mark("renderer", t);
  await breathe(fast);

  t = performance.now();
  const scene = new THREE.Scene();
  scene.environmentIntensity = 0.62;
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 300);
  const target = new THREE.Vector3(0, 4.4, 0);
  const rad = THREE.MathUtils.degToRad;
  let dist = 40;
  camera.position.setFromSpherical(new THREE.Spherical(dist, rad(64), rad(34))).add(target);
  camera.lookAt(target);

  // 水平只能在正面左右各 90 度内转，竖直从接近平视到接近俯视
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableDamping = true; controls.dampingFactor = .08;
  controls.enablePan = false; controls.enableZoom = true; controls.zoomSpeed = .6;
  // 滚轮留给页面滚动，按住 Ctrl 或 ⌘ 再滚才缩放（触控板双指捏合也带 ctrlKey）。在外层捕获阶段先改开关，OrbitControls 的监听随后读到
  box.addEventListener("wheel", (e) => { controls.enableZoom = e.ctrlKey || e.metaKey; }, { capture: true, passive: true });
  box.addEventListener("pointerdown", () => { controls.enableZoom = true; }, { capture: true }); // 手机双指缩放照常
  controls.minPolarAngle = rad(4); controls.maxPolarAngle = rad(88);
  controls.minAzimuthAngle = -Math.PI / 2; controls.maxAzimuthAngle = Math.PI / 2;
  if (coarse) canvas.style.touchAction = "pan-y"; // 手机上竖滑滚动页面，横滑转图

  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(-6, 24, 8); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
  sun.shadow.radius = 9; sun.shadow.blurSamples = 20; sun.shadow.bias = -0.0004;
  scene.add(sun);

  // 数据区是 x、z 在 [-B, B]，y 在 [0, H] 的盒子。原点在左前下角：横轴向右，纵轴向上，纵深往里
  const B = 5, H = 10;
  const X = (t) => -B + t * 2 * B, Y = (t) => t * H * .96 + .25, Z = (t) => B - t * 2 * B;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.ShadowMaterial({ opacity: .12 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

  const gridMat = new THREE.LineBasicMaterial({ color: 0x3a2f25, transparent: true, opacity: .14 });
  const grid = new THREE.LineSegments(new THREE.BufferGeometry(), gridMat);
  scene.add(grid);
  function rebuildGrid() {
    const p = [];
    const xs = M[axes.x].ticks.map((t) => X(t[0])), ys = M[axes.y].ticks.map((t) => Y(t[0])), zs = M[axes.z].ticks.map((t) => Z(t[0]));
    xs.forEach((x) => p.push(x, 0, -B, x, 0, B, x, 0, -B, x, H, -B));
    zs.forEach((z) => p.push(-B, 0, z, B, 0, z, -B, 0, z, -B, H, z));
    ys.forEach((y) => p.push(-B, y, -B, B, y, -B, -B, y, -B, -B, y, B));
    p.push(-B, 0, B, -B, 0, -B, -B, 0, -B, B, 0, -B, B, 0, -B, B, H, -B, -B, 0, -B, -B, H, -B, -B, H, -B, B, H, -B, -B, H, -B, -B, H, B);
    grid.geometry.dispose();
    grid.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  }

  // 三根细钢杆都从原点（左前下角）出发，伸出数据区一段再接箭头，原点放一颗小球把三根杆接上
  // 横轴：前棱，从左往右；纵深：左棱，从前往里；纵轴：左前竖棱，往上
  const ORG = { x: new THREE.Vector3(-B, 0, B), y: new THREE.Vector3(-B, 0, B), z: new THREE.Vector3(-B, 0, B) };
  const DIR = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, -1) };
  const LEN = { x: 2 * B, y: H, z: 2 * B };
  const EXT = 1.5, TIP = .42;
  const rodMat = new THREE.MeshStandardMaterial({ color: 0x111113, roughness: .35, metalness: .4 });
  const AXORG = {}, AXEND = {}, AXBOX = {};
  for (const k of ["x", "y", "z"]) {
    const len = LEN[k] + EXT, g = new THREE.Group();
    const r = new THREE.Mesh(new THREE.CylinderGeometry(.028, .028, len, 12), rodMat); r.position.y = len / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(.11, TIP, 20), rodMat); tip.position.y = len + TIP / 2;
    g.add(r, tip);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), DIR[k]);
    g.position.copy(ORG[k]);
    scene.add(g);
    AXORG[k] = ORG[k].toArray();
    AXEND[k] = ORG[k].clone().addScaledVector(DIR[k], len + TIP).toArray();
    AXBOX[k] = ORG[k].clone().addScaledVector(DIR[k], LEN[k]).toArray();
  }
  const joint = new THREE.Mesh(new THREE.SphereGeometry(.07, 20, 14), rodMat);
  joint.position.copy(ORG.x); scene.add(joint);

  // 一片红光沿剩余天数从右往左扫，像时间在走
  const sweep = new THREE.Group();
  const sweepFace = new THREE.Mesh(new THREE.PlaneGeometry(2 * B, H), new THREE.MeshBasicMaterial({ color: 0xd9001b, transparent: true, opacity: .045, side: THREE.DoubleSide, depthWrite: false }));
  sweepFace.rotation.y = Math.PI / 2; sweepFace.position.y = H / 2;
  const sweepEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(2 * B, H)), new THREE.LineBasicMaterial({ color: 0xd9001b, transparent: true, opacity: .4 }));
  sweepEdge.rotation.y = Math.PI / 2; sweepEdge.position.y = H / 2;
  sweep.add(sweepFace, sweepEdge); sweep.visible = false; scene.add(sweep);

  // 后墙上的两条红色虚线：剩余 30 天、价值中位数
  const quad = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xd9001b, dashSize: .16, gapSize: .12, transparent: true, opacity: .6 }));
  quad.frustumCulled = false; scene.add(quad);
  function updateQuad() {
    const ok = quadOn();
    quad.visible = ok; if (!ok) return;
    const v = comps.filter(passes).map((c) => M.value.t(c)).sort((a, b) => a - b);
    const my = Y(v[Math.floor(v.length / 2)] ?? .5), mx = X(dayT(30)), z = -B + .01;
    quad.geometry.dispose();
    quad.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([mx, 0, z, mx, H, z, -B, my, z, B, my, z], 3));
    quad.computeLineDistances();
  }

  // 当前选中：地面红环 + 红色垂线
  const ring = new THREE.Mesh(new THREE.RingGeometry(.3, .34, 48), new THREE.MeshBasicMaterial({ color: 0xd9001b, side: THREE.DoubleSide, transparent: true }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .012; ring.visible = false; scene.add(ring);
  const stemRed = new THREE.Line(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3)), new THREE.LineBasicMaterial({ color: 0xd9001b }));
  stemRed.visible = false; stemRed.frustumCulled = false; scene.add(stemRed);

  const geo = new THREE.SphereGeometry(1, 48, 32);
  const lacquer = (color, extra = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: .24, metalness: 0, clearcoat: 1, clearcoatRoughness: .08, ...extra });
  const MATS = { hot: lacquer(0xd9001b), "": lacquer(0x1b1a17), none: lacquer(0xc9c2b4, { roughness: .4 }) };
  const stems = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x3a2f25, transparent: true, opacity: .2 }));
  stems.frustumCulled = false; scene.add(stems);
  const balls = [], byId = new Map();
  const hash = (id, n) => { let h = 2166136261 ^ n; for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000 / 1000 - .5) * .3; };
  function targetOf(b) {
    const c = b.c;
    b.on = passes(c);
    b.to.set(X(M[axes.x].t(c)) + hash(c.id, 1), Y(M[axes.y].t(c)) + hash(c.id, 2) * .3, Z(M[axes.z].t(c)) + hash(c.id, 3));
    b.toS = b.on ? .1 + Math.sqrt(M[axes.size].t(c)) * .24 : isGone(c) ? .001 : .045;
    b.m.material = MATS[tone(c)];
  }
  const retarget = () => balls.forEach(targetOf);
  function buildBalls() {
    if (balls.length || !comps.length) return;
    comps.forEach((c, i) => {
      const m = new THREE.Mesh(geo, MATS[""]); m.castShadow = true;
      const b = { c, m, to: new THREE.Vector3(), toS: .2, on: true, pulse: 0, delay: 300 + i * 16 };
      targetOf(b);
      m.position.copy(b.to); m.position.y = 0;
      m.scale.setScalar(.001); m.userData.b = b;
      scene.add(m); balls.push(b); byId.set(c.id, b);
    });
    stems.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(balls.length * 6), 3));
    fitValueAxis(); rebuildGrid(); buildTicks(); updateQuad();
  }
  mark("scene", t);
  await breathe(fast);

  // 环境光照（RoomEnvironment 生成 PMREM）：第一版在模块顶层同步做，首页加载时就在跑
  t = performance.now();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  mark("pmrem", t);
  await breathe(fast);

  /* ---------- 刻度和标签 ---------- */
  const v3 = new THREE.Vector3();
  let W = 1, Hh = 1;
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return [(v3.x + 1) / 2 * W, (1 - v3.y) / 2 * Hh]; };
  const QUADS = [["立刻报名", -B + .25, H - .35, "l"], ["提前准备", B - .25, H - .35, "r"], ["顺手就打", -B + .25, .8, "l"], ["先放着", B - .25, .8, "r"]];
  let ticks = [], tickBoxes = [];
  function buildTicks() {
    // pri 小的先放，后放的和前面撞上就隐藏
    const out = [];
    for (const k of ["x", "y", "z"]) out.push({ lab: M[axes[k]].label, ax: k, name: true, pri: 0 });
    QUADS.forEach(([l, x, y, an]) => out.push({ lab: l, pos: [x, y, -B], an, ax: "q", quad: true, pri: 1 }));
    M[axes.x].ticks.forEach(([t, l]) => out.push({ lab: l, pos: [X(t), 0, B], ax: "x", pri: 2 }));
    M[axes.y].ticks.forEach(([t, l]) => out.push({ lab: l, pos: [-B, Y(t), B], ax: "y", pri: 3 }));
    M[axes.z].ticks.forEach(([t, l]) => out.push({ lab: l, pos: [-B, 0, Z(t)], ax: "z", pri: 4 }));
    const wrap = $("#ticks");
    wrap.innerHTML = out.map((o) => `<span class="tk${o.name ? " axis" : ""}${o.quad ? " quad" : ""}" style="opacity:0">${esc(o.lab)}</span>`).join("");
    ticks = out.map((o, i) => ({ ...o, el: wrap.children[i], w: 0, h: 0 }));
  }
  const overlap = (a, b, pad = 3) => a[0] < b[0] + b[2] + pad && a[0] + a[2] + pad > b[0] && a[1] < b[1] + b[3] + pad && a[1] + a[3] + pad > b[1];
  function segHit(a, b, r, pad = 3) {
    // 线段和矩形是否相交（Liang-Barsky 裁剪）
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const p = [-dx, dx, -dy, dy], q = [a[0] - (r[0] - pad), r[0] + r[2] + pad - a[0], a[1] - (r[1] - pad), r[1] + r[3] + pad - a[1]];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return false; continue; }
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  }
  const unit = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
  // 把宽 w 高 h 的标签放在点 p 沿方向 d 外侧 gap 像素处，返回左上角
  const outside = (p, d, w, h, gap) => { const s = gap + Math.abs(d[0]) * w / 2 + Math.abs(d[1]) * h / 2; return [p[0] + d[0] * s - w / 2, p[1] + d[1] * s - h / 2]; };
  function placeTicks() {
    const c = project(0, H / 2, 0);
    const org = {}, end = {}, len = {}, dir = {};
    for (const k of ["x", "y", "z"]) {
      const o = org[k] = project(...AXORG[k]);
      end[k] = project(...AXEND[k]);
      const bx = project(...AXBOX[k]);
      len[k] = Math.hypot(bx[0] - o[0], bx[1] - o[1]);
      dir[k] = unit(o, end[k]);
    }
    // 某根轴快要正对镜头时，刻度会挤成一团，直接隐藏；后墙太斜时隐藏象限名
    const view = (p) => camera.position.clone().sub(p).normalize();
    const along = {};
    for (const k of ["x", "y", "z"]) along[k] = Math.abs(view(new THREE.Vector3(...AXORG[k]).lerp(new THREE.Vector3(...AXBOX[k]), .5)).dot(DIR[k]));
    const showQ = quadOn() && view(new THREE.Vector3(0, H / 2, -B)).z > .55;
    const placed = [];
    for (const t of ticks) {
      const hide = t.quad ? !showQ : len[t.ax] < 90 || along[t.ax] > .85;
      if (hide) { t.el.style.opacity = 0; continue; }
      if (!t.w) { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; }
      const { w, h } = t;
      let xy;
      if (t.name) { xy = outside(end[t.ax], dir[t.ax], w, h, 8); xy = [clamp(xy[0], 4, W - w - 4), clamp(xy[1], 4, Hh - h - 4)]; }
      else if (t.quad) { const p = project(...t.pos); xy = [t.an === "r" ? p[0] - w : p[0], p[1] - h / 2]; }
      else {
        const p = project(...t.pos), a = dir[t.ax];
        let n = [-a[1], a[0]];
        if ((p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] < 0) n = [-n[0], -n[1]];
        xy = outside(p, n, w, h, 7);
      }
      const r = [xy[0], xy[1], w, h];
      const hit = placed.some((q) => overlap(r, q)) || (!t.name && ["x", "y", "z"].some((k) => segHit(org[k], end[k], r)));
      if (hit && !t.name) { t.el.style.opacity = 0; continue; }
      placed.push(r);
      t.el.style.opacity = 1;
      t.el.style.transform = `translate(${Math.round(xy[0])}px,${Math.round(xy[1])}px)`;
    }
    tickBoxes = placed;
  }
  const activeBall = () => (activeC ? byId.get(activeC.id) || null : null);
  const labelEls = new Map();
  function placeLabels() {
    const active = activeBall();
    const live = balls.filter((b) => b.on && b.m.scale.x > .06);
    const top = live.slice().sort((a, b) => value(b.c) - value(a.c)).slice(0, W < 700 ? 4 : 8);
    const hot = live.filter((b) => tone(b.c) === "hot").sort((a, b) => value(b.c) - value(a.c)).slice(0, 3);
    const want = [...new Set([...(active ? [active] : []), ...hot, ...top])];
    const boxes = tickBoxes.slice(), seen = new Set();
    // 每个小球投影成屏幕上的圆，标签不能压在任何球上
    const tanH = Math.tan(rad(camera.fov / 2));
    const discs = balls.filter((b) => b.m.visible && b.m.scale.x > .03).map((b) => {
      const p = b.m.position, [x, y] = project(p.x, p.y, p.z);
      return { b, x, y, r: b.m.scale.x / (camera.position.distanceTo(p) * tanH) * Hh / 2 };
    });
    const PAD = 6;
    const onBall = (rc, self) => discs.some((d) => d.b !== self && Math.hypot(d.x - clamp(d.x, rc[0], rc[0] + rc[2]), d.y - clamp(d.y, rc[1], rc[1] + rc[3])) < d.r + 3);
    for (const b of want) {
      let el = labelEls.get(b);
      if (!el) { el = document.createElement("div"); el.className = "lb"; el.textContent = b.c.short; $("#labels").append(el); labelEls.set(b, el); }
      el.classList.toggle("act", b === active);
      el.classList.toggle("hot", tone(b.c) === "hot");
      const w = el.offsetWidth, h = el.offsetHeight;
      const [x, y] = project(b.m.position.x, b.m.position.y, b.m.position.z);
      const r = b.m.scale.x / (camera.position.distanceTo(b.m.position) * tanH) * Hh / 2 + 5, k = r * .75;
      // 依次试右、左、上、下和四个斜角，和别的标签、刻度、小球都撞上就不显示（选中的那个照样显示）
      const cand = [[x + r, y - h / 2], [x - r - w, y - h / 2], [x - w / 2, y - r - h], [x - w / 2, y + r],
        [x + k, y - k - h], [x - k - w, y - k - h], [x + k, y + k], [x - k - w, y + k]].filter(([lx, ly]) => lx >= 2 && lx + w <= W - 2 && ly >= 2 && ly + h <= Hh - 2);
      const free = cand.find(([lx, ly]) => !boxes.some((q) => overlap([lx, ly, w, h], q, PAD)) && !onBall([lx, ly, w, h], b));
      seen.add(b);
      if (!free && b !== active) { el.style.opacity = 0; continue; }
      const [lx, ly] = free || cand[0] || [x + r, y - h / 2];
      boxes.push([lx, ly, w, h]);
      el.style.opacity = 1;
      el.style.transform = `translate(${Math.round(lx)}px,${Math.round(ly)}px)`;
    }
    for (const [b, el] of labelEls) if (!seen.has(b)) { el.remove(); labelEls.delete(b); }
  }

  /* ---------- 交互 ---------- */
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    ptr.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(balls.filter((b) => b.on).map((b) => b.m))[0];
    return hit ? hit.object.userData.b : null;
  }
  let down = null;
  canvas.addEventListener("pointermove", (e) => {
    if (e.buttons) return;
    const b = pick(e); canvas.classList.toggle("point", !!b); if (b) setActive(b.c);
  });
  canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; canvas.classList.add("grabbing"); });
  canvas.addEventListener("pointerup", (e) => {
    canvas.classList.remove("grabbing");
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const b = pick(e); if (b) openSheet(b.c.id); }
    down = null;
  });

  // 尺寸没变就不调 setSize：它会重设 canvas 宽高，清掉画面
  let sized = "";
  function resize() {
    const [w, h] = measureBox();
    if (!w || !h) return;
    const key = w + "x" + h;
    if (key === sized) return;
    sized = key;
    const k = clamp(camera.position.distanceTo(target) / dist, .55, 1.35);
    W = w; Hh = h;
    renderer.setSize(W, Hh, false);
    camera.aspect = W / Hh;
    dist = 40 * Math.max(1, .92 / camera.aspect);
    camera.updateProjectionMatrix();
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
    s.radius = dist * k; camera.position.setFromSpherical(s).add(target);
    controls.minDistance = dist * .55; controls.maxDistance = dist * 1.35;
    ticks.forEach((t) => { t.w = 0; });
  }
  addEventListener("resize", () => { if (page === "overview") resize(); });

  // canvas 先按 #map 图区的目标尺寸 resize 一次（首页时总览不显示，临时量）
  t = performance.now();
  resize();
  mark("resize", t);

  let visible = false, frame = 0, sweepAt = 0, last = performance.now(), t0 = 0, renders = 0;
  // 不跑常驻 rAF：图不在视口里、不在总览页、转场没结束时停掉循环，回来时 startTick() 再起。running 防止重复起
  let running = false;
  function startTick() {
    if (running || !balls.length || !visible || page !== "overview" || gate) return;
    running = true; last = performance.now();
    requestAnimationFrame(tick);
  }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; startTick(); }).observe(box);
  function tick(ts) {
    if (!visible || page !== "overview" || gate) { running = false; return; }
    requestAnimationFrame(tick);
    const dt = Math.min((ts - last) / 1000, .05); last = ts; frame++;
    if (!t0) { t0 = ts; sweepAt = ts + 2800; }

    // 红光扫过
    if (!reduced && ts > sweepAt) {
      const p = (ts - sweepAt) / 5200;
      if (p >= 1) { sweep.visible = false; sweepAt = ts + 5000; }
      else {
        sweep.visible = true; sweep.position.x = B - p * 2 * B;
        const f = Math.min(p / .08, (1 - p) / .08, 1);
        sweepFace.material.opacity = .05 * f; sweepEdge.material.opacity = .45 * f;
        for (const b of balls) if (b.on && Math.abs(b.m.position.x - sweep.position.x) < .12) b.pulse = 1;
      }
    }

    const active = activeBall();
    const sp = stems.geometry.attributes.position;
    const elapsed = ts - t0;
    balls.forEach((b, i) => {
      if (elapsed > b.delay || reduced) {
        b.m.position.lerp(b.to, reduced ? 1 : 1 - Math.pow(.002, dt));
        b.pulse *= Math.pow(.02, dt);
        const goal = b.toS * (1 + b.pulse * .35) * (b === active ? 1.3 : 1);
        b.m.scale.setScalar(reduced ? goal : b.m.scale.x + (goal - b.m.scale.x) * (1 - Math.pow(.0006, dt)));
      }
      b.m.visible = b.m.scale.x > .004;
      const p = b.m.position, y = b.on ? 0 : p.y;
      sp.setXYZ(i * 2, p.x, p.y, p.z); sp.setXYZ(i * 2 + 1, p.x, y, p.z);
    });
    sp.needsUpdate = true;

    const showSel = active && active.on;
    ring.visible = stemRed.visible = !!showSel;
    if (showSel) {
      const p = active.m.position;
      ring.position.x = p.x; ring.position.z = p.z;
      const a = stemRed.geometry.attributes.position; a.setXYZ(0, p.x, 0, p.z); a.setXYZ(1, p.x, p.y, p.z); a.needsUpdate = true;
    }

    controls.update();
    const tr = renders ? 0 : performance.now();
    renderer.render(scene, camera);
    renders++;
    placeTicks();
    if (frame % 3 === 0) placeLabels();
    if (renders === 1) {
      mark("firstFrame", tr);
      // 占位截图淡出
      const ph = $("#chartPh");
      if (ph) (reduced ? Promise.resolve() : ph.animate({ opacity: [.6, 0] }, { duration: 250, easing: T.EASE.out, fill: "forwards" }).finished).then(() => ph.remove(), () => ph.remove());
    }
  }

  let compiled = null;
  function compile() {
    if (compiled || !balls.length) return compiled;
    const tc = performance.now();
    compiled = (renderer.compileAsync ? renderer.compileAsync(scene, camera) : Promise.resolve(renderer.compile(scene, camera)))
      .then(() => mark("compileAsync", tc), () => {});
    mark("compileCall", tc);
    return compiled;
  }

  await dataReady;
  t = performance.now();
  buildBalls();
  mark("balls", t);
  return {
    resize, startTick, rebuildGrid, buildTicks, retarget, updateQuad, compile,
    get hasBalls() { return balls.length > 0; },
    get renders() { return renders; },
    get live() { return balls.filter((b) => b.on).length; },
  };
}

/* 进 #map 时：有转场在跑就等 vt:done 后第一帧再画（gate 非空时 tick 不跑） */
let gate = null;
function openGate() {
  if (gate) return;
  if (!html.dataset.vt) { chart?.startTick(); return; }
  const g = gate = {};
  const go = () => { if (gate !== g) return; gate = null; requestAnimationFrame(() => { chart?.resize(); chart?.startTick(); }); };
  document.addEventListener("vt:done", go, { once: true });
  setTimeout(go, 1500); // 兜底：转场异常时不至于一直不画
}
function showChart() {
  chart?.resize();
  openGate();
  if (!chart) initChart(true).then((c) => { if (c && page === "overview") { c.resize(); if (!gate) c.startTick(); } });
}

/* ---------- 图例、坐标轴、索引卡 ---------- */
function renderCard() {
  const c = activeC;
  if (!c) { $("#card").innerHTML = ""; return; }
  const n = nextDeadline(c);
  $("#card").dataset.id = c.id;
  $("#card").innerHTML = `<div class="h">${esc(c.short)}</div>
    <div class="d ${tone(c)}">${n ? `剩余 ${n.days} 天 · ${esc(n.k)} ${esc(md(n.d))}` : "日期未定"}</div>
    <div class="d">${esc(prizeText(c))} · 价值 ${value(c).toFixed(0)}</div>
    <div class="b">${esc(c.brief)}</div><span class="more">看详情</span>`;
}
function setActive(c) { if (c === activeC) return; activeC = c; renderCard(); }
$("#card").addEventListener("click", (e) => { const id = e.currentTarget.dataset.id; if (id) openSheet(id); });

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
function renderLegend() {
  const s = M[axes.size];
  const q = quadOn() ? `
    <div class="lg-r"><b>虚线</b><ul class="lg-c"><li><i class="dash v"></i>剩余 30 天</li><li><i class="dash h"></i>价值中位数</li></ul></div>
    <div class="lg-r"><b>象限</b><div class="lg-q"><span></span><span>30 天内</span><span>30 天后</span><span>价值高</span><em>立刻报名</em><em>提前准备</em><span>价值低</span><em>顺手就打</em><em>先放着</em></div></div>` : "";
  $("#legend").innerHTML = `
    <div class="lg-r"><b>颜色</b><ul class="lg-c"><li><i class="dot hot"></i>14 天内截止</li><li><i class="dot"></i>14 天后截止</li><li><i class="dot none"></i>日期未定</li></ul></div>
    <div class="lg-r"><b>大小</b><div class="lg-s"><span>${esc(s.label)}</span><span><i class="sz s"></i>${esc(s.ends[0])}</span><span><i class="sz l"></i>${esc(s.ends[1])}</span></div></div>
    ${q}
    <div class="lg-r"><b>操作</b><span class="lg-op">${coarse ? "横滑旋转，点球看详情" : `拖动旋转，${MOD}+滚轮缩放，点球看详情`}</span></div>`;
}
function renderAxes() {
  const opts = (sel) => Object.entries(M).map(([k, m]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${m.label}</option>`).join("");
  $("#axesForm").innerHTML = [["x", "横轴"], ["y", "纵轴"], ["z", "纵深"], ["size", "大小"]].map(([k, l]) => `<label class="ax"><b>${l}</b><select data-a="${k}" aria-label="${l}">${opts(axes[k])}</select></label>`).join("");
}
$("#axesForm").addEventListener("change", (e) => { axes[e.target.dataset.a] = e.target.value; chart?.rebuildGrid(); chart?.buildTicks(); chart?.retarget(); chart?.updateQuad(); renderLegend(); });

/* ---------- 日期滑块和日历 ---------- */
let playing = null;
function setClock(v) {
  offset = clamp(Math.round(+v), 0, MAXOFF); $("#clockIn").value = offset;
  const d = now();
  $("#clockDate").innerHTML = `<span class="cd-en">${enDate(d)}</span> <span class="cd-wk">周${WEEK[d.getDay()]}</span>`;
  $("#asof").hidden = offset === 0; $("#asofDate").textContent = dateText(d);
  refresh();
  if (!cal.hidden) renderCal();
  geoPage?.sync();
}
function stopPlay() { clearInterval(playing); playing = null; $("#play").textContent = "▶"; $("#play").setAttribute("aria-label", "播放时间"); }
$("#asofReset").addEventListener("click", () => { stopPlay(); setClock(0); });
$("#clockIn").addEventListener("input", (e) => { stopPlay(); setClock(e.target.value); });
$("#play").addEventListener("click", () => {
  if (playing) return stopPlay();
  if (offset >= MAXOFF) setClock(0);
  $("#play").textContent = "❚❚"; $("#play").setAttribute("aria-label", "暂停");
  playing = setInterval(() => { if (offset >= MAXOFF) return stopPlay(); setClock(offset + 2); }, 90);
});

const cal = $("#cal"), calBtn = $("#clockBtn");
let calMonth = null, calFocus = null;
const due = new Map(); // 日期 -> 这天截止的比赛
function buildDue() {
  due.clear();
  for (const c of comps) {
    const ds = [["报名截止", c.reg_deadline], ["提交截止", c.submit_deadline]].filter(([, d]) => d);
    const seen = new Set();
    for (const [k, d] of ds) {
      const key = d.slice(0, 10); if (seen.has(key)) continue; seen.add(key);
      if (!due.has(key)) due.set(key, []);
      due.get(key).push(`${c.short} ${k}`);
    }
  }
}
const offOf = (d) => Math.round((d - today) / DAY);
function renderCal(focus) {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
  const max = new Date(+today + MAXOFF * DAY);
  const prevOk = new Date(y, m, 1) > today, nextOk = new Date(y, m + 1, 1) <= max;
  const sel = ymd(now()), td = ymd(today), fk = ymd(calFocus);
  let cells = "一二三四五六日".split("").map((w) => `<span class="wd">${w}</span>`).join("") + "<span></span>".repeat(lead);
  for (let i = 1; i <= n; i++) {
    const d = new Date(y, m, i), key = ymd(d), off = offOf(d), dis = off < 0 || off > MAXOFF, list = due.get(key);
    const cls = ["cd", key === td && "td", key === sel && "sel", list && "due"].filter(Boolean).join(" ");
    const lab = `${m + 1}月${i}日 周${WEEK[d.getDay()]}${key === td ? "，今天" : ""}${list ? `，${list.length} 项截止` : ""}`;
    cells += `<button type="button" class="${cls}" data-off="${off}" ${dis ? "disabled" : ""} tabindex="${key === fk && !dis ? 0 : -1}" aria-label="${esc(lab)}" ${key === sel ? 'aria-current="date"' : ""}${list ? ` title="${esc(list.join("\n"))}"` : ""}>${i}</button>`;
  }
  cal.innerHTML = `<div class="cal-h"><button type="button" data-m="-1" aria-label="上个月" ${prevOk ? "" : "disabled"}>‹</button><span>${y}年${m + 1}月</span><button type="button" data-m="1" aria-label="下个月" ${nextOk ? "" : "disabled"}>›</button></div>
    <div class="cal-g">${cells}</div>
    <div class="cal-f"><span><i></i>有比赛截止</span><button type="button" data-today>回到今天</button></div>`;
  if (focus) (cal.querySelector('.cd[tabindex="0"]') || cal.querySelector(".cd:not(:disabled)"))?.focus();
}
function openCal() {
  calFocus = now(); calMonth = new Date(calFocus.getFullYear(), calFocus.getMonth(), 1);
  cal.hidden = false; calBtn.setAttribute("aria-expanded", "true");
  renderCal(true);
}
function closeCal(back) {
  if (cal.hidden) return;
  cal.hidden = true; calBtn.setAttribute("aria-expanded", "false");
  if (back) calBtn.focus();
}
calBtn.addEventListener("click", () => (cal.hidden ? openCal() : closeCal(true)));
cal.addEventListener("click", (e) => {
  const mb = e.target.closest("[data-m]");
  if (mb) {
    const dir = mb.dataset.m;
    calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + +dir, 1); renderCal();
    // 重绘后原按钮没了，焦点放回同方向的翻月按钮，到头了就放到另一个
    (cal.querySelector(`[data-m="${dir}"]:not(:disabled)`) || cal.querySelector("[data-m]:not(:disabled)"))?.focus();
    return;
  }
  if (e.target.closest("[data-today]")) { stopPlay(); setClock(0); closeCal(true); return; }
  const d = e.target.closest(".cd");
  if (d && !d.disabled) { stopPlay(); setClock(+d.dataset.off); closeCal(true); }
});
cal.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCal(true); return; }
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (!step || !e.target.closest(".cd")) return;
  e.preventDefault();
  const f = new Date(calFocus.getFullYear(), calFocus.getMonth(), calFocus.getDate() + step), off = offOf(f);
  if (off < 0 || off > MAXOFF) return;
  calFocus = f; calMonth = new Date(f.getFullYear(), f.getMonth(), 1); renderCal(true);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !cal.hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeCal(true); } }, true);
document.addEventListener("pointerdown", (e) => { if (!cal.hidden && !cal.contains(e.target) && !calBtn.contains(e.target)) closeCal(false); });
document.addEventListener("focusin", (e) => { if (!cal.hidden && !cal.contains(e.target) && !calBtn.contains(e.target)) closeCal(false); });

/* ---------- 指标对比 ---------- */
const PC = ["days", "prize", "travel", "opportunity", "prestige", "win", "fit", "effort", "value"];
const PW = 1260, PH = 420, PT = 50, PB = 26;
const px = (i) => 70 + i * ((PW - 140) / (PC.length - 1));
const py = (t) => PT + (1 - t) * (PH - PT - PB);
function renderPC() {
  const line = (c) => PC.map((k, i) => `${i ? "L" : "M"}${px(i).toFixed(1)} ${py(pcT(k, c)).toFixed(1)}`).join("");
  const rank = { none: 0, "": 1, hot: 2 }; // 红线画在最上面
  let g = comps.filter((c) => !isGone(c)).sort((a, b) => rank[tone(a)] - rank[tone(b)])
    .map((c) => `<path class="ln ${tone(c)} ${passes(c) ? "" : "off"}" data-id="${c.id}" d="${line(c)}"/>`).join("");
  PC.forEach((k, i) => {
    const x = px(i), m = M[k];
    g += `<line class="rod" x1="${x}" x2="${x}" y1="${PT}" y2="${PH - PB}"/>`;
    g += `<text x="${x}" y="24" text-anchor="middle" font-size="15" font-weight="500">${m.label}</text>`;
    m.ticks.forEach(([t, l]) => { g += `<text x="${x - 7}" y="${py(m.pcFlip ? 1 - t : t) + 4}" text-anchor="end" font-size="11" opacity=".55">${esc(l)}</text>`; });
    const br = ui.brush[k];
    if (br) g += `<rect class="br" x="${x - 5}" width="10" y="${py(br[1])}" height="${py(br[0]) - py(br[1])}"/>`;
    g += `<rect class="hit" data-k="${k}" x="${x - 20}" width="40" y="${PT - 8}" height="${PH - PT - PB + 16}"/>`;
  });
  const svg = $("#pc"); svg.innerHTML = g;
  svg.classList.toggle("brushed", Object.keys(ui.brush).length > 0);
}
{
  const svg = $("#pc"); let drag = null;
  const tOf = (e) => { const r = svg.getBoundingClientRect(); const y = (e.clientY - r.top) / r.height * PH; return clamp(1 - (y - PT) / (PH - PT - PB)); };
  svg.addEventListener("pointerdown", (e) => {
    const h = e.target.closest(".hit"); if (!h) return;
    e.preventDefault(); svg.setPointerCapture(e.pointerId);
    drag = { k: h.dataset.k, a: tOf(e), moved: false };
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const b = tOf(e); if (Math.abs(b - drag.a) > .012) drag.moved = true;
    if (drag.moved) { ui.brush[drag.k] = [Math.min(drag.a, b), Math.max(drag.a, b)]; refresh(); }
  });
  svg.addEventListener("pointerup", () => { if (drag && !drag.moved && ui.brush[drag.k]) { delete ui.brush[drag.k]; refresh(); } drag = null; });
  svg.addEventListener("click", (e) => { const l = e.target.closest(".ln"); if (l) openSheet(l.dataset.id); });
  svg.addEventListener("mouseover", (e) => {
    const l = e.target.closest(".ln"); if (!l) return;
    const c = comps.find((x) => x.id === l.dataset.id), n = nextDeadline(c);
    $("#pcName").textContent = `${c.short} · 价值 ${value(c).toFixed(0)} · ${n ? `剩余 ${n.days} 天` : "日期未定"}`;
  });
}
function renderWeights() {
  const map = { days: null, prize: "prize", travel: "travel", opportunity: "opportunity", prestige: "prestige", win: "win", fit: "fit", effort: "effort", value: null };
  $("#weights").innerHTML = PC.map((k) => {
    const w = map[k];
    if (!w) return `<div>${k === "value" ? "加权得出" : "不计入价值分"}</div>`;
    return `<div><output id="wo-${w}">${weights[w]}</output><input type="range" min="0" max="5" step="1" value="${weights[w]}" data-k="${w}" aria-label="${DIMS.find((d) => d[0] === w)[1]}权重"></div>`;
  }).join("");
  renderPresets();
}
function renderPresets() { $("#presets").innerHTML = Object.keys(PRESETS).map((k) => `<button type="button" data-p="${k}" aria-pressed="${JSON.stringify(PRESETS[k]) === JSON.stringify(weights)}">${k}</button>`).join(""); }
$("#weights").addEventListener("input", (e) => {
  const k = e.target.dataset.k; if (!k) return;
  weights[k] = +e.target.value; $("#wo-" + k).textContent = weights[k]; store.set("radar-w2", weights); renderPresets(); refresh();
});
$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  weights = { ...PRESETS[b.dataset.p] }; store.set("radar-w2", weights); renderWeights(); refresh();
});

/* ---------- 评分细则（规程页）：开 250ms，关 150ms，动画在 transition.css ---------- */
const rules = $("#rules");
function openRules() {
  closeToc(true);
  const sum = DIMS.reduce((a, [k]) => a + (weights[k] || 0), 0) || 1;
  rules.querySelectorAll("#rulesBody tr").forEach((tr) => {
    const w = weights[tr.dataset.k] || 0;
    // 权重写成数字、五个圆点（实心几个就是几）、百分比：3 ●●●○○ 15%
    tr.lastElementChild.innerHTML = `<b>${w}</b> <span class="dots" aria-hidden="true"><span class="on">${"●".repeat(w)}</span>${"○".repeat(5 - w)}</span> <span class="pct">${Math.round(w / sum * 100)}%</span>`;
  });
  rules.classList.remove("is-closing");
  if (!rules.open) rules.showModal();
}
// 退场动画放完再真正关掉；减少动态时直接关
function closeDialog(d) {
  if (!d.open || d.classList.contains("is-closing")) return;
  if (reduced) { d.close(); return; }
  d.classList.add("is-closing");
  const end = () => { d.classList.remove("is-closing"); d.close(); };
  const a = d.getAnimations().find((x) => x.animationName === "dlg-out" || x.animationName === "fade-out");
  if (a) a.finished.then(end, end); else setTimeout(end, 160);
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-rules]")) openRules(); });
rules.addEventListener("click", (e) => { if (e.target === rules || e.target.closest("[data-close]")) closeDialog(rules); });
rules.addEventListener("cancel", (e) => { e.preventDefault(); closeDialog(rules); });

/* ---------- 手机目录 ---------- */
const toc = $("#toc");
function openToc() {
  const live = comps.filter((c) => !isGone(c));
  const cnt = { picks: `${Math.min(15, $$("#picks li[data-id]").length)} 场`, live: `${live.length} 场`, offline: `${live.filter((c) => c.format !== "线上").length} 场` };
  for (const s of toc.querySelectorAll("small[data-c]")) s.textContent = cnt[s.dataset.c] || "";
  toc.classList.remove("is-closing");
  if (!toc.open) toc.showModal();
}
function closeToc(now) { if (!toc.open) return; if (now) { toc.close(); return; } closeDialog(toc); }
document.addEventListener("click", (e) => { if (e.target.closest(".tab-index")) openToc(); });
toc.addEventListener("click", (e) => {
  if (e.target === toc || e.target.closest("[data-close]")) closeDialog(toc);
  else if (e.target.closest("a")) closeToc(true); // 链接照常由下面的导航处理
});
toc.addEventListener("cancel", (e) => { e.preventDefault(); closeDialog(toc); });

/* ---------- 重点关注 ---------- */
// 筛选条在总览页最上面，01 也按筛选条件取
function renderPicks() {
  const live = comps.filter(passes);
  const none = `<li class="empty">这组条件下没有比赛。</li>`;
  // 每行三列：序号、比赛名加说明、右侧大数字
  const item = (c, i, n, m, hot) => `<li tabindex="0" data-id="${c.id}"><span class="no">${pad2(i + 1)}</span><span class="pk-b"><span class="t nm">${esc(c.short)}</span><span class="m">${esc(m)}</span></span><span class="n${hot ? " hot" : ""}">${n}</span></li>`;
  const days = (n) => `${n.days}<small>天</small>`;
  const dueList = live.filter((c) => nextDeadline(c)).sort((a, b) => nextDeadline(a).days - nextDeadline(b).days).slice(0, 5);
  $("#pkDue").innerHTML = dueList.map((c, i) => { const n = nextDeadline(c); return item(c, i, days(n), `${n.k} ${md(n.d)} · ${prizeText(c)}`, n.days <= 14); }).join("");
  const label = Object.fromEntries(DIMS);
  const top = live.slice().sort((a, b) => value(b) - value(a)).slice(0, 5);
  $("#pkValue").innerHTML = top.map((c, i) => {
    const d = dims(c);
    const why = DIMS.map(([k]) => k).filter((k) => k !== "effort").sort((a, b) => d[b] - d[a]).slice(0, 2).map((k) => `${label[k]} ${d[k].toFixed(0)}`).join("，");
    return item(c, i, value(c).toFixed(0), why);
  }).join("");
  const rank = { "全包机酒": 0, "部分报销/补贴": 1, "仅食宿": 2 };
  const tv = live.filter((c) => c.format !== "线上" && HELPS.includes(c.travel)).sort((a, b) => rank[a.travel] - rank[b.travel] || (nextDeadline(a)?.days ?? 999) - (nextDeadline(b)?.days ?? 999)).slice(0, 5);
  $("#pkTravel").innerHTML = tv.map((c, i) => { const n = nextDeadline(c); return item(c, i, n ? days(n) : "—", `${travelText(c)} · ${place(c)}`, n && n.days <= 14); }).join("");
  for (const id of ["#pkDue", "#pkValue", "#pkTravel"]) if (!$(id).children.length) $(id).innerHTML = none;
}
$("#picks").addEventListener("click", (e) => { const l = e.target.closest("li[data-id]"); if (l) openSheet(l.dataset.id, false, l); });
// 回车：先 preventDefault。openSheet 把焦点移到关闭按钮，不拦的话同一次按键的 keypress 会落在关闭按钮上，抽屉刚开就关
$("#picks").addEventListener("keydown", (e) => { const l = e.target.closest("li[data-id]"); if (l && e.key === "Enter") { e.preventDefault(); openSheet(l.dataset.id, false, l); } });

/* ---------- 赛事清单：按剩余天数分组，组名只在左列出现一次 ---------- */
const BUCKETS = [["7 天内", 0, 7], ["14 天内", 8, 14], ["30 天内", 15, 30], ["3 个月内", 31, 90], ["更晚", 91, 1e4], ["日期未定", null, null]];
function renderGroups() {
  const list = comps.filter(passes);
  const row = (c) => {
    const n = nextDeadline(c);
    const dd = n ? `<span class="dd${n.days <= 14 ? " hot" : ""}">${n.days}<small>天</small><em>${esc(enDay(n.d))}</em></span>` : `<span class="dd none">未定</span>`;
    return `<div class="row" role="button" tabindex="0" data-id="${c.id}">${dd}
      <div class="c-name"><div class="t">${esc(c.short)}</div><div class="b">${esc(c.brief)}</div></div>
      <div class="c-meta"><span class="c-dom">${esc(c.domain)}</span><span class="c-pl">${esc(place(c))}</span><span class="c-pz">${esc(prizeText(c))}</span><span class="c-tv">${esc(travelText(c))}</span></div>
      <span class="v">${value(c).toFixed(0)}</span></div>`;
  };
  const html = BUCKETS.map(([name, a, b]) => {
    const rows = list.filter((c) => { const n = nextDeadline(c); return a === null ? !n : n && n.days >= a && n.days <= b; }).sort((x, y) => value(y) - value(x));
    const hot = a !== null && b <= 14;
    return rows.length ? `<section class="group grp${hot ? " hot" : ""}"><div class="gl"><h3>${name}</h3><small>${rows.length} 场</small></div><div class="rows">${rows.map(row).join("")}</div></section>` : "";
  }).join("");
  $("#groups").innerHTML = html || `<p class="empty">这组条件下没有比赛。</p>`;
  const live = comps.filter((c) => !isGone(c)).length;
  $("#shown").innerHTML = list.length === live ? `共 <b>${live}</b> 场` : `筛出 <b>${list.length}</b> / ${live} 场`;
  $("#listStand").textContent = list.length === live ? `共 ${live} 场` : `筛出 ${list.length} 场`;
}
$("#groups").addEventListener("click", (e) => { const l = e.target.closest(".row"); if (l) openSheet(l.dataset.id, false, l); });
$("#groups").addEventListener("keydown", (e) => { const l = e.target.closest(".row"); if (l && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openSheet(l.dataset.id, false, l); } });

document.addEventListener("click", (e) => {
  const b = e.target.closest(".seg button"); if (!b) return;
  const s = b.parentElement;
  s.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  ui[s.dataset.f] = b.dataset.v; refresh();
});
$("#fDomain").addEventListener("change", (e) => { ui.domain = e.target.value; refresh(); });
$("#fTravel").addEventListener("change", (e) => { ui.travel = e.target.checked; refresh(); });
$("#fQ").addEventListener("input", (e) => { ui.q = e.target.value; refresh(); });

/* ---------- 地域分布：第一次进入 #geo 时才加载 places.css 和 places.js ---------- */
let geoPage = null, geoLoad = null, geoCss = null;
// data.json 到了、comps 填好以后 resolve。地域分布页等它
let markReady;
const dataReady = new Promise((res) => { markReady = res; });
const geoApi = {
  ready: dataReady,
  comps: () => comps,
  nextDeadline, isGone,
  offset: () => offset,
  dateText: () => dateText(now()),
  openSheet: (id) => openSheet(id),
  resetDate: () => { stopPlay(); setClock(0); },
  visible: () => page === "geo",
  sheetOpen: () => !$("#sheet").hidden,
};
function loadGeo() {
  if (geoLoad) return geoLoad;
  geoCss ??= new Promise((res) => {
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = "places.css?v=20261225a"; l.onload = l.onerror = res;
    document.head.append(l);
  });
  geoLoad = Promise.all([import("./places.js?v=20261225a"), geoCss])
    .then(([m]) => m.mount($("#pgGeo"), geoApi))
    .then((g) => { geoPage = g; geoExhibit(); if (page === "geo") g.show(); else g.hide(); })
    .catch((err) => {
      console.error(err);
      geoLoad = null;
      $("#pgGeo").innerHTML = `<p class="geo-wait">没有加载出来，刷新页面再试</p>`;
    });
  return geoLoad;
}
// 地域分布页的档案照片和 Exhibit 04 行插到 places.js 生成的左栏顶上（转场的落点）；位置由 places.css 定，外观在 style.css
function geoExhibit() {
  const side = $("#pgGeo .gside-l");
  if (!side || side.querySelector(".exh-thumb")) return;
  side.insertAdjacentHTML("afterbegin", `<span class="exh-thumb" data-n="4" aria-hidden="true"></span><p class="exh">Exhibit 04</p>`);
  fillThumbs(side);
  // 从手记点进来时焦点放在加载提示上，页面挂上来后提示没了，焦点掉回 body：补到标题上
  if (page === "geo" && (document.activeElement === document.body || !document.activeElement)) focusHead(null, "geo");
}
// 档案照片填简图和钉子：board.js 有就用它的（和首页照片同一份简图），没有就自己填
const SK = { 1: "01-picks", 2: "02-value", 3: "03-axes", 4: "04-atlas", 5: "05-ledger" };
function fillThumbs(root = document) {
  if (window.__board?.fillThumbs) return window.__board.fillThumbs(root);
  for (const el of $$(".exh-thumb[data-n]", root)) {
    if (el.dataset.filled) continue;
    el.dataset.filled = "1";
    const n = +el.dataset.n;
    el.innerHTML = `<i class="exh-pin" aria-hidden="true"></i>`;
    fetch(`board/sketch/${SK[n]}.svg`).then((r) => (r.ok ? r.text() : "")).then((t) => {
      const i = t.indexOf("<svg");
      el.insertAdjacentHTML("afterbegin", i < 0 ? `<span class="exh-num">${pad2(n)}</span>` : t.slice(i).replace(/<svg\b/, '<svg aria-hidden="true" focusable="false"'));
    }, () => {});
  }
}

/* ---------- 路由 ----------
   四页：手记（无 hash）、总览（#overview、#picks、#map、#axes9）、地域分布 #geo、赛事清单 #list。
   带比赛时是 #overview/<id>、#geo/<id>、#list/<id>，打开详情抽屉。
   history.state = { page, sec, n, idx, boardY, sheet, pushed }：n 是当前页的编号（回手记时照片飞回哪张），
   idx 决定横切方向，boardY 是离开手记时的滚动位置，pushed 表示这条记录是打开抽屉时推进来的（关抽屉时后退）。
   手记由 board.js 管，这里只调 window.__board.show()/hide()。 */
const IDX = { board: 0, overview: 1, geo: 4, list: 5 };
const SEC_N = { picks: 1, map: 2, axes9: 3 };
const PAGE_HASH = { board: "", overview: "#overview", geo: "#geo", list: "#list" };
let page = "overview", curSec = "picks";
function parse(hash) {
  let h = String(hash ?? location.hash).replace(/^#/, "");
  try { h = decodeURIComponent(h); } catch {} // #%E4 这类坏编码按原样用，别让整个脚本崩掉
  if (!h) return { page: "board", id: "", sec: null };
  if (h === "list" || h.startsWith("list/")) return { page: "list", id: h.slice(5), sec: null };
  if (h === "geo" || h.startsWith("geo/")) return { page: "geo", id: h.slice(4), sec: null };
  if (h === "overview" || h.startsWith("overview/")) return { page: "overview", id: h.slice(9), sec: null };
  if (["picks", "map", "axes9"].includes(h)) return { page: "overview", id: "", sec: h };
  return { page: "overview", id: h, sec: null }; // 旧链接 #<比赛id>
}
const nOf = (p, sec) => (p === "overview" ? SEC_N[sec || curSec] || 1 : p === "geo" ? 4 : p === "list" ? 5 : 0);
function curN() { return nOf(page, curSec); }
function stateNow() {
  const p = parse(), hs = history.state || {};
  return { page: p.page, sec: p.sec, id: p.id, sheet: p.id || "", n: hs.n || nOf(p.page, p.sec), idx: IDX[p.page], boardY: hs.boardY ?? 0, pushed: !!hs.pushed };
}

// 滚动容器：方案 A 是 window，方案 B 是 .dossier
const scroller = () => (DOSSIER && page !== "board" ? dossier : null);
function scrollToY(y, behavior = "instant") { (scroller() || window).scrollTo({ top: Math.max(0, y), behavior }); }
function secY(el) {
  const s = scroller(), r = el.getBoundingClientRect();
  return s ? r.top - s.getBoundingClientRect().top + s.scrollTop : r.top + scrollY;
}
// 区块顶到吸顶部分（96px）下面；第一节直接回到顶
function scrollToSec(sec, behavior = "instant") {
  const el = $("#" + sec); if (!el) return;
  scrollToY(sec === "picks" ? 0 : secY(el) - 96, behavior);
}

const filters = $("#filters");
function setPage(p, st) {
  const from = page;
  page = p;
  if (p !== "overview") stopPlay(); // 播放按钮只在总览页上，离开总览就停在当前日期
  // 先让手记记下滚动位置再换页：换页后手记隐藏，新页面如果只有一屏高，scrollY 已经被压成 0
  if (p !== "board" && from === "board") window.__board?.hide();
  document.body.dataset.page = p;
  $("#pgOverview").hidden = p !== "overview"; $("#pgList").hidden = p !== "list"; $("#pgGeo").hidden = p !== "geo";
  if (p === "board") window.__board?.show();
  $("#pgBoard").inert = p !== "board";
  if (p === "list") $("#pgList").prepend(filters); else $("#pgOverview").prepend(filters);
  // 地域分布页关掉滚动锚定，免得筛国家时页面跟着跳
  html.style.overflowAnchor = p === "geo" ? "none" : "";
  // 回到手记时停在离开时的位置（窄屏手记会滚动）；子页回到顶，目标区块由 route 再滚
  if (p === "board") window.scrollTo({ top: window.__board?.scrollY ?? st?.boardY ?? 0, behavior: "instant" });
  else scrollToY(0);
  if (p === "overview") showChart();
  if (p === "geo") { if (geoPage) geoPage.show(); else loadGeo(); }
  else geoPage?.hide();
  if (p !== "board") updateTabs();
}
// 换页后焦点给目标区块的 h2（只在焦点已经丢了、或还在手记和别的页上时）
function focusHead(sec, p) {
  const a = document.activeElement;
  const lost = !a || a === document.body || $("#pgBoard").contains(a) || a.checkVisibility?.() === false || a.closest(".tabs, .toc, .cont, .sec-more");
  if (!lost) return;
  const h = p === "overview" ? $(`#${sec || "picks"} h2`) : p === "list" ? $("#pgList h2") : $("#pgGeo .gside-l h1, #pgGeo .gside-l h2") || $("#pgGeo .exh");
  if (!h) return;
  if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  h.focus({ preventScroll: true });
}
function route() {
  const st = stateNow();
  const { page: p, sec, id } = st;
  const wasOpen = !$("#sheet").hidden;
  const changed = p !== page;
  // 只是关抽屉（后退回打开前那条记录）：那条记录里的 sec 是打开抽屉前的，用户可能已经滚到别的区块，不能拿它改页签高亮
  const onlyClose = wasOpen && !id && !changed;
  if (changed) setPage(p, st);
  if (sec && !onlyClose) {
    curSec = sec;
    // 换页时立刻定位，View Transition 要拍到最终画面
    if (changed) scrollToSec(sec, "instant");
    else scrollToSec(sec, reduced ? "instant" : "smooth");
  }
  if (changed && p !== "board") focusHead(sec, p);
  if (id && comps.some((c) => c.id === id)) openSheet(id, true);
  else if (wasOpen) hideSheet();
  if (p !== "board") updateTabs();
  T.track(st);
}
async function go(hash, extra = {}) {
  const p = parse(hash);
  const hs = history.state || {};
  const st = { page: p.page, sec: p.sec, n: extra.n || nOf(p.page, p.sec), idx: IDX[p.page], boardY: page === "board" ? scrollY : hs.boardY ?? 0, ...extra };
  // 连点同一个入口时地址不变，换成 replaceState，免得历史里留下重复的记录
  const same = (hash || "") === location.hash && p.page === page;
  try { if (same) history.replaceState(st, "", hash || location.pathname + location.search); else history.pushState(st, "", hash || location.pathname + location.search); } catch {}
  await ensureBoot();
  route();
}
function goBoard() { if (page !== "board") T.backToBoard(curN()); }
function navTo(hash) {
  const p = parse(hash);
  if (p.page === "board") return goBoard();
  if (page === "board") return T.openExhibit(0, hash);
  // 第一次进地域分布页：places.js 还没挂上时转场会拍到空的加载态，最多等 300ms 让左栏和数字先出来，超时照常转场
  T.lateral(IDX[page], IDX[p.page], async () => {
    await go(hash);
    if (p.page === "geo" && !geoPage && geoLoad) await Promise.race([geoLoad, new Promise((r) => setTimeout(r, 300))]);
  }, p.page);
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-page], a[data-sec]");
  if (!a || a.closest("#pgBoard") || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const tp = a.dataset.page || "overview";
  if (tp === "board") return goBoard();
  if (a.dataset.sec) {
    // 总览内 01–03 之间不起 VT，平滑滚动
    if (page === "overview") {
      scrollToSec(a.dataset.sec, reduced ? "instant" : "smooth");
      curSec = a.dataset.sec; updateTabs();
      try { history.replaceState({ ...history.state, sec: a.dataset.sec, n: curN() }, "", "#" + a.dataset.sec); } catch {}
      T.track(stateNow());
    } else navTo("#" + a.dataset.sec);
    return;
  }
  if (tp === page) scrollToY(0, reduced ? "instant" : "smooth");
  else navTo(PAGE_HASH[tp] ?? "");
});

/* ---------- 页签：当前项高亮，红线移过去 ---------- */
const tabs = $(".tabs"), ink = $(".nav-ink");
function updateTabs() {
  const n = curN();
  let on = null;
  for (const t of $$("[data-n]", tabs)) {
    const hit = +t.dataset.n === n;
    t.classList.toggle("on", hit);
    if (hit) { t.setAttribute("aria-current", "page"); on = t; } else t.removeAttribute("aria-current");
  }
  if (!on || !ink || !tabs.offsetParent) return;
  const r = on.getBoundingClientRect(), base = (ink.offsetParent || tabs).getBoundingClientRect();
  // 第一次放上去不要从 0 滑过来
  if (!ink.style.getPropertyValue("--ink-x")) { ink.style.transition = "none"; requestAnimationFrame(() => requestAnimationFrame(() => { ink.style.transition = ""; })); }
  // --ink-x 是像素长度，--ink-w 是不带单位的宽度（style.css 里 width:1px 再 scaleX）
  ink.style.setProperty("--ink-x", `${Math.round(r.left - base.left)}px`);
  ink.style.setProperty("--ink-w", String(Math.round(r.width)));
}
addEventListener("resize", () => { if (page !== "board") updateTabs(); });
// 总览页内按滚动位置高亮 01–03
{
  const seen = new Map();
  const io = new IntersectionObserver((es) => {
    for (const e of es) seen.set(e.target.id, e.isIntersecting);
    if (page !== "overview") return;
    const s = ["picks", "map", "axes9"].find((k) => seen.get(k));
    if (s && s !== curSec) { curSec = s; updateTabs(); }
  }, { root: DOSSIER ? dossier : null, rootMargin: "-96px 0px -60% 0px" });
  for (const id of ["picks", "map", "axes9"]) io.observe($("#" + id));
}

// 方案 B：点两侧压暗的手记，或按 Esc（抽屉、细则、目录都没开时）等于点“回手记”
$("#deskScrim").addEventListener("click", goBoard);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !DOSSIER || page === "board" || e.defaultPrevented) return;
  if (!$("#sheet").hidden || rules.open || toc.open || !cal.hidden) return;
  goBoard();
});

// 先按地址切到对应页面，地域分布页这时就开始下载；抽屉要等 data.json，在 boot 里的 route() 打开
history.scrollRestoration = "manual";
{
  const p = parse().page;
  page = p === "board" ? "board" : "";
  setPage(p, history.state);
  if (p !== "board") { const s = parse().sec; if (s) curSec = s; }
}
T.bind({ go, route, parse, state: stateNow, curN });
T.track(stateNow());
// 给 board.js 用的接口，见 board.js 文件头
window.__app = { go, openRules: () => openRules(), ready: () => ensureBoot() };

/* ---------- 详情抽屉（档案卡）：开 360ms（内容到 480ms），关 180ms，动画在 transition.css ---------- */
const sheet = $("#sheet"), scrim = $("#scrim");
let backFocus = null, closing = null;
const sheetOpen = () => !sheet.hidden && !sheet.classList.contains("is-closing");
function factsHTML(c) {
  const when = c.event_start ? md(c.event_start) + (c.event_end && c.event_end !== c.event_start ? " 至 " + md(c.event_end) : "") : "未定";
  const facts = [
    ["报名截止", c.reg_deadline ? md(c.reg_deadline) : "官网未写"], ["提交截止", c.submit_deadline && c.submit_deadline !== c.reg_deadline ? md(c.submit_deadline) : null],
    ["比赛时间", when], ["地点", c.format === "线上" ? "线上" : c.city], ["奖金", c.prize_note],
    ["差旅", c.format === "线上" ? null : [c.travel, c.travel_note].filter(Boolean).join("。")], ["组队", c.team_size], ["资格", c.eligibility], ["主办", c.organizer],
  ].filter((f) => f[1]).map(([k, v]) => ({ k, v: String(v), wide: String(v).length > 24 }));
  // 两列：超过 24 字的格占满两列；单格后面紧跟宽格、或最后剩一格时，这一格也占满两列，不留空格子
  let col = 0;
  facts.forEach((f, i) => {
    if (f.wide) { if (col === 1) facts[i - 1].wide = true; col = 0; return; }
    col = (col + 1) % 2;
  });
  if (col === 1) facts[facts.length - 1].wide = true;
  return facts.map((f) => `<div class="fact${f.wide ? " wide" : ""}"><dt>${f.k}</dt><dd>${esc(f.v)}</dd></div>`).join("");
}
function openSheet(id, fromRoute, rowEl) {
  const c = comps.find((x) => x.id === id); if (!c) return;
  const t0 = performance.now();
  const wasHidden = sheet.hidden || sheet.classList.contains("is-closing");
  if (sheet.hidden) backFocus = rowEl || document.activeElement;
  // 被点的那一行底色闪一下，80ms
  if (rowEl && !reduced) rowEl.animate({ backgroundColor: ["#F2ECDF", "rgba(242,236,223,0)"] }, { duration: 80 });
  const n = nextDeadline(c), ds = dims(c), v = value(c);
  const tags = [c.domain, c.format, c.format === "线上" ? "" : place(c), n ? `${n.k}还剩 ${n.days} 天` : "日期未定"].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join("");
  const stamp = !n ? `<span class="stamp nodate">日期未定</span>` : n.days <= 14 ? `<span class="stamp due">${n.days ? `还剩 <b>${n.days}</b> 天` : "今天截止"}</span>` : "";
  const top = Math.max(...DIMS.map(([k]) => ds[k]));
  const no = String(comps.indexOf(c) + 1).padStart(4, "0");
  $("#sheetBody").innerHTML = `
    <p class="sh-kick rv" style="--i:0">Exhibit ${pad2(curN() || 5)} <span>No. ${no}</span></p>
    <h3 class="sh-title rv" style="--i:0">${esc(c.name)}</h3>
    <p class="sh-tags rv" style="--i:1">${tags}</p>
    ${stamp}
    <dl class="facts rv" style="--i:2">${factsHTML(c)}</dl>
    <section class="rv" style="--i:3"><h4>要做什么</h4><p>${esc(c.brief || "赛题未公布")}</p></section>
    <section class="rv" style="--i:3"><h4>适合什么项目</h4><p>${esc(c.fit || "待补充")}</p></section>
    ${c.need ? `<section class="rv" style="--i:3"><h4>门槛</h4><p>${esc(c.need)}</p></section>` : ""}
    ${c.note ? `<p class="warn rv" style="--i:3">${esc(c.note)}</p>` : ""}
    ${c.url ? `<a class="sh-go rv" style="--i:4" href="${esc(c.url)}" target="_blank" rel="noopener">打开比赛原网页</a>` : `<p class="warn rv" style="--i:4">这场没有找到官方链接。</p>`}
    <div class="score rv" style="--i:4"><span class="seal"><b>${v.toFixed(0)}</b><small>价值分</small></span>
      <ul class="bars">${DIMS.map(([k, l]) => `<li${ds[k] === top ? ' class="top"' : ""}><span>${l}</span><i><b data-w="${(ds[k] * 10).toFixed(1)}"></b></i><em>${ds[k].toFixed(0)}</em></li>`).join("")}</ul></div>
    <p class="src rv" style="--i:4">信息来源：${esc(c.confidence || "未注明")}。报名前回原网页确认一次。</p>`;
  if (closing) { closing(); closing = null; }
  sheet.hidden = false; scrim.hidden = false;
  $("#top").inert = true;
  $("#sheetBody").scrollTop = 0; // 抽屉的滚动容器是 #sheetBody（阴影在 .sheet::before 上）
  if (wasHidden) {
    // 刚从 display:none 变出来，动画会从头播
    sheet.classList.remove("is-closing"); scrim.classList.remove("is-closing");
    sheet.classList.add("is-open"); scrim.classList.add("is-open");
  }
  $("#close").focus({ preventScroll: true });
  // 得分条等抽屉滑到位（animationend）后再填数值；减少动态或已经开着时直接填
  const fill = () => { for (const b of $$(".bars b[data-w]", sheet)) b.style.width = b.dataset.w + "%"; };
  if (reduced || !wasHidden) fill();
  else {
    const a = sheet.getAnimations().find((x) => x.animationName === "sh-in");
    if (a) a.finished.then(fill, fill); else fill();
  }
  sheetTiming.build = Math.round((performance.now() - t0) * 10) / 10;
  if (fromRoute) return;
  const url = (PAGE_HASH[page] || "#overview") + "/" + encodeURIComponent(id);
  const st = { ...(history.state || stateNow()), sheet: id };
  try { if (wasHidden) history.pushState({ ...st, pushed: true }, "", url); else history.replaceState(st, "", url); } catch {}
  T.track(stateNow());
}
const sheetTiming = {};
function hideSheet() {
  if (sheet.hidden || sheet.classList.contains("is-closing")) return;
  const fin = () => {
    closing = null;
    sheet.hidden = true; scrim.hidden = true;
    sheet.classList.remove("is-open", "is-closing"); scrim.classList.remove("is-open", "is-closing");
  };
  $("#top").inert = false;
  // 焦点还给原来那一行；深链接直接打开的抽屉没有原行（backFocus 是 body 或已经藏起来），给本页标题
  const bf = backFocus;
  if (bf && bf !== document.body && bf.isConnected && bf.checkVisibility?.() !== false) bf.focus({ preventScroll: true });
  else if (page !== "board") { document.activeElement?.blur?.(); focusHead(curSec, page); }
  backFocus = null;
  if (reduced) { fin(); return; }
  sheet.classList.remove("is-open"); scrim.classList.remove("is-open");
  sheet.classList.add("is-closing"); scrim.classList.add("is-closing");
  closing = fin;
  const a = sheet.getAnimations().find((x) => x.animationName === "sh-out");
  const end = () => { if (closing === fin) fin(); };
  if (a) a.finished.then(end, end); else setTimeout(end, 200);
}
function closeSheet() {
  if (!sheetOpen()) return;
  // 是打开抽屉时推进来的那条记录就后退，popstate 里再关；直接打开带比赛的链接时没有上一条，改地址就行
  if (history.state?.pushed) { history.back(); return; }
  hideSheet();
  const { sheet: _s, pushed: _p, ...rest } = history.state || {};
  try { history.replaceState({ ...rest, sheet: "" }, "", PAGE_HASH[page] || location.pathname + location.search); } catch {}
  T.track(stateNow());
}
$("#close").addEventListener("click", () => closeSheet());
scrim.addEventListener("click", () => closeSheet());
// 抽屉开着时不锁 body 的滚动（锁了会去掉滚动条，整页重排一次，抽屉晚动）：只挡住遮罩上的滚轮和触摸滑动
scrim.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });
scrim.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetOpen()) { e.preventDefault(); closeSheet(); } });

/* ---------- 刷新与启动 ---------- */
function refresh() {
  if (fitValueAxis() && chart?.hasBalls) { chart.rebuildGrid(); chart.buildTicks(); }
  chart?.retarget(); chart?.updateQuad(); renderPC(); renderGroups(); renderPicks(); renderLegend();
  if (activeC && !passes(activeC)) setActive(comps.filter(passes).sort((p, q) => value(q) - value(p))[0] || null);
  else renderCard();
}
let bootP = null;
function ensureBoot() { return (bootP ??= boot()); }
async function boot() {
  const data = await dataFetch;
  comps = data.comps;
  $("#foot").textContent = data.foot || "";
  const asof = pd(data.asof) || today;
  $("#rhMeta").innerHTML = `核对于 ${enDate(asof)}，<b>${comps.length}</b> 场`;
  [...new Set(comps.map((c) => c.domain))].forEach((d) => $("#fDomain").insertAdjacentHTML("beforeend", `<option value="${esc(d)}">${esc(d)}</option>`));
  buildDue();
  fitValueAxis();
  renderAxes(); renderWeights(); renderPicks();
  activeC = comps.filter(passes).sort((p, q) => value(q) - value(p))[0] || null;
  setClock(0);
  fillThumbs(document);
  markReady();
  route();
}
// 首页：入场动画放完再空闲时渲染子页（不卡入场），load 后 2.5 秒再空闲时建三维场景（和 board.js 的字体预取同一时刻）。
// 子页：马上渲染；打开的是总览就马上建场景，别的子页空闲时建
if (page === "board") {
  const b = window.__board;
  (b?.introDone || Promise.resolve()).then(() => idle(ensureBoot, 1200));
  const later = () => setTimeout(() => idle(() => initChart(), 2000), 2500);
  if (document.readyState === "complete") later(); else addEventListener("load", later, { once: true });
  // 02 号照片悬停时提前编译着色器
  $("#pgBoard").addEventListener("pointerover", (e) => { if (e.target.closest?.('.ex[data-n="2"]')) warmChart(); });
} else {
  ensureBoot();
  if (page === "overview") initChart(true);
  else addEventListener("load", () => setTimeout(() => idle(() => initChart(), 2000), 1000), { once: true });
}

/* 控制台调试用。chartRenders：价值分布图 render 次数；timing：三维场景各段耗时（ms）；sheet：openSheet 生成内容耗时 */
window.__radar = { get page() { return page; }, get chartRenders() { return chart?.renders || 0; }, get geoLoaded() { return !!geoPage; }, timing, sheet: sheetTiming, get chart() { return !!chart; } };
