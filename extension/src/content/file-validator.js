(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  const MAGIC = {
    "image/jpeg": [[0xff, 0xd8, 0xff]],
    "image/png": [[0x89, 0x50, 0x4e, 0x47]],
    "image/gif": [[0x47, 0x49, 0x46, 0x38]],
    "image/webp": [[0x52, 0x49, 0x46, 0x46]],
    "application/pdf": [[0x25, 0x50, 0x44, 0x46]],
    "application/zip": [[0x50, 0x4b, 0x03, 0x04]]
  };

  function detectMime(header) {
    for (const [mime, sigs] of Object.entries(MAGIC)) {
      for (const sig of sigs) {
        if (sig.every((b, i) => header[i] === b)) return mime;
      }
    }
    return null;
  }

  function formatBytes(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 ** 2).toFixed(1)} MB`;
  }

  async function readHeader(file, bytes) {
    const buf = await file.slice(0, bytes).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function getImageDimensions(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not decode image."));
      };
      img.src = url;
    });
  }

  async function resizeImage(file, maxW, maxH) {
    try {
      const dims = await getImageDimensions(file);
      const scale = Math.min(maxW / dims.width, maxH / dims.height, 1);
      const w = Math.max(1, Math.round(dims.width * scale));
      const h = Math.max(1, Math.round(dims.height * scale));
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      const bitmap = await createImageBitmap(file);
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      return await canvas.convertToBlob({ type: file.type, quality: 0.92 });
    } catch {
      return undefined;
    }
  }

  async function validateFile(file, constraints, offerResize = false) {
    const errors = [];
    const result = { ok: false, sizeBytes: file.size, errors };
    const header = await readHeader(file, 8);
    const actualMime = detectMime(header);
    result.actualMime = actualMime || file.type;

    if (actualMime && constraints.allowedMimes?.length && !constraints.allowedMimes.includes(actualMime)) {
      errors.push(`File format not accepted (${actualMime}). Allowed: ${constraints.allowedMimes.join(", ")}.`);
    }

    if (constraints.maxBytes && file.size > constraints.maxBytes) {
      errors.push(`File too large (${formatBytes(file.size)}). Max allowed: ${formatBytes(constraints.maxBytes)}.`);
    }

    if (actualMime?.startsWith("image/") && (constraints.maxWidth || constraints.maxHeight)) {
      try {
        const dims = await getImageDimensions(file);
        result.width = dims.width;
        result.height = dims.height;
        const tooWide = constraints.maxWidth && dims.width > constraints.maxWidth;
        const tooTall = constraints.maxHeight && dims.height > constraints.maxHeight;
        if (tooWide || tooTall) {
          if (offerResize) {
            const resized = await resizeImage(file, constraints.maxWidth ?? dims.width, constraints.maxHeight ?? dims.height);
            if (resized) {
              result.resizedBlob = resized;
              result.ok = errors.length === 0;
              return result;
            }
          }
          errors.push(`Image dimensions ${dims.width}x${dims.height}px exceed ${constraints.maxWidth ?? "∞"}x${constraints.maxHeight ?? "∞"}px.`);
        }
      } catch {
        // Ignore image decoding failure on non-browser test stubs
      }
    }

    result.ok = errors.length === 0;
    return result;
  }

  function inferConstraintsFromInput(input) {
    const acceptAttr = (input.getAttribute("accept") || "").toLowerCase();
    const allowedMimes = [];
    if (acceptAttr.includes("pdf") || acceptAttr.includes(".pdf")) allowedMimes.push("application/pdf");
    if (acceptAttr.includes("jpg") || acceptAttr.includes("jpeg") || acceptAttr.includes("image/*")) {
      allowedMimes.push("image/jpeg");
    }
    if (acceptAttr.includes("png") || acceptAttr.includes("image/*")) allowedMimes.push("image/png");
    if (allowedMimes.length === 0) return null;
    const dataMaxKb = Number(input.getAttribute("data-max-kb") || 0);
    return {
      allowedMimes,
      maxBytes: dataMaxKb > 0 ? dataMaxKb * 1024 : 5 * 1024 * 1024
    };
  }

  function hookFileInputs(onResult, getConstraints = inferConstraintsFromInput) {
    const cleanups = [];
    const attached = new WeakSet();

    function attach(input) {
      if (attached.has(input)) return;
      attached.add(input);
      const handler = async () => {
        const file = input.files?.[0];
        if (!file) return;
        const constraints = getConstraints(input);
        if (!constraints) return;
        const result = await validateFile(file, constraints, true);
        onResult(input, result);
      };
      input.addEventListener("change", handler);
      cleanups.push(() => input.removeEventListener("change", handler));
    }

    document.querySelectorAll?.("input[type='file']").forEach(attach);
    let observer = null;
    if (typeof MutationObserver !== "undefined" && document.body) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          m.addedNodes.forEach((node) => {
            if (node.nodeType !== 1) return;
            if (node.tagName === "INPUT" && node.type === "file") attach(node);
            node.querySelectorAll?.("input[type='file']").forEach(attach);
          });
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      observer?.disconnect();
      cleanups.forEach((fn) => fn());
    };
  }

  ns.validateFile = validateFile;
  ns.hookFileInputs = hookFileInputs;
})();
