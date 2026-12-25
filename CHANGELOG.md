# Changelog

## [0.4.0] - 2026-12-25

- The composer footer chip matches the footer's figures: the inherited sans type at the tertiary size (12px), the
  secondary text colour, the tertiary letter-spacing and tabular numerals.
- The zh-Hans footer chip reads "Context N%" (Latin), the same glyphs as the footer's other figures.

## [0.3.0] - 2026-12-25

- Skills (the `skills` section) and MCP tools (`mcp` tools) are categories of their own in the composition, the
  donut and the overview tiles.
- A polished dashboard: an occupancy donut of the composition with hover linkage to the legend, rows and stat tiles;
  stat tiles for the last request (with a cache-hit meter) and the session spend; a stacked bar with legend chips; a
  treemap ("Map" view) of the context's items sized by tokens; a timeline with hover tips, a window line, the picked
  step's figures and its delta from the previous step; events on a rail with a badge per kind.
- The dashboard pages back through the conversation's `entries` until the active context is whole, so the system
  prompt, its sections (skills among them), tool schemas and MCP tools are all in view.
- Tool schemas carry their source (plugin namespace, or "MCP"); the skills section is marked.

## [0.2.0] - 2026-12-25

- The Context pane (a side entry of a session's area): overview, composition browser, timeline and events.
- The composer footer chip opens the pane; the Context usage command follows it.

## [0.1.0] - 2026-12-25

- Context usage command in Cmd+K and a chip in the composer's footer row.
