import axios, { type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalAdapter = axios.defaults.adapter;

afterEach(() => {
  axios.defaults.adapter = originalAdapter;
  window.sessionStorage.clear();
  vi.resetModules();
});

describe("document banner API", () => {
  it("sends the banner as a multipart file upload", async () => {
    let capturedConfig: InternalAxiosRequestConfig | undefined;
    axios.defaults.adapter = (async (config) => {
      capturedConfig = config;
      const response: AxiosResponse = {
        data: { success: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
      return response;
    }) as AxiosAdapter;

    vi.resetModules();
    const { documentBannerApi } = await import("./api");
    const file = new File(["png bytes"], "banner.png", { type: "image/png" });

    await documentBannerApi.upload(file);

    expect(capturedConfig?.headers.get("Content-Type")).toContain("multipart/form-data");
    expect(capturedConfig?.data).toBeInstanceOf(FormData);
    expect((capturedConfig?.data as FormData).get("banner")).toBe(file);
  });

  it("requests a full quotation PDF preview with the selected banner", async () => {
    let capturedConfig: InternalAxiosRequestConfig | undefined;
    axios.defaults.adapter = (async (config) => {
      capturedConfig = config;
      const response: AxiosResponse = {
        data: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
      return response;
    }) as AxiosAdapter;

    vi.resetModules();
    const { documentBannerApi } = await import("./api");
    const file = new File(["png bytes"], "banner.png", { type: "image/png" });

    await documentBannerApi.previewQuotation(file);

    expect(capturedConfig?.url).toContain("/api/setup/company-settings/banner/preview");
    expect(capturedConfig?.headers.get("Content-Type")).toContain("multipart/form-data");
    expect(capturedConfig?.responseType).toBe("blob");
    expect((capturedConfig?.data as FormData).get("banner")).toBe(file);
  });
});
