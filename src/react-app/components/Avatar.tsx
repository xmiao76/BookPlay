import { useState } from "react";
import { initials } from "../lib/format";
import { hashName } from "../lib/hash";

type Size = "sm" | "md" | "lg";

/** Muted disc colours; a name always lands on the same one. */
const DISCS: ReadonlyArray<{ bg: string; fg: string }> = [
	{ bg: "#2f4a3c", fg: "#f3ead6" },
	{ bg: "#7a2e2a", fg: "#f6ead8" },
	{ bg: "#22344f", fg: "#efe6d3" },
	{ bg: "#6b4e2e", fg: "#f4ead6" },
	{ bg: "#4a3d5c", fg: "#f1e9dc" },
	{ bg: "#a2542f", fg: "#fbf1de" },
	{ bg: "#2a4a52", fg: "#e9efe6" },
	{ bg: "#8a6d1f", fg: "#fbf3dc" },
];

const SIZES: Record<Size, string> = {
	sm: "size-7 text-[11px]",
	md: "size-9 text-[13px]",
	lg: "size-12 text-[17px]",
};

interface AvatarProps {
	name: string;
	size?: Size;
	/** Optional photo (the signed-in user's); falls back to the monogram if it fails. */
	src?: string | null;
	className?: string;
}

/** Monogram disc coloured from a hash of the name. Decorative: the name is always printed beside it. */
export function Avatar({ name, size = "md", src, className }: AvatarProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const shape = `inline-flex shrink-0 rounded-full ${SIZES[size]} ${className ?? ""}`;

	if (src && src !== failedSrc) {
		return (
			<img
				src={src}
				alt=""
				referrerPolicy="no-referrer"
				onError={() => setFailedSrc(src)}
				className={`${shape} object-cover`}
			/>
		);
	}

	const disc = DISCS[hashName(name) % DISCS.length];
	return (
		<span
			aria-hidden="true"
			className={`${shape} select-none items-center justify-center font-serif font-semibold`}
			style={{ backgroundColor: disc.bg, color: disc.fg }}
		>
			{initials(name)}
		</span>
	);
}
