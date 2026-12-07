# Inverter Monitoring

Register a solar inverter, ingest its power readings, show the latest reading and history, and replace its telemetry source, for two isolated tenants.

| Path | For | What |
| --- | --- | --- |
| [spec/](spec/AI%20-%20SSE%20Assessment.md) | everyone | The assessment brief. Wins any disagreement. |
| [blueprint/architecture-blueprint.md](blueprint/architecture-blueprint.md) | agents, engineers | Design source of truth: assumptions, HLD, database, flows, edge cases, API, contracts. |
| [blueprint/adr/](blueprint/adr) | agents, engineers | Eight architecture decision records. |
| [acceptance/](acceptance/README.md) | agents, engineers | Requirements as BDD scenarios (Gherkin), ready to automate in the build phase. |
| [blueprint/index.html](blueprint/index.html) | humans | Diagram view of the blueprint. Open in a browser. Agents skip it. |
| [blueprint/mermaid-theme.css](blueprint/mermaid-theme.css) | humans | Diagram look in the VS Code Markdown preview. Agents skip it. |

**Status: architecture phase.** The blueprint is under review; nothing is implemented yet. To change the design, change the blueprint, not `index.html` or `mermaid-theme.css`.
