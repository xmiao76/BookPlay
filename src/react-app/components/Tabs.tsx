import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<T extends string> {
	id: T;
	label: string;
	/** Small count shown after the label. */
	count?: number;
}

interface TabsProps<T extends string> {
	/** Accessible name for the tab list. */
	label: string;
	/** Prefix shared with the matching <TabPanel>s. */
	idBase: string;
	tabs: ReadonlyArray<TabItem<T>>;
	value: T;
	onChange: (id: T) => void;
	variant?: "underline" | "pill";
	className?: string;
}

const LIST = {
	underline: "flex gap-6 border-b border-line",
	pill: "inline-flex gap-0.5 rounded-lg border border-line bg-paper-deep/70 p-0.5",
};

const TAB = {
	underline:
		"-mb-px border-b-2 border-transparent px-0.5 pb-2.5 font-sans text-sm font-medium text-ink-faint hover:text-ink aria-selected:border-forest aria-selected:text-ink",
	pill: "rounded-md px-3 py-1.5 font-sans text-sm font-medium text-ink-faint hover:text-ink aria-selected:bg-card aria-selected:text-ink aria-selected:shadow-sm",
};

/** Tab list with arrow-key navigation. Pair each tab with a <TabPanel>. */
export function Tabs<T extends string>({
	label,
	idBase,
	tabs,
	value,
	onChange,
	variant = "underline",
	className,
}: TabsProps<T>) {
	const listRef = useRef<HTMLDivElement>(null);

	function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		const current = tabs.findIndex((tab) => tab.id === value);
		let next: number;
		if (event.key === "ArrowRight") next = (current + 1) % tabs.length;
		else if (event.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = tabs.length - 1;
		else return;
		event.preventDefault();
		onChange(tabs[next].id);
		listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
	}

	return (
		<div
			ref={listRef}
			role="tablist"
			aria-label={label}
			onKeyDown={onKeyDown}
			className={`${LIST[variant]} ${className ?? ""}`}
		>
			{tabs.map((tab) => {
				const selected = tab.id === value;
				return (
					<button
						key={tab.id}
						type="button"
						role="tab"
						id={`${idBase}-tab-${tab.id}`}
						aria-selected={selected}
						aria-controls={`${idBase}-panel-${tab.id}`}
						tabIndex={selected ? 0 : -1}
						onClick={() => onChange(tab.id)}
						className={`whitespace-nowrap transition-colors ${TAB[variant]}`}
					>
						{tab.label}
						{tab.count !== undefined ? (
							<span className="ml-1 text-xs font-normal tabular-nums text-ink-faint">
								{" "}
								{tab.count}
							</span>
						) : null}
					</button>
				);
			})}
		</div>
	);
}

interface TabPanelProps {
	idBase: string;
	id: string;
	children: ReactNode;
	className?: string;
}

/** The content for the selected tab. Render only the active panel. */
export function TabPanel({ idBase, id, children, className }: TabPanelProps) {
	return (
		<div
			role="tabpanel"
			id={`${idBase}-panel-${id}`}
			aria-labelledby={`${idBase}-tab-${id}`}
			className={className}
		>
			{children}
		</div>
	);
}
