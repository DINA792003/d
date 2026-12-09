import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  QuotationLayoutDrawing,
  QuotationLayoutPdf,
  type QuotationLayoutShape,
  type QuotationLayoutUnit,
} from "@/components/crm/quotation-layout-drawing";

const pdf = vi.hoisted(() => ({ getDocument: vi.fn(), destroyWorker: vi.fn() }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  getDocument: pdf.getDocument,
  PDFWorker: { fromPort: () => ({ destroy: pdf.destroyWorker }) },
}));

const units: QuotationLayoutUnit[] = [
  { id: "unit-available", number: "DCT Valley-U001", status: "AVAILABLE" },
  { id: "unit-available-next", number: "105", status: "AVAILABLE" },
  { id: "unit-booked", number: "102", status: "BOOKED" },
  { id: "unit-sold", number: "103", status: "SOLD" },
  { id: "unit-hold", number: "104", status: "ON_HOLD" },
];

const shapes: QuotationLayoutShape[] = units.map((unit, index) => {
  if (index === 1) {
    return {
      id: `shape-${unit.id}`,
      kind: "POLYGON",
      unit,
      geometry: { points: [{ x: 0.9, y: 0.9 }, { x: 0.99, y: 0.9 }, { x: 0.99, y: 0.99 }, { x: 0.9, y: 0.99 }] },
    };
  }
  return {
    id: `shape-${unit.id}`,
    kind: "RECTANGLE",
    unit,
    geometry: { x: index === 0 ? 0.01 : index * 0.15 + 0.05, y: index === 0 ? 0.01 : 0.2, width: 0.1, height: 0.1 },
  };
});

const statusSummary = [
  { label: "Available", color: "#00EE00", count: 2 },
  { label: "Booked", color: "#FF0000", count: 1 },
  { label: "Sold", color: "#FF7F27", count: 1 },
  { label: "On Hold", color: "#FFFF00", count: 1 },
];

function InteractiveDrawing() {
  const [selectedUnitId, setSelectedUnitId] = React.useState("");
  return (
    <QuotationLayoutDrawing
      drawing={<img src="site-plan.png" alt="Original white floor plan" />}
      shapes={shapes}
      units={units}
      selectedUnitId={selectedUnitId}
      onSelectUnit={(unit) => setSelectedUnitId((current) => current === unit.id ? "" : unit.id)}
      statusSummary={statusSummary}
    />
  );
}

describe("quotation unit selection overlay", () => {
  it("keeps the white image frame and all unit status fills unchanged while selecting and deselecting", () => {
    const { container } = render(<InteractiveDrawing />);
    const frame = container.querySelector(".relative.mx-auto") as HTMLDivElement;
    const overlay = screen.getByRole("group", { name: "Mapped units on project layout" });
    const statusColors = screen.getByRole("complementary", { name: "Unit status colors" });
    const statusCounts = screen.getByRole("complementary", { name: "Units by status" });
    const available = screen.getByRole("button", { name: "Unit DCT Valley-U001, Available" });
    const nextAvailable = screen.getByRole("button", { name: "Unit 105, Available" });
    const booked = screen.getByRole("button", { name: "Unit 102, Booked" });
    const sold = screen.getByRole("button", { name: "Unit 103, Sold" });
    const onHold = screen.getByRole("button", { name: "Unit 104, On Hold" });

    expect(frame).toHaveStyle({ backgroundColor: "rgb(255, 255, 255)" });
    expect(overlay.style.backgroundColor).toBe("transparent");
    expect(overlay).toHaveAttribute("viewBox", "0 0 1 1");
    expect(overlay.querySelectorAll('[role="button"]')).toHaveLength(units.length);
    expect(within(statusColors).getByText("Available").closest("li")?.querySelector("span")).toHaveStyle({ backgroundColor: "#00EE00" });
    expect(within(statusCounts).getAllByRole("listitem")).toHaveLength(statusSummary.length);
    expect(within(statusCounts).getByText("2")).toBeInTheDocument();
    expect(within(statusCounts).getByText("Available").closest("li")).toHaveTextContent(/Available\s*2/);
    expect(available.querySelector("rect")).toHaveAttribute("fill", "#00EE00");
    expect(available.querySelector("text")).toHaveTextContent("U001");
    expect(available.querySelector("title")).toHaveTextContent("DCT Valley-U001");
    expect(nextAvailable.querySelector("polygon")).toHaveAttribute("points", "0.9,0.9 0.99,0.9 0.99,0.99 0.9,0.99");
    expect(nextAvailable.querySelector("polygon")).toHaveAttribute("fill", "#00EE00");
    expect(booked.querySelector("rect")).toHaveAttribute("fill", "#FF0000");
    expect(sold.querySelector("rect")).toHaveAttribute("fill", "#FF7F27");
    expect(onHold.querySelector("rect")).toHaveAttribute("fill", "#FFFF00");

    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    available.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    expect(overlay.querySelectorAll('[role="button"]')).toHaveLength(units.length);

    fireEvent.click(available);
    expect(available).toHaveAttribute("aria-pressed", "true");
    expect(frame).toHaveStyle({ backgroundColor: "rgb(255, 255, 255)" });
    expect(available.querySelector("rect")).toHaveAttribute("fill", "#00EE00");
    expect(available.querySelector("rect")).toHaveAttribute("fill-opacity", "1");
    const selectedOutline = available.querySelector('rect[fill="none"]');
    expect(selectedOutline).toHaveAttribute("stroke", "#1d4ed8");
    expect(booked.querySelector("rect")).toHaveAttribute("fill", "#FF0000");
    expect(sold.querySelector("rect")).toHaveAttribute("fill", "#FF7F27");
    expect(onHold.querySelector("rect")).toHaveAttribute("fill", "#FFFF00");

    fireEvent.click(available);
    expect(available).toHaveAttribute("aria-pressed", "false");
    expect(available.querySelector('rect[fill="none"]')).not.toBeInTheDocument();
    expect(frame).toHaveStyle({ backgroundColor: "rgb(255, 255, 255)" });
    expect(available.querySelector("rect")).toHaveAttribute("fill", "#00EE00");

    fireEvent.click(available);
    expect(available).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(nextAvailable);
    expect(available).toHaveAttribute("aria-pressed", "false");
    expect(nextAvailable).toHaveAttribute("aria-pressed", "true");
    expect(nextAvailable.querySelector("polygon")).toHaveAttribute("fill", "#00EE00");
    expect(nextAvailable.querySelector('polygon[fill="none"]')).toHaveAttribute("stroke", "#1d4ed8");
    expect(booked).toHaveAttribute("aria-pressed", "false");
    expect(sold).toHaveAttribute("aria-pressed", "false");
    expect(onHold).toHaveAttribute("aria-pressed", "false");
    expect(frame).toHaveStyle({ backgroundColor: "rgb(255, 255, 255)" });
  });

  describe("quotation layout PDF", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.clearAllMocks();
    });

    it("renders when the canvas mounts late and again after it remounts", async () => {
      const terminate = vi.fn();
      vi.stubGlobal("Worker", class { terminate = terminate; });
      const imageData = { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) };
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        getImageData: () => imageData,
        putImageData: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      const renderPage = vi.fn().mockReturnValue({ promise: Promise.resolve() });
      const getPage = vi.fn().mockResolvedValue({
        getViewport: () => ({ width: 100, height: 100 }),
        render: renderPage,
      });
      const destroy = vi.fn().mockResolvedValue(undefined);
      pdf.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage }), destroy });
      const bytes = new Uint8Array([1, 2, 3]).buffer;
      const onError = vi.fn();
      const drawing = () => <QuotationLayoutPdf bytes={bytes} pageNumber={2} filename="plan.pdf" onError={onError} />;
      const { rerender } = render(<>{null}</>);

      rerender(drawing());
      expect(screen.getByRole("status")).toHaveTextContent("Loading project layout");
      await waitFor(() => expect(renderPage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
      expect(getPage).toHaveBeenCalledWith(2);
      expect(pdf.getDocument.mock.calls[0][0].data.buffer).not.toBe(bytes);

      rerender(<>{null}</>);
      await waitFor(() => expect(terminate).toHaveBeenCalledTimes(1));
      rerender(drawing());
      await waitFor(() => expect(renderPage).toHaveBeenCalledTimes(2));
      expect(Array.from(new Uint8Array(bytes))).toEqual([1, 2, 3]);
      expect(onError).not.toHaveBeenCalled();
    });

    it("reports PDF rendering errors instead of showing an empty plan", async () => {
      vi.stubGlobal("Worker", class { terminate = vi.fn(); });
      vi.spyOn(console, "error").mockImplementation(() => {});
      pdf.getDocument.mockReturnValue({
        promise: Promise.resolve({ numPages: 1 }),
        destroy: vi.fn().mockResolvedValue(undefined),
      });
      const onError = vi.fn();
      render(<QuotationLayoutPdf bytes={new ArrayBuffer(1)} pageNumber={2} filename="plan.pdf" onError={onError} />);
      await waitFor(() => expect(onError).toHaveBeenCalledWith("The saved PDF page is no longer available."));
    });
  });
});
