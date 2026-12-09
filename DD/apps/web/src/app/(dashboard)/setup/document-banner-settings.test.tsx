import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocumentBannerSettings from "./document-banner-settings";

const bannerApi = vi.hoisted(() => ({
  get: vi.fn(),
  upload: vi.fn(),
  previewQuotation: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/api", () => ({
  documentBannerApi: bannerApi,
}));

describe("DocumentBannerSettings", () => {
  beforeEach(() => {
    bannerApi.get.mockReset().mockRejectedValue({
      response: { status: 500, data: { error: "Choose a PNG or JPEG image to upload" } },
    });
    bannerApi.upload.mockReset().mockResolvedValue({ data: { success: true } });
    bannerApi.previewQuotation.mockReset().mockResolvedValue({
      data: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    });
    bannerApi.remove.mockReset().mockResolvedValue({ data: { success: true } });
    class MockURL extends URL {
      static createObjectURL() {
        return "blob:banner-preview";
      }

      static revokeObjectURL() {}
    }
    vi.stubGlobal("URL", MockURL);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps the selected filename visible and clears the previous upload error", async () => {
    render(<DocumentBannerSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a PNG or JPEG image to upload");
    expect(screen.getByText(/Recommended image size: 2480 × 700 px/)).toBeInTheDocument();

    const file = new File(["image bytes"], "banner.png", { type: "image/png" });
    const input = screen.getByLabelText("Choose document banner image") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(input.files?.[0]?.name).toBe("banner.png");
    });
    expect(screen.getByRole("button", { name: /Upload Banner/i })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: /Preview Banner/i }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Banner cropped as it will appear in the PDFs" }))
      .toHaveAttribute("src", "blob:banner-preview");
  });

  it("previews the complete sample quotation with the selected banner", async () => {
    render(<DocumentBannerSettings />);
    const previewButton = await screen.findByRole("button", { name: /Preview Full Quotation/i });
    await waitFor(() => expect(previewButton).toBeEnabled());
    const file = new File(["image bytes"], "banner.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Choose document banner image"), { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: /Preview Full Quotation/i }));

    expect(await screen.findByTitle("Sample quotation PDF")).toBeInTheDocument();
    expect(bannerApi.previewQuotation).toHaveBeenCalledWith(file);
    expect(screen.getByText(/complete PDF uses sample customer and pricing values/i)).toBeInTheDocument();
  });
});
