// The plugin's page contract: its command in Cmd+K, and its side entry of a session's area (the Context pane).

import type { Command } from "@earendil-works/pi-roam/v1/web";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { contextUsagePlugin } from "./plugin.ts";

/** Opens the context dashboard: the session's Context pane beside the chat, or the command menu's page where no area shows. */
export const ShowContextCommand: Command = {
	id: contextUsagePlugin.id("show"),
	title: messages.message("commandTitle"),
	searchTerms: [messages.message("commandSearchTerm")],
	priority: 1,
};

const contextWeb = plugin("acme.context-usage");

/** The Context pane, a side entry of `SessionParts`: the dashboard beside the conversation. */
export const ContextPane = contextWeb.sidePart<undefined>("context");
