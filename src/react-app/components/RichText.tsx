import { memo } from "react";
import { splitRuns } from "../lib/stageDirections";

interface RichTextProps {
	text: string;
	/** Extra classes for the italic (narration / action) runs. */
	emphasisClassName?: string;
	/**
	 * Give stage directions (*she turns away*) a line of their own, apart from
	 * the words spoken around them. For speech bubbles; narration is all prose.
	 */
	separateDirections?: boolean;
}

/**
 * Renders the story's markdown-lite: text between *asterisks* is italic, the
 * rest is upright. An opening asterisk with no partner yet (a message that is
 * still streaming) keeps the remainder italic so it does not flip when the
 * closing one arrives. Put this inside a `whitespace-pre-wrap` element to keep
 * line breaks. Built from React nodes only; nothing is injected as HTML.
 */
export const RichText = memo(function RichText({
	text,
	emphasisClassName,
	separateDirections = false,
}: RichTextProps) {
	return (
		<>
			{splitRuns(text, separateDirections).map((run, index) => {
				if (run.kind === "upright") return <span key={index}>{run.text}</span>;
				return (
					<em
						key={index}
						className={run.kind === "direction" ? `block ${emphasisClassName ?? ""}` : emphasisClassName}
					>
						{run.text}
					</em>
				);
			})}
		</>
	);
});
