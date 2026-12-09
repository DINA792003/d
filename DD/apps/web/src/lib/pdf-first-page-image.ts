const MAX_RENDERED_PIXELS = 8_000_000;

export async function pdfFirstPageToPng(file: File): Promise<File> {
  let loadingTask: import("pdfjs-dist/legacy/build/pdf.mjs").PDFDocumentLoadingTask | undefined;
  let pdfWorker: import("pdfjs-dist/legacy/build/pdf.mjs").PDFWorker | undefined;
  let worker: Worker | undefined;
  let canvas: HTMLCanvasElement | undefined;

  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    worker = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    pdfWorker = pdfjs.PDFWorker.fromPort({ port: worker });
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      worker: pdfWorker,
      isEvalSupported: false,
      maxImageSize: MAX_RENDERED_PIXELS,
    });

    const pdf = await loadingTask.promise;
    if (pdf.numPages < 1) throw new Error("The PDF does not contain a page.");

    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(
      1.8,
      2000 / baseViewport.width,
      2400 / baseViewport.height,
      Math.sqrt(MAX_RENDERED_PIXELS / (baseViewport.width * baseViewport.height)),
    );
    const viewport = page.getViewport({ scale });
    canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot render the selected PDF.");

    await page.render({ canvasContext: context, viewport }).promise;
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas?.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not convert the PDF page to an image.")), "image/png");
    });
    const name = file.name.replace(/\.pdf$/i, "").replace(/[^\w.-]/g, "_") || "banner";
    return new File([png], `${name}-page-1.png`, { type: "image/png" });
  } finally {
    canvas?.remove();
    if (loadingTask) await loadingTask.destroy();
    pdfWorker?.destroy();
    worker?.terminate();
  }
}
