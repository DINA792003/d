import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const page = readFileSync(resolve(process.cwd(), "../../salesforce/force-app/main/default/pages/LeadList.page"), "utf8");
const markup = page.slice(page.indexOf("<main"), page.indexOf("<style>.sr-only"));
const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  .replaceAll("&amp;", "&")
  .replace("{!JSENCODE($User.TimeZoneSidKey)}", "UTC")
  .replace("{!$RemoteAction.LeadListController.getLeads}", "getLeads")
  .replace("{!$RemoteAction.LeadListController.deleteLead}", "deleteLead");
function setup(isMobile = false) {
  if (!script) throw new Error("Visualforce script not found");
  document.body.innerHTML = markup;
  const records = ["Alice", "Bob"].map((name, index) => ({
    id: `00Q00000000000${index}`, name, status: "Open", createdMillis: 1796313600000,
    ownerName: "Owner", viewUrl: "/view", editUrl: "/edit",
  }));
  const calls = vi.fn((action: string, ...args: unknown[]) => {
    if (action === "getLeads") {
      const callback = args[2] as (value: unknown, event: unknown) => void;
      callback({ rows: records, hasMore: false, canEdit: true, canDelete: true }, { status: true });
    } else {
      const callback = args[1] as (value: unknown, event: unknown) => void;
      callback(null, { status: true });
    }
  });
  vi.stubGlobal("matchMedia", () => ({ matches: isMobile }));
  vi.stubGlobal("Visualforce", { remoting: { Manager: { invokeAction: calls } } });
  const documentListener = vi.spyOn(document, "addEventListener");
  const windowListener = vi.spyOn(window, "addEventListener");
  window.eval(script);
  return {
    doc: document, calls,
    cleanup: () => {
      documentListener.mock.calls.forEach(([type, listener, options]) => document.removeEventListener(type, listener, options));
      windowListener.mock.calls.forEach(([type, listener, options]) => window.removeEventListener(type, listener, options));
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Salesforce lead list actions", () => {
  it("opens one right-aligned menu, flips above, and closes on outside click or Escape", () => {
    const { doc, cleanup } = setup();
    const buttons = doc.querySelectorAll<HTMLButtonElement>(".dots");
    const menu = doc.getElementById("row-menu") as HTMLElement;
    Object.defineProperties(menu, { offsetWidth: { value: 150 }, offsetHeight: { value: 120 } });
    buttons[0].getBoundingClientRect = () => ({ left: 860, right: 900, top: 700, bottom: 736, width: 40, height: 36, x: 860, y: 700, toJSON: () => ({}) });
    buttons[0].click();
    expect(menu.hidden).toBe(false);
    expect(menu.style.left).toBe("750px");
    expect(menu.style.top).toBe("576px");
    buttons[1].click();
    expect(buttons[0].getAttribute("aria-expanded")).toBe("false");
    expect(buttons[1].getAttribute("aria-expanded")).toBe("true");
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(doc.activeElement).toBe(buttons[1]);
    buttons[0].click();
    doc.body.click();
    expect(menu.hidden).toBe(true);
    cleanup();
  });

  it("uses the mobile sheet and confirms deletion before invoking Apex", () => {
    const { doc, calls, cleanup } = setup(true);
    doc.querySelector<HTMLButtonElement>(".dots")!.click();
    expect((doc.getElementById("menu-scrim") as HTMLElement).hidden).toBe(false);
    const deleteAction = Array.from(doc.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent === "Delete")!;
    deleteAction.click();
    expect(calls.mock.calls.filter(([action]) => action === "deleteLead")).toHaveLength(0);
    expect((doc.getElementById("modal-layer") as HTMLElement).hidden).toBe(false);
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect((doc.getElementById("modal-layer") as HTMLElement).hidden).toBe(true);
    doc.querySelector<HTMLButtonElement>(".dots")!.click();
    Array.from(doc.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent === "Delete")!.click();
    doc.getElementById("confirm-delete")!.click();
    expect(calls.mock.calls.filter(([action]) => action === "deleteLead")).toHaveLength(1);
    expect((doc.getElementById("modal-layer") as HTMLElement).hidden).toBe(true);
    cleanup();
  });
});
