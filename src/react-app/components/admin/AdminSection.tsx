import type { ReactNode } from "react";

interface AdminSectionProps {
	title: string;
	description?: string;
	children: ReactNode;
}

/** A titled block on the admin page. */
export function AdminSection({ title, description, children }: AdminSectionProps) {
	return (
		<section className="border-t border-line pt-8">
			<h2 className="font-serif text-2xl">{title}</h2>
			{description ? (
				<p className="mt-1 max-w-2xl font-sans text-sm text-ink-faint text-pretty">{description}</p>
			) : null}
			<div className="mt-5">{children}</div>
		</section>
	);
}
