import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  load: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  getSessionToken: () => "test-session",
  presenceApi: { activeUsers: state.load },
}));

import { useActiveUsers } from "./use-active-users";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("live home presence", () => {
  it("refreshes profile counts and unique-user totals after a presence event", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(value) { controller = value; },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
    const initial = { onlineCount: 1, totalUsers: 4, loggedOut: 3, byProfile: [{ profile: "Sales", count: 1 }], users: [] };
    const updated = { onlineCount: 2, totalUsers: 4, loggedOut: 2, byProfile: [{ profile: "Sales", count: 2 }], users: [] };
    state.load.mockResolvedValue({ data: { data: initial } });

    const { result, unmount } = renderHook(() => useActiveUsers());
    await waitFor(() => expect(result.current.payload?.onlineCount).toBe(1));
    await waitFor(() => expect(result.current.status).toBe("live"));
    state.load.mockResolvedValue({ data: { data: updated } });
    act(() => {
      controller.enqueue(new TextEncoder().encode('data: {"type":"presence","onlineCount":2,"totalUsers":4}\n\n'));
    });
    await waitFor(() => expect(result.current.payload).toEqual(updated));
    unmount();
    controller.close();
  });
});
