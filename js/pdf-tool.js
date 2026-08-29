// ============ Convert to PDF tool ============
// Real client-side PDF construction: images are re-encoded through a canvas
// then hand-embedded into a minimal valid PDF (JPEG via DCTDecode), one
// page per image. No external library, no backend.

async function fileUrlToJpegBytes(url, maxDim, qualityPct) {
  const img = await loadImage(url);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(img, 0, 0, cw, ch);
  const dataUrl = canvas.toDataURL("image/jpeg", Math.min(1, Math.max(0.05, qualityPct / 100)));
  return { bytes: dataUrlToBytes(dataUrl), pxW: cw, pxH: ch };
}

function buildPdfFromPages(pages) {
  const chunks = [];
  let offset = 0;
  const objOffsets = {};
  const enc = new TextEncoder();
  const push = (data) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };

  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const count = pages.length;
  const imgNums = [], contentNums = [], pageNums = [];
  for (let i = 0; i < count; i++) {
    imgNums.push(3 + i * 3);
    contentNums.push(4 + i * 3);
    pageNums.push(5 + i * 3);
  }

  objOffsets[1] = offset;
  push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  objOffsets[2] = offset;
  const kids = pageNums.map((n) => `${n} 0 R`).join(" ");
  push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${count} >>\nendobj\n`);

  for (let i = 0; i < count; i++) {
    const p = pages[i];
    const imgNum = imgNums[i], contentNum = contentNums[i], pageNum = pageNums[i];

    objOffsets[imgNum] = offset;
    push(
      `${imgNum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
    );
    push(p.bytes);
    push(`\nendstream\nendobj\n`);

    const cs = `q\n${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${p.x.toFixed(2)} ${p.y.toFixed(2)} cm\n/Im0 Do\nQ`;
    objOffsets[contentNum] = offset;
    push(`${contentNum} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`);

    objOffsets[pageNum] = offset;
    push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.pageW.toFixed(2)} ${p.pageH.toFixed(
        2
      )}] /Resources << /XObject << /Im0 ${imgNum} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
  }

  const xrefOffset = offset;
  const totalObjs = 2 + count * 3;
  let xref = `xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= totalObjs; n++) {
    xref += `${String(objOffsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// ---- UI wiring ----
const PdfTool = (() => {
  let files = []; // {id, name, size, type, url}
  let pageSize = "a4";
  let quality = 85;
  let marginEnabled = true;

  const el = (id) => document.getElementById(id);

  function init() {
    const uploadZone = el("pdf-upload-zone");
    const fileInput = el("pdf-file-input");

    el("pdf-browse-btn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => appendFiles(e.target.files));

    uploadZone.addEventListener("dragover", (e) => { e.preventDefault(); uploadZone.classList.add("drag-active"); });
    uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-active"));
    uploadZone.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadZone.classList.remove("drag-active");
      appendFiles(e.dataTransfer.files);
    });

    document.querySelectorAll("#pdf-pagesize-group .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#pdf-pagesize-group .segmented-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        pageSize = btn.dataset.value;
        el("pdf-margin-row").classList.toggle("disabled", pageSize === "fit");
        el("pdf-margin").disabled = pageSize === "fit";
      });
    });

    el("pdf-quality").addEventListener("input", (e) => {
      quality = Number(e.target.value);
      el("pdf-quality-value").textContent = `${quality}%`;
    });

    el("pdf-margin").addEventListener("change", (e) => { marginEnabled = e.target.checked; });

    el("pdf-convert-btn").addEventListener("click", convert);
    el("pdf-reset-btn").addEventListener("click", reset);
  }

  async function appendFiles(fileList) {
    const accepted = ["image/jpeg", "image/png", "image/webp"];
    const incoming = Array.from(fileList || []);
    let rejected = null;
    const validFiles = [];
    for (const f of incoming) {
      if (!accepted.includes(f.type)) { rejected = "type"; continue; }
      if (f.size > 15 * 1024 * 1024) { rejected = "size"; continue; }
      validFiles.push(f);
    }
    showError(rejected === "type" ? "This file format isn't supported." : rejected === "size" ? "Your file exceeds the maximum allowed size." : "");
    if (validFiles.length === 0) return;

    try {
      const withUrls = await Promise.all(
        validFiles.map(async (f) => ({
          id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`,
          name: f.name, size: f.size, type: f.type,
          url: await readFileAsDataUrl(f),
        }))
      );
      files = [...files, ...withUrls].slice(0, 20);
      renderFileList();
    } catch {
      showError("Couldn't read one of the selected files.");
    }
  }

  function removeFile(id) {
    files = files.filter((f) => f.id !== id);
    renderFileList();
  }

  function renderFileList() {
    const container = el("pdf-file-list");
    container.innerHTML = "";
    files.forEach((f, idx) => {
      const row = document.createElement("div");
      row.className = "file-row";
      row.innerHTML = `
        <span class="file-index">${idx + 1}</span>
        <img class="file-thumb-sm" src="${f.url}" alt="${escapeHtml(f.name)}" />
        <div class="file-row-meta">
          <p class="file-name">${escapeHtml(f.name)}</p>
          <p class="file-sub">${formatBytes(f.size)} · ${f.type.split("/")[1].toUpperCase()}</p>
        </div>
        <button class="remove-btn" aria-label="Remove ${escapeHtml(f.name)}"><i data-lucide="trash-2"></i></button>
      `;
      row.querySelector(".remove-btn").addEventListener("click", () => removeFile(f.id));
      container.appendChild(row);
    });
    if (window.lucide) lucide.createIcons();
    el("pdf-convert-btn").disabled = files.length === 0;
    el("pdf-convert-btn").textContent = files.length > 0 ? `Convert ${files.length} file${files.length > 1 ? "s" : ""} to PDF` : "Convert to PDF";
  }

  function showError(msg) {
    const e = el("pdf-error");
    e.textContent = msg;
    e.hidden = !msg;
  }

  function reset() {
    files = [];
    renderFileList();
    el("pdf-result-actions").hidden = true;
    el("pdf-convert-btn").hidden = false;
    showError("");
    el("pdf-run-error").hidden = true;
  }

  async function convert() {
    if (files.length === 0) return;
    el("pdf-convert-btn").disabled = true;
    el("pdf-convert-btn").innerHTML = `<i data-lucide="refresh-cw" class="spin-icon"></i> Building PDF…`;
    if (window.lucide) lucide.createIcons();
    el("pdf-run-error").hidden = true;

    try {
      const pages = [];
      for (const f of files) {
        let decoded;
        try {
          decoded = await fileUrlToJpegBytes(f.url, 2200, quality);
        } catch (innerErr) {
          throw new Error(`Couldn't read "${f.name}": ${innerErr && innerErr.message ? innerErr.message : innerErr}`);
        }
        const { bytes, pxW, pxH } = decoded;
        let pageW, pageH, drawW, drawH, x, y;
        if (pageSize === "fit") {
          pageW = 595.28;
          pageH = pageW * (pxH / pxW);
          drawW = pageW; drawH = pageH; x = 0; y = 0;
        } else {
          [pageW, pageH] = pageSize === "letter" ? [612, 792] : [595.28, 841.89];
          const margin = marginEnabled ? 36 : 0;
          const availW = pageW - 2 * margin, availH = pageH - 2 * margin;
          const s = Math.min(availW / pxW, availH / pxH);
          drawW = pxW * s; drawH = pxH * s;
          x = (pageW - drawW) / 2; y = (pageH - drawH) / 2;
        }
        pages.push({ bytes, pxW, pxH, pageW, pageH, drawW, drawH, x, y });
      }

      const pdfBytes = buildPdfFromPages(pages);
      const dataUrl = `data:application/pdf;base64,${uint8ToBase64(pdfBytes)}`;

      el("pdf-result-summary").textContent = `${pages.length} page${pages.length > 1 ? "s" : ""} · ${formatBytes(pdfBytes.length)}`;
      el("pdf-download-btn").href = dataUrl;
      el("pdf-convert-btn").hidden = true;
      el("pdf-result-actions").hidden = false;
    } catch (err) {
      showRunError(err && err.message ? err.message : "Something went wrong while processing your file. Please try again.");
    } finally {
      el("pdf-convert-btn").disabled = false;
      renderFileList();
    }
  }

  function showRunError(msg) {
    const e = el("pdf-run-error");
    e.textContent = msg;
    e.hidden = false;
  }

  function escapeHtml(s) {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  }

  return { init, reset };
})();
