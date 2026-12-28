import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveRefresh } from "../live-refresh";

let stored: string;
let shown: string;
let visible: boolean;
let live: ReturnType<typeof startLiveRefresh>;
const readVersion = vi.fn(async () => stored);
const refresh = vi.fn(async () => {
  shown = stored;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  stored = shown = "1";
  visible = true;
  live = startLiveRefresh({
    readVersion,
    shownVersion: () => shown,
    refresh,
    isVisible: () => visible,
    everyMs: 3_000,
  });
});
afterEach(() => {
  live.stop();
  vi.useRealTimers();
});

describe("startLiveRefresh", () => {
  it("reloads the page once per change and not otherwise", async () => {
    await vi.advanceTimersByTimeAsync(9_000);
    expect(readVersion).toHaveBeenCalledTimes(3);
    expect(refresh).not.toHaveBeenCalled();

    stored = "2";
    await vi.advanceTimersByTimeAsync(9_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while hidden and catches up as soon as the page is shown", async () => {
    visible = false;
    stored = "2";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readVersion).not.toHaveBeenCalled();

    visible = true;
    live.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("carries on after a failed check", async () => {
    readVersion.mockRejectedValueOnce(new Error("offline"));
    stored = "2";
    await vi.advanceTimersByTimeAsync(3_000);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("never runs two checks at once", async () => {
    let answer = (_version: string) => {};
    readVersion.mockImplementationOnce(() => new Promise<string>((resolve) => (answer = resolve)));
    await vi.advanceTimersByTimeAsync(3_000);
    live.checkNow();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readVersion).toHaveBeenCalledTimes(1);

    answer("2");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(readVersion).toHaveBeenCalledTimes(2);
  });

  it("does nothing after it is stopped, even with a check under way", async () => {
    let answer = (_version: string) => {};
    readVersion.mockImplementationOnce(() => new Promise<string>((resolve) => (answer = resolve)));
    await vi.advanceTimersByTimeAsync(3_000);
    live.stop();
    answer("2");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readVersion).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});
