import { describe, expect, it } from "vitest";
import { selectLeadPageLayout } from "./lead-profile-layout";

const defaultLayout = { id: "default", name: "Default Layout", isDefault: true };
const presalesLayout = { id: "presales", name: "presales", isDefault: false };

describe("selectLeadPageLayout", () => {
  it("uses the default for profiles without an explicit assignment", () => {
    expect(selectLeadPageLayout([defaultLayout, presalesLayout], defaultLayout))
      .toBe(defaultLayout);
  });

  it("does not select a layout merely because its name matches a profile", () => {
    expect(selectLeadPageLayout([defaultLayout, presalesLayout], defaultLayout))
      .not.toBe(presalesLayout);
  });

  it("uses the first available layout if the default is missing", () => {
    expect(selectLeadPageLayout([presalesLayout], null))
      .toBe(presalesLayout);
  });

  it("uses the explicitly assigned layout", () => {
    expect(selectLeadPageLayout([defaultLayout, presalesLayout], defaultLayout, "default"))
      .toBe(defaultLayout);
  });
});
