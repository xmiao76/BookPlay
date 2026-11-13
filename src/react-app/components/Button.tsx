import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { Spinner } from "./Spinner";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "quietDanger";
type Size = "sm" | "md" | "lg";

const BASE =
	"inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-sans font-medium whitespace-nowrap select-none transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const VARIANTS: Record<Variant, string> = {
	primary: "bg-forest text-paper shadow-sm hover:bg-forest-deep disabled:hover:bg-forest",
	secondary:
		"border border-line-strong bg-card text-ink hover:border-ink-faint disabled:hover:border-line-strong",
	ghost: "text-ink-soft hover:bg-ink/5 hover:text-ink disabled:hover:bg-transparent",
	danger: "bg-rust text-paper shadow-sm hover:bg-rust/90",
	/** A destructive action that should not shout: row-level Delete / Remove. */
	quietDanger: "text-rust hover:bg-rust-tint disabled:hover:bg-transparent",
};

const SIZES: Record<Size, string> = {
	sm: "h-8 px-3 text-[13px]",
	md: "h-10 px-4 text-sm",
	lg: "h-12 px-6 text-base",
};

function classes(variant: Variant, size: Size, extra?: string): string {
	return `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${extra ?? ""}`;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: Variant;
	size?: Size;
	/** Shows a spinner and blocks further presses while work is in flight. */
	busy?: boolean;
}

export function Button({
	variant = "secondary",
	size = "md",
	busy = false,
	type = "button",
	disabled,
	className,
	children,
	...rest
}: ButtonProps) {
	return (
		<button
			type={type}
			disabled={disabled || busy}
			aria-busy={busy || undefined}
			className={classes(variant, size, className)}
			{...rest}
		>
			{busy ? <Spinner className="size-3.5" /> : null}
			{children}
		</button>
	);
}

interface ButtonLinkProps extends LinkProps {
	variant?: Variant;
	size?: Size;
}

/** An in-app link that looks like a button. */
export function ButtonLink({
	variant = "secondary",
	size = "md",
	className,
	children,
	...rest
}: ButtonLinkProps) {
	return (
		<Link className={classes(variant, size, className)} {...rest}>
			{children}
		</Link>
	);
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
	/** Accessible name; also shown as the tooltip. */
	label: string;
	children: ReactNode;
}

/** Square, icon-only button. The label is required because there is no visible text. */
export function IconButton({ label, type = "button", className, children, ...rest }: IconButtonProps) {
	return (
		<button
			type={type}
			aria-label={label}
			title={label}
			className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${className ?? ""}`}
			{...rest}
		>
			{children}
		</button>
	);
}
