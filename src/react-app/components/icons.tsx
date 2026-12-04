import type { ReactNode } from "react";

interface IconProps {
	className?: string;
}

/** Shared 20×20 stroke frame; every icon is decorative and labelled by its button. */
function Icon({ className, children }: IconProps & { children: ReactNode }) {
	return (
		<svg
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.6"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
			className={className ?? "size-5"}
		>
			{children}
		</svg>
	);
}

export function SearchIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="9" cy="9" r="5.5" />
			<path d="m13.2 13.2 3.6 3.6" />
		</Icon>
	);
}

export function PlusIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M10 4.5v11M4.5 10h11" />
		</Icon>
	);
}

export function CheckIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="m4.5 10.5 3.5 3.5 7.5-8" />
		</Icon>
	);
}

export function CloseIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="m5 5 10 10M15 5 5 15" />
		</Icon>
	);
}

export function ArrowLeftIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M16 10H4.5M9 5l-5 5 5 5" />
		</Icon>
	);
}

export function ArrowUpIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M10 16V4.5M5 9l5-5 5 5" />
		</Icon>
	);
}

export function ArrowDownIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M10 4v11.5M5 11l5 5 5-5" />
		</Icon>
	);
}

export function ChevronDownIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="m5.5 8 4.5 4.5L14.5 8" />
		</Icon>
	);
}

export function TrashIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6M8.5 9v4M11.5 9v4" />
		</Icon>
	);
}

export function ItalicIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M8.5 4.5h5M6.5 15.5h5M11.5 4.5l-3 11" />
		</Icon>
	);
}

/** A cup on a stand: the leaderboard. */
export function TrophyIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M6.5 3.5h7v4a3.5 3.5 0 0 1-7 0v-4Z" />
			<path d="M6.5 5H4.5a2 2 0 0 0 2 3M13.5 5h2a2 2 0 0 1-2 3" />
			<path d="M10 11v3M8 14h4v2.5H8V14Z" />
		</Icon>
	);
}

/** A page with its left column marked: toggles the book panel. */
export function PanelIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<rect x="3" y="4" width="14" height="12" rx="2" />
			<path d="M8 4v12" />
		</Icon>
	);
}
