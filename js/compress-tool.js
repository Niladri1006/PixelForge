// ============ Image Compressor tool ============
// Real client-side re-encode via canvas at a chosen quality/format/size.

const COMPRESSION_PRESETS = { low: 90, medium: 70, high: 40 };
const RESIZE_MAX = { original: null, "2000": 2000, "1600": 1600, "1200": 1200 };

const CompressTool = (() => {
  let file = null; // {name, size, type, url, w, h}
  let preset = "medium";
  let customQuality = 70;
  let format = "jpg";
  let resizeOpt = "original";
  let result = null; // {url, size}

  const el = (id) => document.getElementById(id);

  function currentQuality() {
    return preset === "custom" ? customQuality : COMPRESSION_PRESETS[preset];
  }

  function init() {
    const uploadZone = el("cmp-upload-zone");
    const fileInput = el("cmp-file-input");

    el("cmp-browse-btn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => handleFiles(e.target.files));

    uploadZone.addEventListener("dragover", (e) => { e.preventDefault(); uploadZone.classList.add("drag-active"); });
    uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-active"));
    uploadZone.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadZone.classList.remove("drag-active");
      handleFiles(e.dataTransfer.files);
    });

    el("cmp-remove-file").addEventListener("click", reset);
    el("cmp-reset-btn").addEventListener("click", reset);

    document.querySelectorAll("#cmp-preset-group .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#cmp-preset-group .segmented-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        preset = btn.dataset.value;
        syncQualitySlider();
      });
    });

    el("cmp-quality").addEventListener("input", (e) => {
      customQuality = Number(e.target.value);
      if (preset !== "custom") {
        document.querySelectorAll("#cmp-preset-group .segmented-btn").forEach((b) => b.classList.remove("active"));
        document.querySelector('#cmp-preset-group .segmented-btn[data-value="custom"]').classList.add("active");
        preset = "custom";
      }
      el("cmp-quality-value").textContent = `${customQuality}%`;
    });

    document.querySelectorAll("#cmp-format-group .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#cmp-format-group .segmented-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        format = btn.dataset.value;
        syncQualitySlider();
      });
    });

    el("cmp-resize").addEventListener("change", (e) => { resizeOpt = e.target.value; });

    el("cmp-compress-btn").addEventListener("click", compress);
    el("cmp-rerun-btn").addEventListener("click", compress);
  }

  function syncQualitySlider() {
    const q = currentQuality();
    el("cmp-quality").value = q;
    el("cmp-quality-value").textContent = `${q}%`;
    const disabled = preset !== "custom" || format === "png";
    el("cmp-quality").disabled = disabled;
    el("cmp-png-note").hidden = format !== "png";
  }

  async function handleFiles(fileList) {
    const f = fileList && fileList[0];
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) { showUploadError("This file format isn't supported."); return; }
    if (f.size > 25 * 1024 * 1024) { showUploadError("Your file exceeds the maximum allowed size."); return; }

    try {
      const url = await readFileAsDataUrl(f);
      const img = await loadImage(url);
      showUploadError("");
      file = { name: f.name, size: f.size, type: f.type, url, w: img.naturalWidth, h: img.naturalHeight };
      result = null;
      renderFilePanel();
      el("cmp-compress-btn").disabled = false;
    } catch (err) {
      showUploadError(err && err.message ? err.message : "Couldn't read that file.");
    }
  }

  function showUploadError(msg) {
    const e = el("cmp-error");
    e.textContent = msg;
    e.hidden = !msg;
  }

  function renderFilePanel() {
    el("cmp-upload-zone").hidden = true;
    el("cmp-file-panel").hidden = false;
    el("cmp-file-name").textContent = file.name;
    el("cmp-file-sub").textContent = `${formatBytes(file.size)} · ${file.w}×${file.h}`;
    el("cmp-original-img").src = file.url;
    el("cmp-original-size").textContent = formatBytes(file.size);
    clearResult();
  }

  function clearResult() {
    result = null;
    el("cmp-result-img").hidden = true;
    el("cmp-result-size").hidden = true;
    el("cmp-status-idle").hidden = false;
    el("cmp-stats-row").hidden = true;
    el("cmp-compress-btn").hidden = false;
    el("cmp-result-actions").hidden = true;
  }

  function reset() {
    file = null; result = null;
    el("cmp-file-panel").hidden = true;
    el("cmp-upload-zone").hidden = false;
    el("cmp-file-input").value = "";
    showUploadError("");
    el("cmp-run-error").hidden = true;
    el("cmp-compress-btn").disabled = true;
  }

  async function compress() {
    if (!file) return;
    el("cmp-status-idle").hidden = true;
    el("cmp-status-processing").hidden = false;
    el("cmp-result-img").hidden = true;
    el("cmp-run-error").hidden = true;

    try {
      const img = await loadImage(file.url);
      const maxDim = RESIZE_MAX[resizeOpt];
      const w = img.naturalWidth, h = img.naturalHeight;
      const scale = maxDim ? Math.min(1, maxDim / Math.max(w, h)) : 1;
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement("canvas");
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (format === "jpg") { ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, cw, ch); }
      ctx.drawImage(img, 0, 0, cw, ch);

      const mime = format === "png" ? "image/png" : format === "webp" ? "image/webp" : "image/jpeg";
      const q = currentQuality();
      const dataUrl = format === "png" ? canvas.toDataURL(mime) : canvas.toDataURL(mime, Math.min(1, Math.max(0.05, q / 100)));
      const compressedBytes = dataUrlToBytes(dataUrl).length;

      result = { url: dataUrl, size: compressedBytes, w: cw, h: ch };

      el("cmp-result-img").src = dataUrl;
      el("cmp-result-img").hidden = false;
      el("cmp-result-size").textContent = formatBytes(compressedBytes);
      el("cmp-result-size").hidden = false;
      el("cmp-status-processing").hidden = true;

      const reduction = Math.round((1 - compressedBytes / file.size) * 100);
      el("cmp-stat-original").textContent = formatBytes(file.size);
      el("cmp-stat-compressed").textContent = formatBytes(compressedBytes);
      const reductionEl = el("cmp-stat-reduction");
      reductionEl.textContent = reduction >= 0 ? `${reduction}%` : `+${Math.abs(reduction)}% larger`;
      reductionEl.style.color = reduction >= 0 ? "var(--emerald-400)" : "var(--amber-400)";
      el("cmp-stats-row").hidden = false;

      el("cmp-compress-btn").hidden = true;
      el("cmp-result-actions").hidden = false;
      el("cmp-download-btn").href = dataUrl;
      el("cmp-download-btn").download = `pixelforge-compressed.${format}`;
    } catch (err) {
      el("cmp-status-processing").hidden = true;
      el("cmp-status-idle").hidden = false;
      const e = el("cmp-run-error");
      e.textContent = err && err.message ? err.message : "Something went wrong while processing your file. Please try again.";
      e.hidden = false;
    }
  }

  return { init };
})();
