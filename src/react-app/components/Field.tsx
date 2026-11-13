import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

// 16px text keeps iOS from zooming the page when a field takes focus.
const CONTROL =
	"block w-full rounded-lg border border-line-strong bg-card px-3 py-2 font-sans text-base text-ink placeholder:text-ink-faint/75 disabled:cursor-not-allowed disabled:opacity-60";

interface FieldFrameProps {
	id: string;
	label: string;
	optional?: boolean;
	hint?: string;
	className?: string;
	children: ReactNode;
}

function FieldFrame({ id, label, optional, hint, className, children }: FieldFrameProps) {
	return (
		<div className={className}>
			<label htmlFor={id} className="mb-1.5 block font-sans text-sm font-medium text-ink">
				{label}
				{optional ? <span className="ml-1 font-normal text-ink-faint"> optional</span> : null}
			</label>
			{children}
			{hint ? (
				<p id={`${id}-hint`} className="mt-1.5 font-sans text-xs text-ink-faint">
					{hint}
				</p>
			) : null}
		</div>
	);
}

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
	label: string;
	optional?: boolean;
	hint?: string;
}

export function TextField({ label, optional, hint, className, id, ...rest }: TextFieldProps) {
	const generatedId = useId();
	const fieldId = id ?? generatedId;
	return (
		<FieldFrame id={fieldId} label={label} optional={optional} hint={hint} className={className}>
			<input
				id={fieldId}
				aria-describedby={hint ? `${fieldId}-hint` : undefined}
				className={CONTROL}
				{...rest}
			/>
		</FieldFrame>
	);
}

interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
	label: string;
	optional?: boolean;
	hint?: string;
}

export function TextAreaField({ label, optional, hint, className, id, ...rest }: TextAreaFieldProps) {
	const generatedId = useId();
	const fieldId = id ?? generatedId;
	return (
		<FieldFrame id={fieldId} label={label} optional={optional} hint={hint} className={className}>
			<textarea
				id={fieldId}
				aria-describedby={hint ? `${fieldId}-hint` : undefined}
				className={`${CONTROL} resize-y leading-relaxed`}
				{...rest}
			/>
		</FieldFrame>
	);
}
