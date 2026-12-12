import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DailyConnection } from "./DailyConnection";
import { SAVER_RECEIVE, SAVER_SEND, STANDARD_RECEIVE } from "@/lib/data-saver";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown) => void>(), state: "new", join: vi.fn(), destroy: vi.fn(),
  createFrame: vi.fn(), updateReceiveSettings: vi.fn(), setBandwidth: vi.fn(), setLocalVideo: vi.fn(), getNetworkStats: vi.fn(),
}));
vi.mock("@daily-co/daily-js", () => ({ default: { createFrame: (...args: unknown[]) => { mock.createFrame(...args); return {
  on: (event: string, handler: (event?: unknown) => void) => mock.handlers.set(event, handler),
  iframe: () => null,
  meetingState: () => mock.state,
  join: mock.join,
  leave: vi.fn(),
  destroy: mock.destroy,
  updateReceiveSettings: mock.updateReceiveSettings,
  setBandwidth: mock.setBandwidth,
  setLocalVideo: mock.setLocalVideo,
  getNetworkStats: mock.getNetworkStats,
}; } } }));

beforeEach(() => { mock.updateReceiveSettings.mockResolvedValue({}); });
afterEach(() => {
  cleanup(); vi.useRealTimers(); mock.handlers.clear(); mock.state = "new"; mock.join.mockClear();
  for (const m of [mock.createFrame, mock.updateReceiveSettings, mock.setBandwidth, mock.setLocalVideo, mock.getNetworkStats]) m.mockReset();
});

describe("Daily meeting recovery", () => {
  it("rejoins after a network interruption without leaving the platform", async () => {
    const leave = vi.fn();
    render(<DailyConnection url="https://example.daily.co/class?t=test-token" audioOnly={false} onLeave={leave} />);
    await waitFor(() => expect(mock.join).toHaveBeenCalledOnce());
    act(() => { mock.state = "joined-meeting"; mock.handlers.get("joined-meeting")?.(); });
    act(() => { mock.handlers.get("network-connection")?.({ event: "interrupted", type: "sfu" }); mock.state = "left-meeting"; mock.handlers.get("left-meeting")?.(); });
    await waitFor(() => expect(mock.join).toHaveBeenCalledTimes(2));
    expect(leave).not.toHaveBeenCalled();
  });
  it("stops automatic recovery after exactly two minutes", async () => {
    const leave = vi.fn();
    render(<DailyConnection url="https://example.daily.co/class" audioOnly={false} onLeave={leave} />);
    await waitFor(() => expect(mock.join).toHaveBeenCalledOnce());
    vi.useFakeTimers();
    act(() => mock.handlers.get("network-connection")?.({ event: "interrupted", type: "sfu" }));
    act(() => vi.advanceTimersByTime(119999));
    expect(leave).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(leave).toHaveBeenCalledOnce();
  });
  it("honours an intentional leave instead of automatically rejoining", async () => {
    const leave = vi.fn();
    render(<DailyConnection url="https://example.daily.co/class" audioOnly={false} onLeave={leave} />);
    await waitFor(() => expect(mock.join).toHaveBeenCalledOnce());
    act(() => { mock.handlers.get("joined-meeting")?.(); mock.handlers.get("left-meeting")?.(); });
    expect(leave).toHaveBeenCalledOnce();
    expect(mock.join).toHaveBeenCalledOnce();
  });
});

const URL = "https://example.daily.co/class?t=test-token";
const joined = () => act(() => { mock.state = "joined-meeting"; mock.handlers.get("joined-meeting")?.(); });
const startCall = async (props: Partial<Parameters<typeof DailyConnection>[0]> = {}) => {
  const view = render(<DailyConnection url={URL} audioOnly={false} onLeave={vi.fn()} {...props} />);
  await waitFor(() => expect(mock.join).toHaveBeenCalledOnce());
  return view;
};

describe("Data saver", () => {
  it("changes nothing for a normal student: no extra calls, camera not forced off", async () => {
    await startCall({ onUsage: undefined });
    joined();
    expect(mock.createFrame.mock.calls[0]?.[1]).toEqual({ showLeaveButton: true });
    expect(mock.updateReceiveSettings).not.toHaveBeenCalled();
    expect(mock.setBandwidth).not.toHaveBeenCalled();
    expect(mock.setLocalVideo).not.toHaveBeenCalled();
    expect(mock.getNetworkStats).not.toHaveBeenCalled();
  });

  it("joins with the camera off and asks for the smallest video when Data saver is on", async () => {
    await startCall({ dataSaver: true });
    expect(mock.createFrame.mock.calls[0]?.[1]).toEqual({ showLeaveButton: true, startVideoOff: true });
    joined();
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenCalledWith(SAVER_RECEIVE));
    expect(mock.setBandwidth).toHaveBeenCalledWith(SAVER_SEND);
  });

  it("applies it again after a dropped connection is rejoined", async () => {
    await startCall({ dataSaver: true });
    joined();
    joined();
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenCalledTimes(2));
  });

  it("switches on and off while already in the call, turning the camera off but never back on", async () => {
    const { rerender } = await startCall();
    joined();
    rerender(<DailyConnection url={URL} audioOnly={false} onLeave={vi.fn()} dataSaver />);
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenLastCalledWith(SAVER_RECEIVE));
    expect(mock.setLocalVideo).toHaveBeenCalledWith(false);
    rerender(<DailyConnection url={URL} audioOnly={false} onLeave={vi.fn()} dataSaver={false} />);
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenLastCalledWith(STANDARD_RECEIVE));
    expect(mock.setBandwidth).toHaveBeenLastCalledWith({ kbs: "NO_CAP" });
    expect(mock.setLocalVideo).toHaveBeenCalledTimes(1); // only the "off" — a student's camera is never switched on for them
  });

  it("stops downloading full-size video while a pop quiz hides the picture, without touching the camera", async () => {
    const { rerender } = await startCall();
    joined();
    rerender(<DailyConnection url={URL} audioOnly onLeave={vi.fn()} />);
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenLastCalledWith(SAVER_RECEIVE));
    rerender(<DailyConnection url={URL} audioOnly={false} onLeave={vi.fn()} />);
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenLastCalledWith(STANDARD_RECEIVE));
    expect(mock.setLocalVideo).not.toHaveBeenCalled();
  });

  it("carries on normally if the video service refuses a setting", async () => {
    mock.updateReceiveSettings.mockRejectedValue(new Error("not supported"));
    mock.setBandwidth.mockImplementation(() => { throw new Error("not supported"); });
    const leave = vi.fn();
    await startCall({ dataSaver: true, onLeave: leave });
    joined();
    await waitFor(() => expect(mock.updateReceiveSettings).toHaveBeenCalled());
    expect(leave).not.toHaveBeenCalled();
    expect(mock.join).toHaveBeenCalledOnce();
  });

  it("reports data used every five seconds, from the call's own traffic figures", async () => {
    mock.getNetworkStats.mockResolvedValue({ stats: { latest: { recvBitsPerSecond: 800_000, sendBitsPerSecond: 0 } } });
    const onUsage = vi.fn();
    await startCall({ onUsage });
    vi.useFakeTimers();
    joined();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(onUsage).toHaveBeenLastCalledWith(500_000); // 800 kbit/s * 5 s / 8
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(onUsage).toHaveBeenLastCalledWith(1_000_000);
  });

  it("keeps counting quietly if the traffic figures are unavailable", async () => {
    mock.getNetworkStats.mockResolvedValue({ stats: {} });
    const onUsage = vi.fn();
    await startCall({ onUsage });
    vi.useFakeTimers();
    joined();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(onUsage).not.toHaveBeenCalled();
  });

  it("tells the page when the connection turns bad, and only then", async () => {
    const weak = vi.fn();
    await startCall({ onWeakConnection: weak });
    act(() => mock.handlers.get("network-quality-change")?.({ networkState: "good" }));
    act(() => mock.handlers.get("network-quality-change")?.({ networkState: "warning" }));
    expect(weak).not.toHaveBeenCalled();
    act(() => mock.handlers.get("network-quality-change")?.({ networkState: "bad" }));
    expect(weak).toHaveBeenCalledOnce();
  });
});
