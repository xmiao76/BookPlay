import { memo } from "react";
import type { ChatItemKind } from "../../lib/playSession";
import { Avatar } from "../Avatar";
import { RichText } from "../RichText";

interface MessageItemProps {
	kind: ChatItemKind;
	speakerName: string;
	content: string;
	/** A player message whose turn failed. */
	unsent: boolean;
}

/**
 * One message in the story. Narration is plain italic prose, characters speak
 * from the left in a bubble, the player from the right. Inside a bubble an
 * action gets a line of its own, apart from the spoken words. Memoised on primitive
 * props so a streaming reply does not re-render the whole conversation.
 */
export const MessageItem = memo(function MessageItem({
	kind,
	speakerName,
	content,
	unsent,
}: MessageItemProps) {
	const text = content.trim();

	if (kind === "narrator") {
		return (
			<div className="mx-auto max-w-[38rem] px-1 sm:px-6">
				<span className="sr-only">Narrator: </span>
				<p className="font-serif text-[1.05rem] leading-[1.75] whitespace-pre-wrap text-ink-soft italic text-pretty [overflow-wrap:anywhere]">
					<RichText text={text} />
				</p>
			</div>
		);
	}

	if (kind === "player") {
		return (
			<div className="flex justify-end pl-10 sm:pl-24">
				<div className="max-w-full min-w-0">
					<span className="sr-only">You: </span>
					<p
						className={`rounded-2xl rounded-br-md bg-forest px-4 py-2.5 font-serif text-[1.02rem] leading-relaxed whitespace-pre-wrap text-paper not-italic [overflow-wrap:anywhere] ${unsent ? "opacity-60" : ""}`}
					>
						<RichText text={text} emphasisClassName="text-paper/80" separateDirections />
					</p>
					{unsent ? (
						<p className="mt-1 text-right font-sans text-xs text-rust">Not sent</p>
					) : null}
				</div>
			</div>
		);
	}

	return (
		<div className="flex items-start gap-3 pr-6 sm:pr-24">
			<Avatar name={speakerName} className="mt-5" />
			<div className="min-w-0">
				<p className="mb-1 font-sans text-xs font-semibold tracking-wide text-ink-faint">
					{speakerName}
				</p>
				<p className="inline-block rounded-2xl rounded-tl-md border border-line bg-card px-4 py-2.5 font-serif text-[1.02rem] leading-relaxed whitespace-pre-wrap text-ink not-italic shadow-soft [overflow-wrap:anywhere]">
					<RichText text={text} emphasisClassName="text-ink-soft" separateDirections />
				</p>
			</div>
		</div>
	);
});
