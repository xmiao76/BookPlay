/*
 * Radio-button choices drawn as cards and as a segmented control. Both wrap a
 * real <input type="radio">, so arrow keys, form semantics and screen-reader
 * announcements work without extra code; the label paints the selected and
 * focused states.
 */

interface OptionCardProps {
	/** Radio group name. */
	name: string;
	value: string;
	title: string;
	description: string;
	/** Controlled selection; omit and pass `defaultChecked` for a fixed choice. */
	checked?: boolean;
	defaultChecked?: boolean;
	disabled?: boolean;
	onSelect?: () => void;
}

export function OptionCard({
	name,
	value,
	title,
	description,
	checked,
	defaultChecked,
	disabled,
	onSelect,
}: OptionCardProps) {
	return (
		<label className="flex items-start gap-3 rounded-xl border border-line-strong bg-card p-4 transition-colors hover:border-ink-faint has-checked:border-forest has-checked:bg-forest-tint has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-forest has-disabled:cursor-not-allowed has-disabled:border-dashed has-disabled:bg-transparent has-disabled:hover:border-line-strong">
			<input
				type="radio"
				name={name}
				value={value}
				checked={checked}
				defaultChecked={defaultChecked}
				disabled={disabled}
				onChange={onSelect}
				className="peer sr-only"
			/>
			{/* The dot: a forest disc with a card-coloured inset ring when checked. */}
			<span
				aria-hidden="true"
				className="mt-0.5 size-[18px] shrink-0 rounded-full border border-line-strong bg-card peer-checked:border-forest peer-checked:bg-forest peer-checked:shadow-[inset_0_0_0_4px_var(--color-card)] peer-disabled:opacity-50"
			/>
			<span className="min-w-0 peer-disabled:opacity-60">
				<span className="block font-sans text-sm font-semibold text-ink">{title}</span>
				<span className="mt-0.5 block font-sans text-[13px] text-ink-faint">{description}</span>
			</span>
		</label>
	);
}

interface SegmentedProps<T extends string> {
	/** Read to screen readers as the group's name. */
	legend: string;
	name: string;
	options: ReadonlyArray<{ value: T; label: string }>;
	value: T;
	onChange: (value: T) => void;
}

export function Segmented<T extends string>({
	legend,
	name,
	options,
	value,
	onChange,
}: SegmentedProps<T>) {
	return (
		<fieldset>
			<legend className="sr-only">{legend}</legend>
			<div className="inline-flex gap-0.5 rounded-lg border border-line bg-paper-deep/70 p-0.5">
				{options.map((option) => (
					<label
						key={option.value}
						className="rounded-md px-3 py-1.5 font-sans text-sm font-medium text-ink-faint transition-colors hover:text-ink has-checked:bg-card has-checked:text-ink has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-forest"
					>
						<input
							type="radio"
							name={name}
							value={option.value}
							checked={value === option.value}
							onChange={() => onChange(option.value)}
							className="sr-only"
						/>
						{option.label}
					</label>
				))}
			</div>
		</fieldset>
	);
}
