import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ canRead: true, canReview: true }));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    isSuperAdmin: false,
    hasPermission: () => state.canRead,
    hasEffectivePermission: () => state.canReview,
  }),
}));
vi.mock("@/lib/api", () => ({
  objectManagerApi: {
    listObjects: vi.fn(async () => ({ data: { data: [{
      id: "mis", name: "MIS", pluralLabel: "MIS Records", objectType: "custom",
      approvalDataSource: "MIS", _count: { fields: 10, records: 0 },
    }] } })),
  },
}));

import ObjectManagerPage from "./page";

describe("linked approval objects", () => {
  beforeEach(() => {
    state.canRead = true;
    state.canReview = true;
  });

  it("links to live records rather than showing the custom-record count", async () => {
    render(<ObjectManagerPage />);
    expect(await screen.findByRole("link", { name: "Live records" })).toHaveAttribute("href", "/objects/MIS");
    expect(screen.queryByText("0 records")).not.toBeInTheDocument();
  });

  it("does not offer the live record link without approval access", async () => {
    state.canReview = false;
    render(<ObjectManagerPage />);
    expect(await screen.findByText("Live approval data")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Live records" })).not.toBeInTheDocument();
  });
});
