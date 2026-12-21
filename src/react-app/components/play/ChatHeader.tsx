import type { PlaythroughSummary } from "../../../shared/types";
import { MODE_LABEL } from "../../lib/format";
import { Avatar } from "../Avatar";
import { Badge } from "../Badge";
import { ButtonLink, IconButton } from "../Button";
import { PanelIcon } from "../icons";
import { ProgressBar } from "../ProgressBar";
import { ReadingIndicator } from "./ReadingIndicator";

interface ChatHeaderProps {
	playthrough: PlaythroughSummary;
	serverTime: number;
	replyId?: string;
	/** Show the control that reopens the book panel (desktop, panel collapsed). */
	showPanelToggle: boolean;
	onOpenPanel: () => void;
}

/** Who you are playing, the mode, how far through the arc you are, and the way out. */
export function ChatHeader({ playthrough, serverTime, replyId, showPanelToggle, onOpenPanel }: ChatHeaderProps) {
	return (
		<header className="border-b border-line bg-paper">
			<div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-2.5 sm:px-6">
				{showPanelToggle ? (
					<IconButton label="Show book details" onClick={onOpenPanel} className="max-lg:hidden">
						<PanelIcon />
					</IconButton>
				) : null}
				<Avatar name={playthrough.playerName} />
				<div className="min-w-0 flex-1">
					<h1 className="truncate font-serif text-[1.05rem] leading-tight">
						<span className="sr-only">Playing as </span>
						{playthrough.playerName}
					</h1>
					<div className="mt-1 flex items-center gap-2">
						<Badge tone={playthrough.mode === "arc" ? "forest" : "gold"}>
							{MODE_LABEL[playthrough.mode]}
						</Badge>
						{playthrough.progress !== null ? (
							<ProgressBar
								value={playthrough.progress}
								label="Story progress"
								showValue
								className="w-28 max-w-full"
							/>
						) : null}
					</div>
				</div>
				<div className="flex shrink-0 items-center gap-4 max-sm:flex-col-reverse max-sm:gap-1.5">
					<ReadingIndicator id={playthrough.id} serverTime={serverTime} replyId={replyId} />
					<ButtonLink to={`/books/${playthrough.bookId}?tab=playthroughs`} size="sm">
						Close book
					</ButtonLink>
				</div>
			</div>
		</header>
	);
}
