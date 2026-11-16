import { useState } from "react";
import type { ModelCheck, ModelJob, ModelsReport } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { Notice } from "../Notice";
import { PageLoading } from "../Spinner";

const JOB_LABEL: Record<ModelJob, { name: string; does: string }> = {
	play: { name: "Story turns", does: "Narrates each turn and keeps the story's memory" },
	ingest: { name: "Book processing", does: "Reads an uploaded book into scenes and characters" },
	cover: { name: "Cover drawing", does: "Draws the cover picture" },
};

const PROTOCOL_LABEL = { openai: "OpenAI format", anthropic: "Anthropic format" } as const;

function coverLine(report: ModelsReport): string {
	if (report.coverArt === "off") return "Cover pictures are switched off; books use the typeset cover.";
	if (report.coverArt === "image") {
		return report.image
			? `Cover pictures are made by the image model ${report.image.model} at ${report.image.host}.`
			: "Cover pictures are set to come from an image model.";
	}
	return "Cover pictures are drawn by the cover model as vector art (SVG).";
}

/**
 * Which provider and model does each job, as set in the site's settings, with
 * a button that sends each one a tiny request. Read-only: models are changed
 * in the settings file and take effect on the next deploy.
 */
export function ModelsSection() {
	const models = useLoad("admin-models", (signal) => api.adminModels(signal));
	const [checks, setChecks] = useState<ModelCheck[] | null>(null);
	const [testing, setTesting] = useState(false);
	const [testError, setTestError] = useState<string | null>(null);

	async function test() {
		setTesting(true);
		setTestError(null);
		try {
			setChecks((await api.adminTestModels()).checks);
		} catch (err) {
			setTestError(toApiError(err).message);
		} finally {
			setTesting(false);
		}
	}

	if (models.loading) return <PageLoading label="Loading models…" />;
	if (models.error || !models.data) {
		return (
			<Notice
				tone="error"
				action={
					<Button size="sm" onClick={models.reload}>
						Try again
					</Button>
				}
			>
				{models.error?.message ?? "The model settings couldn't be loaded."}
			</Notice>
		);
	}

	const report = models.data;
	return (
		<div>
			<div className="overflow-x-auto rounded-xl border border-line bg-card">
				<table className="w-full min-w-[44rem] border-collapse font-sans text-sm">
					<thead>
						<tr className="border-b border-line text-left text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
							<th scope="col" className="px-4 py-2.5 font-semibold">
								Job
							</th>
							<th scope="col" className="px-4 py-2.5 font-semibold">
								Provider
							</th>
							<th scope="col" className="px-4 py-2.5 font-semibold">
								Model
							</th>
							<th scope="col" className="px-4 py-2.5 font-semibold">
								API key
							</th>
							<th scope="col" className="px-4 py-2.5 font-semibold">
								Test
							</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-line text-ink-soft">
						{report.models.map((model) => {
							const check = checks?.find((entry) => entry.job === model.job);
							return (
								<tr key={model.job} className="align-top">
									<th scope="row" className="px-4 py-3 text-left font-normal">
										<span className="font-medium text-ink">{JOB_LABEL[model.job].name}</span>
										<span className="block text-xs text-ink-faint">{JOB_LABEL[model.job].does}</span>
									</th>
									<td className="px-4 py-3">
										{model.host ?? "—"}
										{model.protocol ? (
											<span className="block text-xs text-ink-faint">{PROTOCOL_LABEL[model.protocol]}</span>
										) : null}
									</td>
									<td className="px-4 py-3 [overflow-wrap:anywhere]">{model.model ?? "—"}</td>
									<td className="px-4 py-3">
										<Badge tone={model.keySet ? "forest" : model.problem ? "rust" : "neutral"}>
											{model.keySet ? "Set" : model.problem ? "Missing" : "Not needed"}
										</Badge>
									</td>
									<td className="px-4 py-3">
										{check ? (
											check.ok ? (
												<span className="text-forest">Working · {formatNumber(check.ms)} ms</span>
											) : (
												<span className="text-rust [overflow-wrap:anywhere]">{check.error ?? "Failed"}</span>
											)
										) : model.problem ? (
											<span className="text-rust [overflow-wrap:anywhere]">{model.problem}</span>
										) : (
											<span className="text-ink-faint">Not tested</span>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>

			<p className="mt-3 font-sans text-sm text-ink-soft">{coverLine(report)}</p>
			{report.coverProblem ? (
				<Notice tone="error" className="mt-3">
					{report.coverProblem}
				</Notice>
			) : null}
			{testError ? (
				<Notice tone="error" className="mt-3">
					{testError}
				</Notice>
			) : null}

			<div className="mt-4">
				<Button size="sm" busy={testing} onClick={test}>
					Test models
				</Button>
			</div>
		</div>
	);
}
