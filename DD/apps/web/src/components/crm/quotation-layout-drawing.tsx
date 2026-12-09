import React from "react";
import type { ReactNode } from "react";
import { projectUnitStatusColor, projectUnitStatusLabel } from "@/lib/project-land-layout";
import { replaceSolidBlueBackground } from "@/lib/quotation-layout-background";

export function QuotationLayoutPdf({
  bytes,
  pageNumber,
  filename,
  onError,
}: {
  bytes: ArrayBuffer | null;
  pageNumber: number;
  filename: string;
  onError: (message: string) => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!bytes || !canvasRef.current) return;
    let cancelled = false;
    let destroyLoadingTask: (() => Promise<void>) | undefined;
    let pdfWorker: import("pdfjs-dist/legacy/build/pdf.mjs").PDFWorker | undefined;
    let worker: Worker | undefined;
    setLoading(true);
    const renderPage = async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelled) return;
        worker = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
        pdfWorker = pdfjs.PDFWorker.fromPort({ port: worker });
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(bytes.slice(0)),
          worker: pdfWorker,
          isEvalSupported: false,
          maxImageSize: 20_000_000,
        });
        destroyLoadingTask = () => loadingTask.destroy();
        const document = await loadingTask.promise;
        if (cancelled) return;
        if (pageNumber > document.numPages) throw new Error("The saved PDF page is no longer available.");
        const page = await document.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(1.8, 1200 / baseViewport.width, 1600 / baseViewport.height),
        });
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) throw new Error("This browser cannot render the selected PDF page.");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: context, viewport }).promise;
        if (cancelled) return;
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
        if (replaceSolidBlueBackground(imageData)) context.putImageData(imageData, 0, 0);
        setLoading(false);
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to render the project quotation layout PDF:", error);
          onError(error instanceof Error ? error.message : "Could not render this project's PDF layout.");
        }
      }
    };
    void renderPage();
    return () => {
      cancelled = true;
      const releaseWorker = () => {
        pdfWorker?.destroy();
        worker?.terminate();
      };
      const destroy = destroyLoadingTask;
      if (destroy) {
        void Promise.resolve()
          .then(() => destroy())
          .catch((error) => console.error("Failed to close the project layout PDF:", error))
          .finally(releaseWorker);
      } else {
        releaseWorker();
      }
    };
  }, [bytes, pageNumber, onError]);

  return (
    <>
      <canvas ref={canvasRef} className="crm-quotation-layout-image" aria-label={`Page ${pageNumber} of ${filename}`} />
      {loading && <span role="status" className="absolute inset-0 z-20 grid place-items-center bg-white text-sm text-slate-500">Loading project layout...</span>}
    </>
  );
}

export interface QuotationLayoutUnit {
  id: string;
  number: string;
  type?: string | null;
  area?: number | null;
  price?: number | null;
  status: string;
  block?: string | null;
  floor?: number | null;
}

export type QuotationLayoutShape =
  | {
      id: string;
      kind: "RECTANGLE";
      geometry: { x: number; y: number; width: number; height: number };
      unit: QuotationLayoutUnit;
    }
  | {
      id: string;
      kind: "POLYGON";
      geometry: { points: Array<{ x: number; y: number }> };
      unit: QuotationLayoutUnit;
    };

export interface QuotationLayoutStatusSummary {
  label: string;
  color: string;
  count: number;
}

function unitLabel(number: string): string {
  if (number.length <= 8) return number;
  const lastPart = number.split(/[\s_-]+/).filter(Boolean).at(-1);
  if (lastPart && lastPart.length <= 8) return lastPart;
  return `${number.slice(0, 5)}…`;
}

function shapeMetrics(shape: QuotationLayoutShape) {
  if (shape.kind === "RECTANGLE") {
    const { x, y, width, height } = shape.geometry;
    return { x: x + width / 2, y: y + height / 2, width, height };
  }
  const xs = shape.geometry.points.map((point) => point.x);
  const ys = shape.geometry.points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, width: maxX - minX, height: maxY - minY };
}

interface QuotationLayoutDrawingProps {
  drawing: ReactNode;
  shapes: QuotationLayoutShape[];
  units: QuotationLayoutUnit[];
  selectedUnitId: string;
  onSelectUnit: (unit: QuotationLayoutUnit) => void;
  statusSummary: QuotationLayoutStatusSummary[];
}

export function QuotationLayoutDrawing({
  drawing,
  shapes,
  units,
  selectedUnitId,
  onSelectUnit,
  statusSummary,
}: QuotationLayoutDrawingProps) {
  return (
    <div className="grid w-full grid-cols-1 items-center gap-3 md:grid-cols-[minmax(8rem,1fr)_minmax(0,auto)_minmax(8rem,1fr)]">
      <aside className="rounded-lg border border-slate-200 bg-white/95 p-3 text-xs text-slate-700" aria-label="Unit status colors">
        <h3 className="mb-2 font-semibold text-slate-900">Status colors</h3>
        <ul className="space-y-2">
          {statusSummary.map((status) => (
            <li key={status.label} className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 shrink-0 rounded-sm border border-slate-500" style={{ backgroundColor: status.color }} aria-hidden="true" />
              <span>{status.label}</span>
            </li>
          ))}
        </ul>
      </aside>
      <div className="relative isolate mx-auto w-fit max-w-full bg-white shadow-lg" style={{ backgroundColor: "#fff" }}>
        {drawing}
        <svg
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 z-10 block h-full w-full overflow-hidden"
          style={{ backgroundColor: "transparent" }}
          role="group"
          aria-label="Mapped units on project layout"
        >
          {shapes.map((shape) => {
            const unit = units.find((candidate) => candidate.id === shape.unit.id) || shape.unit;
            const isAvailable = unit.status.toUpperCase() === "AVAILABLE";
            const isSelected = unit.id === selectedUnitId;
            const statusColor = projectUnitStatusColor(unit.status);
            const statusLabel = projectUnitStatusLabel(unit.status);
            const geometry = shape.kind === "RECTANGLE"
              ? { x: shape.geometry.x, y: shape.geometry.y, width: shape.geometry.width, height: shape.geometry.height }
              : null;
            const points = shape.kind === "POLYGON"
              ? shape.geometry.points.map(({ x, y }) => `${x},${y}`).join(" ")
              : "";
            const metrics = shapeMetrics(shape);
            const compactLabel = unitLabel(unit.number);
            const labelFontSize = Math.max(0.009, Math.min(0.018, metrics.width / Math.max(4, compactLabel.length * 1.15), metrics.height * 0.24));
            const activateShape = () => {
              if (isAvailable) onSelectUnit(unit);
            };
            return (
              <g
                key={shape.id}
                role="button"
                tabIndex={isAvailable ? 0 : -1}
                aria-label={`Unit ${unit.number}, ${statusLabel}`}
                aria-pressed={isSelected}
                aria-disabled={!isAvailable}
                className={isAvailable ? "cursor-pointer" : "cursor-not-allowed"}
                style={{ pointerEvents: "auto" }}
                onMouseDown={(event) => {
                  // Focusing this shape scrolls the quotation dialog onto the empty part of the plan.
                  event.preventDefault();
                }}
                onClick={activateShape}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    activateShape();
                  }
                }}
              >
                <title>{`${unit.number} · ${statusLabel}${unit.type ? ` · ${unit.type}` : ""}`}</title>
                {geometry ? (
                  <>
                    <rect
                      x={geometry.x}
                      y={geometry.y}
                      width={geometry.width}
                      height={geometry.height}
                      fill={statusColor}
                      fillOpacity="1"
                      stroke="#334155"
                      strokeWidth="1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                    {isSelected && (
                      <rect
                        x={geometry.x}
                        y={geometry.y}
                        width={geometry.width}
                        height={geometry.height}
                        fill="none"
                        stroke="#1d4ed8"
                        strokeWidth="4"
                        vectorEffect="non-scaling-stroke"
                        pointerEvents="none"
                      />
                    )}
                  </>
                ) : (
                  <>
                    <polygon
                      points={points}
                      fill={statusColor}
                      fillOpacity="1"
                      stroke="#334155"
                      strokeWidth="1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                    {isSelected && (
                      <polygon
                        points={points}
                        fill="none"
                        stroke="#1d4ed8"
                        strokeWidth="4"
                        vectorEffect="non-scaling-stroke"
                        pointerEvents="none"
                      />
                    )}
                  </>
                )}
                <text
                  x={metrics.x}
                  y={metrics.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={labelFontSize}
                  fill="#0f172a"
                  stroke="white"
                  strokeWidth="0.0025"
                  paintOrder="stroke"
                  pointerEvents="none"
                >{compactLabel}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <aside className="rounded-lg border border-slate-200 bg-white/95 p-3 text-xs text-slate-700 md:justify-self-end" aria-label="Units by status">
        <h3 className="mb-2 font-semibold text-slate-900">Units by status</h3>
        <ul className="space-y-2">
          {statusSummary.map((status) => (
            <li key={status.label} className="flex items-center justify-between gap-4">
              <span>{status.label}</span>
              <span className="font-semibold tabular-nums text-slate-900">{status.count}</span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
