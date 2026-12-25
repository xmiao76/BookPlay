import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SendReading } from "./readingSync";
import { createReadingTimer } from "./readingTimer";

function setup(idleTimeoutSeconds = 120, syncIntervalSeconds = 30) {
	const display = vi.fn();
	const send = vi.fn<SendReading>().mockResolvedValue({ status: 204 });
	const clock = createReadingTimer({ idleTimeoutSeconds, syncIntervalSeconds }, 10_000, display, send);
	clock.activity();
	return { ...clock, display, send };
}

describe("foreground reading", () => {
	beforeEach(() => { vi.useFakeTimers(); });
	afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

	it("starts on the server clock, syncs every 30s and stops at exactly two minutes", async () => {
		const { send, display } = setup();
		expect(send).toHaveBeenCalledWith({ from: 10_000, to: 10_000, idleAt: 130_000 });
		await vi.advanceTimersByTimeAsync(600_000);
		expect(send).toHaveBeenCalledTimes(5);
		expect(send).toHaveBeenLastCalledWith({ from: 100_000, to: 130_000, idleAt: 0 });
		expect(display).toHaveBeenLastCalledWith({ phase: "idle", seconds: 120 });
		expect(vi.getTimerCount()).toBe(0);
	});

	it("extends a custom deadline on input and never credits the idle gap", async () => {
		const { send, display, activity } = setup(5, 3);
		await vi.advanceTimersByTimeAsync(2400);
		activity();
		await vi.advanceTimersByTimeAsync(100_000);
		expect(send).toHaveBeenLastCalledWith({ from: 16_000, to: 17_400, idleAt: 0 });
		activity();
		await vi.advanceTimersByTimeAsync(3000);
		expect(display).toHaveBeenLastCalledWith({ phase: "reading", seconds: 10 });
		expect(send).toHaveBeenLastCalledWith({ from: 112_400, to: 115_400, idleAt: 117_400 });
	});

	it("renews presence before a short timeout if the reader is still interacting", async () => {
		const { activity, send } = setup(10, 30);
		await vi.advanceTimersByTimeAsync(8000);
		activity();
		await vi.advanceTimersByTimeAsync(2000);
		expect(send).toHaveBeenLastCalledWith({ from: 10_000, to: 20_000, idleAt: 28_000 });
		await vi.advanceTimersByTimeAsync(8000);
		expect(send).toHaveBeenLastCalledWith({ from: 20_000, to: 28_000, idleAt: 0 });
	});

	it("flushes on blur, ignores duplicate pauses and preserves partial seconds", async () => {
		const { pause, activity, display, send } = setup();
		await vi.advanceTimersByTimeAsync(1500);
		pause();
		pause();
		await vi.advanceTimersByTimeAsync(600_000);
		expect(send).toHaveBeenCalledTimes(2);
		expect(send).toHaveBeenLastCalledWith({ from: 10_000, to: 11_500, idleAt: 0 });
		activity();
		await vi.advanceTimersByTimeAsync(500);
		expect(display).toHaveBeenLastCalledWith({ phase: "reading", seconds: 2 });
	});

	it("repeats the last unsaved interval after a failed sync", async () => {
		const { send } = setup();
		send.mockRejectedValueOnce(new Error("offline"));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(send).toHaveBeenCalledTimes(3);
		expect(send).toHaveBeenLastCalledWith({ from: 10_000, to: 70_000, idleAt: 130_000 });
	});

	it("keeps elapsed time stable across system clock corrections in either direction", async () => {
		const { display, send } = setup();
		await vi.advanceTimersByTimeAsync(15_000);
		vi.setSystemTime(Date.now() + 1100);
		await vi.advanceTimersByTimeAsync(15_000);
		vi.setSystemTime(Date.now() - 30_000);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(send).toHaveBeenLastCalledWith({ from: 40_000, to: 70_000, idleAt: 130_000 });
		expect(display).toHaveBeenLastCalledWith({ phase: "reading", seconds: 60 });
	});

	it("replays an outage in order, preserving the pause, and clears the warning when saved", async () => {
		let online = false;
		const send = vi.fn<SendReading>().mockImplementation(async () => ({ status: online ? 204 : 503 }));
		const onStatus = vi.fn();
		const clock = createReadingTimer({ idleTimeoutSeconds: 120, syncIntervalSeconds: 30 }, 10_000, vi.fn(), send, { id: "a", onStatus });
		clock.activity();
		await vi.advanceTimersByTimeAsync(90_000);
		clock.pause();
		await vi.advanceTimersByTimeAsync(600_000);
		clock.activity();
		await vi.advanceTimersByTimeAsync(25_000);
		clock.pause();
		await vi.advanceTimersByTimeAsync(1);
		expect(onStatus).toHaveBeenLastCalledWith("retrying");
		send.mockClear();
		online = true;
		await clock.retry();
		expect(send.mock.calls.map(([r]) => [r.from, r.to])).toEqual([
			[10_000, 70_000], [70_000, 100_000], [700_000, 725_000],
		]);
		expect(send.mock.calls[0][0].sentAt).toBe(725_001);
		expect(onStatus).toHaveBeenLastCalledWith("saved");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("recovers an offline close after reloading the same playthrough in this tab", async () => {
		const store = new Map<string, string>();
		vi.stubGlobal("sessionStorage", { getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store) });
		const onStatus = vi.fn();
		const send = vi.fn<SendReading>().mockRejectedValue(new Error("offline"));
		const open = (id: string, at: number) => createReadingTimer({ idleTimeoutSeconds: 120, syncIntervalSeconds: 30 }, at, vi.fn(), send, { id, onStatus });
		const first = open("a", 10_000);
		first.activity();
		await vi.advanceTimersByTimeAsync(40_000);
		first.dispose();
		await vi.advanceTimersByTimeAsync(1);
		expect(vi.getTimerCount()).toBe(0);
		expect(store.size).toBe(1);
		send.mockClear().mockResolvedValue({ status: 204 });
		await open("b", 100_000).retry();
		expect(send).not.toHaveBeenCalled();
		await open("a", 100_000).retry();
		expect(send).toHaveBeenCalledExactlyOnceWith({ from: 10_000, to: 50_000, idleAt: 0, sentAt: 100_000 });
		expect(store.size).toBe(0);
	});

	it("warns about an invalid interval without blocking the next save or looping", async () => {
		const send = vi.fn<SendReading>().mockResolvedValue({ status: 204 });
		const onStatus = vi.fn();
		const clock = createReadingTimer({ idleTimeoutSeconds: 120, syncIntervalSeconds: 30 }, 10_000, vi.fn(), send, { id: "a", onStatus });
		clock.activity();
		send.mockResolvedValueOnce({ status: 400, serverTime: 40_000 }).mockResolvedValueOnce({ status: 400, serverTime: 40_000 });
		await vi.advanceTimersByTimeAsync(60_000);
		expect(send).toHaveBeenCalledTimes(4);
		expect(send).toHaveBeenLastCalledWith({ from: 40_000, to: 70_000, idleAt: 130_000 });
		expect(onStatus).toHaveBeenLastCalledWith("incomplete");
	});

	it("cuts off at the idle deadline when a suspended timer wakes up on input", () => {
		const { display, activity } = setup();
		vi.setSystemTime(Date.now() + 900_000);
		activity();
		expect(display).toHaveBeenLastCalledWith({ phase: "reading", seconds: 120 });
	});
});
