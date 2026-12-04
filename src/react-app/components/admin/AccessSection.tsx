import { useState, type FormEvent } from "react";
import { api, toApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { formatDate } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { TextField } from "../Field";
import { Notice } from "../Notice";
import { PageLoading } from "../Spinner";

/** Who may sign in: the fixed administrators and the editable allowlist (unused while sign-in is open). */
export function AccessSection() {
	const { config } = useAuth();
	const access = useLoad("admin-allowlist", (signal) => api.adminGetAllowlist(signal));
	const [email, setEmail] = useState("");
	const [adding, setAdding] = useState(false);
	const [removing, setRemoving] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function add(event: FormEvent) {
		event.preventDefault();
		const value = email.trim();
		if (value === "") return;
		setAdding(true);
		setError(null);
		try {
			const { entry } = await api.adminAddAllowlist(value);
			access.mutate((current) => ({
				...current,
				entries: [...current.entries.filter((e) => e.email !== entry.email), entry],
			}));
			setEmail("");
		} catch (err) {
			setError(toApiError(err).message);
		} finally {
			setAdding(false);
		}
	}

	async function remove(target: string) {
		setRemoving(target);
		setError(null);
		try {
			await api.adminRemoveAllowlist(target);
			access.mutate((current) => ({
				...current,
				entries: current.entries.filter((e) => e.email !== target),
			}));
		} catch (err) {
			setError(toApiError(err).message);
		} finally {
			setRemoving(null);
		}
	}

	if (access.loading) return <PageLoading label="Loading access list…" />;
	if (access.error || !access.data) {
		return (
			<Notice
				tone="error"
				action={
					<Button size="sm" onClick={access.reload}>
						Try again
					</Button>
				}
			>
				{access.error?.message ?? "The access list couldn't be loaded."}
			</Notice>
		);
	}

	const { admins, entries } = access.data;

	return (
		<div className="flex flex-col gap-6">
			{config?.openSignIn ? (
				<Notice>
					Anyone with a Google account can sign in and play (SIGN_IN is "open" in the site's settings).
					The allowed emails below only matter if SIGN_IN is set back to "approved".
				</Notice>
			) : null}
			<div className="grid gap-8 lg:grid-cols-2">
				<div>
					<h3 className="font-sans text-sm font-semibold text-ink">Administrators</h3>
					<p className="mt-1 font-sans text-xs text-ink-faint">
						Set in the deployment's configuration; they can't be changed here.
					</p>
					{admins.length === 0 ? (
						<p className="mt-3 font-sans text-sm text-ink-faint">None configured.</p>
					) : (
						<ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-card">
							{admins.map((admin) => (
								<li key={admin} className="flex items-center justify-between gap-3 px-4 py-2.5">
									<span className="min-w-0 truncate font-sans text-sm text-ink">{admin}</span>
									<Badge tone="forest">Admin</Badge>
								</li>
							))}
						</ul>
					)}
				</div>

				<div>
					<h3 className="font-sans text-sm font-semibold text-ink">Allowed emails</h3>
					<p className="mt-1 font-sans text-xs text-ink-faint">
						People with these Google accounts can sign in and play.
					</p>
					{entries.length === 0 ? (
						<p className="mt-3 font-sans text-sm text-ink-faint">No one has been added yet.</p>
					) : (
						<ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-card">
							{entries.map((entry) => (
								<li key={entry.email} className="flex items-center justify-between gap-3 px-4 py-2">
									<div className="min-w-0">
										<p className="truncate font-sans text-sm text-ink">{entry.email}</p>
										<p className="truncate font-sans text-xs text-ink-faint">
											Added {formatDate(entry.createdAt)}
											{entry.addedBy ? ` by ${entry.addedBy}` : ""}
										</p>
									</div>
									<Button
										size="sm"
										variant="quietDanger"
										busy={removing === entry.email}
										aria-label={`Remove ${entry.email}`}
										onClick={() => remove(entry.email)}
									>
										Remove
									</Button>
								</li>
							))}
						</ul>
					)}

					<form onSubmit={add} className="mt-4 flex items-end gap-2">
						<TextField
							label="Add email"
							type="email"
							value={email}
							onChange={(event) => setEmail(event.target.value)}
							placeholder="reader@example.com"
							autoComplete="off"
							required
							className="min-w-0 flex-1"
						/>
						<Button type="submit" variant="primary" busy={adding}>
							Add
						</Button>
					</form>
					{error ? (
						<Notice tone="error" className="mt-3">
							{error}
						</Notice>
					) : null}
				</div>
			</div>
		</div>
	);
}
