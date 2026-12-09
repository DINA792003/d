import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pdfFirstPageToPng } from "./pdf-first-page-image";

const mocks = vi.hoisted(() => {
  const destroyWorker = vi.fn();
  const terminateWorker = vi.fn();
  const getViewport = vi.fn();
  const render = vi.fn();
  const getPage = vi.fn();
  const destroyLoadingTask = vi.fn();
  const page = { getViewport, render };
  const pdf = { numPages: 2, getPage };
  const loadingTask = { promise: Promise.resolve(pdf), destroy: destroyLoadingTask };
  const getDocument = vi.fn(() => loadingTask);
  const pdfWorker = { destroy: destroyWorker };
  return {
    destroyWorker,
    terminateWorker,
    getViewport,
    render,
    getPage,
    destroyLoadingTask,
    getDocument,
    pdfWorker,
  };
});

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  PDFWorker: { fromPort: () => mocks.pdfWorker },
  getDocument: mocks.getDocument,
}));

describe("PDF banner image conversion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getViewport.mockImplementation(({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    }));
    mocks.render.mockReturnValue({ promise: Promise.resolve() });
    mocks.getPage.mockResolvedValue({ getViewport: mocks.getViewport, render: mocks.render });
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 2, getPage: mocks.getPage }),
      destroy: mocks.destroyLoadingTask,
    });
    vi.stubGlobal("Worker", class {
      terminate() {
        mocks.terminateWorker();
      }
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(new Blob(["converted"], { type: "image/png" }));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("converts only the first page of a PDF into a PNG banner", async () => {
    const pdfFile = new File(["pdf content"], "quotation design.pdf", { type: "application/pdf" });

    const result = await pdfFirstPageToPng(pdfFile);

    expect(result.name).toBe("quotation_design-page-1.png");
    expect(result.type).toBe("image/png");
    expect(result.size).toBeGreaterThan(0);
    expect(mocks.getPage).toHaveBeenCalledWith(1);
    expect(mocks.render).toHaveBeenCalledOnce();
    expect(mocks.destroyLoadingTask).toHaveBeenCalledOnce();
    expect(mocks.destroyWorker).toHaveBeenCalledOnce();
    expect(mocks.terminateWorker).toHaveBeenCalledOnce();
  });
});
