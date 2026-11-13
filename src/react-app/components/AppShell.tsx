import type { ReactNode } from "react";
import { UserMenu } from "./UserMenu";
import { Wordmark } from "./Wordmark";

/** Page frame for the signed-in screens: sticky header, then centred content. */
export function AppShell({ children }: { children: ReactNode }) {
	return (
		<div className="flex min-h-dvh flex-col">
			<a
				href="#main"
				className="sr-only rounded-md bg-card px-3 py-2 font-sans text-sm shadow-soft focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
			>
				Skip to content
			</a>
			<header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur-sm">
				<div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
					<Wordmark />
					<UserMenu />
				</div>
			</header>
			<main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-20 sm:px-6 lg:px-8">
				{children}
			</main>
		</div>
	);
}
