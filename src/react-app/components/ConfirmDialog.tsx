import type { ReactNode } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Notice } from "./Notice";

interface ConfirmDialogProps {
	title: string;
	children: ReactNode;
	confirmLabel: string;
	/** The confirmed action is running. */
	busy?: boolean;
	/** Why the confirmed action failed, shown inside the dialog. */
	error?: string | null;
	onConfirm: () => void;
	onCancel: () => void;
}

/** "Are you sure?" for destructive actions. Focus starts on Cancel. */
export function ConfirmDialog({
	title,
	children,
	confirmLabel,
	busy = false,
	error,
	onConfirm,
	onCancel,
}: ConfirmDialogProps) {
	return (
		<Dialog
			title={title}
			size="sm"
			onClose={busy ? () => undefined : onCancel}
			footer={
				<>
					<Button onClick={onCancel} disabled={busy} data-autofocus>
						Cancel
					</Button>
					<Button variant="danger" onClick={onConfirm} busy={busy}>
						{confirmLabel}
					</Button>
				</>
			}
		>
			<div className="font-serif text-[15px] leading-relaxed text-ink-soft text-pretty">
				{children}
			</div>
			{error ? (
				<Notice tone="error" className="mt-4">
					{error}
				</Notice>
			) : null}
		</Dialog>
	);
}
