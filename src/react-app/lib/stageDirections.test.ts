import { describe, expect, it } from "vitest";
import { splitRuns } from "./stageDirections";

const kinds = (text: string) => splitRuns(text, true).map((run) => `${run.kind}:${run.text}`);

describe("splitRuns", () => {
	it("puts an opening action on its own line, apart from the speech", () => {
		expect(kinds("*without turning from her dishpan, her voice flat and tired* Dorothy, don't stand in the doorway.")).toEqual([
			"direction:without turning from her dishpan, her voice flat and tired",
			"upright:Dorothy, don't stand in the doorway.",
		]);
	});

	it("treats a one-word opening action as a direction", () => {
		expect(kinds("*sighs* Fine. Have it your way.")).toEqual(["direction:sighs", "upright:Fine. Have it your way."]);
	});

	it("separates an action between two sentences", () => {
		expect(kinds("Dorothy! *She grabs your arm.* Run for the cellar!")).toEqual([
			"upright:Dorothy!",
			"direction:She grabs your arm.",
			"upright:Run for the cellar!",
		]);
	});

	it("separates a closing action", () => {
		expect(kinds("Run! *pointing north*")).toEqual(["upright:Run!", "direction:pointing north"]);
	});

	it("separates a long aside even in the middle of a sentence", () => {
		expect(kinds("Come along, *she says, tugging your sleeve,* before it gets dark.")).toEqual([
			"upright:Come along,",
			"direction:she says, tugging your sleeve,",
			"upright:before it gets dark.",
		]);
	});

	it("keeps stress inside a sentence inline", () => {
		expect(kinds("I *never* said that.")).toEqual(["upright:I ", "emphasis:never", "upright: said that."]);
		expect(kinds("That one is *mine*!")).toEqual(["upright:That one is ", "emphasis:mine", "upright:!"]);
		expect(kinds("Well, *obviously*, I knew.")).toEqual(["upright:Well, ", "emphasis:obviously", "upright:, I knew."]);
	});

	it("keeps a stressed first word inline", () => {
		expect(kinds("*Never* say that again.")).toEqual(["emphasis:Never", "upright: say that again."]);
	});

	it("does not add a blank line when the text already breaks around an action", () => {
		expect(kinds("*sets down the lamp*\nWho's there?\n\n*listening*\nAnswer me.")).toEqual([
			"direction:sets down the lamp",
			"upright:Who's there?",
			"direction:listening",
			"upright:Answer me.",
		]);
	});

	it("judges each line on its own", () => {
		expect(kinds("I told you so.\n*shrugs* Nobody listens.")).toEqual([
			"upright:I told you so.",
			"direction:shrugs",
			"upright:Nobody listens.",
		]);
	});

	it("treats an action that is still streaming as a direction from its first word", () => {
		expect(kinds("*without")).toEqual(["direction:without"]);
		expect(kinds("Stop! *She gra")).toEqual(["upright:Stop!", "direction:She gra"]);
	});

	it("handles text without word spaces", () => {
		expect(kinds("*她转过身去* 你来了。")).toEqual(["direction:她转过身去", "upright:你来了。"]);
		expect(kinds("我*绝不*同意。")).toEqual(["upright:我", "emphasis:绝不", "upright:同意。"]);
	});

	it("leaves the text untouched when directions are not separated", () => {
		expect(splitRuns("*sighs* Fine. I *never* said that.", false)).toEqual([
			{ kind: "emphasis", text: "sighs" },
			{ kind: "upright", text: " Fine. I " },
			{ kind: "emphasis", text: "never" },
			{ kind: "upright", text: " said that." },
		]);
	});
});
