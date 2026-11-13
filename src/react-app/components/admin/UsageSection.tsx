import { api } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { Button } from "../Button";
import { Notice } from "../Notice";
import { PageLoading } from "../Spinner";

const NUMERIC = "px-4 py-2.5 text-right tabular-nums";

/** Model usage over the last 30 days, grouped by call kind and model. */
export function UsageSection() {
	const usage = useLoad("admin-usage", (signal) => api.adminUsage(signal));

	if (usage.loading) return <PageLoading label="Loading usage…" />;
	if (usage.error || !usage.data) {
		return (
			<Notice
				tone="error"
				action={
					<Button size="sm" onClick={usage.reload}>
						Try again
					</Button>
				}
			>
				{usage.error?.message ?? "Usage couldn't be loaded."}
			</Notice>
		);
	}

	const { rows } = usage.data;
	if (rows.length === 0) {
		return <p className="font-sans text-sm text-ink-faint">No model calls in the last 30 days.</p>;
	}

	return (
		<div className="overflow-x-auto rounded-xl border border-line bg-card">
			<table className="w-full min-w-[36rem] border-collapse font-sans text-sm">
				<thead>
					<tr className="border-b border-line text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
						<th scope="col" className="px-4 py-2.5 text-left font-semibold">
							Kind
						</th>
						<th scope="col" className="px-4 py-2.5 text-left font-semibold">
							Model
						</th>
						<th scope="col" className={`${NUMERIC} font-semibold`}>
							Calls
						</th>
						<th scope="col" className={`${NUMERIC} font-semibold`}>
							Prompt tokens
						</th>
						<th scope="col" className={`${NUMERIC} font-semibold`}>
							Cached
						</th>
						<th scope="col" className={`${NUMERIC} font-semibold`}>
							Completion tokens
						</th>
					</tr>
				</thead>
				<tbody className="divide-y divide-line text-ink-soft">
					{rows.map((row) => (
						<tr key={`${row.kind}:${row.model}`}>
							<th scope="row" className="px-4 py-2.5 text-left font-medium text-ink">
								{row.kind}
							</th>
							<td className="px-4 py-2.5">{row.model}</td>
							<td className={NUMERIC}>{formatNumber(row.calls)}</td>
							<td className={NUMERIC}>{formatNumber(row.promptTokens)}</td>
							<td className={NUMERIC}>{formatNumber(row.cachedTokens)}</td>
							<td className={NUMERIC}>{formatNumber(row.completionTokens)}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
