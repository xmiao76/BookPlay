import { useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type {
	BookDetail,
	CharacterCard,
	CreatePlaythroughRequest,
	Persona,
	StoryMode,
} from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { signInPath } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { Avatar } from "../Avatar";
import { Button } from "../Button";
import { OptionCard } from "../Choice";
import { CheckIcon, PlusIcon } from "../icons";
import { Notice } from "../Notice";
import { PersonaDialog } from "./PersonaDialog";

type Selection = { kind: "character"; id: string } | { kind: "persona"; id: string } | null;

const TILE =
	"relative flex min-h-[4.25rem] items-center gap-3 rounded-xl border p-3 text-left transition-colors";
const TILE_IDLE = "border-line-strong bg-card hover:border-ink-faint";
const TILE_SELECTED = "border-forest bg-forest-tint";

function SelectedMark() {
	return (
		<span
			aria-hidden="true"
			className="absolute top-2 right-2 flex size-4 items-center justify-center rounded-full bg-forest text-paper"
		>
			<CheckIcon className="size-3" />
		</span>
	);
}

function Step({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section>
			<h2 className="font-serif text-xl">{title}</h2>
			<div className="mt-3">{children}</div>
		</section>
	);
}

function CharacterTile({
	character,
	selected,
	onSelect,
}: {
	character: CharacterCard;
	selected: boolean;
	onSelect: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={onSelect}
			className={`${TILE} ${selected ? TILE_SELECTED : TILE_IDLE}`}
		>
			<Avatar name={character.name} />
			<span className="min-w-0 pr-3">
				<span className="block truncate font-sans text-sm font-semibold text-ink">
					{character.name}
				</span>
				<span className="block truncate font-sans text-xs text-ink-faint">
					{character.category}
				</span>
			</span>
			{selected ? <SelectedMark /> : null}
		</button>
	);
}

/**
 * The "Play" tab: choose who to be and how the story runs, then begin.
 *
 * Visitors can make every choice; beginning sends them to sign in and back
 * here, with `as` (the character) and `mode` in the address so their choices
 * are still selected when they return.
 */
export function PlaySetup({ book }: { book: BookDetail }) {
	const navigate = useNavigate();
	const { user } = useAuth();
	const [params] = useSearchParams();
	// Personas belong to an account: a visitor has none, and nothing is fetched.
	const personas = useLoad(`personas:${user?.id ?? "guest"}`, (signal) =>
		user ? api.listPersonas(signal) : Promise.resolve({ personas: [] }),
	);
	const [selection, setSelection] = useState<Selection>(() => {
		const chosen = params.get("as");
		return chosen && book.characters.some((c) => c.id === chosen) ? { kind: "character", id: chosen } : null;
	});
	const [mode, setMode] = useState<StoryMode>(() => (params.get("mode") === "sandbox" ? "sandbox" : "arc"));
	const [dialogOpen, setDialogOpen] = useState(false);
	const [starting, setStarting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const personaList = personas.data?.personas ?? null;
	const character =
		selection?.kind === "character"
			? (book.characters.find((c) => c.id === selection.id) ?? null)
			: null;
	const persona =
		selection?.kind === "persona"
			? (personaList?.find((p) => p.id === selection.id) ?? null)
			: null;
	const ready = character !== null || persona !== null;

	function pickPersona(picked: Persona) {
		setSelection({ kind: "persona", id: picked.id });
		setDialogOpen(false);
	}

	async function begin() {
		if (!user) {
			// Only book characters can be carried through sign-in; personas need an account first.
			const back = character
				? `/books/${book.id}?as=${encodeURIComponent(character.id)}&mode=${mode}`
				: `/books/${book.id}`;
			navigate(signInPath(back));
			return;
		}
		let request: CreatePlaythroughRequest;
		if (character) request = { bookId: book.id, characterId: character.id, mode };
		else if (persona) request = { bookId: book.id, personaId: persona.id, mode };
		else return;

		setStarting(true);
		setError(null);
		try {
			const { playthrough } = await api.createPlaythrough(request);
			navigate(`/play/${playthrough.id}`);
		} catch (err) {
			setError(toApiError(err).message);
			setStarting(false);
		}
	}

	return (
		<div className="flex flex-col gap-9">
			<Step title="Who do you want to play as?">
				<div className="grid grid-cols-1 gap-2.5 min-[430px]:grid-cols-2 xl:grid-cols-3">
					<button
						type="button"
						aria-haspopup="dialog"
						aria-pressed={persona !== null}
						onClick={() => (user ? setDialogOpen(true) : navigate(signInPath(`/books/${book.id}`)))}
						className={`${TILE} ${persona ? TILE_SELECTED : "border-dashed border-line-strong hover:border-ink-faint"}`}
					>
						{persona ? (
							<Avatar name={persona.name} />
						) : (
							<span
								aria-hidden="true"
								className="flex size-9 shrink-0 items-center justify-center rounded-full border border-line-strong text-ink-soft"
							>
								<PlusIcon className="size-4" />
							</span>
						)}
						<span className="min-w-0 pr-3">
							<span className="block truncate font-sans text-sm font-semibold text-ink">
								{persona ? persona.name : "Persona"}
							</span>
							<span className="block truncate font-sans text-xs text-ink-faint">
								{persona ? "Your persona · Change" : user ? "A character of your own" : "Sign in to create your own"}
							</span>
						</span>
						{persona ? <SelectedMark /> : null}
					</button>

					{book.characters.map((item) => (
						<CharacterTile
							key={item.id}
							character={item}
							selected={character?.id === item.id}
							onSelect={() => setSelection({ kind: "character", id: item.id })}
						/>
					))}
				</div>

				<div aria-live="polite">
					{character || persona ? (
						<div className="mt-4 flex animate-rise gap-4 rounded-xl border border-line bg-card p-4">
							<Avatar name={(character ?? persona)?.name ?? ""} size="lg" />
							<div className="min-w-0">
								<p className="font-serif text-lg leading-tight">
									{(character ?? persona)?.name}
								</p>
								<p className="mt-0.5 font-sans text-xs text-ink-faint">
									{character ? character.category : "Your persona"}
								</p>
								<p className="mt-2 font-serif text-[15px] leading-relaxed whitespace-pre-line text-ink-soft text-pretty">
									{character ? character.summary : persona?.description}
								</p>
							</div>
						</div>
					) : null}
				</div>
			</Step>

			<Step title="Story mode">
				<div role="radiogroup" aria-label="Story mode" className="grid gap-2.5 sm:grid-cols-2">
					<OptionCard
						name="story-mode"
						value="arc"
						title="Book arc"
						description="Follow the story's narrative"
						checked={mode === "arc"}
						onSelect={() => setMode("arc")}
					/>
					<OptionCard
						name="story-mode"
						value="sandbox"
						title="Go off script"
						description="Free-form roleplay"
						checked={mode === "sandbox"}
						onSelect={() => setMode("sandbox")}
					/>
				</div>
			</Step>

			<Step title="Story input">
				<div role="radiogroup" aria-label="Story input" className="grid gap-2.5 sm:grid-cols-2">
					<OptionCard
						name="story-input"
						value="text"
						title="Text"
						description="Type freely"
						defaultChecked
					/>
					<OptionCard
						name="story-input"
						value="choices"
						title="Choices"
						description="Coming later"
						disabled
					/>
				</div>
			</Step>

			<div className="flex flex-col gap-3 border-t border-line pt-6">
				{error ? <Notice tone="error">{error}</Notice> : null}
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
					<Button
						variant="primary"
						size="lg"
						className="min-w-36"
						disabled={!ready}
						busy={starting}
						onClick={begin}
					>
						{user ? "Begin" : "Sign in to begin"}
					</Button>
					{!ready ? (
						<p className="font-sans text-sm text-ink-faint">Choose who you'll play to begin.</p>
					) : !user ? (
						<p className="font-sans text-sm text-ink-faint">
							Sign in with Google and you'll come straight back here to start.
						</p>
					) : null}
				</div>
			</div>

			{dialogOpen ? (
				<PersonaDialog
					personas={personaList}
					loadError={personas.error?.message ?? null}
					selectedId={persona?.id ?? null}
					onPick={pickPersona}
					onCreated={(created) => {
						personas.mutate((current) => ({ personas: [...current.personas, created] }));
						pickPersona(created);
					}}
					onDeleted={(id) => {
						personas.mutate((current) => ({
							personas: current.personas.filter((p) => p.id !== id),
						}));
						setSelection((current) =>
							current?.kind === "persona" && current.id === id ? null : current,
						);
					}}
					onClose={() => setDialogOpen(false)}
				/>
			) : null}
		</div>
	);
}
