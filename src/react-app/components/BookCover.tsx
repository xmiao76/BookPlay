import { useState } from "react";
import { hashName } from "../lib/hash";

interface Palette {
	bg: string;
	fg: string;
	accent: string;
}

/** Eight cloth-and-foil colourways. */
const PALETTES: ReadonlyArray<Palette> = [
	{ bg: "#2f4a3c", fg: "#f3ead6", accent: "#c9a85a" }, // forest and gilt
	{ bg: "#7a2e2a", fg: "#f6ead8", accent: "#e0b673" }, // oxblood
	{ bg: "#22344f", fg: "#efe6d3", accent: "#c8a55c" }, // navy
	{ bg: "#d9c9a3", fg: "#2b241b", accent: "#8a3b2c" }, // parchment
	{ bg: "#3d3a52", fg: "#f1e9dc", accent: "#d39a7c" }, // dusk
	{ bg: "#b5532f", fg: "#fbf1de", accent: "#2b241b" }, // terracotta
	{ bg: "#1f2a2a", fg: "#e9e1cf", accent: "#7fa58d" }, // ink
	{ bg: "#e7dcc3", fg: "#2f4a3c", accent: "#b28f45" }, // cream
];

type Motif = "bands" | "frame" | "sun" | "diagonal" | "arch" | "columns";

const MOTIFS: ReadonlyArray<Motif> = ["bands", "frame", "sun", "diagonal", "arch", "columns"];

/** Drawn on a 100×150 grid, stretched to the 2:3 cover. */
function MotifArt({ motif, palette }: { motif: Motif; palette: Palette }) {
	const { accent, bg } = palette;
	return (
		<svg
			viewBox="0 0 100 150"
			preserveAspectRatio="none"
			aria-hidden="true"
			focusable="false"
			className="absolute inset-0 size-full"
		>
			{motif === "bands" ? (
				<g fill={accent}>
					<rect x="0" y="0" width="100" height="17" />
					<rect x="0" y="20" width="100" height="1.2" />
					<rect x="0" y="128.8" width="100" height="1.2" />
					<rect x="0" y="133" width="100" height="17" />
				</g>
			) : null}
			{motif === "frame" ? (
				<g fill="none" stroke={accent}>
					<rect x="7.5" y="7.5" width="85" height="135" strokeWidth="1.3" />
					<rect x="10.5" y="10.5" width="79" height="129" strokeWidth="0.5" />
					<path d="M50 18l3.5 4.5-3.5 4.5-3.5-4.5z" fill={accent} stroke="none" />
					<path d="M50 123l3.5 4.5-3.5 4.5-3.5-4.5z" fill={accent} stroke="none" />
				</g>
			) : null}
			{motif === "sun" ? (
				<g>
					<circle cx="50" cy="112" r="22" fill={accent} />
					<g fill={bg}>
						<rect x="24" y="114" width="52" height="2.2" />
						<rect x="24" y="120" width="52" height="3.2" />
						<rect x="24" y="127" width="52" height="4.2" />
					</g>
					<rect x="12" y="140" width="76" height="1" fill={accent} />
				</g>
			) : null}
			{motif === "diagonal" ? (
				<g>
					<path d="M100 92V150H36Z" fill={accent} />
					<path d="M100 80 23 150" stroke={accent} strokeWidth="1" fill="none" />
				</g>
			) : null}
			{motif === "arch" ? (
				<g>
					<path d="M28 150V116a22 22 0 0 1 44 0V150Z" fill={accent} />
					<path
						d="M36 150V117a14 14 0 0 1 28 0V150"
						fill="none"
						stroke={bg}
						strokeWidth="1.2"
					/>
				</g>
			) : null}
			{motif === "columns" ? (
				<g fill={accent}>
					{[0, 1, 2, 3, 4, 5, 6].map((i) => (
						<rect key={i} x={11 + i * 12} y={i % 2 === 0 ? 108 : 116} width="6" height="42" />
					))}
				</g>
			) : null}
		</svg>
	);
}

type Size = "sm" | "md" | "lg" | "fluid";

const WIDTHS: Record<Size, string> = {
	sm: "w-14",
	md: "w-32",
	lg: "w-52",
	/** Fills its container (library grid). */
	fluid: "w-full",
};

/** Shorter titles are set larger. Sizes are in container-query units, so they scale with the cover. */
function titleSize(title: string): number {
	const length = title.trim().length;
	if (length <= 10) return 14;
	if (length <= 20) return 12;
	if (length <= 36) return 10;
	if (length <= 60) return 8.5;
	return 7;
}

interface BookCoverProps {
	title: string;
	author?: string | null;
	/**
	 * A picture made for this book. It fills the cover, with the title on a
	 * label over it. Without one (or until it loads, or if it fails to) the
	 * typeset cover is shown.
	 */
	imageUrl?: string | null;
	size?: Size;
	/** Hide from assistive tech when the title is printed right beside the cover. */
	decorative?: boolean;
	className?: string;
}

/** The label that carries the title over a picture: cream paper, dark ink, whatever the art. */
const PLATE = {
	paper: "rgba(248, 241, 226, 0.95)",
	ink: "#2a251f",
	rule: "rgba(42, 37, 31, 0.32)",
};

/**
 * A book's cover, always 2:3. With a picture, the picture fills it and the
 * title sits on a label; the words are typeset here rather than drawn into the
 * art, so they are always sharp and correctly spelled. Without one, palette
 * and motif come from a hash of the title.
 */
export function BookCover({
	title,
	author,
	imageUrl,
	size = "md",
	decorative = false,
	className,
}: BookCoverProps) {
	// Tracked by address, so a new picture for the same book gets a fresh try.
	const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const wantsArt = !!imageUrl && failedUrl !== imageUrl;
	const artShown = wantsArt && loadedUrl === imageUrl;

	const hash = hashName(title);
	const palette = PALETTES[hash % PALETTES.length];
	const motif = MOTIFS[(hash >>> 5) % MOTIFS.length];
	// Bands and frames leave the middle free; the other motifs sit in the lower half.
	const centred = motif === "bands" || motif === "frame";
	const label = author ? `Cover of ${title} by ${author}` : `Cover of ${title}`;

	return (
		<div
			role={decorative ? undefined : "img"}
			aria-label={decorative ? undefined : label}
			aria-hidden={decorative ? true : undefined}
			className={`@container relative aspect-[2/3] shrink-0 overflow-hidden rounded-[3px_6px_6px_3px] shadow-book ${WIDTHS[size]} ${className ?? ""}`}
			style={{ backgroundColor: palette.bg, color: palette.fg }}
		>
			{artShown ? null : (
				<>
					<MotifArt motif={motif} palette={palette} />
					<div
						aria-hidden="true"
						className={`absolute inset-0 flex flex-col ${centred ? "items-center justify-center text-center" : ""}`}
						style={{ padding: centred ? "0 15cqw" : "17cqw 11cqw 0 13cqw" }}
					>
						<span
							className="font-serif font-semibold text-balance [overflow-wrap:anywhere]"
							style={{ fontSize: `${titleSize(title)}cqw`, lineHeight: 1.08 }}
						>
							{title}
						</span>
						{author && size !== "sm" ? (
							<span
								className="font-sans uppercase"
								style={{
									marginTop: "7cqw",
									fontSize: "4.4cqw",
									lineHeight: 1.3,
									letterSpacing: "0.14em",
									opacity: 0.85,
								}}
							>
								{author}
							</span>
						) : null}
					</div>
				</>
			)}
			{wantsArt ? (
				<img
					src={imageUrl}
					alt=""
					decoding="async"
					draggable={false}
					onLoad={() => setLoadedUrl(imageUrl)}
					onError={() => setFailedUrl(imageUrl)}
					className={`absolute inset-0 size-full object-cover ${artShown ? "" : "opacity-0"}`}
				/>
			) : null}
			{/* The smallest covers are thumbnails: the picture alone, with the title printed beside them. */}
			{artShown && size !== "sm" ? (
				<div
					aria-hidden="true"
					className="absolute flex flex-col items-center justify-center text-center"
					style={{
						// The art keeps this band calm for the label (see the cover prompt).
						top: "16cqw",
						left: "10cqw",
						right: "7cqw",
						minHeight: "36cqw",
						padding: "5cqw 5cqw 5.5cqw",
						backgroundColor: PLATE.paper,
						color: PLATE.ink,
						outline: `0.4cqw solid ${PLATE.rule}`,
						outlineOffset: "-1.6cqw",
						boxShadow: "0 0.6cqw 2.4cqw rgba(0, 0, 0, 0.28)",
					}}
				>
					<span
						className="font-serif font-semibold text-balance [overflow-wrap:anywhere]"
						style={{ fontSize: `${titleSize(title) * 0.78}cqw`, lineHeight: 1.1 }}
					>
						{title}
					</span>
					{author ? (
						<span
							className="font-sans uppercase"
							style={{ marginTop: "3.2cqw", fontSize: "3.6cqw", lineHeight: 1.3, letterSpacing: "0.14em", opacity: 0.8 }}
						>
							{author}
						</span>
					) : null}
				</div>
			) : null}
			{/* Spine: a shaded hinge down the left edge. */}
			<div aria-hidden="true" className="absolute inset-y-0 left-0 w-[4.5%] bg-black/15" />
			<div aria-hidden="true" className="absolute inset-y-0 left-[4.5%] w-px bg-white/20" />
		</div>
	);
}
