// The context usage plugin's page components: the chip in the composer's footer row, the Context pane beside the
// conversation, and the dashboard both show. The dashboard reads the conversation's view (entries and the spend
// ledger), the conversation's model choice and the offered models' context windows; it follows the view live.

import { Button, CopyButton, Input } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ConversationChoice, type EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, EntryRecord, Held } from "@earendil-works/pi-roam/v1/web";
import { useAction, useCommand, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
	analyzeContext,
	type Breakdown,
	type CategoryKey,
	type CategoryStat,
	type ContextEvent,
	eventsOf,
	type Item,
	type Step,
	timelineOf,
	treemapOf,
} from "./context-analysis.ts";
import {
	cacheHitRate,
	contextFigures,
	formatCost,
	formatTokens,
	percentOf,
	promptOf,
	type UsageLedger,
} from "./context-figures.ts";
import styles from "./context-view.module.css";
import { ContextPane, ShowContextCommand } from "./contract.web.ts";
import { messages } from "./messages.ts";

/** What the chip and the dashboard read of the conversation: its view (entries and the spend ledger). */
const VIEW = ["view"] as const;

/** How many pages of earlier entries the dashboard loads at most for the active context (100 entries a page). */
const MAX_PAGES = 10;
/** What they read of the model choice: the conversation's own model. */
const MODEL = ["model"] as const;

/** The treemap's height in pixels (its width is the card's). */
const TREEMAP_HEIGHT = 232;

/** One colour for each kind of thing a context holds, for the bars, the swatches and the category rows. */
const CATEGORY_COLOR: Readonly<Record<CategoryKey, string>> = {
	system: "#8b95a5",
	skills: "#0d9488",
	tools: "#8b5cf6",
	mcp: "#d946ef",
	user: "#3b82f6",
	assistant: "#22c55e",
	thinking: "#14b8a6",
	calls: "#f59e0b",
	results: "#f97316",
	images: "#ec4899",
};

/** The message key of each kind of thing a context holds. */
const CATEGORY_MESSAGE = {
	system: "catSystem",
	skills: "catSkills",
	tools: "catTools",
	mcp: "catMcp",
	user: "catUser",
	assistant: "catAssistant",
	thinking: "catThinking",
	calls: "catCalls",
	results: "catResults",
	images: "catImages",
} as const;

/** The message key of each event's kind. */
const EVENT_MESSAGE = {
	compact: "eventCompact",
	reset: "eventReset",
	prompt: "eventPrompt",
	model: "eventModel",
	error: "eventError",
} as const;

/** A glyph and a colour for each event's kind, for the events rail. */
const EVENT_LOOK: Readonly<Record<ContextEvent["kind"], { readonly glyph: string; readonly color: string }>> = {
	compact: { glyph: "⇣", color: "#8b5cf6" },
	reset: { glyph: "↺", color: "#6b7280" },
	prompt: { glyph: "✎", color: "#3b82f6" },
	model: { glyph: "⇄", color: "#14b8a6" },
	error: { glyph: "!", color: "#ef4444" },
};

/** A custom property for an inline style (`--ctx-color`, `--occ`, `--i`). */
function cssVar(name: string, value: string | number): CSSProperties {
	return { [name]: value } as CSSProperties;
}

/** The conversation's view from a ready hold: `null` for a conversation that isn't there. */
function viewOf(hold: { readonly data: { readonly view: unknown } }): ConversationView | null | undefined {
	return hold.data.view as ConversationView | null | undefined;
}

/** The context window of the model the conversation names among the offered models. */
function windowOf(
	rows:
		| readonly {
				readonly provider: string;
				readonly models: readonly { readonly model: string; readonly contextWindow: number }[];
		  }[]
		| undefined,
	provider: string | undefined,
	model: string | undefined,
): number | undefined {
	if (rows === undefined || provider === undefined || model === undefined) return undefined;
	return rows.find((row) => row.provider === provider)?.models.find((info) => info.model === model)?.contextWindow;
}

/** The width of a box, followed as it resizes (0 before the first layout). */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
	const ref = useRef<T>(null);
	const [width, setWidth] = useState(0);
	useEffect(() => {
		const element = ref.current;
		if (element === null) return;
		const update = () => setWidth(element.clientWidth);
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return [ref, width];
}

/** The chip in the composer's footer row: "Context 32%" (or "Context –" while the view loads); a press opens the pane. */
export function ContextChip({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW);
	const own = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const offered = useSessionModels(session, "own");
	const side = useSessionSide();
	const openMenu = useOpenCommandMenu();
	const open = () => {
		if (side !== undefined) {
			side.open(ContextPane, undefined, { focus: true });
			return;
		}
		openMenu?.({ title: t("panelTitle"), page: <ContextDashboard conversation={conversation} session={session} /> });
	};
	useCommand(ShowContextCommand, open);
	const { label, title } = (() => {
		if (hold.kind !== "ready") return { label: t("chipUnknown"), title: t("chipUnknownTitle") };
		const view = viewOf(hold.held);
		if (view === null || view === undefined) return { label: t("chipUnknown"), title: t("chipUnknownTitle") };
		const ledger = view.docs["pi.usage"] as unknown as UsageLedger | undefined;
		const figures = contextFigures(view.entries, ledger);
		const choice = own.kind === "ready" ? own.held.data.model : undefined;
		const window = windowOf(offered.kind === "ready" ? offered.rows : undefined, choice?.provider, choice?.model);
		const percent = percentOf(figures.context, window);
		const used = formatTokens(figures.context);
		if (percent === undefined || window === undefined) {
			return { label: t("chipUnknown"), title: t("windowUnknown", used) };
		}
		return { label: t("chipLabel", percent), title: t("chipTitle", used, formatTokens(window), percent) };
	})();
	return (
		<Button
			className={styles.footerChip}
			data-context-chip=""
			density="compact"
			hierarchy="tertiary"
			title={title}
			onClick={open}
		>
			{label}
		</Button>
	);
}

/** The Context pane beside the conversation (a side entry of the session's area). */
export function ContextPaneView({ session, conversation }: SidePartProps<undefined>) {
	return <ContextDashboard conversation={conversation} session={session} />;
}

/** The context dashboard: its hold of the conversation, the model and the window, over its body. */
export function ContextDashboard({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW);
	const own = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const offered = useSessionModels(session, "own");
	if (hold.kind === "loading") return <Notice text={t("loading")} />;
	if (hold.kind === "unavailable") return <Notice text={hold.why ?? t("unavailable")} />;
	if (hold.kind === "failed") return <Notice text={t("failed", hold.error)} />;
	const view = viewOf(hold.held);
	if (view === null) return <Notice text={t("noConversation")} />;
	if (view === undefined) return <Notice text={t("loading")} />;
	const choice = own.kind === "ready" ? own.held.data.model : undefined;
	const window = windowOf(offered.kind === "ready" ? offered.rows : undefined, choice?.provider, choice?.model);
	const modelLabel = choice == null ? undefined : `${choice.provider} / ${choice.model}`;
	return <DashboardBody held={hold.held} modelLabel={modelLabel} view={view} window={window} />;
}

/** A line of text standing alone (loading, a refusal, a failure). */
function Notice({ text }: { readonly text: string }) {
	return <div className={styles.notice}>{text}</div>;
}

/** The entries of `lists` merged by id, oldest first. */
function mergeById(...lists: readonly (readonly EntryRecord[])[]): readonly EntryRecord[] {
	const byId = new Map<number, EntryRecord>();
	for (const list of lists) for (const entry of list) byId.set(entry.id, entry);
	return [...byId.values()].sort((a, b) => a.id - b.id);
}

/**
 * The id below which entries are missing for the active context: entries before the newest head marker's first kept
 * entry are not part of it; without a marker, every older entry is. `undefined` once nothing needed is missing.
 */
function missingBelow(sorted: readonly EntryRecord[]): number | undefined {
	const oldest = sorted[0];
	if (oldest === undefined) return undefined;
	for (let index = sorted.length - 1; index >= 0; index--) {
		const marker = sorted[index]!;
		if (marker.head !== undefined) return oldest.id <= marker.head ? undefined : oldest.id - 1;
	}
	return oldest.id > 1 ? oldest.id - 1 : undefined;
}

/** What the dashboard loaded of the entries older than the view's window. */
type OlderState = {
	readonly entries: readonly EntryRecord[];
	readonly done: boolean;
	readonly truncated: boolean;
};

/** The dashboard's cards over a conversation's view. */
function DashboardBody({
	held,
	view,
	window,
	modelLabel,
}: {
	readonly held: Held<typeof AgentConversation>;
	readonly view: ConversationView;
	readonly window: number | undefined;
	readonly modelLabel: string | undefined;
}) {
	const entries = view.entries as readonly EntryRecord[];
	const ledger = view.docs["pi.usage"] as unknown as UsageLedger | undefined;
	const action = useAction(held);
	const [older, setOlder] = useState<OlderState>({ entries: [], done: false, truncated: false });
	const latest = useRef({ entries, older });
	latest.current = { entries, older };
	const oldest = entries[0]?.id;
	useEffect(() => {
		if (older.done || oldest === undefined) return;
		let cancelled = false;
		const reader = held.can.read;
		if (reader === undefined) return;
		const load = async () => {
			const known = new Map<number, EntryRecord>();
			for (const entry of latest.current.older.entries) known.set(entry.id, entry);
			for (const entry of latest.current.entries) known.set(entry.id, entry);
			const collected: EntryRecord[] = [];
			let pages = 0;
			let complete = false;
			while (!cancelled && pages < MAX_PAGES) {
				const target = missingBelow([...known.values()].sort((a, b) => a.id - b.id));
				if (target === undefined) {
					complete = true;
					break;
				}
				const query: EntriesQuery = {
					maxEntry: target as unknown as EntriesQuery["maxEntry"],
					order: "descending",
					limit: 100,
				};
				const result = await action.run((context) => reader.entries(query, context));
				if (result.kind !== "done") break;
				const page = result.value as { readonly items: readonly EntryRecord[]; readonly more: boolean };
				let added = 0;
				for (const item of page.items) {
					if (known.has(item.id)) continue;
					known.set(item.id, item);
					collected.push(item);
					added++;
				}
				pages++;
				if (!page.more || added === 0) {
					complete = true;
					break;
				}
			}
			if (cancelled) return;
			setOlder((previous) => ({
				entries: collected.length === 0 ? previous.entries : mergeById(previous.entries, collected),
				done: true,
				truncated: !complete,
			}));
		};
		void load();
		return () => {
			cancelled = true;
		};
	}, [action, held, oldest, older.done]);
	const allEntries = useMemo(() => mergeById(older.entries, entries), [older.entries, entries]);
	const figures = useMemo(() => contextFigures(allEntries, ledger), [allEntries, ledger]);
	const [pick, setPick] = useState<Step | null>(null);
	const [highlight, setHighlight] = useState<CategoryKey | null>(null);
	const breakdown = useMemo(
		() => analyzeContext(allEntries, pick === null ? undefined : { upto: pick.entryId }),
		[allEntries, pick],
	);
	const steps = useMemo(() => timelineOf(allEntries, figures.context), [allEntries, figures.context]);
	const events = useMemo(() => eventsOf(allEntries), [allEntries]);
	const truncated = older.truncated;
	return (
		<div className={styles.dashboard} data-context-dashboard="">
			<OverviewCard
				breakdown={breakdown}
				cssVarIndex={0}
				entries={entries.length}
				figures={figures}
				highlight={highlight}
				modelLabel={modelLabel}
				onHighlight={setHighlight}
				truncated={truncated}
				window={window}
			/>
			<CompositionCard
				breakdown={breakdown}
				cssVarIndex={1}
				highlight={highlight}
				onBack={() => setPick(null)}
				onHighlight={setHighlight}
				picked={pick}
				showBack={pick !== null}
			/>
			<TimelineCard cssVarIndex={2} onPick={setPick} pick={pick} steps={steps} window={window} />
			<EventsCard cssVarIndex={3} events={events} />
		</div>
	);
}

/** A card's frame: its gradient badge, title and trailing controls. */
function Card({
	badge,
	children,
	index,
	trailing,
	title,
}: {
	readonly badge: string;
	readonly children: ReactNode;
	readonly index: number;
	readonly trailing?: ReactNode;
	readonly title: string;
}) {
	return (
		<section className={styles.card} style={cssVar("--i", index)}>
			<header className={styles.head}>
				<span aria-hidden="true" className={styles.badge}>
					{badge}
				</span>
				<span className={styles.title}>{title}</span>
				<span className={styles.headSpacer} />
				{trailing}
			</header>
			{children}
		</section>
	);
}

/** One ring of the occupancy donut: the categories' arcs over the window's track. */
function Donut({
	categories,
	centerLabel,
	centerValue,
	highlight,
	onHighlight,
	total,
}: {
	readonly categories: readonly CategoryStat[];
	readonly centerLabel: string | undefined;
	readonly centerValue: string;
	readonly highlight: CategoryKey | null;
	readonly onHighlight: (key: CategoryKey | null) => void;
	readonly total: number;
}) {
	const { t } = useMessages(messages);
	const sum = Math.max(1, total);
	const shown = categories.filter((category) => category.tokens > 0);
	const gap = shown.length > 1 ? 0.6 : 0;
	let acc = 0;
	const pickKey = (target: EventTarget | null): CategoryKey | null => {
		const key = target instanceof Element ? target.getAttribute("data-key") : null;
		return key !== null && key in CATEGORY_COLOR ? (key as CategoryKey) : null;
	};
	return (
		<div className={`${styles.donutWrap}${highlight !== null ? ` ${styles.donutDim}` : ""}`}>
			<svg
				aria-label={t("cardComposition")}
				className={styles.donut}
				height={128}
				role="img"
				viewBox="0 0 42 42"
				width={128}
				onPointerLeave={() => onHighlight(null)}
				onPointerOver={(event) => {
					const key = pickKey(event.target);
					if (key !== null) onHighlight(key);
				}}
			>
				<circle className={styles.donutTrack} cx={21} cy={21} r={15.9155} />
				{shown.map((category) => {
					const share = (category.tokens / sum) * 100;
					const start = acc;
					acc += share;
					const length = Math.max(0.2, share - gap);
					return (
						<circle
							className={`${styles.donutSeg}${highlight === category.key ? ` ${styles.donutSegOn}` : ""}`}
							cx={21}
							cy={21}
							data-key={category.key}
							key={category.key}
							r={15.9155}
							stroke={CATEGORY_COLOR[category.key]}
							strokeDasharray={`${length} ${100 - length}`}
							strokeDashoffset={-start}
						/>
					);
				})}
			</svg>
			<div className={styles.donutCenter}>
				<span className={styles.donutValue}>{centerValue}</span>
				{centerLabel !== undefined && <span className={styles.donutLabel}>{centerLabel}</span>}
			</div>
		</div>
	);
}

/** One labelled figure in the stat grid. */
function Tile({
	children,
	label,
	value,
}: {
	readonly children?: ReactNode;
	readonly label: string;
	readonly value: string;
}) {
	return (
		<div className={styles.tile} title={`${label}: ${value}`}>
			<span className={styles.tileLabel}>{label}</span>
			<span className={styles.tileValue}>{value}</span>
			{children}
		</div>
	);
}

/** The overview card: how full the window is now, the newest request, the spend and what the context counts. */
function OverviewCard({
	breakdown,
	cssVarIndex,
	entries,
	figures,
	highlight,
	modelLabel,
	onHighlight,
	truncated,
	window,
}: {
	readonly breakdown: Breakdown;
	readonly cssVarIndex: number;
	readonly entries: number;
	readonly figures: ReturnType<typeof contextFigures>;
	readonly highlight: CategoryKey | null;
	readonly modelLabel: string | undefined;
	readonly onHighlight: (key: CategoryKey | null) => void;
	readonly truncated: boolean;
	readonly window: number | undefined;
}) {
	const { t } = useMessages(messages);
	const percent = percentOf(figures.context, window);
	const used = formatTokens(figures.context);
	const last = figures.last;
	const spent = figures.spent;
	const hit = last === undefined ? undefined : cacheHitRate(last);
	const occupancy = percent === undefined ? 0 : Math.min(100, percent);
	const color = occupancy >= 85 ? "#ef4444" : occupancy >= 60 ? "#f59e0b" : "#3b82f6";
	const tokensOfCategory = (key: CategoryKey) =>
		breakdown.categories.find((category) => category.key === key)?.tokens ?? 0;
	const tools =
		(breakdown.categories.find((category) => category.key === "tools")?.items ?? 0) +
		(breakdown.categories.find((category) => category.key === "mcp")?.items ?? 0);
	const focused = highlight === null ? undefined : breakdown.categories.find((category) => category.key === highlight);
	const share = focused === undefined ? 0 : breakdown.tokens > 0 ? (focused.tokens / breakdown.tokens) * 100 : 0;
	return (
		<Card badge="◎" index={cssVarIndex} title={t("cardOverview")}>
			<div className={styles.hero}>
				<Donut
					categories={breakdown.categories}
					centerLabel={
						focused !== undefined
							? t(CATEGORY_MESSAGE[focused.key])
							: window === undefined
								? undefined
								: `${used} / ${formatTokens(window)}`
					}
					centerValue={
						focused !== undefined || percent === undefined
							? formatTokens(focused?.tokens ?? figures.context)
							: `${percent}%`
					}
					highlight={highlight}
					onHighlight={onHighlight}
					total={breakdown.tokens}
				/>
				<div className={styles.heroSide}>
					<div className={styles.stepRow}>
						<span className={styles.stepKind}>{used}</span>
						<span className={styles.note}>
							{window === undefined
								? t("windowUnknown", used)
								: t("ofWindow", used, formatTokens(window), percent ?? 0)}
						</span>
					</div>
					{window !== undefined && (
						<>
							<div
								aria-label={t("cardOverview")}
								aria-valuemax={100}
								aria-valuemin={0}
								aria-valuenow={occupancy}
								className={styles.windowBar}
								role="progressbar"
								style={cssVar("--occ", color)}
							>
								<div className={styles.windowFill} style={{ width: `${occupancy}%` }} />
							</div>
							<span className={styles.note}>
								{t("left", formatTokens(Math.max(0, window - figures.context)))}
							</span>
						</>
					)}
					<span className={`${styles.note} ${styles.focusLine}`}>
						{focused === undefined
							? "\u00a0"
							: t(
									"ofWindowShort",
									formatTokens(focused.tokens),
									`${Math.round(share)}% · ${t("itemsCount", focused.items)}`,
								)}
					</span>
					<span className={styles.note}>{t("sizeNote")}</span>
					{truncated && <span className={styles.note}>{t("olderNotLoaded", entries)}</span>}
				</div>
			</div>
			<div className={styles.grid}>
				{last === undefined ? (
					<Tile label={t("promptTotal")} value="–" />
				) : (
					<>
						<Tile label={t("promptTotal")} value={formatTokens(promptOf(last))} />
						<Tile label={t("input")} value={formatTokens(last.input)} />
						<Tile label={t("cacheRead")} value={formatTokens(last.cacheRead)} />
						<Tile label={t("cacheWrite")} value={formatTokens(last.cacheWrite)} />
						<Tile label={t("output")} value={formatTokens(last.output)} />
						<Tile label={t("cacheHit")} value={hit === undefined ? "–" : `${Math.round(hit * 100)}%`}>
							{hit !== undefined && (
								<div className={styles.meter}>
									<div className={styles.meterFill} style={{ width: `${Math.round(hit * 100)}%` }} />
								</div>
							)}
						</Tile>
					</>
				)}
			</div>
			{last === undefined && <span className={styles.note}>{t("noUsage")}</span>}
			<div className={styles.grid}>
				{spent !== undefined && <Tile label={t("spent")} value={formatCost(spent.cost.total)} />}
				{spent !== undefined && <Tile label={t("statSpentTokens")} value={formatTokens(spent.totalTokens)} />}
				<Tile label={t("statEntries")} value={formatTokens(entries)} />
				<Tile label={t("statMessages")} value={formatTokens(breakdown.messages)} />
				<Tile label={t("statTools")} value={formatTokens(tools)} />
				<Tile label={t("catSkills")} value={formatTokens(tokensOfCategory("skills"))} />
				<Tile label={t("catMcp")} value={formatTokens(tokensOfCategory("mcp"))} />
				<Tile label={t("statImages")} value={formatTokens(breakdown.images)} />
			</div>
			{modelLabel !== undefined && (
				<span className={styles.note}>
					{t("model")}: {modelLabel}
				</span>
			)}
		</Card>
	);
}

/** The stacked bar of a breakdown: one band per category with tokens, in the bar's order. */
function StackedBar({
	categories,
	highlight,
	onHighlight,
	onPick,
	total,
}: {
	readonly categories: readonly CategoryStat[];
	readonly highlight: CategoryKey | null;
	readonly onHighlight: (key: CategoryKey | null) => void;
	readonly onPick: (key: CategoryKey) => void;
	readonly total: number;
}) {
	const { t } = useMessages(messages);
	const sum = Math.max(1, total);
	return (
		<div className={styles.stack}>
			{categories
				.filter((category) => category.tokens > 0)
				.map((category) => (
					<button
						aria-label={`${t(CATEGORY_MESSAGE[category.key])}: ${formatTokens(category.tokens)}`}
						className={`${styles.seg}${highlight === category.key ? ` ${styles.segOn}` : ""}`}
						key={category.key}
						onClick={() => onPick(category.key)}
						onMouseEnter={() => onHighlight(category.key)}
						onMouseLeave={() => onHighlight(null)}
						style={{
							...cssVar("--ctx-color", CATEGORY_COLOR[category.key]),
							width: `${(category.tokens / sum) * 100}%`,
						}}
						title={`${t(CATEGORY_MESSAGE[category.key])}: ${formatTokens(category.tokens)}`}
						type="button"
					/>
				))}
		</div>
	);
}

/** The subtitle's badge: MCP tools and skills get a tint of their own. */
function subtitleClass(subtitle: string | undefined): string {
	if (subtitle === undefined) return "";
	if (subtitle.includes("MCP")) return styles.itemSubMcp ?? "";
	if (subtitle.includes("skills")) return styles.itemSubSkill ?? "";
	return "";
}

/** One item's row: its title, subtitle and tokens, opening into its text. */
function ItemRow({
	color,
	expanded,
	item,
	onToggle,
}: {
	readonly color: string;
	readonly expanded: boolean;
	readonly item: Item;
	readonly onToggle: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={`${styles.item}${item.isError === true ? ` ${styles.itemError}` : ""}`}>
			<button
				aria-expanded={expanded}
				className={`${styles.itemHead}${expanded ? ` ${styles.itemOpen}` : ""}`}
				onClick={onToggle}
				style={cssVar("--ctx-color", color)}
				type="button"
			>
				<span className={styles.itemTitle}>{item.title}</span>
				{item.subtitle !== undefined && (
					<span className={`${styles.itemSub}${subtitleClass(item.subtitle)}`}>{item.subtitle}</span>
				)}
				<span className={styles.itemTokens}>{formatTokens(item.tokens)}</span>
			</button>
			{expanded && (
				<div className={styles.itemBody}>
					{item.text}
					<div className={styles.itemBodyFoot}>
						<CopyButton aria-label={t("copy")} density="compact" value={item.text} />
					</div>
				</div>
			)}
		</div>
	);
}

/** The map view: the items as a treemap, each block sized by tokens and coloured by category. */
function TreemapView({
	expanded,
	items,
	onToggle,
}: {
	readonly expanded: string | null;
	readonly items: readonly Item[];
	readonly onToggle: (id: string) => void;
}) {
	const [box, width] = useWidth<HTMLDivElement>();
	const rects = useMemo(() => treemapOf(items, width > 0 ? width : 360, TREEMAP_HEIGHT), [items, width]);
	return (
		<div className={styles.treemap} ref={box} style={{ height: TREEMAP_HEIGHT }}>
			{rects.map(({ item, x, y, width: w, height: h }) => {
				const innerWidth = Math.max(0, w - 2);
				const innerHeight = Math.max(0, h - 2);
				return (
					<button
						className={`${styles.tmTile}${expanded === item.id ? ` ${styles.tmTileOn}` : ""}`}
						key={item.id}
						onClick={() => onToggle(item.id)}
						style={{
							...cssVar("--ctx-color", CATEGORY_COLOR[item.category]),
							left: x + 1,
							top: y + 1,
							width: innerWidth,
							height: innerHeight,
						}}
						title={`${item.title} · ${formatTokens(item.tokens)}`}
						type="button"
					>
						{innerWidth >= 44 && innerHeight >= 24 && <span className={styles.tmTitle}>{item.title}</span>}
						{innerWidth >= 44 && innerHeight >= 40 && (
							<span className={styles.tmTokens}>{formatTokens(item.tokens)}</span>
						)}
					</button>
				);
			})}
		</div>
	);
}

/** The composition card: the stacked bar, the legend chips, the category rows (list) or the treemap (map). */
function CompositionCard({
	breakdown,
	cssVarIndex,
	highlight,
	onBack,
	onHighlight,
	picked,
	showBack,
}: {
	readonly breakdown: Breakdown;
	readonly cssVarIndex: number;
	readonly highlight: CategoryKey | null;
	readonly onBack: () => void;
	readonly onHighlight: (key: CategoryKey | null) => void;
	readonly picked: Step | null;
	readonly showBack: boolean;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<ReadonlySet<CategoryKey>>(() => new Set<CategoryKey>());
	const [filter, setFilter] = useState("");
	const [expanded, setExpanded] = useState<string | null>(null);
	const [view, setView] = useState<"list" | "map">("list");
	const needle = filter.trim().toLowerCase();
	const matches = (item: Item) =>
		needle === "" || item.title.toLowerCase().includes(needle) || item.text.toLowerCase().includes(needle);
	const matchedItems = breakdown.items.filter(matches);
	const itemsOf = (key: CategoryKey) => matchedItems.filter((item) => item.category === key);
	const matched = matchedItems.length;
	const toggle = (key: CategoryKey) =>
		setOpen((previous) => {
			const next = new Set(previous);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	const expandedItem = expanded === null ? undefined : breakdown.items.find((item) => item.id === expanded);
	const openFromBar = (key: CategoryKey) => {
		setOpen((previous) => new Set(previous).add(key));
		setView("list");
	};
	const toggleExpanded = (id: string) => setExpanded((previous) => (previous === id ? null : id));
	return (
		<Card
			badge="▤"
			index={cssVarIndex}
			title={t("cardComposition")}
			trailing={
				showBack ? (
					<Button density="compact" hierarchy="tertiary" onClick={onBack}>
						{t("backToLive")}
					</Button>
				) : undefined
			}
		>
			<div className={styles.toolbar}>
				<span className={styles.note}>
					{picked !== null
						? t("atStep", picked.index, formatTokens(picked.tokens))
						: t("compositionTotal", formatTokens(breakdown.tokens))}
				</span>
				<span className={styles.headSpacer} />
				<Button
					density="compact"
					hierarchy={view === "list" ? "secondary" : "tertiary"}
					onClick={() => setView("list")}
				>
					{t("viewList")}
				</Button>
				<Button
					density="compact"
					hierarchy={view === "map" ? "secondary" : "tertiary"}
					onClick={() => setView("map")}
				>
					{t("viewTreemap")}
				</Button>
			</div>
			<StackedBar
				categories={breakdown.categories}
				highlight={highlight}
				onHighlight={onHighlight}
				onPick={openFromBar}
				total={breakdown.tokens}
			/>
			<div className={styles.chips}>
				{breakdown.categories
					.filter((category) => category.tokens > 0)
					.map((category) => (
						<button
							className={`${styles.chip}${highlight === category.key ? ` ${styles.chipOn}` : ""}`}
							key={category.key}
							onClick={() => toggle(category.key)}
							onMouseEnter={() => onHighlight(category.key)}
							onMouseLeave={() => onHighlight(null)}
							style={cssVar("--ctx-color", CATEGORY_COLOR[category.key])}
							type="button"
						>
							<span className={styles.chipDot} />
							{t(CATEGORY_MESSAGE[category.key])}
							<span className={styles.chipValue}>
								{breakdown.tokens > 0 ? `${Math.round((category.tokens / breakdown.tokens) * 100)}%` : "0%"}
							</span>
						</button>
					))}
			</div>
			<Input
				aria-label={t("filterPlaceholder")}
				placeholder={t("filterPlaceholder")}
				value={filter}
				onChange={(event) => setFilter(event.currentTarget.value)}
			/>
			{needle !== "" && (
				<span className={styles.note}>{matched === 0 ? t("filterEmpty") : t("itemsCount", matched)}</span>
			)}
			{view === "map" ? (
				<>
					{matchedItems.length === 0 ? (
						<span className={styles.note}>{t("filterEmpty")}</span>
					) : (
						<TreemapView expanded={expanded} items={matchedItems} onToggle={toggleExpanded} />
					)}
					{expandedItem !== undefined ? (
						<div className={styles.itemBody}>
							{expandedItem.title} · {formatTokens(expandedItem.tokens)}
							{"\n\n"}
							{expandedItem.text}
							<div className={styles.itemBodyFoot}>
								<CopyButton aria-label={t("copy")} density="compact" value={expandedItem.text} />
							</div>
						</div>
					) : (
						<span className={styles.note}>{t("treemapHint")}</span>
					)}
				</>
			) : (
				<div className={styles.cats}>
					{breakdown.categories.map((category) => {
						const items = itemsOf(category.key);
						if (needle !== "" && items.length === 0) return null;
						const isOpen = open.has(category.key) || needle !== "";
						const share = breakdown.tokens > 0 ? Math.round((category.tokens / breakdown.tokens) * 100) : 0;
						const color = CATEGORY_COLOR[category.key];
						return (
							<div
								className={`${styles.cat}${isOpen ? ` ${styles.catOpen}` : ""}`}
								key={category.key}
								style={cssVar("--ctx-color", color)}
							>
								<button
									aria-expanded={isOpen}
									className={styles.catHead}
									onClick={() => toggle(category.key)}
									onMouseEnter={() => onHighlight(category.key)}
									onMouseLeave={() => onHighlight(null)}
									type="button"
								>
									<span className={styles.catDot} />
									<span className={styles.catName}>{t(CATEGORY_MESSAGE[category.key])}</span>
									<span className={styles.catMeter}>
										<span className={styles.catMeterFill} style={{ width: `${share}%` }} />
									</span>
									<span className={styles.catValue}>
										{formatTokens(category.tokens)} · {share}%
									</span>
									<span className={styles.catValue}>{t("itemsCount", category.items)}</span>
									<svg
										aria-hidden="true"
										className={`${styles.chev}${isOpen ? ` ${styles.chevOpen}` : ""}`}
										viewBox="0 0 12 12"
									>
										<path
											d="M4.2 2.4 7.8 6l-3.6 3.6"
											fill="none"
											stroke="currentColor"
											strokeLinecap="round"
											strokeLinejoin="round"
											strokeWidth={1.6}
										/>
									</svg>
								</button>
								{isOpen && items.length > 0 && (
									<div className={styles.items}>
										{items.map((item) => (
											<ItemRow
												color={color}
												expanded={expanded === item.id}
												item={item}
												key={item.id}
												onToggle={() => toggleExpanded(item.id)}
											/>
										))}
									</div>
								)}
							</div>
						);
					})}
				</div>
			)}
		</Card>
	);
}

/** The timeline card: one bar per measured request and one for the live estimate; a bar picks its step. */
function TimelineCard({
	cssVarIndex,
	pick,
	onPick,
	steps,
	window,
}: {
	readonly cssVarIndex: number;
	readonly pick: Step | null;
	readonly onPick: (step: Step | null) => void;
	readonly steps: readonly Step[];
	readonly window: number | undefined;
}) {
	const { t } = useMessages(messages);
	const [hover, setHover] = useState<number | null>(null);
	const scale = Math.max(window ?? 0, ...steps.map((step) => step.tokens), 1);
	const shown = pick ?? steps.find((step) => step.kind === "live") ?? steps[steps.length - 1];
	const shownIndex = shown === undefined ? -1 : steps.findIndex((step) => step.index === shown.index);
	const previous = shownIndex > 0 ? steps[shownIndex - 1] : undefined;
	const delta = shown !== undefined && previous !== undefined ? shown.tokens - previous.tokens : undefined;
	const hovered = hover === null ? undefined : steps.find((step) => step.index === hover);
	const hoveredModel = hovered === undefined ? "" : `${hovered.provider ?? ""}/${hovered.model ?? ""}`;
	return (
		<Card badge="▥" index={cssVarIndex} title={t("cardTimeline")}>
			{steps.length === 0 ? (
				<span className={styles.note}>{t("noUsage")}</span>
			) : (
				<>
					<div className={styles.chart}>
						{hovered !== undefined && hover !== null && (
							<div
								className={styles.tip}
								style={{ left: `${Math.min(88, Math.max(12, ((hover - 1 + 0.5) / steps.length) * 100))}%` }}
							>
								{t("stepTooltip", hovered.index, formatTokens(hovered.tokens), hoveredModel)}
							</div>
						)}
						<div style={{ position: "relative" }}>
							<div className={styles.bars}>
								{steps.map((step) => {
									const active = pick !== null && pick.index === step.index;
									const dim = pick !== null && !active;
									const classes = [
										styles.bar,
										step.kind === "live" ? styles.barLive : "",
										active ? styles.barOn : "",
										dim ? styles.barDim : "",
									]
										.filter((name) => name.length > 0)
										.join(" ");
									return (
										<button
											aria-label={t("stepLabel", step.index)}
											aria-pressed={active}
											className={styles.barBtn}
											key={step.index}
											onBlur={() => setHover(null)}
											onClick={() => onPick(active ? null : step)}
											onFocus={() => setHover(step.index)}
											onMouseEnter={() => setHover(step.index)}
											onMouseLeave={() => setHover(null)}
											type="button"
										>
											<span
												className={classes}
												style={{ height: `${Math.max(3, (step.tokens / scale) * 100)}%` }}
											/>
										</button>
									);
								})}
							</div>
							{window !== undefined && window <= scale && (
								<div className={styles.windowLine} style={{ bottom: `${(window / scale) * 100}%` }}>
									<span className={styles.windowLineTag}>
										{t("windowTag")} {formatTokens(window)}
									</span>
								</div>
							)}
						</div>
					</div>
					<div className={styles.toolbar}>
						<Button
							density="compact"
							hierarchy={pick === null ? "secondary" : "tertiary"}
							onClick={() => onPick(null)}
						>
							{t("live")}
						</Button>
						{pick === null && <span className={styles.note}>{t("pickHint")}</span>}
					</div>
					{shown !== undefined && (
						<div className={styles.stepCard}>
							<div className={styles.stepRow}>
								<span className={styles.stepKind}>
									{shown.kind === "live" ? t("live") : t("stepLabel", shown.index)}
								</span>
								<span>{formatTokens(shown.tokens)} tokens</span>
								{delta !== undefined && delta !== 0 && (
									<span className={delta > 0 ? styles.stepDeltaUp : styles.stepDeltaDown}>
										{t(
											"sincePrevious",
											delta > 0
												? t("deltaPlus", formatTokens(delta))
												: t("deltaMinus", formatTokens(-delta)),
										)}
									</span>
								)}
								{shown.model !== undefined && (
									<span className={styles.stepDetail}>
										{shown.provider ?? ""}/{shown.model}
									</span>
								)}
							</div>
							{shown.usage !== undefined && (
								<span className={styles.stepDetail}>
									{t(
										"stepDetail",
										formatTokens(promptOf(shown.usage)),
										formatTokens(shown.usage.cacheRead),
										formatTokens(shown.usage.cacheWrite),
										formatTokens(shown.usage.output),
									)}
								</span>
							)}
						</div>
					)}
				</>
			)}
		</Card>
	);
}

/** One time as people read it: the date and the minute. */
function formatTime(timestamp: number): string {
	return new Date(timestamp).toLocaleString(undefined, {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

/** The events card: when and why the context changed, newest first, on a rail with a badge per kind. */
function EventsCard({
	cssVarIndex,
	events,
}: {
	readonly cssVarIndex: number;
	readonly events: readonly ContextEvent[];
}) {
	const { t } = useMessages(messages);
	return (
		<Card badge="◈" index={cssVarIndex} title={t("cardEvents")}>
			{events.length === 0 ? (
				<span className={styles.note}>{t("eventsEmpty")}</span>
			) : (
				<div className={styles.events}>
					{events.map((event) => {
						const look = EVENT_LOOK[event.kind];
						return (
							<div className={styles.event} key={event.id} style={cssVar("--ev-color", look.color)}>
								<span aria-hidden="true" className={styles.eventIcon}>
									{look.glyph}
								</span>
								<div className={styles.eventBody}>
									<div className={styles.eventTop}>
										<span className={styles.eventKind}>{t(EVENT_MESSAGE[event.kind])}</span>
										{event.deltaTokens !== undefined && event.deltaTokens !== 0 && (
											<span className={event.deltaTokens > 0 ? styles.eventDeltaUp : styles.eventDeltaDown}>
												{event.deltaTokens > 0
													? t("deltaPlus", formatTokens(event.deltaTokens))
													: t("deltaMinus", formatTokens(-event.deltaTokens))}
											</span>
										)}
										{event.timestamp !== undefined && (
											<span className={styles.eventTime}>{formatTime(event.timestamp)}</span>
										)}
									</div>
									<span className={styles.eventDetail}>{event.detail}</span>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</Card>
	);
}
