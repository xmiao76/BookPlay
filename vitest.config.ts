import { defineConfig } from "vitest/config";

// Unit tests cover pure logic only (text parsing, stream parsing, story state),
// so they run in plain Node without the Workers runtime.
export default defineConfig({
	test: {
		environment: "node",
		include: ["src/**/*.test.ts"],
	},
});
