// ============ Remove Background tool ============
// Real, deterministic technique (no AI model available in a static site
// without a backend): multi-source flood fill from the image border, keyed
// to a sampled or user-picked background color, with edge feathering.
// Works well on solid/near-uniform backgrounds.

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function sampleAutoBackgroundColor(data, w, h) {
  const buckets = new Map();
  const step = Math.max(1, Math.floor((w + h) / 120));
  const add = (x, y) => {
    const i = (y * w + x) * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = `${r >> 3}-${g >> 3}-${b >> 3}`;
    const cur = buckets.get(key);
    if (cur) cur.n++;
    else buckets.set(key, { r, g, b, n: 1 });
  };
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y += step) { add(0, y); add(w - 1, y); }
  let best = null;
  for (const v of buckets.values()) if (!best || v.n > best.n) best = v;
  return best ? [best.r, best.g, best.b] : [255, 255, 255];
}

function floodFillAlphaMask(data, w, h, target, threshold) {
  const total = w * h;
  const visited = new Uint8Array(total);
  const mask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0, qTail = 0;

  const tryEnqueue = (idx) => {
    if (visited[idx]) return;
    const p = idx * 4;
    const d = colorDist(data[p], data[p + 1], data[p + 2], target[0], target[1], target[2]);
    visited[idx] = 1;
    if (d <= threshold) { mask[idx] = 255; queue[qTail++] = idx; }
    else { mask[idx] = 0; }
  };

  for (let x = 0; x < w; x++) { tryEnqueue(x); tryEnqueue((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { tryEnqueue(y * w); tryEnqueue(y * w + (w - 1)); }

  function tryFloodNeighbor(nx, ny) {
    const nIdx = ny * w + nx;
    if (visited[nIdx]) return;
    const p = nIdx * 4;
    const d = colorDist(data[p], data[p + 1], data[p + 2], target[0], target[1], target[2]);
    visited[nIdx] = 1;
    if (d <= threshold) { mask[nIdx] = 255; queue[qTail++] = nIdx; }
    else { mask[nIdx] = 0; }
  }

  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % w, y = (idx / w) | 0;
    if (x > 0) tryFloodNeighbor(x - 1, y);
    if (x < w - 1) tryFloodNeighbor(x + 1, y);
    if (y > 0) tryFloodNeighbor(x, y - 1);
    if (y < h - 1) tryFloodNeighbor(x, y + 1);
  }

  const feathered = new Uint8ClampedArray(total);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += mask[yy * w + xx];
          n++;
        }
      }
      feathered[y * w + x] = sum / n;
    }
  }
  return feathered;
}

// ---- UI wiring ----
const BgTool = (() => {
  let file = null; // {name, size, type, url, w, h}
  let workData = null; // {data, w, h}
  let tolerance = 42;
  let bgMode = "transparent";
  let customColor = "#6366f1";
  let outputFormat = "png";
  let pickedColor = null;
  let detectedColor = null;
  let resultUrl = null;

  const el = (id) => document.getElementById(id);

  function init() {
    const uploadZone = el("bg-upload-zone");
    const fileInput = el("bg-file-input");

    el("bg-browse-btn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => handleFiles(e.target.files));

    uploadZone.addEventListener("dragover", (e) => { e.preventDefault(); uploadZone.classList.add("drag-active"); });
    uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-active"));
    uploadZone.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadZone.classList.remove("drag-active");
      handleFiles(e.dataTransfer.files);
    });

    el("bg-remove-file").addEventListener("click", reset);
    el("bg-reset-btn").addEventListener("click", reset);

    el("bg-preview-canvas").addEventListener("click", onPreviewClick);

    el("bg-tolerance").addEventListener("input", (e) => {
      tolerance = Number(e.target.value);
      el("bg-tolerance-value").textContent = `${tolerance}%`;
      clearResult();
    });

    document.querySelectorAll("#bg-mode-group .radio-option").forEach((opt) => {
      opt.querySelector('input[type="radio"]').addEventListener("change", () => {
        document.querySelectorAll("#bg-mode-group .radio-option").forEach((o) => o.classList.remove("active"));
        opt.classList.add("active");
        bgMode = opt.dataset.value;
        clearResult();
        updateJpgNote();
      });
    });
    el("bg-custom-color").addEventListener("input", (e) => { customColor = e.target.value; clearResult(); });
    el("bg-custom-color").addEventListener("click", (e) => e.stopPropagation());

    document.querySelectorAll("#bg-format-group .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#bg-format-group .segmented-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        outputFormat = btn.dataset.value;
        clearResult();
        updateJpgNote();
      });
    });

    el("bg-run-btn").addEventListener("click", runRemoval);
    el("bg-rerun-btn").addEventListener("click", runRemoval);
  }

  function updateJpgNote() {
    el("bg-jpg-note").hidden = !(outputFormat === "jpg" && bgMode === "transparent");
  }

  async function handleFiles(fileList) {
    const f = fileList && fileList[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { showUploadError("This file format isn't supported."); return; }
    if (f.size > 15 * 1024 * 1024) { showUploadError("Your file exceeds the maximum allowed size."); return; }

    try {
      const url = await readFileAsDataUrl(f);
      const img = await loadImage(url);

      const maxDim = 1400;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      workData = { data: imageData.data, w, h };

      detectedColor = sampleAutoBackgroundColor(imageData.data, w, h);
      pickedColor = null;
      file = { name: f.name, size: f.size, type: f.type, url, w, h };

      showUploadError("");
      renderFilePanel();

      const previewCanvas = el("bg-preview-canvas");
      previewCanvas.width = w; previewCanvas.height = h;
      previewCanvas.getContext("2d").drawImage(canvas, 0, 0);

      updateColorSwatch();
      el("bg-run-btn").disabled = false;
    } catch (err) {
      showUploadError(err && err.message ? err.message : "Couldn't read that file.");
    }
  }

  function onPreviewClick(e) {
    if (!workData) return;
    const rect = e.target.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * workData.w);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * workData.h);
    const idx = (Math.max(0, Math.min(workData.h - 1, y)) * workData.w + Math.max(0, Math.min(workData.w - 1, x))) * 4;
    pickedColor = [workData.data[idx], workData.data[idx + 1], workData.data[idx + 2]];
    clearResult();
    updateColorSwatch();
  }

  function updateColorSwatch() {
    const target = pickedColor || detectedColor || [255, 255, 255];
    el("bg-color-swatch").style.background = `rgb(${target.join(",")})`;
    el("bg-color-tag").textContent = pickedColor ? "picked" : "auto-detected";
  }

  function showUploadError(msg) {
    const e = el("bg-error");
    e.textContent = msg;
    e.hidden = !msg;
  }

  function renderFilePanel() {
    el("bg-upload-zone").hidden = true;
    el("bg-file-panel").hidden = false;
    el("bg-file-name").textContent = file.name;
    el("bg-file-sub").textContent = `${formatBytes(file.size)} · ${file.w}×${file.h}`;
  }

  function clearResult() {
    resultUrl = null;
    el("bg-result-img").hidden = true;
    el("bg-status-idle").hidden = false;
    el("bg-run-btn").hidden = false;
    el("bg-result-actions").hidden = true;
  }

  function reset() {
    file = null; workData = null; pickedColor = null; detectedColor = null; resultUrl = null;
    el("bg-file-panel").hidden = true;
    el("bg-upload-zone").hidden = false;
    el("bg-file-input").value = "";
    showUploadError("");
    el("bg-run-error").hidden = true;
    clearResult();
    el("bg-run-btn").disabled = true;
  }

  async function runRemoval() {
    if (!workData) return;
    el("bg-status-idle").hidden = true;
    el("bg-status-processing").hidden = false;
    el("bg-result-img").hidden = true;
    el("bg-run-error").hidden = true;

    await new Promise((r) => setTimeout(r, 30));

    try {
      const { data, w, h } = workData;
      const rgba = new Uint8ClampedArray(data);
      const target = pickedColor || detectedColor || [255, 255, 255];
      const thresholdVal = (tolerance / 100) * 140;
      const alphaMask = floodFillAlphaMask(rgba, w, h, target, thresholdVal);

      const flattenColor =
        outputFormat === "jpg"
          ? bgMode === "custom" ? hexToRgb(customColor) : [255, 255, 255]
          : bgMode === "white" ? [255, 255, 255]
          : bgMode === "custom" ? hexToRgb(customColor)
          : null;

      const out = new Uint8ClampedArray(rgba.length);
      for (let i = 0, p = 0; i < w * h; i++, p += 4) {
        const bgAlpha = alphaMask[i];
        const fgAlpha = 255 - bgAlpha;
        if (flattenColor) {
          const [br, bg, bb] = flattenColor;
          out[p] = Math.round((rgba[p] * fgAlpha + br * bgAlpha) / 255);
          out[p + 1] = Math.round((rgba[p + 1] * fgAlpha + bg * bgAlpha) / 255);
          out[p + 2] = Math.round((rgba[p + 2] * fgAlpha + bb * bgAlpha) / 255);
          out[p + 3] = 255;
        } else {
          out[p] = rgba[p]; out[p + 1] = rgba[p + 1]; out[p + 2] = rgba[p + 2]; out[p + 3] = fgAlpha;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").putImageData(new ImageData(out, w, h), 0, 0);

      const mime = outputFormat === "jpg" ? "image/jpeg" : "image/png";
      resultUrl = outputFormat === "jpg" ? canvas.toDataURL(mime, 0.92) : canvas.toDataURL(mime);

      el("bg-result-img").src = resultUrl;
      el("bg-result-img").hidden = false;
      el("bg-status-processing").hidden = true;
      el("bg-run-btn").hidden = true;
      el("bg-result-actions").hidden = false;
      el("bg-download-btn").href = resultUrl;
      el("bg-download-btn").download = `pixelforge-cutout.${outputFormat}`;
    } catch (err) {
      el("bg-status-processing").hidden = true;
      el("bg-status-idle").hidden = false;
      const e = el("bg-run-error");
      e.textContent = err && err.message ? err.message : "Something went wrong while processing your file. Please try again.";
      e.hidden = false;
    }
  }

  return { init };
})();
