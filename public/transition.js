/* 转场（第二版规格第 7 节）。board.js 和 app.js 都 import 这个模块，模块只实例化一次。

   做法：同文档 View Transitions 加 WAAPI。种类和方向写在 <html> 的属性上：
     data-vt  = open | back | lateral | fade | slide | reduce   （Firefox 144 不支持 VT types）
     data-dir = fwd | back
   两套方案：
     A（?vt=A）          整页换走，点中的照片飞到子页标题旁的档案照片
     B（地址带 ?vt=B）   html[data-mode="dossier"]，子页是盖在压暗手记上的一叠卷宗（.dossier）
     AB（默认，宽屏）    data-vt = unfold | fold：子页先缩成 80% 的卷宗浮在压暗的手记上，停一下再放大铺满，落在 A 的子页上；回程倒过来
                         原来的 A 用 ?vt=A 看
   样式和时长都在 transition.css。

   导出：
     swap(update, opts)          起一次 VT；转场中再调用时先 skipTransition()
     openExhibit(n, hash)        首页照片进子页。n 为空时（剪报、账本行）不飞照片，只淡入淡出
     backToBoard(n)              子页回首页。n 省略时取当前页编号（总览取高亮的 1–3，地域分布 4，清单 5）
     lateral(fromIdx, toIdx, update, to)  子页之间。idx：手记 0，总览 1，地域分布 4，清单 5；to 是目标页名
     scramble(node)              乱码还原，只改文本节点 .data
     bind(router)                app.js 交出路由：{ go, route, parse, state, curN }
     track(state)                app.js 每次 route() 后告诉这里当前 state（popstate 时比较新旧）
   转场结束后在 document 上派发 vt:done，detail = { page, kind }。
   回首页且照片飞回原位时，结束后调 window.__board.show({ from: n })，board.js 播落钉和红线回弹。 */

const html = document.documentElement;
const mqReduce = matchMedia("(prefers-reduced-motion: reduce)");
const mqNarrow = matchMedia("(max-width: 767px)");

const VT_Q = new URLSearchParams(location.search).get("vt");
export const DOSSIER = VT_Q === "B";
if (DOSSIER) html.dataset.mode = "dossier";
// 默认方案（宽屏首页进出子页）：先像 B 一样升起一张卷宗盖在压暗的手记上，停一下再铺满整屏成 A。
// ?vt=A 是原来的 A，?vt=B 是原来的 B，留着对比用
const UNFOLD = !VT_Q || (VT_Q !== "A" && VT_Q !== "B");

/* 卷宗：整张子页缩到 UF_S 倍，水平居中、垂直居中（顶上至少 24px），浮在压暗的手记上。
   位置写成 px 变量给 transition.css 的关键帧用，照片的关键帧在 ufPhoto() 里按同一组数算 */
const UF_S = 0.8;
function ufVars() {
  const W = html.clientWidth, H = innerHeight;
  const g = { s: UF_S, x: Math.round((W * (1 - UF_S)) / 2), y: Math.max(24, Math.round((H * (1 - UF_S)) / 2)) };
  html.style.setProperty("--uf-s", g.s); html.style.setProperty("--uf-x", g.x + "px"); html.style.setProperty("--uf-y", g.y + "px");
  return g;
}
/* 照片跟着卷宗走：把 UA 给 ::view-transition-group(exhibit) 的两帧动画改成三段。
   进：0–40% 飞到缩小卷宗里档案照片的位置，40–48% 停，48–100% 跟卷宗一起放大到原位。
   回：0–50% 跟卷宗一起缩小，50–100% 飞回手记。
   卷宗上一点 p 的位置是 s·p + o，照片矩阵 (a,b,c,d,e,f)、宽高 w,h 换成 (a,b,c,d, s·e+ox, s·f+oy)、s·w、s·h，两段插值也对得上 */
const IO = "cubic-bezier(.76,0,.24,1)", PAPER = "cubic-bezier(.3,.7,.15,1)", CLOSE = "cubic-bezier(.65,0,.35,1)";
function ufPhoto(g, open) {
  const a = document.getAnimations().find((x) => x.effect?.pseudoElement === "::view-transition-group(exhibit)");
  if (!a) return;
  const kf = a.effect.getKeyframes();
  if (kf.length < 2) return;
  const scaled = (k) => {
    const m = /matrix\(([^)]+)\)/.exec(k.transform || "");
    const v = m ? m[1].split(",").map(Number) : k.transform === "none" ? [1, 0, 0, 1, 0, 0] : null;
    if (!v || v.length !== 6 || v.some(isNaN)) return null;
    const [A, B, C, D, E, F] = v;
    return { transform: `matrix(${A},${B},${C},${D},${g.s * E + g.x},${g.s * F + g.y})`, width: parseFloat(k.width) * g.s + "px", height: parseFloat(k.height) * g.s + "px" };
  };
  const pick = (k) => ({ transform: k.transform, width: k.width, height: k.height });
  const from = pick(kf[0]), to = pick(kf[kf.length - 1]);
  if (open) {
    const mid = scaled(to);
    if (!mid) return;
    a.effect.setKeyframes([{ ...from, offset: 0, easing: PAPER }, { ...mid, offset: 0.4 }, { ...mid, offset: 0.48, easing: IO }, { ...to, offset: 1 }]);
    a.effect.updateTiming({ duration: 860, delay: 0, easing: "linear" });
  } else {
    const mid = scaled(from);
    if (!mid) return;
    a.effect.setKeyframes([{ ...from, offset: 0, easing: CLOSE }, { ...mid, offset: 0.5, easing: PAPER }, { ...to, offset: 1 }]);
    a.effect.updateTiming({ duration: 680, delay: 0, easing: "linear" });
  }
}

export const EASE = {
  in: "cubic-bezier(.55,.055,.675,.19)",
  out: "cubic-bezier(.215,.61,.355,1)",
  io: "cubic-bezier(.645,.045,.355,1)",
  paper: "cubic-bezier(.3,.7,.15,1)",
  expo: "cubic-bezier(.19,1,.22,1)",
  pop: "cubic-bezier(.34,1.56,.64,1)",
};
export const reduced = () => mqReduce.matches;
export const narrow = () => mqNarrow.matches;

/* ---------- 路由 ---------- */
let router = null, boundRes;
const bound = new Promise((r) => { boundRes = r; });
export function bind(r) { router = r; boundRes(r); }
let cur = null;
export function track(s) { cur = s; }
export const current = () => cur;

/* ---------- 临时命名 ---------- */
// 每次转场只清自己设过的名字：前一次被 skip 后，它的收尾晚到，不能把新一次的名字清掉
let seq = 0;
function setName(el, name, id, mine) { if (!el) return; el.style.viewTransitionName = name; el.__vt = id; mine.push(el); }
function clearName(el, id) { if (el && el.__vt === id) { el.style.viewTransitionName = ""; el.__vt = 0; } }

/* ---------- 调试记录（录帧说明用）：每次转场的种类、ready 和 finished 时刻 ---------- */
const log = [];
let downAt = 0; // 最近一次 pointerdown 的时刻，算“按下到起转场”等了多久（含等字体）
// 转场中又点击（规格 7.5）：先 skipTransition() 跳到终点，再把这次点击交给终点画面上光标下的导航控件。
// 转场期间命中测试落在 <html> 上，原来的 click 到不了页签，所以这里自己补一次。
// 只补导航控件（页签、链接、按钮），不补比赛行：双击照片时第二下不该在子页上打开抽屉
const NAV_SEL = "#pgBoard a, #pgBoard button, .site-head a, .site-head button, .cont a, .sec-more, .toc a, .toc button, .rules-btn";
addEventListener("pointerdown", (e) => {
  downAt = performance.now();
  const t = running;
  if (!t) return;
  t.skipTransition();
  if (e.button) return;
  const x = e.clientX, y = e.clientY, at = e.timeStamp;
  addEventListener("click", (c) => {
    // 跳到终点后页面已经能点了，这次点击自己就落在真元素上，不用补；按住太久（拖动）也不补。
    // 用事件自带的时间戳比：主线程忙时两个事件的处理时刻会被拉开
    if (c.target !== html || c.detail > 1 || c.timeStamp - at > 1000) return;
    c.preventDefault(); c.stopImmediatePropagation();
    t.updateCallbackDone.catch(() => {}).then(() => requestAnimationFrame(() => {
      document.elementFromPoint(x, y)?.closest(NAV_SEL)?.click();
    }));
  }, { once: true, capture: true });
}, { capture: true });
window.__vt = { log, get running() { return !!running; }, mode: DOSSIER ? "B" : UNFOLD ? "AB" : "A" };

let running = null;
/* opts:
     kind, dir     写进 data-vt、data-dir
     to            目标页名，带进 vt:done
     old           [[el, name]]  起转场前命名（旧画面），update 里清掉
     keep          [[el, name]]  两边都用的命名（横切时的 site-head、dossier），结束后清
     fresh()       update 之后调用，返回新画面要命名的 [[el, name]]，也可以在这里起 WAAPI
     after()       转场结束（没被下一次打断）后调用 */
export function swap(update, { kind = "lateral", dir = "fwd", to = "", old = [], keep = [], fresh = null, after = null } = {}) {
  running?.skipTransition();
  const id = ++seq;
  const since = downAt ? Math.round(performance.now() - downAt) : null;
  const rec = { id, kind, dir, to, wait: since !== null && since < 1000 ? since : null }; // 按下到起转场（含 board.js 等字体）
  log.push(rec); if (log.length > 20) log.shift();
  downAt = 0;
  if (!document.startViewTransition) {
    // 不支持 VT：直接换，新页面主区 150ms 淡入
    Promise.resolve(update()).then(() => {
      fresh?.();
      if (!reduced()) visibleMain()?.animate({ opacity: [0, 1] }, { duration: 150, easing: EASE.out });
      done(to, kind); after?.();
    });
    return null;
  }
  html.dataset.vt = reduced() ? "reduce" : kind;
  html.dataset.dir = dir;
  const mine = [];
  for (const [el, n] of old) setName(el, n, id, mine);
  for (const [el, n] of keep) setName(el, n, id, mine);
  const t0 = performance.now();
  const t = document.startViewTransition(async () => {
    rec.update = Math.round(performance.now() - t0);
    try { await update(); } finally {
      for (const [el] of old) clearName(el, id);
      rec.late = [];
      for (const [el, n] of fresh?.() || []) { setName(el, n, id, mine); rec.late.push(n); }
    }
  });
  running = t;
  t.ready.then(() => { rec.ready = Math.round(performance.now() - t0); }, () => { rec.skipped = true; });
  t.finished.catch(() => {}).finally(() => {
    rec.finished = Math.round(performance.now() - t0);
    for (const el of mine) clearName(el, id);
    if (running !== t) return; // 已经被下一次接管，属性和事件留给它
    running = null;
    delete html.dataset.vt; delete html.dataset.dir;
    done(to, kind);
    after?.();
  });
  return t;
}
function done(page, kind) { document.dispatchEvent(new CustomEvent("vt:done", { detail: { page, kind } })); }

/* ---------- 落点 ---------- */
const inView = (el) => {
  if (!el || !el.isConnected || el.checkVisibility?.() === false || !el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};
// 子页里第 n 号档案照片。地域分布页要等 places.js 挂上左栏才有
const thumbOf = (n) => document.querySelector(`.dossier .exh-thumb[data-n="${n}"], #pgGeo .exh-thumb[data-n="${n}"], #pgOverview .exh-thumb[data-n="${n}"], #pgList .exh-thumb[data-n="${n}"]`);
const boardEx = (n) => (n ? document.querySelector(`#pgBoard .ex[data-n="${n}"]`) : null);
const dossierEl = () => (DOSSIER && !narrow() ? document.querySelector(".dossier") : null);
const visibleMain = () => document.querySelector(".page:not([hidden]):not(#pgBoard)") || document.querySelector("#pgBoard");

// 目标页的标题：从右往左揭开（7.4 A，260ms 起 220ms）
function revealHead(page, sec, delay = 260) {
  if (reduced()) return null;
  const h = page === "overview" ? document.querySelector(`#${sec || "picks"} h2`)
    : page === "list" ? document.querySelector("#pgList h2")
    : page === "geo" ? document.querySelector("#pgGeo .gside-l h1, #pgGeo .gside-l h2") : null;
  h?.animate({ clipPath: ["inset(0 100% 0 0)", "inset(0)"] }, { delay, duration: 220, easing: EASE.out, fill: "backwards" });
  return h;
}

/* ---------- A：首页进子页 ---------- */
// update 可选：popstate 前进回子页时用 router.route，不再 pushState
export async function openExhibit(n, hash, { update = null, state = null } = {}) {
  const r = router || await bound;
  n = +n || 0;
  const to = r.parse(hash ?? location.hash);
  const ex = boardEx(n), ph = ex?.querySelector(".ph"), pin = ex?.querySelector(".pin");
  const motion = !reduced() && !narrow();
  // 落点检查：子页一侧要有这张档案照片（地域分布页 places.js 没挂上时没有），否则两边都不命名，只淡入淡出
  const morph = motion && !!ph && !!thumbOf(n);
  // 组合方案不依赖照片：剪报、账本行进子页也是卷宗升起再铺满
  const uf = UNFOLD && motion && !!document.startViewTransition;
  const kind = reduced() ? "reduce" : narrow() ? "slide" : uf ? "unfold" : morph || DOSSIER ? "open" : "fade";
  const dz = dossierEl();
  const run = update || (() => r.go(hash, { n, boardY: scrollY, ...state }));
  const g = uf ? ufVars() : null;
  const t = swap(run, {
    kind, dir: "fwd", to: to.page,
    old: morph ? [[ph, "exhibit"], [pin, "pin"]] : [],
    fresh: () => {
      const out = [];
      if (dz && motion) out.push([dz, "dossier"]);
      if (morph) { const th = thumbOf(n); if (inView(th)) out.push([th, "exhibit"]); }
      if (motion) revealHead(to.page, to.sec, uf ? 300 : 260);
      return out;
    },
  });
  if (g && morph) t?.ready.then(() => ufPhoto(g, true), () => {});
  return t;
}

/* ---------- B：子页回首页 ---------- */
export async function backToBoard(n, { update = null } = {}) {
  const r = router || await bound;
  n = +n || r.curN() || 0;
  const th = n ? thumbOf(n) : null, ex = boardEx(n);
  const ph = ex?.querySelector(".ph"), pin = ex?.querySelector(".pin");
  const motion = !reduced() && !narrow();
  // 用户已经滚走、档案照片不在视口里：不飞照片，不落钉
  const morph = motion && !!ph && inView(th);
  const uf = UNFOLD && motion && !!document.startViewTransition;
  const kind = reduced() ? "reduce" : narrow() ? "slide" : uf ? "fold" : morph || DOSSIER ? "back" : "fade";
  const dz = dossierEl();
  const run = update || (() => r.go("", {}));
  const g = uf ? ufVars() : null;
  const t = swap(run, {
    kind, dir: "back", to: "board",
    old: [...(morph ? [[th, "exhibit"]] : []), ...(dz && motion ? [[dz, "dossier"]] : [])],
    fresh: () => {
      // 焦点还给原照片，不点亮悬停态（board.js 只在 :focus-visible 时当悬停）
      ex?.focus({ preventScroll: true });
      return morph ? [[ph, "exhibit"], [pin, "pin"]] : [];
    },
    after: () => { if (morph) window.__board?.show?.({ from: n }); },
  });
  if (g && morph) t?.ready.then(() => ufPhoto(g, false), () => {});
  return t;
}

/* ---------- C：子页之间 ---------- */
export function lateral(fromIdx, toIdx, update, to = "") {
  const head = document.querySelector(".site-head");
  const dz = dossierEl();
  return swap(update, {
    kind: "lateral", dir: toIdx >= fromIdx ? "fwd" : "back",
    to,
    keep: [[head, "site-head"], ...(dz ? [[dz, "dossier"]] : [])],
    fresh: () => {
      // 新页面视口里第一行 .exh 乱码还原，150ms 起，240ms
      const exh = [...document.querySelectorAll(".page:not([hidden]):not(#pgBoard) .exh")].find(inView);
      if (exh) setTimeout(() => scramble(exh), 150);
      return [];
    },
  });
}

/* ---------- 后退、前进 ---------- */
addEventListener("popstate", (e) => {
  if (!router) return;
  const prev = cur, next = router.state();
  // iOS 侧滑返回已经播过动画；不支持 VT；同一页内只差抽屉或区块：都直接 route
  if (!prev || e.hasUAVisualTransition || !document.startViewTransition || prev.page === next.page) { running?.skipTransition(); router.route(); return; }
  // 回手记：n 取离开前这一页当前的编号（总览按滚动位置高亮的 1–3），这时 app.js 还没切页
  if (next.page === "board") { backToBoard(router.curN(), { update: router.route }); return; }
  if (prev.page === "board") { openExhibit(next.n, location.hash, { update: router.route }); return; }
  lateral(prev.idx, next.idx, router.route, next.page);
});

/* ---------- 乱码还原（首页纸签 EXHIBIT 行、子页 .exh 行共用） ---------- */
// 只改文本节点的 .data：不产生 childList 变化，首页放大镜的 MutationObserver 不会重建克隆
const POOL = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
export function scramble(node, dur = 240) {
  if (!node || reduced()) return;
  if (node.nodeType !== 3) {
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.data.trim() ? 1 : 3) });
    node = w.nextNode();
    if (!node) return;
  }
  const final = node.__final ??= node.data;
  clearInterval(node.__scr);
  const t0 = performance.now(), chars = [...final];
  const step = () => {
    const p = Math.min(1, (performance.now() - t0) / dur), k = Math.floor(p * chars.length);
    node.data = p >= 1 ? final : chars.map((c, i) => (i < k || !/[A-Za-z0-9]/.test(c) ? c : POOL[(Math.random() * POOL.length) | 0])).join("");
    if (p >= 1) { clearInterval(node.__scr); node.__final = undefined; }
  };
  step();
  node.__scr = setInterval(step, 30);
}
