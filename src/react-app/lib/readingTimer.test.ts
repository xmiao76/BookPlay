import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadingReport } from "../../shared/types";
import { createReadingTimer } from "./readingTimer";

function setup(idleTimeoutSeconds = 120, syncIntervalSeconds = 30) {
	const display = vi.fn();
	const send = vi.fn<(report: ReadingReport) => Promise<boolean>>().mockResolvedValue(true);
	const clock = createReadingTimer({ idleTimeoutSeconds, syncIntervalSeconds }, 10_000, display, send);
	clock.activity();
	return { ...clock, display, send };
}

describe("foreground reading", () => {
	beforeEach(() => { vi.useFakeTimers(); });
	afterEach(() => { vi.useRealTimers(); });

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
		expect(send).toHaveBeenLastCalledWith({ from: 10_000, to: 70_000, idleAt: 130_000 });
	});

	it("cuts off at the idle deadline when a suspended timer wakes up on input", () => {
		const { display, activity } = setup();
		vi.setSystemTime(Date.now() + 900_000);
		activity();
		expect(display).toHaveBeenLastCalledWith({ phase: "reading", seconds: 120 });
	});
});
