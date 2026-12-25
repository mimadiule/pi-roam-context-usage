// The context usage plugin's web facet: the Context usage command, the Context pane of a session's area, the chip in
// the composer's footer row that handles the command while a session's composer shows, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { ContextChip, ContextPaneView } from "./context-view.tsx";
import { ContextPane, ShowContextCommand } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { contextUsagePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, ShowContextCommand);
	self.contribute(SessionParts, [
		sidePart({
			token: ContextPane,
			title: messages.message("paneTitle"),
			icon: MonitoringIcon,
			component: ContextPaneView,
		}),
	]);
	composerPart(self, { slot: "footer", part: contextUsagePlugin.id("chip"), component: ContextFooterPart });
});

/** The composer's footer part: the chip inside a session's composer, nothing on a new-session screen. */
function ContextFooterPart({ where }: ComposerButtonProps) {
	if (where.session === undefined || where.conversation === undefined) return null;
	return <ContextChip conversation={where.conversation} session={where.session} />;
}
