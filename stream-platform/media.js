// Shared photo/video intake for uploads (Today proof photos, Communities posts).
// Declares isImageFile / isVideoFile / downscale / checkVideo / Watermark, so pages must not
// declare those themselves.
//
// HEIC/HEIF (iPhone photos): Safari decodes them natively. Other browsers can't,
// so on a failed decode we lazy-load heic2any (~1.3 MB, fetched only when needed)
// to convert to JPEG, then downscale as usual.

const HEIC_RE = /\.(heic|heif)$/i;
const HEIC2ANY_SRC = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";

// Some browsers (Chrome on Windows, Firefox) report HEIC files with an empty type.
const isHeic = (f) => /^image\/hei[cf]/i.test(f.type) || HEIC_RE.test(f.name);
const isImageFile = (f) => f.type.startsWith("image/") || isHeic(f);
const isVideoFile = (f) => f.type.startsWith("video/") || /\.(mov|mp4|m4v|webm)$/i.test(f.name);

let heic2anyLoad = null;
function loadHeic2any() {
  heic2anyLoad ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = HEIC2ANY_SRC;
    s.onload = () => resolve(window.heic2any);
    s.onerror = () => { heic2anyLoad = null; reject(new Error("Couldn't load the HEIC converter. Check your connection and try again.")); };
    document.head.append(s);
  });
  return heic2anyLoad;
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => (URL.revokeObjectURL(url), resolve(im));
    im.onerror = () => (URL.revokeObjectURL(url), reject(new Error("That file isn't an image we can read.")));
    im.src = url;
  });
}

// Images are downscaled to JPEG data URLs (they're stored in localStorage or uploaded).
async function downscale(file, max = 1280) {
  let im;
  try {
    im = await loadImage(file);
  } catch (err) {
    if (!isHeic(file)) throw err;
    const heic2any = await loadHeic2any();
    let jpeg = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
    if (Array.isArray(jpeg)) jpeg = jpeg[0]; // multi-image HEIC (bursts, Live Photo stills)
    im = await loadImage(jpeg);
  }
  const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.round(im.naturalWidth * k);
  cv.height = Math.round(im.naturalHeight * k);
  cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.82);
}

// Resolves if this browser can play the video. iPhone videos are often HEVC (H.265)
// .mov files, which Firefox and some Chrome/Windows setups can't decode. Converting
// in the browser would need ffmpeg.wasm (~30 MB), so we explain instead.
function checkVideo(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "auto"; // loadeddata needs a decoded frame, which proves the codec works
    v.muted = true;
    const done = (ok) => { v.removeAttribute("src"); v.load(); ok ? resolve() : reject(new Error(
      "This browser can't play that video (likely HEVC from an iPhone). Try Safari, or on iPhone set Settings → Camera → Formats → Most Compatible.")); };
    v.onloadeddata = () => done(v.videoWidth > 0);
    v.onerror = () => done(false);
    setTimeout(() => done(v.readyState >= 1 && v.videoWidth > 0), 8000);
    v.src = url;
  });
}

/* ---------- Watermarks ---------- */
// Communities with `watermark: true` (skills.js) and habits with `proof.watermark` (habits.js)
// let members stamp their photos before upload. The mark is drawn into the JPEG, so only the
// stamped copy ever reaches the server. Pages keep each photo's clean copy (from downscale) and
// call stamp() on it again whenever the settings change, so previews match what gets posted.
// Settings { on, text, style: corner|tiled } are remembered per browser (localStorage tbl.watermark).
const Watermark = (() => {
  const KEY = "tbl.watermark";
  const MAX = 60;
  const attr = (v) => String(v).replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]);
  const defaultText = () => {
    const name = window.currentUser?.name?.trim();
    return name ? `© ${name}` : "©";
  };

  // What's saved. `text` is "" until the member types their own, meaning "© <their name>".
  function saved() {
    let v = {};
    try { v = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    return {
      on: v.on === true,
      text: typeof v.text === "string" ? v.text.trim().slice(0, MAX) : "",
      style: v.style === "tiled" ? "tiled" : "corner",
    };
  }

  // The settings to draw with (the default text needs the session, set by auth-guard.js).
  function get() {
    const v = saved();
    return { ...v, text: v.text || defaultText() };
  }

  const set = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...saved(), ...patch }));

  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const fontFor = (weight, size) => `${weight} ${size}px Inter, -apple-system, "Segoe UI", sans-serif`;

  function loadDataUrl(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Couldn't add the watermark to that photo."));
      im.src = src;
    });
  }

  // Draws the watermark on a JPEG data URL and returns a new one, the same size.
  async function draw(src, { text, style }) {
    const im = await loadDataUrl(src);
    const w = im.naturalWidth, h = im.naturalHeight;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.drawImage(im, 0, 0);
    ctx.fillStyle = token("--on-media");
    ctx.shadowColor = token("--media-shadow");
    const short = Math.min(w, h);

    if (style === "tiled") {
      // Rows of faint, slanted text across the whole photo: much harder to crop or paint out.
      const size = Math.max(14, Math.round(short * 0.045));
      ctx.font = fontFor(600, size);
      ctx.globalAlpha = 0.35;
      ctx.shadowBlur = size * 0.15;
      const step = ctx.measureText(text).width + size * 3;
      const rowH = size * 4;
      const r = Math.hypot(w, h) / 2 + step;
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-Math.PI / 6);
      for (let y = -r, row = 0; y < r; y += rowH, row++) {
        for (let x = -r + (row % 2) * (step / 2); x < r; x += step) ctx.fillText(text, x, y);
      }
    } else {
      // One signature in the bottom-right corner, shrunk to fit narrow photos.
      let size = Math.max(14, Math.round(short * 0.04));
      const pad = () => Math.round(size * 0.8);
      ctx.font = fontFor(700, size);
      while (size > 10 && ctx.measureText(text).width > w - 2 * pad()) ctx.font = fontFor(700, --size);
      ctx.globalAlpha = 0.85;
      ctx.shadowBlur = size * 0.3;
      ctx.textAlign = "right";
      ctx.fillText(text, w - pad(), h - pad());
    }
    return cv.toDataURL("image/jpeg", 0.85);
  }

  // The photo to upload: stamped if watermarks are on, else the clean copy unchanged.
  const stamp = (src) => {
    const v = get();
    return v.on ? draw(src, v) : Promise.resolve(src);
  };

  // The "Watermark my photos" controls.
  function html() {
    const v = saved();
    return `<fieldset class="watermark">
      <label class="watermark__toggle"><input type="checkbox" data-wm="on" ${v.on ? "checked" : ""} /> Watermark my photos</label>
      <span class="watermark__opts" ${v.on ? "" : "hidden"}>
        <input class="field" data-wm="text" maxlength="${MAX}" value="${attr(v.text)}" placeholder="© Your name" aria-label="Watermark text" />
        <select class="field" data-wm="style" aria-label="Watermark style">
          <option value="corner" ${v.style === "corner" ? "selected" : ""}>In the corner</option>
          <option value="tiled" ${v.style === "tiled" ? "selected" : ""}>Across the photo</option>
        </select>
      </span>
    </fieldset>`;
  }

  // Saves changes made in any controls inside `container`, then calls onChange(fieldset) so the
  // page can re-stamp its photos. Typing is debounced; only the photos should re-render, not the
  // controls, or the text box would lose focus.
  function bind(container, onChange) {
    let timer;
    const handle = (e) => {
      const el = e.target.closest?.("[data-wm]");
      if (!el) return;
      const box = el.closest(".watermark");
      if (el.dataset.wm === "on") {
        set({ on: el.checked });
        box.querySelector(".watermark__opts").hidden = !el.checked;
      } else if (el.dataset.wm === "style") set({ style: el.value });
      else set({ text: el.value });
      // Keep every copy of the controls on the page in step (Today can show several forms).
      const v = saved();
      container.querySelectorAll(".watermark").forEach((other) => {
        if (other === box) return;
        other.querySelector('[data-wm="on"]').checked = v.on;
        other.querySelector(".watermark__opts").hidden = !v.on;
        other.querySelector('[data-wm="style"]').value = v.style;
        other.querySelector('[data-wm="text"]').value = v.text;
      });
      clearTimeout(timer);
      timer = setTimeout(() => onChange(box), el.dataset.wm === "text" ? 400 : 0);
    };
    container.addEventListener("input", handle);
    container.addEventListener("change", handle);
  }

  return { get, stamp, html, bind };
})();
