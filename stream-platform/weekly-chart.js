// Weekly follow-through bars, shared by portfolio.html and partners.html (styles in portfolio.css).
// One series (share of scheduled sessions kept each week): one color and no legend, a hover/focus
// tooltip per bar, direct labels only on the low point and the latest full week, and a
// screen-reader table with every value. `marker` draws a labelled line before the week that
// starts on or after marker.date (e.g. "Partnered with Maya").
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export function weeklyChart(el, weeks, { end, marker } = {}) {
  const last = weeks[weeks.length - 1];
  const partial = end && Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${last.start}T00:00:00Z`)) / 864e5) < 6;
  const full = partial && weeks.length > 1 ? weeks.slice(0, -1) : weeks;
  const low = full.reduce((a, w) => (w.rate < a.rate ? w : a), full[0]);
  const labelled = new Set([low.start, full[full.length - 1].start]);
  const markAt = marker ? weeks.findIndex((w) => w.start >= marker.date) : -1;

  el.innerHTML = `
    <div class="pf-chart__plot" role="img" aria-label="Weekly follow-through, lowest ${low.rate}% in the week of ${fmt(low.start)}${markAt > 0 ? `. ${esc(marker.label)} from the week of ${fmt(weeks[markAt].start)}` : ""}">
      <div class="pf-chart__guide" style="bottom:100%"><span>100%</span></div>
      <div class="pf-chart__guide" style="bottom:50%"><span>50%</span></div>
      ${markAt > 0 ? `<div class="pf-chart__marker" style="left:calc(${(markAt / weeks.length) * 100}% - 1px)"><span>${esc(marker.label)}</span></div>` : ""}
      ${weeks.map((w, i) => `<div class="pf-bar${partial && i === weeks.length - 1 ? " is-partial" : ""}" tabindex="0" data-i="${i}" style="--h:${w.rate}%">
          ${labelled.has(w.start) ? `<span class="pf-bar__label">${w.rate}%</span>` : ""}
          <div class="pf-bar__fill" style="height:${Math.max(w.rate, 2)}%"></div>
        </div>`).join("")}
    </div>
    <div class="pf-chart__axis" aria-hidden="true">${weeks.map((w) => `<span>${fmt(w.start)}</span>`).join("")}</div>
    <table class="sr-only">
      <caption>Sessions logged per week</caption>
      <thead><tr><th>Week of</th><th>Logged</th><th>Scheduled</th><th>Share</th></tr></thead>
      <tbody>${weeks.map((w) => `<tr><td>${fmt(w.start)}</td><td>${w.done}</td><td>${w.scheduled}</td><td>${w.rate}%</td></tr>`).join("")}</tbody>
    </table>`;

  const tip = document.createElement("div");
  tip.className = "pf-tip";
  tip.hidden = true;
  el.append(tip);
  const show = (bar) => {
    const w = weeks[Number(bar.dataset.i)];
    tip.innerHTML = `<b>Week of ${esc(fmt(w.start))}</b>${bar.classList.contains("is-partial") ? " (so far)" : ""}<br>${w.done} of ${w.scheduled} sessions · ${w.rate}%`;
    const box = bar.getBoundingClientRect(), host = el.getBoundingClientRect();
    const fill = bar.querySelector(".pf-bar__fill").getBoundingClientRect();
    tip.style.left = `${box.left - host.left + box.width / 2}px`;
    tip.style.top = `${fill.top - host.top - 8}px`;
    tip.hidden = false;
  };
  el.querySelectorAll(".pf-bar").forEach((bar) => {
    bar.addEventListener("mouseenter", () => show(bar));
    bar.addEventListener("focus", () => show(bar));
    bar.addEventListener("mouseleave", () => { tip.hidden = true; });
    bar.addEventListener("blur", () => { tip.hidden = true; });
  });
}
