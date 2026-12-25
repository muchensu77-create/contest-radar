/* 地域分布页（#geo）。由 app.js 在第一次进入时动态 import，调用 mount(root, api)：
   api.comps() 全部比赛；api.nextDeadline / api.isGone / api.offset() / api.dateText() 日期口径，和总览、清单共用；
   api.openSheet(id) 打开详情抽屉；api.resetDate() 回到今天。
   返回 { show, hide, sync }：进出这一页时调用 show / hide，日期变了调用 sync。
   左栏是统计和国家索引，右边是行程表：一场一行，按国家分组，沿时间轴标出截止日和比赛日。 */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAY = 864e5;
const parse = (s) => (s ? new Date(`${s}T00:00:00`) : null);
const travelText = (c) => ({ "全包机酒": "全包", "部分报销/补贴": "有补贴", "仅食宿": "管吃住", "无": "自费" }[c.travel] || "未写明");
const dayMonth = (d) => `${d.getMonth() + 1}.${d.getDate()}`;

const TEMPLATE = `<div class="geo">
  <aside class="gside gside-l" aria-label="统计和地点">
    <h2 class="geo-h" tabindex="-1">地域分布</h2>
    <p class="asof" data-r="asof" hidden>按 <b data-r="date"></b> 计算 · <button type="button" data-r="reset">回到今天</button></p>
    <div class="big"><b data-r="n">–</b><span>场有线下地点</span></div>
    <dl class="split" data-r="split"></dl>
    <p class="gone" data-r="gone"></p>
    <h3 class="gaz-h">地名索引</h3>
    <div class="ev-h" aria-hidden="true"><span>国家</span><span>场数</span><span>最近截止</span></div>
    <ul class="events" data-r="index"></ul>
  </aside>
  <section class="stage" aria-label="行程表">
    <div class="tb-h"><span>城市</span><span>比赛</span><div class="axis" data-r="axis"></div><span>差旅</span></div>
    <div class="tb" data-r="table"></div>
    <ul class="glegend"><li><i class="k-due hot"></i>14 天内截止</li><li><i class="k-due"></i>之后截止</li><li><i class="k-run"></i>比赛日</li></ul>
  </section>
</div>`;

export async function mount(root, api) {
  const [geo] = await Promise.all([fetch("geo.json?v=20261225").then((r) => r.json()), api.ready]);
  root.innerHTML = TEMPLATE;
  const at = (k) => root.querySelector(`[data-r="${k}"]`);
  let only = "";

  function groupsOf(live) {
    const by = new Map();
    for (const c of live) for (const p of geo[c.id] || []) {
      const g = by.get(p.country) || by.set(p.country, { name: p.country, rows: [], ids: new Set() }).get(p.country);
      g.rows.push({ c, label: p.label, due: api.nextDeadline(c) });
      g.ids.add(c.id);
    }
    const near = (r) => r.due?.days ?? 1e4;
    for (const g of by.values()) { g.rows.sort((a, b) => near(a) - near(b)); g.first = g.rows[0].due; }
    return [...by.values()].sort((a, b) => b.ids.size - a.ids.size || (a.first?.days ?? 1e4) - (b.first?.days ?? 1e4));
  }

  function sync() {
    const comps = api.comps(), live = comps.filter((c) => !api.isGone(c));
    const located = live.filter((c) => geo[c.id]?.length), away = live.filter((c) => !geo[c.id]?.length);
    const home = located.filter((c) => geo[c.id].some((p) => p.country === "中国")).length;
    at("asof").hidden = api.offset() === 0;
    at("date").textContent = api.dateText();
    at("n").textContent = located.length;
    at("split").innerHTML = [["国内", home], ["国际", located.length - home], ["线上", away.filter((c) => c.format === "线上").length], ["地点未定", away.filter((c) => c.format !== "线上").length]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}<small>场</small></dd></div>`).join("");
    at("gone").textContent = comps.length > live.length ? `已截止的 ${comps.length - live.length} 场不计入` : "";

    const groups = groupsOf(located), most = groups[0]?.ids.size || 1;
    if (!groups.some((g) => g.name === only)) only = "";
    at("index").innerHTML = groups.map((g) => `<li><button type="button" class="ct-row${g.name === only ? " on" : ""}" data-country="${esc(g.name)}" aria-pressed="${g.name === only}"><span class="k">${esc(g.name)}</span><span class="ld"></span><span class="v">${g.ids.size}</span><span class="d${g.first?.days <= 14 ? " hot" : ""}">${g.first ? `${g.first.days} 天` : "未定"}</span><span class="bar"><i style="width:${(g.ids.size / most * 100).toFixed(1)}%"></i></span></button></li>`).join("");

    // 时间轴从今天到最后一场比赛结束的那个月底
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + api.offset());
    const ends = located.flatMap((c) => [c.reg_deadline, c.submit_deadline, c.event_end, c.event_start]).map(parse).filter((d) => d && d >= start);
    const last = new Date(Math.max(+start + 90 * DAY, ...ends)), stop = new Date(last.getFullYear(), last.getMonth() + 1, 1);
    const x = (d) => Math.min(100, Math.max(0, (d - start) / (stop - start) * 100));
    const months = [];
    for (let d = new Date(start.getFullYear(), start.getMonth() + 1, 1); d < stop; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(d);
    at("axis").innerHTML = months.map((d) => `<span style="left:${x(d)}%">${d.getMonth() + 1} 月</span>`).join("");
    const grid = months.map((d) => `<i class="mo" style="left:${x(d)}%"></i>`).join("");

    at("table").innerHTML = groups.filter((g) => !only || g.name === only).map((g) => `<section><h3><span>${esc(g.name)}</span><small>${g.ids.size} 场</small></h3>${g.rows.map(({ c, label, due }) => {
      const from = parse(c.event_start), to = parse(c.event_end) || from, hot = due && due.days <= 14;
      const dueAt = due && due.k !== "开赛" ? parse(due.d) : null;
      const run = from && to >= start ? `<b class="run" style="left:${x(from)}%;width:${Math.max(.8, x(to) - x(from))}%"></b><em style="left:${Math.max(x(to), dueAt ? x(dueAt) + .6 : 0)}%">${dayMonth(from)}</em>` : "";
      const dot = dueAt ? `<b class="due${hot ? " hot" : ""}" style="left:${x(dueAt)}%"></b>` : "";
      const line = dueAt && from && from > dueAt ? `<u style="left:${x(dueAt)}%;width:${x(from) - x(dueAt)}%"></u>` : "";
      return `<button type="button" class="tr" data-id="${esc(c.id)}"><span class="city">${esc(label)}</span><span class="nm">${esc(c.short)}</span><span class="tl">${grid}${line}${dot}${run}${dot || run ? "" : "<small>日期未定</small>"}</span><span class="tv">${travelText(c)}</span></button>`;
    }).join("")}</section>`).join("");
  }

  root.addEventListener("click", (e) => {
    const country = e.target.closest("[data-country]"), row = e.target.closest(".tr");
    if (country) { only = only === country.dataset.country ? "" : country.dataset.country; sync(); root.querySelector(`[data-country="${CSS.escape(country.dataset.country)}"]`)?.focus(); }
    else if (row) api.openSheet(row.dataset.id);
    else if (e.target.closest('[data-r="reset"]')) api.resetDate();
  });
  sync();
  return { show: sync, hide() {}, sync };
}
