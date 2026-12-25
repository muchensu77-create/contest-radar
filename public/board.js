/* 手记首页（#pgBoard）。独立模块，在 app.js 之前加载，不等 three.js 下载完就能出画面。第二版规格第 3 节。

   和 app.js 的约定（两边都用可选链调用，对方没加载也不报错）：
   - board.js 定义 window.__board：
       data          data.json 的 Promise，app.js 直接复用，免得下载两次
       ready         手记第一次渲染完（含 data.json）的 Promise
       introDone     入场动画放完（或不播）时 resolve，index.html 等它再加载 app.js
       show(opts)    app.js 的 setPage 切到手记时调用；transition.js 回首页转场结束后调 show({ from: n })，
                     第 n 张照片的钉子落下、连着它的红线回弹一次
       hide()        离开手记时调用
       scrollY       离开手记时的滚动位置（窄屏手记会滚）
       fillThumbs(root)  把 root 里的 .exh-thumb[data-n] 填上对应简图和钉子
       lensBuilds    放大镜克隆层重建次数（验收用）
       fontWaitMs    上一次点照片进子页前等字体等了多少毫秒（最多约 100）
   - app.js 定义 window.__app：go(hash, state)、openRules()。
     app.js 还没执行时，手记里的链接按普通 hash 链接走，下面的 hashchange 兜底先把手记藏起来。
   - transition.js（规格 7.3）：openExhibit(n, hash)、swap(update, opts)、scramble(textNode)。
     用动态 import 加载，文件不在或加载失败时直接切页，不做转场。

   素材缺了要能降级：
   - board/sketch/0X-*.svg 内联进照片；拿不到就把照片换成纸签样式。
   - board/props/*.webp（写实道具图）用 <img> 引用；加载失败先换同名 .svg 线稿，再失败换成本文件里的简笔占位图（data URI）。
   - board/real/0X.webp 放大镜移到照片上时显示；没有就照常放大背景。
   - board/en.json 比赛英文名、城市、一句话；没有就从 data.json 的 short 里取拉丁字母部分，再不行用 code。 */

/* ---------- 道具锚点：坐标都在各自图片的像素里（写实 webp，设计素材\生图处理后\anchors.json 量的；写字区是对着图量的）。
   代码里的比例全从 vb 推，不写死像素。站点里的 webp 已按最大显示尺寸等比缩小（H 轮重压），坐标仍按原图像素写，比例不变。
   webp 加载失败时退回同名 .svg，放大镜、怀表、相机换用 PROP_SVG 的旧线稿锚点；再失败用占位图 ---------- */
const PROP = {
  // 镜片圆心 x、y 和半径；手柄朝右下 45°。anchors.json 给的是 (185.5,192.2) r165.7（按镜片内侧半透明暗边量），
  // 照它画放大圆，镜框和放大内容之间露出 1–3px 没放大的纸。这里按镜框不透明内沿（alpha≥200）拟合圆（r168.7），半径再加 1.3，让放大圆刚好压进镜框底下
  magnifier: { vb: [680, 680], lens: [184.1, 188.1, 170] },
  watch: { vb: [360, 506], dial: [182.4, 313.4, 146.1], hand: [0.5, 0.75, 0.85, 0.16] }, // 表盘圆心、半径；时针、分针、秒针长度和秒针尾巴（表盘半径的倍数）
  watchLid: { vb: [360, 506], center: [178.2, 251.3], hinge: [3.1, 252.1] }, // 表盖和表身同一画布；盖上时表盖圆心要挪到表盘圆心
  camera: { vb: [440, 315], slot: [219.4, 286.8, 319.8] },     // 出片口中心 x、y 和开缝宽度（机身正面底部，相纸往下吐，宽度等于开缝）
  polaroid: { vb: [299, 380], win: [20.9, 25.3, 256.6, 266.5], foot: [21, 296, 257, 68] }, // 显影区、下方写字区 x、y、宽、高
  pin: { vb: [71, 72], head: [35.5, 36] },                     // 钉帽圆心
  ticket: { vb: [460, 174], perf: 354.3, text: [28, 36, 316, 102] }, // 撕线 x；正票文字区（内框线以内，右边到撕线前 10）
  clipping: { vb: [531, 680], text: [26, 128, 479, 218] },     // 报头下双线（y 110、122）和正文栏上方横线（y 351）之间的空白带
  sticky: { vb: [480, 417], show: 300, text: [36, 66, 408, 224] }, // 只显示上面 300 高（下沿裁成直边）：卡上只剩标题和 INDEX CARD 两行，2026-11-13 从 360 改短；孔（圆心 y 38，下沿 y 50）以下是写字区
  paperclip: { vb: [49, 200], top: 72 },                       // y 0–72 露在卡片上沿之上
  coffee: { vb: [460, 345] },
  fingerprint: { vb: [90, 110] },
};
// 旧线稿 .svg 的锚点（v2 备份版的 PROP）。webp 加载失败、退回 .svg 时换成这些值，指针、出片口、镜片圆才对得上
const PROP_SVG = {
  magnifier: { vb: [260, 260], lens: [92, 92, 66] },
  watch: { vb: [200, 250], dial: [100, 140, 66.4] },
  watchLid: { vb: [200, 250], center: [100, 140], hinge: [21, 140] },
  camera: { vb: [260, 196], slot: [130, 163.2, 134] },
};

/* 五个入口和第六张卡片 */
const EX = [
  { n: 1, name: "重点关注", en: "PICKS", hash: "#picks", file: "01-picks" },
  { n: 2, name: "价值分布", en: "VALUE MAP", hash: "#map", file: "02-value" },
  { n: 3, name: "指标对比", en: "NINE AXES", hash: "#axes9", file: "03-axes" },
  { n: 4, name: "地域分布", en: "ATLAS", hash: "#geo", file: "04-atlas" },
  { n: 5, name: "赛事清单", en: "LEDGER", hash: "#list", file: "05-ledger" },
];
/* 桌面版式。x、y：照片左上角在手记里的位置（本子宽高的 %）；r 照片倾角；
   tx、ty 纸签相对照片左上角的偏移，tw 纸签宽，单位都是 u（--u）；tr 纸签倾角；kind：kraft 牛皮纸色，hang 证物吊牌。
   "6" 索引卡、c 剪报、t 票根、m 放大镜原位，只有 x、y。
   红线只从照片上穿过，不压纸签上的字；照片、纸签两两不重叠（按旋转后的真实矩形算，留 3px）。
   改了要在 1366×768、1280×633、1280×587、1920×1080 下量一次：红线不压纸签上的字、照片和纸签的旋转矩形两两不相交。
   LAYOUT 给宽高比 ≤1.65 的本子（3:2 附近），LAYOUT_WIDE 给更扁的本子（高约 57–61u）：x 照抄，y 重排。
   第一版的 4 号（y 56）和 5 号纸签、06 索引卡（y 37.5）会互相压住，第二版把 4、06 上移，5 下移。
   票根从 64.5% 左移到 60%：扁本子和 768–1099 宽时 5 号纸签就在票根正上方，按 y 错不开 */
const LAYOUT = {
  1: { x: 8, y: 9, r: -3, tx: -3.5, ty: 11.6, tr: -3.5, tw: 14.4 },
  2: { x: 23, y: 50, r: 2.5, tx: 8.6, ty: 11.4, tr: 2, kind: "kraft" },
  3: { x: 76.5, y: 23, r: 3, tx: 6.4, ty: 10.6, tr: -1.5 },
  4: { x: 56, y: 46.5, r: -2, tx: -3, ty: 11.6, tr: 3 },
  5: { x: 80.5, y: 63, r: 3.5, tx: -6.6, ty: 4.6, tr: -4.5, kind: "kraft hang" },
  6: { x: 45, y: 29.5 }, c: { x: 4, y: 58 }, t: { x: 60, y: 90 }, m: { x: 19.5, y: 73.5 },
};
const LAYOUT_WIDE = {
  1: { ...LAYOUT[1], y: 7 },
  2: { ...LAYOUT[2], y: 46 },
  3: { ...LAYOUT[3], y: 21 },
  4: { ...LAYOUT[4], y: 46.5 },
  5: { ...LAYOUT[5], y: 63.5 },
  6: { x: 45, y: 28.5 }, c: { x: 4, y: 55 }, t: { x: 60, y: 89.5 }, m: { x: 19.5, y: 71 },
};
// 红线：两端是钉子。c 是报纸剪报。线大多沿外圈走，06 用两根线吊在中间
const LINKS = [[1, 2], [1, 3], [1, 6], [3, 6], [3, 4], [2, 4], [4, 5], [2, "c"]];
const LINKS_NARROW = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, "c"]];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad2 = (n) => String(n).padStart(2, "0");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const narrowMq = matchMedia("(max-width: 767px)");
const touchMq = matchMedia("(hover: none)");
const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} } };
// 缓动取 transition.css 里的 token；那边没加载时用同样的值
const ease = (k, v) => getComputedStyle(document.documentElement).getPropertyValue(k).trim() || v;

/* transition.js 由 C 写。动态 import：文件不在时 board.js 照常工作，只是不做转场 */
const T = import("./transition.js?v=20261112g").catch(() => null);

/* ---------- 日期（和 app.js 同一套算法，只看今天） ---------- */
const today = new Date(); today.setHours(0, 0, 0, 0);
const DAY = 864e5;
const pd = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const daysTo = (s) => { const d = pd(s); return d ? Math.round((d - today) / DAY) : null; };
function isGone(c) {
  const dl = [c.reg_deadline, c.submit_deadline].filter(Boolean);
  if (dl.length) return dl.every((d) => daysTo(d) < 0);
  return c.event_start ? daysTo(c.event_start) < 0 : false;
}
// 最近一个还没过的报名或提交截止日
function nextDue(c) {
  return [["reg", c.reg_deadline], ["submit", c.submit_deadline]].filter((x) => x[1])
    .map(([k, d]) => ({ k, d, days: daysTo(d) })).filter((x) => x.days >= 0).sort((a, b) => a.days - b.days)[0] || null;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const enShort = (s) => { const d = pd(s); return `${MON[d.getMonth()]} ${d.getDate()}`; };
const enLong = (s) => { const d = pd(s); return `${MONTH[d.getMonth()]} ${d.getDate()}`; };

/* ---------- 数据 ---------- */
const data = fetch("data.json").then((r) => r.json());
const enData = fetch("board/en.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
let EN = {};
const latin = (s) => String(s || "").replace(/[（(][^）)]*[）)]/g, " ").replace(/[^\x20-\x7EÀ-ɏ]/g, " ").replace(/\s+/g, " ").trim();
function en(c) {
  const e = EN[c.id] || {};
  const city = c.format === "线上" ? "online" : latin(c.city).split(/[,;]/)[0].trim();
  return { name: e.name || latin(c.short) || c.code || c.id, city: e.city || city, line: e.line || "" };
}
const money = (c) => (c.top_prize_cny ? `a top prize of CNY ${(+c.top_prize_cny).toLocaleString("en-US")}` : c.prize_pool_cny ? `a pool of CNY ${(+c.prize_pool_cny).toLocaleString("en-US")}` : "");

/* ---------- 占位道具图：素材文件缺失时用，坐标和上面的 PROP 一致 ---------- */
const INK = "#2A2724";
const svgUri = (vb, body, stretch) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb[0]} ${vb[1]}"${stretch ? ' preserveAspectRatio="none"' : ""} fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`);
const ticks = (cx, cy, r) => Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6, r0 = i % 3 ? r - 6 : r - 11; return `<path d="M${(cx + Math.sin(a) * r0).toFixed(1)} ${(cy - Math.cos(a) * r0).toFixed(1)}L${(cx + Math.sin(a) * r).toFixed(1)} ${(cy - Math.cos(a) * r).toFixed(1)}" stroke-width="${i % 3 ? 1.2 : 2}"/>`; }).join("");
// 占位图里写死坐标的几张按旧 SVG 的 viewBox 画（magnifier 260×260），<img> 按 meet 居中
const FALLBACK = {
  magnifier: () => svgUri([260, 260], `<circle cx="92" cy="92" r="68" stroke-width="8"/><circle cx="92" cy="92" r="61" stroke-width="1"/><path d="M142 142l14 14" stroke-width="12"/><path d="M160 160l56 56" stroke-width="22"/><path d="M160 160l56 56" stroke="#F6F5F1" stroke-width="14"/><path d="M164 168l44 44M168 164l44 44" stroke-width=".8"/><path d="M52 66a46 46 0 0 1 26-22" stroke-width="2" opacity=".45"/>`),
  // 怀表和表盖按表盘半径画（k 是相对旧 SVG 半径 66.4 的倍数），表冠在表壳正上方
  watch: () => { const [cx, cy, r] = PROP.watch.dial, k = r / 66.4, top = cy - r - 14 * k; return svgUri(PROP.watch.vb, `<g stroke-width="${(2.4 * k).toFixed(1)}"><circle cx="${cx}" cy="${top - 30 * k}" r="${15 * k}"/><rect x="${cx - 10 * k}" y="${top - 14 * k}" width="${20 * k}" height="${14 * k}" rx="${3 * k}" fill="#F6F5F1"/><circle cx="${cx}" cy="${cy}" r="${r + 14 * k}" fill="#FDFBF6"/><circle cx="${cx}" cy="${cy}" r="${r}" stroke-width="${k}"/></g>${ticks(cx, cy, r - 3)}`); },
  watchLid: () => { const [cx, cy] = PROP.watchLid.center, r = PROP.watch.dial[2] + 14 * PROP.watch.dial[2] / 66.4; const [hx, hy] = PROP.watchLid.hinge; return svgUri(PROP.watchLid.vb, `<circle cx="${cx}" cy="${cy}" r="${r}" stroke-width="6" fill="#EFEBE2"/><circle cx="${cx}" cy="${cy}" r="${r * 0.8}" stroke-width="2"/><circle cx="${hx + 8}" cy="${hy}" r="8" stroke-width="3" fill="#EFEBE2"/>`); },
  camera: () => svgUri([260, 196], `<rect x="44" y="28" width="172" height="12" rx="3" stroke-width="2.4" fill="#2A2724"/><rect x="18" y="40" width="224" height="146" rx="16" stroke-width="3" fill="#FDFBF6"/><path d="M18 78h224" stroke-width="1"/><circle cx="130" cy="118" r="50" stroke-width="3" fill="#FDFBF6"/><circle cx="130" cy="118" r="38" stroke-width="1.4"/><circle cx="130" cy="118" r="22" stroke-width="2" fill="#2A2724"/><circle cx="122" cy="110" r="5" fill="#FDFBF6" stroke="none"/><rect x="32" y="52" width="42" height="20" rx="3" stroke-width="1.6"/><rect x="196" y="50" width="30" height="16" rx="3" stroke-width="2" fill="#D9001B"/><path d="M30 92v64M230 92v64" stroke-width=".8"/><path d="M63 163h134" stroke-width="2.4"/>`),
  polaroid: () => { const [w, h] = PROP.polaroid.vb, [x, y, ww, wh] = PROP.polaroid.win; return svgUri(PROP.polaroid.vb, `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="1" fill="#FFFFFF" stroke="#D8D4CC" stroke-width=".6"/><rect x="${x}" y="${y}" width="${ww}" height="${wh}" fill="#E9E6DF" stroke="none"/>`); },
  pin: () => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><radialGradient id="g" cx=".38" cy=".34" r=".7"><stop offset="0" stop-color="#F3DFA6"/><stop offset=".45" stop-color="#C79A3E"/><stop offset="1" stop-color="#6E4E16"/></radialGradient></defs><ellipse cx="22" cy="23" rx="10" ry="9" fill="#000" opacity=".22"/><circle cx="20" cy="20" r="9" fill="url(#g)" stroke="#5A3F12" stroke-width=".8"/><circle cx="17" cy="16.5" r="2.4" fill="#FFF6DA" opacity=".8"/></svg>`),
  ticket: () => svgUri([300, 120], `<path d="M8 6h284v40a12 12 0 0 0 0 28v40H8V74a12 12 0 0 0 0-28z" fill="#F5F0E6" stroke-width="1.6"/><path d="M222 12v96" stroke-width="1.4" stroke-dasharray="4 5"/><rect x="20" y="18" width="190" height="84" stroke-width=".8"/>`, true),
  clipping: () => svgUri([320, 260], `<path d="M6 10l18-4 22 5 30-6 26 4 34-5 28 6 30-3 34 5 32-4 20 3 6 24-4 28 5 36-6 40 4 30-5 34 3 18-24 4-30-5-28 6-36-4-30 5-34-4-26 5-30-3-22 4-14-24 5-30-4-36 6-40-5-32 4-34z" fill="#F4F1EA" stroke="#B9B2A4" stroke-width="1"/>${Array.from({ length: 9 }, (_, i) => `<path d="M24 ${150 + i * 10}h126M170 ${150 + i * 10}h126" stroke="#B9B2A4" stroke-width="2.4" opacity=".5"/>`).join("")}`, true),
  sticky: () => svgUri([240, 180], `<path d="M4 6h232l-2 168H6z" fill="#FFFDF6" stroke="#CFC8BA" stroke-width="1"/><path d="M14 30h212" stroke="#D9001B" stroke-width="1.2" opacity=".7"/>${Array.from({ length: 6 }, (_, i) => `<path d="M14 ${52 + i * 20}h212" stroke="#E2DCCF" stroke-width="1"/>`).join("")}`, true),
  paperclip: () => svgUri([60, 140], `<path d="M20 120V24a12 12 0 0 1 24 0v90a18 18 0 0 1-36 0V40" stroke="#7D7B80" stroke-width="3.2"/>`, true),
  coffee: () => svgUri([300, 300], `<g stroke="#8A6A45" opacity=".35"><circle cx="150" cy="150" r="112" stroke-width="7"/><path d="M60 92a112 112 0 0 1 120-52" stroke-width="12" opacity=".6"/><circle cx="246" cy="236" r="8" fill="#8A6A45" stroke="none" opacity=".4"/></g>`),
  fingerprint: () => svgUri([120, 150], `<g stroke="#5E5247" stroke-width="1.4" opacity=".55">${Array.from({ length: 9 }, (_, i) => `<ellipse cx="60" cy="78" rx="${8 + i * 5.5}" ry="${11 + i * 7}"/>`).join("")}</g>`, true),
};
const FILE = { watchLid: "watch-lid" };
const PV = "?v=20261112e";
// 写实图是 webp；指纹只有 SVG
const SVG_ONLY = new Set(["fingerprint"]);
const propSrc = (k) => `board/props/${FILE[k] || k}.${SVG_ONLY.has(k) ? "svg" : "webp" + PV}`;
// <img> 道具。加载失败先换同名 .svg，再失败换占位图
// 直接打开子页面时手记是 display:none，道具图用 loading="lazy"，第一次显示手记时才下载
const LAZY = location.hash.length < 2 ? "" : ' loading="lazy"';
const propImg = (k, cls = "", alt = "") => `<img class="${cls}" src="${propSrc(k)}" data-prop="${k}" alt="${esc(alt)}" draggable="false" decoding="async"${LAZY}>`;
const toSvg = (img, k) => { img.dataset.fb = "1"; img.src = `board/props/${FILE[k] || k}.svg`; };
document.addEventListener("error", (e) => {
  const img = e.target, k = img.dataset?.prop;
  if (!(img instanceof HTMLImageElement) || !k) return;
  const fb = +(img.dataset.fb || 0);
  if (fb === 0 && !SVG_ONLY.has(k)) {
    toSvg(img, k);
    // 有旧线稿锚点的道具换锚点重排。怀表的表身和表盖一起退回线稿，免得一张写实、一张线稿对不上
    if (PROP_SVG[k] && PROP[k].vb[0] !== PROP_SVG[k].vb[0]) {
      const ks = k === "watch" || k === "watchLid" ? ["watch", "watchLid"] : [k];
      for (const j of ks) {
        Object.assign(PROP[j], PROP_SVG[j]);
        if (j !== k) for (const o of $$(`img[data-prop="${j}"]:not([data-fb])`)) toSvg(o, j);
      }
      if (k === "magnifier") loupe.measure(true); else applyGeom(true);
    }
  } else if (fb < 2) { img.dataset.fb = "2"; img.src = FALLBACK[k](); }
}, true);

/* ---------- 简图 ---------- */
const sketches = {};
function sketch(n) {
  const ex = EX[n - 1];
  return (sketches[n] ??= fetch(`board/sketch/${ex.file}.svg`)
    .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
    .then((t) => {
      const i = t.indexOf("<svg");
      if (i < 0) throw 0;
      return t.slice(i).replace(/<svg\b/, '<svg aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid meet"');
    })
    .catch(() => null));
}
function fillThumbs(root = document) {
  for (const el of $$(".exh-thumb[data-n]", root)) {
    if (el.dataset.filled) continue;
    el.dataset.filled = "1";
    const n = +el.dataset.n;
    // 钉子用和首页同一张 pin.webp（style.css 里的 pin.svg 背景由 board.css 去掉）
    el.innerHTML = `<i class="exh-pin" aria-hidden="true">${propImg("pin")}</i>`;
    sketch(n).then((s) => el.insertAdjacentHTML("afterbegin", s || `<span class="exh-num">${pad2(n)}</span>`));
  }
}

/* ---------- 页面骨架 ---------- */
const pg = $("#pgBoard");

// 说明文字按“|”分段，段内不折行，只在段与段之间换行，免得“管”一个字挂在行尾
// 入口名下的手绘红线：悬停时用 clip-path 从左往右露出来（不用 dasharray，见 board.css .ul）
const UL = `<svg class="ul" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="M2 6C24 3 46 8 70 5S92 4 98 6"/></svg>`;
// 吊牌的麻绳：从打孔处绕出去一小段
const TWINE = `<svg class="twine" viewBox="0 0 60 40" aria-hidden="true"><path d="M44 22c-6-4-14-3-17 2s3 9 9 6M36 30C26 36 14 30 8 18S4 4 2 2"/><path d="M36 30C26 36 14 30 8 18S4 4 2 2" class="tw2"/></svg>`;
// 做旧小物件（R2\aged\proto）：胶带、订书钉、钉孔和锈迹
const TAPE = (cls) => `<i class="ag-tape ${cls}" aria-hidden="true"></i>`;
const STAPLE = `<i class="ag-staple" aria-hidden="true"><svg viewBox="0 0 64 20"><path d="M6 13h52" stroke="#000" stroke-opacity=".18" stroke-width="3.2" stroke-linecap="round" transform="translate(1 1.6)"/><path d="M6 12h52" stroke="#8D8A84" stroke-width="3" stroke-linecap="round"/><path d="M7 11h50" stroke="#D9D6CF" stroke-width="1" stroke-linecap="round"/><circle cx="6" cy="12" r="1.9" fill="#5E5A54"/><circle cx="58" cy="12" r="1.9" fill="#5E5A54"/></svg></i>`;
const HOLES = `<i class="ag-holes" aria-hidden="true"><svg viewBox="0 0 64 20"><ellipse cx="9" cy="11" rx="5" ry="3" fill="#A0703C" opacity=".14"/><ellipse cx="55" cy="11" rx="4" ry="2.6" fill="#A0703C" opacity=".12"/><circle cx="8" cy="11" r="1.4" fill="#3B3029" opacity=".55"/><circle cx="56" cy="11" r="1.4" fill="#3B3029" opacity=".55"/><path d="M10 11.6h44" stroke="#5B4A3B" stroke-opacity=".12" stroke-width=".8"/></svg></i>`;
const TAGFX = `<i class="ag-tagfx" aria-hidden="true"></i>`;
// EXHIBIT 行是一个文本节点（乱码还原只改它的 .data）。编号和英文名固定分两行（换行符，CSS 用 pre-line），
// 不用“·”连接：窄纸签上“·”会挂在第一行末尾。词内用不换行空格
const exLine = (a, b) => `${a.replaceAll(" ", " ")}\n${b.replaceAll(" ", " ")}`;
const tagExtra = { 1: TAPE("t-tag"), 4: HOLES, 5: STAPLE };
function exhibitHTML(ex) {
  const L = LAYOUT[ex.n];
  return `<a class="ex" href="${ex.hash}" data-n="${ex.n}" style="--i:${ex.n - 1}" aria-label="${pad2(ex.n)} ${ex.name}">
    <span class="ph"><span class="ph-img" data-sketch="${ex.n}"></span><i class="ag-grain" aria-hidden="true"></i><span class="ph-cap">${ex.en[0] + ex.en.slice(1).toLowerCase()}</span></span>
    <span class="tag ${L.kind || ""}">${TAGFX}${/hang/.test(L.kind) ? TWINE : ""}<span class="tag-h"><b>${pad2(ex.n)}</b>${ex.name}${UL}</span><span class="tag-k">${exLine(`EXHIBIT ${pad2(ex.n)}`, ex.en)}</span>${tagExtra[ex.n] || ""}</span>
    <i class="pin" aria-hidden="true">${propImg("pin")}</i>
  </a>`;
}

pg.innerHTML = `
<h1 class="bd-head">比赛雷达</h1>
<svg class="bd-defs" width="0" height="0" aria-hidden="true" focusable="false"><filter id="press" x="-4%" y="-12%" width="108%" height="124%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="1" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" xChannelSelector="R" yChannelSelector="G"/></filter></svg>
<div class="nb">
  <div class="nb-paper" aria-hidden="true"><i class="pg-l"></i><i class="pg-r"></i><i class="ag-l ag-fiber"></i><i class="ag-l ag-stain"></i><i class="ag-l ag-fox"></i><i class="spine"></i><i class="ring" style="--y:12%"></i><i class="ring" style="--y:30%"></i><i class="ring" style="--y:70%"></i><i class="ring" style="--y:88%"></i><i class="ag-dog"></i></div>
  <div class="nb-text" aria-hidden="true"></div>
  <i class="ag-ink" aria-hidden="true"></i>
  <div class="nb-deco" aria-hidden="true">${propImg("coffee", "coffee")}${propImg("fingerprint", "fprint")}</div>
  <nav class="nb-items" aria-label="入口">
    ${EX.map(exhibitHTML).join("")}
    <button type="button" class="ex sticky" data-n="6" style="--i:5" aria-label="06 评分细则">
      <span class="st-card">${propImg("sticky", "st-bg")}${TAGFX}
      <span class="st-t"><span class="tag-h"><b>06</b>评分细则${UL}</span><span class="tag-k">${exLine("INDEX CARD", "RULES")}</span></span>
      ${propImg("paperclip", "clip-img")}</span>
      <i class="pin" aria-hidden="true">${propImg("pin")}</i>
    </button>
    <a class="clipping" href="#list" data-k="clip" aria-label="报纸剪报">
      <span class="cl-card">${propImg("clipping", "cl-bg")}${TAGFX}
      <span class="cl-t"><span class="cl-mast">The Radar Gazette</span><span class="cl-hl" data-k="clipHl"><span>DUE IN</span><span>– DAYS</span></span><span class="cl-sub" data-k="clipSub"></span></span>${TAPE("t-clip")}</span>
      <i class="pin" aria-hidden="true">${propImg("pin")}</i>
    </a>
    <a class="ticket" href="#list" aria-label="门票：去赛事清单">
      <span class="tk-main">${propImg("ticket", "tk-img")}<span class="tk-t"><b>ADMIT ONE</b><span data-k="ticketNo">No.0000</span></span></span>
      <span class="tk-stub">${propImg("ticket", "tk-img")}<span class="tk-s">05</span></span>
    </a>
  </nav>
  <svg class="nb-lines" aria-hidden="true"></svg>
  <div class="nb-props">
    <div class="prop watch" aria-label="怀表">
      <button type="button" class="w-btn" aria-label="打开或合上表盖" aria-pressed="true">
        ${propImg("watch", "w-body")}
        <svg class="w-hands" viewBox="0 0 ${PROP.watch.vb.join(" ")}" aria-hidden="true"></svg>
        ${propImg("watchLid", "w-lid")}
      </button>
      <p class="w-cap" data-k="watchCap"></p>
    </div>
    <div class="prop camera">
      <div class="pol-slot"></div>
      <button type="button" class="cam-btn" aria-label="相机：随机拍一场近期截止的比赛">${propImg("camera", "cam-img")}</button>
    </div>
  </div>
</div>`;

const nb = $(".nb", pg), items = $(".nb-items", pg), linesSvg = $(".nb-lines", pg);
const ver = (n) => $(`.nb-items .ex[data-n="${n}"]`, pg);

// 道具的锚点换成百分比写进 CSS 变量。变量同时记下来，放大镜克隆层（.lp-host，在 #pgBoard 外面）建好后也写一份
const VARS = {};
const setVar = (k, v) => { VARS[k] = v; pg.style.setProperty(k, v); };
const pct3 = (v, t) => (v / t * 100).toFixed(3) + "%";
// 怀表和相机的锚点。webp 退回 .svg 时 PROP 换成旧线稿的值，再调一次（redraw：指针也重画）
function applyGeom(redraw) {
  const pct = pct3;
  const w = PROP.watch, L = PROP.watchLid, [hx, hy] = L.hinge;
  $(".w-btn", pg).style.aspectRatio = `${w.vb[0]}/${w.vb[1]}`;
  // 表盖图的圆心和表壳圆心不重合：整张表盖平移到表盘圆心上（translate 先于 transform，铰链跟着平移），
  // 翻开时绕平移后的铰链转
  Object.assign($(".w-lid", pg).style, {
    transformOrigin: `${pct(hx, L.vb[0])} ${pct(hy, L.vb[1])}`,
    translate: `${pct(w.dial[0] - L.center[0], L.vb[0])} ${pct(w.dial[1] - L.center[1], L.vb[1])}`,
  });
  const c = PROP.camera, [sx, sy, sw] = c.slot;
  $(".cam-btn", pg).style.aspectRatio = `${c.vb[0]}/${c.vb[1]}`;
  // 出片口在机身正面底部：相纸槽的上沿对齐开缝，水平居中在出片口，宽度等于开缝，相纸从这里往下滑出
  Object.assign($(".pol-slot", pg).style, { left: pct(sx, c.vb[0]), top: pct(sy, c.vb[1]), width: `max(${pct(sw, c.vb[0])}, 88px)` });
  if (redraw) { drawHands(); tickWatch(); }
}
applyGeom();
{
  const pct = pct3;
  setVar("--hx", PROP.pin.head[0] / PROP.pin.vb[0]);
  setVar("--hy", PROP.pin.head[1] / PROP.pin.vb[1]);
  setVar("--pin-ar", `${PROP.pin.vb[0]}/${PROP.pin.vb[1]}`);
  const t = PROP.ticket;
  setVar("--perf", pct(t.perf, t.vb[0]));
  $(".ticket", pg).style.aspectRatio = `${t.vb[0]}/${t.vb[1]}`;
  Object.assign($(".tk-t", pg).style, { left: pct(t.text[0], t.vb[0]), top: pct(t.text[1], t.vb[1]), width: pct(t.text[2], t.vb[0]), height: pct(t.text[3], t.vb[1]) });
  const cl = PROP.clipping, [cx0, cy0, cw, ch] = cl.text;
  $(".clipping", pg).style.aspectRatio = `${cl.vb[0]}/${cl.vb[1]}`;
  Object.assign($(".cl-t", pg).style, { left: pct(cx0, cl.vb[0]), top: pct(cy0, cl.vb[1]), width: pct(cw, cl.vb[0]), height: pct(ch, cl.vb[1]) });
  const st = PROP.sticky, [tx0, ty0, tw, th] = st.text;
  const sh = st.show || st.vb[1];
  $(".sticky", pg).style.aspectRatio = `${st.vb[0]}/${sh}`;
  Object.assign($(".st-t", pg).style, { left: pct(tx0, st.vb[0]), top: pct(ty0, sh), width: pct(tw, st.vb[0]), height: pct(th, sh) });
  // 回形针：宽度取卡片宽的 7%，夹在最右一个孔的右边（board.css 的 left），上段（y 0 到 top）露在卡片上沿之上。margin-top 的 % 按宽度算
  const pc = PROP.paperclip, clipW = 7;
  Object.assign($(".clip-img", pg).style, { width: clipW + "%", top: "0", marginTop: (-clipW * pc.top / pc.vb[0]).toFixed(3) + "%" });
}

/* 版式：把 LAYOUT 或 LAYOUT_WIDE 写进各元素的 CSS 变量 */
let layoutNow = null;
function applyLayout(L) {
  if (layoutNow === L) return;
  layoutNow = L;
  for (const ex of EX) {
    const p = L[ex.n], s = ver(ex.n).style;
    s.setProperty("--x", p.x + "%"); s.setProperty("--y", p.y + "%"); s.setProperty("--r", p.r + "deg");
    s.setProperty("--tx", p.tx); s.setProperty("--ty", p.ty); s.setProperty("--tr", p.tr + "deg");
    if (p.tw) s.setProperty("--tw", p.tw);
    // 纸签从照片左边伸出来时（tx<0）会压住相纸白边左下角，照片底边的花体小注改靠右
    ver(ex.n).classList.toggle("cap-r", p.tx < 0);
  }
  for (const [k, sel] of [["6", ".sticky"], ["c", ".clipping"], ["t", ".ticket"]]) {
    const s = $(sel, items).style;
    s.setProperty("--x", L[k].x + "%"); s.setProperty("--y", L[k].y + "%");
  }
}
applyLayout(LAYOUT);

// 简图
for (const ex of EX) {
  sketch(ex.n).then((s) => {
    const box = $(`[data-sketch="${ex.n}"]`, pg);
    if (s) {
      box.innerHTML = s;
      // 简图重描的选择器靠类名：CSS 属性选择器在 HTML 文档里按小写匹配，命中不了 SVG 的驼峰属性 pathLength
      for (const el of box.querySelectorAll("*")) if (el.getAttribute("pathLength")) el.classList.add("rd");
    } else { box.closest(".ph").classList.add("note"); box.innerHTML = `<span class="note-n">${pad2(ex.n)}</span><span class="note-k">${ex.en}</span>`; }
    if (narrow()) layoutLines();
  });
}
fillThumbs(document);

/* ---------- 背景手写：信和账本 ---------- */
function letterHTML(comps) {
  const live = comps.filter((c) => !isGone(c));
  const due = live.map((c) => ({ c, n: nextDue(c) })).filter((x) => x.n).sort((a, b) => a.n.days - b.n.days);
  if (!due.length) return `<p>Dear partner,</p><p>Nothing on the desk closes soon. The ledger is quiet.</p>`;
  const [first, ...rest] = due;
  const e = en(first.c), d = first.n.days;
  const when = d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`;
  const what = first.n.k === "reg" ? "Registration" : "Submission";
  const prize = money(first.c);
  const others = rest.slice(0, 4).map((x) => `${en(x.c).name} on ${enShort(x.n.d)}`);
  const list = others.length > 1 ? others.slice(0, -1).join(", ") + " and " + others.at(-1) : others[0] || "";
  const more = rest.slice(4, 14).map((x) => en(x.c).name);
  const lines = rest.slice(0, 4).filter((x) => en(x.c).line).map((x) => `${en(x.c).name}${en(x.c).city ? ", " + en(x.c).city : ""}: ${en(x.c).line}`);
  const p = [
    `Dear partner,`,
    `${what} for ${e.name} closes on ${enLong(first.n.d)}, ${when}${e.city ? `, ${e.city === "online" ? "and it runs online" : "in " + e.city}` : ""}. ${e.line ? e.line + " " : ""}${prize ? `There is ${prize}. ` : ""}If we are in, we sign up tonight.`,
    list ? `After that the dates come quickly: ${list}. I have marked each of them in the ledger on the right.` : "",
    lines.join(" "),
    more.length ? `Still open and worth a look: ${more.join(", ")}.` : "",
    `${live.length} files remain on the desk; ${comps.length - live.length} have closed and stay out of the count. The red thread runs from the picks to the ledger. Follow it.`,
    `Yours in haste,<br>R.`,
  ].filter(Boolean);
  return p.map((s) => `<p>${s.includes("<br>") ? s.split("<br>").map(esc).join("<br>") : esc(s)}</p>`).join("");
}
function ledgerHTML(comps) {
  const rows = comps.filter((c) => !isGone(c)).map((c) => ({ c, n: nextDue(c) })).filter((x) => x.n).sort((a, b) => a.n.days - b.n.days).slice(0, 30);
  let year = today.getFullYear(), prev = "", out = `<h3 class="lg-h">Deadlines</h3><p class="lg-r lg-y"><span>${year}</span><span></span></p>`;
  for (const { c, n } of rows) {
    const y = pd(n.d).getFullYear();
    if (y !== year) { year = y; out += `<p class="lg-r lg-y"><span>${y}</span><span></span></p>`; }
    const ds = enShort(n.d);
    out += `<p class="lg-r"><span>${ds === prev ? "do." : ds}</span><span>${esc(en(c).name)}</span></p>`;
    prev = ds;
  }
  return out;
}

/* ---------- 填数据 ---------- */
let comps = [], nearest = null;
const ready = Promise.all([data, enData]).then(([d, e]) => {
  EN = e || {};
  comps = d.comps || [];
  const live = comps.filter((c) => !isGone(c));
  $('[data-k="ticketNo"]', pg).textContent = "No." + String(comps.length).padStart(4, "0");
  const due = live.map((c) => ({ c, n: nextDue(c) })).filter((x) => x.n).sort((a, b) => a.n.days - b.n.days);
  nearest = due[0] || null;
  if (nearest) {
    const d = nearest.n.days;
    // 大标题固定两行：DUE IN / 3 DAYS，1 天写 1 DAY，当天写 DUE / TODAY。字号在 fitHeadline 里按宽度定
    $('[data-k="clipHl"]', pg).innerHTML = d === 0 ? `<span>DUE</span><span>TODAY</span>` : `<span>DUE IN</span><span>${d}&nbsp;DAY${d === 1 ? "" : "S"}</span>`;
    $('[data-k="clipSub"]', pg).textContent = en(nearest.c).name;
    const cl = $('[data-k="clip"]', pg);
    cl.href = "#overview/" + encodeURIComponent(nearest.c.id);
    cl.setAttribute("aria-label", `报纸剪报：${nearest.c.short}，${d === 0 ? "今天截止" : `${d} 天后截止`}`);
    $('[data-k="watchCap"]', pg).textContent = d === 0 ? "最近一场今天截止" : `距最近截止 ${d} 天`;
  }
  $(".nb-text", pg).innerHTML = `<div class="letter">${letterHTML(comps)}</div><div class="ledger">${ledgerHTML(comps)}</div>`;
  pg.classList.add("has-text");
  trimText();
  fitHeadline();
  layoutLines();
  return true;
}).catch((err) => { console.error(err); });

/* ---------- 尺寸：u、宽本子换版式、剪报标题字号 ---------- */
const narrow = () => narrowMq.matches;
let uPx = 0, nbW = 0, nbH = 0;
let box = null; // ResizeObserver 给的内容框（小数，不受旋转影响）；offsetWidth 取整后 1366×768 会被算成 1.6503
function measure() {
  const W = nb.offsetWidth, H = nb.offsetHeight;
  if (!W || !H) return false;
  const bw = box?.width || W, bh = box?.height || H;
  // 和 board.css 的 --u:min(1cqw,1.75cqh) 同一公式；窄屏本子高度随内容，u 就是 1cqw
  uPx = narrow() ? bw / 100 : Math.min(bw / 100, 1.75 * bh / 100);
  items.style.setProperty("--u-px", uPx.toFixed(3));
  const wide = !narrow() && bw / bh > 1.65;
  if (wide) nb.dataset.fit = "wide"; else delete nb.dataset.fit;
  applyLayout(wide ? LAYOUT_WIDE : LAYOUT);
  const changed = W !== nbW || H !== nbH;
  nbW = W; nbH = H;
  trimText();
  fitHeadline();
  layoutLines();
  loupe.measure(changed);
  return true;
}
// 信和账本里落在本子底边以下的段落藏起来：overflow 裁掉的行仍有矩形，会算成“本子外的字”，克隆层里也白占节点
function trimText() {
  const nt = $(".nb-text", pg), boxes = $$(".letter, .ledger", pg);
  if (!nt.offsetWidth) return; // 手记藏着时量不到
  for (const box of boxes) for (const p of box.children) p.hidden = false;
  // 桌面按信、账本各自的框裁；窄屏两段竖排，按整层 .nb-text 的底边裁
  const ntBottom = nt.getBoundingClientRect().bottom;
  for (const box of boxes) {
    const lim = narrow() ? ntBottom : box.getBoundingClientRect().bottom;
    for (const p of box.children) if (p.getBoundingClientRect().top >= lim) p.hidden = true;
  }
}
// 剪报大标题：从 3.2u 起每次减 .5px，直到两行都放得下，最小 12px。
// 宽度之外还要看高度：clipping.svg 留给大标题的带子只有 52 个单位高（约 3u），3.2u 的两行放不下
let hlKey = "";
function fitHeadline() {
  const hl = $('[data-k="clipHl"]', pg);
  if (!hl.offsetWidth) return;
  const key = hl.textContent + "|" + hl.clientWidth + "|" + hl.clientHeight + "|" + uPx.toFixed(2) + "|" + (document.fonts?.status || "");
  if (key === hlKey) return;
  hlKey = key;
  const spans = [...hl.children], maxW = hl.clientWidth, maxH = hl.clientHeight;
  const over = () => spans.some((s) => s.scrollWidth > maxW) || spans.reduce((h, s) => h + s.offsetHeight, 0) > maxH;
  let fs = narrow() ? 26 : 3.2 * uPx;
  hl.style.fontSize = fs + "px";
  while (fs > 12 && over()) { fs = Math.max(12, fs - 0.5); hl.style.fontSize = fs + "px"; }
}

/* ---------- 红线 ---------- */
let lineEls = [], linesSig = "";
// 钉帽中心（按 PROP.pin.head 换算），手记本坐标
function pinXY(pin) {
  let x = pin.offsetWidth * PROP.pin.head[0] / PROP.pin.vb[0], y = pin.offsetHeight * PROP.pin.head[1] / PROP.pin.vb[1], el = pin;
  while (el && el !== nb) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  return { x, y };
}
const endPin = (k) => (k === "c" ? $(".clipping .pin", pg) : $(`.ex[data-n="${k}"] .pin`, pg));
const qd = (a, b, sag, dy = 0) => `M${a.x.toFixed(1)} ${(a.y + dy).toFixed(1)}Q${((a.x + b.x) / 2).toFixed(1)} ${((a.y + b.y) / 2 + sag + dy).toFixed(1)} ${b.x.toFixed(1)} ${(b.y + dy).toFixed(1)}`;
const DY = [0, 0, -0.8]; // 三条：投影（CSS 里再错开）、主线、高光（往上 0.8px）
function layoutLines() {
  if (!shown || !nb.offsetWidth) return;
  const W = nb.offsetWidth, H = nb.offsetHeight;
  linesSvg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const links = narrow() ? LINKS_NARROW : LINKS;
  if (lineEls.length !== links.length || lineEls.narrow !== narrow()) {
    linesSvg.innerHTML = links.map(([a, b], i) => `<g class="ln" data-a="${a}" data-b="${b}" style="--k:${i}"><path class="ln-s" pathLength="1"/><path class="ln-m" pathLength="1"/><path class="ln-h" pathLength="1"/></g>`).join("");
    lineEls = $$(".ln", linesSvg).map((g) => ({ g, a: g.dataset.a, b: g.dataset.b, p: [...g.children] }));
    lineEls.narrow = narrow();
  }
  lineEls.forEach((L, i) => {
    const pa = endPin(L.a), pb = endPin(L.b);
    if (!pa || !pb) return;
    const a = pinXY(pa), b = pinXY(pb);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    // 下垂量取线长的 5%–7%，每根线固定差一点，看着像毛线不像矢量连线
    L.sag = Math.min(56, Math.max(10, len * (0.06 + ((i * 7) % 5 - 2) * 0.0075)));
    L.pa = a; L.pb = b;
    L.d = DY.map((v) => qd(a, b, L.sag, v));
    L.t = DY.map((v) => qd(a, b, 0, v));
    L.p.forEach((el, i) => el.setAttribute("d", L.d[i]));
    if (L.g.classList.contains("on")) taut(L, true);
  });
  // 线的 d 改的是属性，克隆层的 MutationObserver 只看 childList；线真的变了才让它重建
  const sig = lineEls.map((L) => L.d?.[1]).join();
  if (sig !== linesSig) { linesSig = sig; loupe.dirty(); }
}
function taut(L, on) {
  if (reduced || !L.t) return;
  L.p.forEach((el, i) => { el.style.d = on ? `path("${L.t[i]}")` : ""; });
}
// 回首页后：连着第 n 张照片的红线，下垂量放大后弹回原样一次
function bounceLines(n) {
  const e = ease("--e-pop", "cubic-bezier(.34,1.56,.64,1)");
  for (const L of lineEls) {
    if ((L.a !== n && L.b !== n) || !L.pa) continue;
    const big = DY.map((v) => qd(L.pa, L.pb, L.sag * 1.5 + 8, v));
    L.p.forEach((el, i) => el.animate([{ d: `path("${big[i]}")` }, { d: `path("${L.d[i]}")` }], { duration: 200, easing: e }));
  }
}
// 也看 #pgBoard：本子上下居中后，视口变高变矮时本子大小可能不变、位置会变，放大镜克隆层要跟着挪
{ const ro = new ResizeObserver((es) => { for (const e of es) if (e.target === nb) box = e.contentRect; measure(); }); ro.observe(nb); ro.observe(pg); }
document.fonts?.ready.then(() => { hlKey = ""; measure(); });
document.fonts?.addEventListener?.("loadingdone", () => { hlKey = ""; trimText(); fitHeadline(); layoutLines(); });
narrowMq.addEventListener("change", () => measure());

/* ---------- 悬停：照片转正上抬放大、红线加粗绷直、简图重描、纸签红色下划线、EXHIBIT 行乱码还原 ---------- */
const POOL = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
// transition.js 还没到时的同款实现：240ms，每 30ms 换一次，从左往右逐字定住。只改文本节点 .data
function scrambleLocal(node) {
  const fin = node.__fin ??= node.data;
  clearInterval(node.__t);
  let k = 0;
  node.__t = setInterval(() => {
    const fixed = Math.floor(fin.length * ++k / 8);
    node.data = k >= 8 ? fin : [...fin].map((ch, i) => (i < fixed || !POOL.includes(ch) ? ch : POOL[Math.random() * POOL.length | 0])).join("");
    if (k >= 8) clearInterval(node.__t);
  }, 30);
}
let TR = null; // transition.js 模块，加载完以后才有
T.then((m) => { TR = m; });
const scrambleAt = new WeakMap();
function scrambleTag(ex) {
  if (reduced) return;
  const node = $(".tag-k", ex)?.firstChild;
  if (!node || node.nodeType !== 3) return;
  // 上一次还没放完就不再起，免得把乱码当成原文记下来
  const now = performance.now();
  if (now - (scrambleAt.get(node) || -1e9) < 280) return;
  scrambleAt.set(node, now);
  (TR?.scramble || scrambleLocal)(node);
}
let hot = null;
function setHot(n) {
  n = n ? String(n) : null;
  if (n === hot) return;
  hot = n;
  nb.classList.toggle("has-hot", !!n);
  for (const el of $$(".nb-items .ex", pg)) el.classList.toggle("hot", el.dataset.n === n);
  for (const L of lineEls) {
    const on = !!n && (L.a === n || L.b === n);
    L.g.classList.toggle("on", on);
    taut(L, on);
  }
  if (n) scrambleTag(ver(n));
}
for (const el of $$(".nb-items .ex", pg)) {
  el.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") setHot(el.dataset.n); });
  el.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && hot === el.dataset.n) setHot(null); el.classList.remove("press"); });
  // 只有键盘聚焦（:focus-visible）才当成悬停；回到手记时脚本把焦点还给照片，不该让它亮起来
  el.addEventListener("focus", () => { if (el.matches(":focus-visible") && !document.documentElement.dataset.vt) setHot(el.dataset.n); }); // 转场里还焦点（Esc 回手记）时不亮
  el.addEventListener("blur", () => { if (hot === el.dataset.n) setHot(null); });
}

/* ---------- 按下和跳转 ---------- */
// 按下照片：照片缩到 .97、钉子上移 6px（CSS .press，80ms），同时开始等子页字体，最多 100ms（规格 6.2）
let fontWait = null;
const fontRace = () => Promise.race([
  Promise.all([document.fonts?.load("400 15px NS", "重点"), document.fonts?.load("700 44px SerifSC", "重点关注")]).catch(() => {}),
  sleep(100),
]);
pg.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  const a = e.target.closest("a.ex, a.ticket");
  if (!a) return;
  if (a.classList.contains("ex")) a.classList.add("press");
  fontWait = fontRace();
});
pg.addEventListener("pointercancel", unpress);
function unpress() { for (const el of $$(".ex.press", pg)) el.classList.remove("press"); }

let lastN = null, navBusy = false;
async function nav(hash, n, state) {
  // 等字体的这 100ms 里又点了一下（连点照片）：只走第一次，不重复起转场、不多推历史记录
  if (!shown || navBusy) return;
  navBusy = true;
  try { await navRun(hash, n, state); } finally { navBusy = false; }
}
async function navRun(hash, n, state) {
  if (n) {
    const w = fontWait || fontRace(), t0 = performance.now();
    fontWait = null;
    await w;
    api.fontWaitMs = Math.round(performance.now() - t0);
  }
  const app = window.__app, tr = await T;
  if (!app) { unpress(); location.hash = hash; return; } // app.js 还没加载完，按普通链接走
  lastN = n ? +n : null;
  // n 为空（剪报、拍立得）时 transition.js 不飞照片，只淡入淡出
  if (tr?.openExhibit) return Promise.resolve(tr.openExhibit(n ? +n : 0, hash, state ? { state } : {})).finally(unpress);
  unpress();
  app.go(hash, state);
}
const plain = (e) => e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
pg.addEventListener("click", (e) => {
  if (plain(e)) { unpress(); return; }
  const a = e.target.closest("a.ex");
  if (a) { e.preventDefault(); nav(a.getAttribute("href"), a.dataset.n); return; }
  if (e.target.closest('[data-n="6"]')) { e.preventDefault(); openRules(); return; }
  const cl = e.target.closest(".clipping");
  if (cl) { e.preventDefault(); nav(cl.getAttribute("href"), null, cl.getAttribute("href").startsWith("#overview/") ? { sheet: 1 } : null); return; }
  const tk = e.target.closest(".ticket");
  if (tk) { e.preventDefault(); nav("#list", 5); }
});
function openRules() {
  if (window.__app) return window.__app.openRules();
  const d = $("#rules"); if (d && !d.open) d.showModal();
}

/* ---------- 怀表 ---------- */
const hands = $(".w-hands", pg);
let handEl = {};
function drawHands() {
  // 时针、分针是细长菱形（最宽处在 1/4 长度），秒针是红色细线带尾巴；长度、粗细都按表盘半径 r 算
  const [cx, cy, r] = PROP.watch.dial, [lh, lm, ls, tail] = PROP.watch.hand.map((k) => k * r);
  const f = (v) => v.toFixed(1);
  const lz = (l, wd, t) => `<path class="lz" d="M${f(cx)} ${f(cy + t)}L${f(cx + wd / 2)} ${f(cy - l * 0.25)}L${f(cx)} ${f(cy - l)}L${f(cx - wd / 2)} ${f(cy - l * 0.25)}Z"/>`;
  hands.setAttribute("viewBox", "0 0 " + PROP.watch.vb.join(" "));
  hands.innerHTML = `<g class="w-h" data-h="h">${lz(lh, 0.085 * r, 0.1 * r)}</g>
    <g class="w-h" data-h="m">${lz(lm, 0.06 * r, 0.12 * r)}</g>
    <g class="w-h sec" data-h="s"><path d="M${f(cx)} ${f(cy + tail)}V${f(cy - ls)}" stroke-width="${f(0.016 * r)}"/></g>
    <circle cx="${f(cx)}" cy="${f(cy)}" r="${f(0.045 * r)}" fill="#1E1B18"/><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(0.018 * r)}" fill="#D9001B"/>`;
  handEl = Object.fromEntries($$(".w-h", hands).map((g) => [g.dataset.h, g]));
}
drawHands();
let watchTimer = 0;
function tickWatch() {
  const [cx, cy] = PROP.watch.dial, d = new Date();
  const s = d.getSeconds(), m = d.getMinutes() + s / 60, h = d.getHours() % 12 + m / 60;
  handEl.h.setAttribute("transform", `rotate(${(h * 30).toFixed(2)} ${cx} ${cy})`);
  handEl.m.setAttribute("transform", `rotate(${(m * 6).toFixed(2)} ${cx} ${cy})`);
  handEl.s.setAttribute("transform", `rotate(${s * 6} ${cx} ${cy})`);
}
function runWatch() {
  clearTimeout(watchTimer);
  if (!shown || document.hidden) return;
  tickWatch();
  watchTimer = setTimeout(runWatch, 1000 - Date.now() % 1000 + 5);
}
document.addEventListener("visibilitychange", runWatch);
$(".w-btn", pg).addEventListener("click", (e) => {
  const b = e.currentTarget, open = b.getAttribute("aria-pressed") !== "true";
  b.setAttribute("aria-pressed", String(open));
  b.closest(".watch").classList.toggle("shut", !open);
});

/* ---------- 相机：闪光、吐出拍立得、显影 ---------- */
let lastShot = null;
$(".cam-btn", pg).addEventListener("click", () => {
  const live = comps.filter((c) => !isGone(c));
  if (!live.length) return;
  const soon = live.filter((c) => { const n = nextDue(c); return n && n.days <= 14; });
  let pool = (soon.length ? soon : live).filter((c) => c.id !== lastShot);
  if (!pool.length) pool = soon.length ? soon : live;
  const c = pool[Math.floor(Math.random() * pool.length)];
  lastShot = c.id;
  const n = nextDue(c);
  if (!reduced) {
    const f = document.createElement("div");
    f.className = "bd-flash";
    document.body.append(f);
    setTimeout(() => f.remove(), 220);
  }
  const p = PROP.polaroid, pct = (v, t) => (v / t * 100).toFixed(2) + "%";
  const slot = $(".pol-slot", pg);
  // 比赛名用 en.json 的英文名（首页宋体子集里没有比赛名的字）；aria-label 仍写中文名
  slot.innerHTML = `<button type="button" class="pol" style="aspect-ratio:${p.vb[0]}/${p.vb[1]}" aria-label="拍立得：${esc(c.short)}，看详情">
    ${propImg("polaroid", "pol-bg")}
    <span class="pol-win" style="left:${pct(p.win[0], p.vb[0])};top:${pct(p.win[1], p.vb[1])};width:${pct(p.win[2], p.vb[0])};height:${pct(p.win[3], p.vb[1])}">
      <span class="pol-c"><b lang="en">${esc(en(c).name)}</b><em>${n ? (n.days === 0 ? "今天截止" : `还剩 <span>${n.days}</span> 天`) : "日期未定"}</em></span><i class="pol-fog"></i>
    </span>
    <span class="pol-foot" style="left:${pct(p.foot[0], p.vb[0])};top:${pct(p.foot[1], p.vb[1])};width:${pct(p.foot[2], p.vb[0])};height:${pct(p.foot[3], p.vb[1])}">${n ? enShort(n.d) : "TBD"}</span>
  </button>`;
  slot.firstElementChild.addEventListener("click", () => nav("#overview/" + encodeURIComponent(c.id), null, { sheet: 1 }));
  // 相纸窄（1280×633 下显影区只有约 70px）：长单词放不下时先把字号往下减，最小 10px；还放不下才断词（.pol-c b.brk）
  const b = $(".pol-c b", slot);
  let fs = parseFloat(getComputedStyle(b).fontSize);
  while (fs > 10 && b.scrollWidth > b.clientWidth) { fs = Math.max(10, fs - 0.5); b.style.fontSize = fs + "px"; }
  if (b.scrollWidth > b.clientWidth) b.classList.add("brk");
});

/* ---------- 跟随放大镜（规格 3.6，移植自 R2\aged\proto\aged-proto.js） ----------
   镜头放在 #pgBoard 外面的 .lp-host 里（紧跟 #pgBoard），位置、尺寸、倾角和 .nb 完全重合，坐标仍按手记本地坐标算。
   放外面是为了让克隆出来的文字不算进 #pgBoard 的内容（第 1 节“本子外只有比赛雷达四个字”的检查）。 */
const loupe = (() => {
  const ZOOM = 1.6, LENS_U = 6, REST = 0.64;          // 镜片可视半径 6u，放大 1.6 倍；原位缩到 .64（board.css .loupe.rest）
  // 原位：layout.m 是旧线稿版放大镜（缩到 REST 后）左上角的位置。旧线稿镜心离图左上角 92/66 个镜片半径，
  // 按这个比例推镜心，换图以后镜心还在原处，不往左上挪到剪报、02 号照片上
  const HOME_K = 92 / 66;
  const TAU = reduced ? 0 : 70, TAU_HOME = reduced ? 0 : 160, TAU_ROT = 110, ROT_GAIN = 0.55, ROT_MAX = 14;
  const KEEP = [".nb-paper", ".nb-text", ".ag-ink", ".nb-deco", ".nb-items", ".nb-lines"];
  let host = null, lpnb, lp, glass, world, real, frame, G = null;
  let cur = { x: 0, y: 0 }, tgt = { x: 0, y: 0 }, ang = 0, raf = 0, last = 0, active = false, realN = 0, reT = 0, reWait = false;
  // 镜心在照片上时手柄转到朝右上（-90°），镜片缩到 .8：照片的纸签在下方，朝右下的手柄和整片镜子会压住入口名
  let base = 0, onPh = false;
  const PH_ROT = -90;
  const realOk = {};

  function build() {
    host = document.createElement("div");
    host.className = "lp-host";
    host.setAttribute("aria-hidden", "true");
    host.innerHTML = `<div class="lp-nb"><div class="loupe rest"><div class="lp-in"><div class="lp-glass"><div class="lp-world"></div><img class="lp-real" alt="" decoding="async"></div>${propImg("magnifier", "lp-frame")}</div></div></div>`;
    pg.after(host);
    lpnb = $(".lp-nb", host); lp = $(".loupe", host); glass = $(".lp-glass", host); world = $(".lp-world", host); real = $(".lp-real", host); frame = $(".lp-frame", host);
    real.addEventListener("error", () => { realOk[realN] = false; glass.classList.remove("on-real"); });
    for (const k in VARS) world.style.setProperty(k, VARS[k]); // 钉帽锚点、撕线位置
    new MutationObserver((ms) => {
      // 怀表走针、EXHIBIT 行乱码、拍立得都不在克隆范围里，跳过
      if (ms.some((m) => !(m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest(".tag-k, .watch, .nb-props"))) dirty();
    }).observe(nb, { childList: true, subtree: true });
  }
  // 克隆纸面、花体字、装饰、照片和纸签、红线，放进镜片里放大（不含道具层）
  function reclone() {
    clearTimeout(reT);
    if (!host || !shown) return;
    // 转场进行中不重建：照片和钉子这时带着临时命名，等 vt:done 后再建
    if (document.documentElement.dataset.vt) {
      if (!reWait) { reWait = true; document.addEventListener("vt:done", () => { reWait = false; reclone(); }, { once: true }); }
      return;
    }
    world.replaceChildren(...KEEP.map((s) => $(":scope > " + s, nb)).filter(Boolean).map((el) => el.cloneNode(true)));
    for (const el of $$(".hot, .press", world)) el.classList.remove("hot", "press");
    $(".nb-items", world)?.classList.replace("nb-items", "nb-items-c");
    for (const el of $$("a,button", world)) { el.removeAttribute("href"); el.tabIndex = -1; }
    for (const el of $$("[id]", world)) el.removeAttribute("id");
    for (const el of $$(".ln path", world)) el.style.d = "";
    // 转场临时命名不能带进克隆层（board.css 里也用 !important 压住了）
    for (const el of $$("[style*='view-transition-name']", world)) el.style.viewTransitionName = "";
    world.inert = true;
    api.lensBuilds++;
  }
  function dirty() { if (!host) return; clearTimeout(reT); reT = setTimeout(reclone, 300); }
  function measure(sizeChanged) {
    if (narrow()) { if (host) deactivate(true); return; }
    if (!host) { build(); sizeChanged = true; }
    const W = nb.offsetWidth, H = nb.offsetHeight;
    const [VB, VBH] = PROP.magnifier.vb, [LX, LY, LR] = PROP.magnifier.lens; // 退回 .svg 时 PROP 会换成旧线稿的值
    // .lp-host 盖住 #pgBoard 整块并裁掉溢出（镜头移到底边时不撑出纵向滚动条），.lp-nb 和 .nb 重合
    Object.assign(host.style, { left: pg.offsetLeft + "px", top: pg.offsetTop + "px", width: pg.offsetWidth + "px", height: pg.offsetHeight + "px" });
    Object.assign(lpnb.style, { left: nb.offsetLeft + "px", top: nb.offsetTop + "px", width: W + "px", height: H + "px" });
    const r = LENS_U * uPx, w = r / LR * VB;           // 镜片半径 → 整个道具宽
    lp.style.setProperty("--lp-w", w + "px");
    lp.style.setProperty("--lp-d", 2 * r + "px");
    // 镜片框（放大内容的圆）左上角。镜片圆心不在图正中，x、y 分开算；转动和缩放都绕镜片圆心
    lp.style.setProperty("--lp-gx", (LX - LR) / VB * w + "px");
    lp.style.setProperty("--lp-gy", (LY - LR) / VB * w + "px");
    lp.style.setProperty("--lp-ar", `${VB}/${VBH}`);
    lp.style.setProperty("--lp-ox", LX / VB * 100 + "%");
    lp.style.setProperty("--lp-oy", LY / VBH * 100 + "%");
    world.style.width = W + "px"; world.style.height = H + "px";
    const off = (el) => { let x = 0, y = 0; while (el && el !== nb) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; } return { x, y }; };
    const photos = $$(".ex .ph-img", items).map((el) => { const o = off(el); return { n: +el.closest(".ex").dataset.n, x: o.x, y: o.y, w: el.offsetWidth, h: el.offsetHeight }; });
    // 原位镜心：layout.m（%）加上旧线稿的镜心偏移（见 HOME_K）
    const m = (layoutNow || LAYOUT).m, hk = REST * r * HOME_K;
    const rot = parseFloat(getComputedStyle(nb).rotate) || 0;
    G = { W, H, r, w, photos, home: { x: W * m.x / 100 + hk, y: H * m.y / 100 + hk }, rot: rot * Math.PI / 180, ox: LX / VB * w, oy: LY / VB * w };
    if (!active) { cur = { ...G.home }; tgt = { ...G.home }; render(); }
    if (sizeChanged) reclone();
  }
  // 屏幕坐标 → 手记本地坐标（手记整体转了 -0.4°，反转回来）
  function toLocal(cx, cy) {
    const b = nb.getBoundingClientRect(), mx = b.left + b.width / 2, my = b.top + b.height / 2;
    const dx = cx - mx, dy = cy - my, c = Math.cos(-G.rot), s = Math.sin(-G.rot);
    return { x: dx * c - dy * s + G.W / 2, y: dx * s + dy * c + G.H / 2 };
  }
  function render() {
    if (!G) return;
    const { x, y } = cur;
    lp.style.transform = `translate3d(${(x - G.ox).toFixed(2)}px,${(y - G.oy).toFixed(2)}px,0)`;
    const a = ang + base;
    frame.style.transform = a ? `rotate(${a.toFixed(2)}deg)` : "";
    // 镜心落在照片上：显示这张照片对应页面的真实截图；否则显示放大 1.6 倍的克隆
    const ph = active && G.photos.find((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h && realOk[p.n] !== false);
    if (ph) {
      if (realN !== ph.n) { realN = ph.n; real.src = `board/real/${pad2(ph.n)}.webp?v=20261225a`; }
      const iw = Math.max(640, ph.w * 3.2), ih = iw * 0.75, r = G.r;
      const cl = (t, m) => Math.min(1 - m, Math.max(m, t));
      const u = cl((x - ph.x) / ph.w, r / iw), v = cl((y - ph.y) / ph.h, r / ih);
      real.style.width = iw + "px"; real.style.height = ih + "px";
      real.style.transform = `translate3d(${(r - u * iw).toFixed(1)}px,${(r - v * ih).toFixed(1)}px,0)`;
    }
    glass.classList.toggle("on-real", !!ph);
    if (onPh !== !!ph) { onPh = !!ph; lp.classList.toggle("on-ph", onPh); }
    // world 设了 zoom:1.6，translate 的长度也会被放大，所以除回去
    world.style.transform = `translate3d(${((G.r - x * ZOOM) / ZOOM).toFixed(2)}px,${((G.r - y * ZOOM) / ZOOM).toFixed(2)}px,0)`;
  }
  function tick(now) {
    const dt = Math.min(now - (last || now - 16.7), 64); last = now;
    const tau = active ? TAU : TAU_HOME;
    const k = tau ? 1 - Math.exp(-dt / tau) : 1;
    const px = cur.x;
    cur.x += (tgt.x - cur.x) * k; cur.y += (tgt.y - cur.y) * k;
    const vx = (cur.x - px) / dt * 16.7;               // 折算成每 60fps 帧的位移
    const aT = active && !reduced ? Math.max(-ROT_MAX, Math.min(ROT_MAX, vx * ROT_GAIN)) : 0;
    ang = reduced ? 0 : ang + (aT - ang) * (1 - Math.exp(-dt / TAU_ROT));
    const bT = onPh ? PH_ROT : 0;
    base = reduced ? bT : base + (bT - base) * (1 - Math.exp(-dt / TAU_ROT));
    render();
    if (Math.abs(tgt.x - cur.x) < 0.1 && Math.abs(tgt.y - cur.y) < 0.1 && Math.abs(ang) < 0.05 && Math.abs((onPh ? PH_ROT : 0) - base) < 0.05) {
      cur = { ...tgt }; ang = 0; base = onPh ? PH_ROT : 0; render(); raf = 0; last = 0; return; // 停下就不再请求帧
    }
    raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
  function deactivate(now) {
    if (!host || !G) return;
    active = false;
    lp.classList.remove("hide"); lp.classList.add("rest");
    tgt = { ...G.home };
    if (now) { cancelAnimationFrame(raf); raf = 0; last = 0; cur = { ...G.home }; ang = 0; base = 0; render(); } else kick();
  }

  nb.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || touchMq.matches || !host || !G || !shown) return;
    const p = toLocal(e.clientX, e.clientY);
    // 道具（怀表、相机）上收起镜头，露出道具本身；光标是 CSS 光标图（board.css），这里不画准星
    lp.classList.toggle("hide", !!e.target.closest?.(".prop"));
    if (!active) { active = true; lp.classList.remove("rest"); cur = { ...p }; } // 进入：直接跳到光标处再放大出现
    tgt = p; kick();
  });
  nb.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") deactivate(false); });
  return { measure, dirty, deactivate, reclone };
})();

/* ---------- 空闲预取子页字体（规格 6.2）：load 后 2.5 秒再等空闲，免得第一次进子页时转场截到系统字体 ---------- */
// URL 从 fonts.css 里读，和 @font-face 一字不差才能命中缓存；读不到用默认版本
function fontURL(family, file) {
  let url = null;
  for (const sh of document.styleSheets) {
    let rules; try { rules = sh.cssRules; } catch { continue; }
    for (const r of rules) {
      if (!(r instanceof CSSFontFaceRule) || r.style.getPropertyValue("font-family").replace(/["']/g, "").trim() !== family) continue;
      const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(r.style.getPropertyValue("src"));
      if (m && m[1].includes(file)) url = new URL(m[1], sh.href || location.href).href; // 同名多条时取最后一条，和浏览器选用的一致
    }
  }
  return url || new URL(`fonts/${file}?v=20261112b`, location.href).href;
}
function prefetchFonts() {
  if (navigator.connection?.saveData) return;
  for (const [fam, file] of [["NS", "ns.woff2"], ["SerifSC", "kx-sub.woff2"], ["Inter", "inter.woff2"]]) {
    const l = document.createElement("link");
    Object.assign(l, { rel: "prefetch", href: fontURL(fam, file), as: "font", type: "font/woff2", crossOrigin: "anonymous" });
    document.head.append(l);
  }
  // 拍立得相纸点相机后才出现，这里先下进缓存（7KB），第一次吐片不闪空白
  new Image().src = propSrc("polaroid");
}
if (location.hash.length < 2) {
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1));
  const go = () => setTimeout(() => idle(prefetchFonts, { timeout: 2000 }), 2500);
  if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true });
}

/* ---------- 显示、隐藏、入场 ---------- */
const onBoardHash = () => location.hash.length < 2;
// 方案 B（?vt=B，transition.js 写 html[data-mode="dossier"]）：进子页后手记不隐藏，只加 inert，压暗后留在卷宗后面
const dossier = () => document.documentElement.dataset.mode === "dossier";
let shown = false;
// 入场动画放完时 resolve（不播时立即 resolve）。index.html 等它再执行 app.js，three.js 建场景的长任务不卡入场
let introEnd;
const introDone = new Promise((r) => { introEnd = r; });
function show(opts) {
  const wasHidden = !shown;
  shown = true;
  pg.hidden = false; pg.inert = false;
  document.body.dataset.page = "board";
  if (wasHidden) {
    if (!ss.get("board-intro") && !reduced) {
      ss.set("board-intro", "1");
      pg.classList.add("intro");
      setTimeout(() => { pg.classList.remove("intro"); introEnd(); }, 1700);
    } else introEnd();
    requestAnimationFrame(() => measure());
    runWatch();
  }
  const from = opts?.from ? +opts.from : 0;
  if (from) lastN = from;
  // 从子页面回来：焦点还给上次点开的照片（焦点在 body 或已经藏起来的子页上时才还，不抢别处的焦点）
  const a = document.activeElement;
  if ((wasHidden || from) && lastN && (!a || a === document.body || a.checkVisibility?.() === false)) {
    ver(lastN)?.focus({ preventScroll: true });
  }
  if (from && !reduced) dropPin(from);
}
// 落钉（180ms）和红线回弹（200ms）同时开始，--e-pop
function dropPin(n) {
  const pin = ver(n)?.querySelector(".pin");
  if (!pin) return;
  pin.animate([{ translate: "0 -10px", scale: 1.15 }, { translate: "0 0", scale: 1 }], { duration: 180, easing: ease("--e-pop", "cubic-bezier(.34,1.56,.64,1)") });
  bounceLines(String(n));
}
function hide() {
  if (shown) api.scrollY = scrollY;
  shown = false;
  if (dossier()) pg.inert = true; else pg.hidden = true;
  setHot(null);
  unpress();
  loupe.deactivate(true);
  clearTimeout(watchTimer);
}
const api = { data, ready, introDone, show, hide, fillThumbs, scrollY: 0, lensBuilds: 0, fontWaitMs: null };
window.__board = api;

// app.js 没加载完之前地址变了：先让手记让位，app.js 加载后自己按地址切页
addEventListener("hashchange", () => {
  if (window.__app) return;
  if (onBoardHash()) show();
  else { hide(); document.body.dataset.page = "overview"; }
});
if (onBoardHash()) show(); else hide();
