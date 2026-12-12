// Palette chooser: a local-only tool for previewing the color presets in palette.css.
//
// It runs only when the site is served from this computer (localhost, 127.0.0.1,
// *.local); on any deployed site this file does nothing, so visitors always see :root.
// The presets are read straight from palette.css: every [data-palette="<id>"] rule with a
// --palette-name becomes an option, so adding a preset there adds it here.
//
// The choice is saved in localStorage (tbl.palette) and applied to <html data-palette>
// before the page paints. Shortcut: Alt+P opens and closes the panel. A link can pick one
// too: ?palette=midnight.
(() => {
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.local)$/i.test(location.hostname);
  if (!LOCAL) return;

  const KEY = "tbl.palette";
  const root = document.documentElement;
  const saved = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const apply = (id) => {
    if (id) root.dataset.palette = id; else delete root.dataset.palette;
    try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch { /* private mode */ }
  };
  // ?palette=<id> in the URL picks a preset too (?palette= with no id resets).
  const fromUrl = new URLSearchParams(location.search).get("palette");
  apply(fromUrl ?? saved()); // runs in <head>, so there's no flash of the default palette

  // Presets and token names, read from palette.css.
  function readPalette() {
    const presets = [], tokens = [], declared = {};
    for (const sheet of document.styleSheets) {
      if (!/palette\.css/.test(sheet.href || "")) continue;
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (!r.style) continue;
        if (r.selectorText === ":root") {
          for (const p of r.style) {
            if (!p.startsWith("--") || p === "--palette-name") continue;
            tokens.push(p);
            declared[p] = r.style.getPropertyValue(p).trim();
          }
        }
        const m = r.selectorText?.match(/^\[data-palette="([\w-]+)"\]$/);
        if (m) presets.push({ id: m[1], name: r.style.getPropertyValue("--palette-name").trim().replace(/^["']|["']$/g, "") || m[1] });
      }
    }
    return { presets, tokens, declared };
  }

  const css = `
    .pc-toggle { position: fixed; right: 14px; bottom: 14px; z-index: 9999; display: flex; align-items: center; gap: 6px;
      height: 34px; padding: 0 12px; border-radius: 17px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); font: 600 12px/1 Inter, system-ui, sans-serif;
      box-shadow: 0 4px 14px rgb(var(--shadow-rgb) / .18); cursor: pointer; }
    .pc-toggle:hover { border-color: var(--accent); }
    .pc-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--accent); }
    .pc-panel { position: fixed; right: 14px; bottom: 56px; z-index: 9999; width: 300px; max-height: calc(100vh - 80px); overflow: auto;
      padding: 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text);
      box-shadow: 0 12px 40px rgb(var(--shadow-rgb) / .25); font: 13px/1.4 Inter, system-ui, sans-serif; }
    .pc-panel[hidden] { display: none; }
    .pc-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
    .pc-head b { font-size: 14px; }
    .pc-head span, .pc-note { color: var(--text-muted); font-size: 11px; }
    .pc-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .pc-opt { width: 100%; display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 10px; padding: 8px;
      border-radius: 8px; border: 1px solid var(--border); background: var(--bg-alt); color: var(--text); text-align: left; cursor: pointer; font: inherit; }
    .pc-opt:hover { border-color: var(--input-border-hover); }
    .pc-opt[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .pc-name { font-weight: 600; }
    .pc-check { color: var(--accent); font-weight: 700; visibility: hidden; }
    .pc-opt[aria-pressed="true"] .pc-check { visibility: visible; }
    .pc-swatches { grid-column: 1 / -1; display: flex; height: 22px; border-radius: 5px; overflow: hidden; border: 1px solid rgb(var(--shadow-rgb) / .15); }
    .pc-swatches i { flex: 1; }
    .pc-swatches i:nth-child(1) { background: var(--bg); }
    .pc-swatches i:nth-child(2) { background: var(--bg-elevated); }
    .pc-swatches i:nth-child(3) { background: var(--border); }
    .pc-swatches i:nth-child(4) { background: var(--thumb-bg); }
    .pc-swatches i:nth-child(5) { background: var(--text-muted); }
    .pc-swatches i:nth-child(6) { background: var(--text); }
    .pc-swatches i:nth-child(7) { background: var(--accent); flex: 2; }
    .pc-actions { display: flex; gap: 6px; margin-top: 10px; }
    .pc-actions button { flex: 1; height: 30px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-hover);
      color: var(--text); font: 600 12px/1 inherit; cursor: pointer; }
    .pc-actions button:hover { background: var(--bg-active); }
    .pc-note { margin: 8px 0 0; }
    @media print { .pc-toggle, .pc-panel { display: none; } }
    /* Phones: stay clear of the app's bottom tab bar (styles.css). */
    @media (max-width: 600px) {
      body:has(.topnav__links) .pc-toggle { bottom: calc(var(--tabbar-h, 56px) + env(safe-area-inset-bottom) + 12px); }
      body:has(.topnav__links) .pc-panel { bottom: calc(var(--tabbar-h, 56px) + env(safe-area-inset-bottom) + 54px); }
    }
  `;

  // The :root block for the active palette, ready to paste into palette.css.
  // Tokens defined from other tokens in :root (e.g. --bad: var(--live)) keep that definition.
  function rootBlock(tokens, declared) {
    const cs = getComputedStyle(root);
    const name = cs.getPropertyValue("--palette-name").trim();
    const lines = tokens.map((t) => `  ${t}: ${declared[t]?.includes("var(") ? declared[t] : cs.getPropertyValue(t).trim()};`);
    return `:root {\n  --palette-name: ${name};\n${lines.join("\n")}\n}\n`;
  }

  function mount() {
    const { presets, tokens, declared } = readPalette();
    if (!presets.length) return; // palette.css isn't on this page

    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "pc-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.title = "Palette chooser (Alt+P). Only shown on localhost.";
    toggle.innerHTML = `<span class="pc-dot"></span>Palette`;

    const panel = document.createElement("div");
    panel.className = "pc-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Palette chooser");

    const current = () => saved() || "";
    function render() {
      const active = current();
      panel.innerHTML = `
        <div class="pc-head"><b>Color palette</b><span>local preview only</span></div>
        <ul class="pc-list">
          <li><button type="button" class="pc-opt" data-id="" aria-pressed="${!active}">
            <span class="pc-name">Site default (:root)</span><span class="pc-check">✓</span>
            <span class="pc-swatches" data-palette-none><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
          </button></li>
          ${presets.map((p) => `<li><button type="button" class="pc-opt" data-id="${p.id}" aria-pressed="${active === p.id}">
            <span class="pc-name">${p.name}</span><span class="pc-check">✓</span>
            <span class="pc-swatches" data-palette="${p.id}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
          </button></li>`).join("")}
        </ul>
        <div class="pc-actions">
          <button type="button" data-act="copy">Copy as :root</button>
          <button type="button" data-act="reset">Reset</button>
        </div>
        <p class="pc-note">Saved in this browser only. To make a palette the site's real one, paste the copied block over :root in stream-platform/palette.css.</p>`;
      // The "Site default" swatch must show :root even while a preset is active on <html>.
      const def = panel.querySelector("[data-palette-none]");
      if (def && active) {
        const rootRule = [...document.styleSheets].filter((s) => /palette\.css/.test(s.href || ""))
          .flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } })
          .find((r) => r.selectorText === ":root");
        if (rootRule) for (const p of rootRule.style) def.style.setProperty(p, rootRule.style.getPropertyValue(p));
      }
    }

    panel.addEventListener("click", async (e) => {
      const opt = e.target.closest(".pc-opt");
      if (opt) { apply(opt.dataset.id); render(); return; }
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "reset") { apply(""); render(); }
      if (act === "copy") {
        const btn = e.target.closest("button");
        try { await navigator.clipboard.writeText(rootBlock(tokens, declared)); btn.textContent = "Copied ✓"; }
        catch { btn.textContent = "Copy failed"; console.log(rootBlock(tokens, declared)); }
        setTimeout(() => { btn.textContent = "Copy as :root"; }, 1500);
      }
    });

    const setOpen = (open) => {
      panel.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) render();
    };
    toggle.addEventListener("click", () => setOpen(panel.hidden));
    document.addEventListener("keydown", (e) => {
      if (e.altKey && (e.key === "p" || e.key === "π" || e.code === "KeyP")) { e.preventDefault(); setOpen(panel.hidden); }
      else if (e.key === "Escape" && !panel.hidden) setOpen(false);
    });
    document.addEventListener("click", (e) => {
      if (!panel.hidden && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
    });

    document.body.append(toggle, panel);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
