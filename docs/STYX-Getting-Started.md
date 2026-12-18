# Getting started with STYX 1.5.5 Preview 1

STYX makes operational capabilities easier to discover, inspect and repeat. The workbench keeps simulation visibly separate from provider execution.

## Explore the workbench

1. Open the **Workspace** view to see the terminal and job tools.
2. Select **Monitor** to review synthetic resource observations.
3. Select **Explorer** and import a bundled synthetic snapshot to inspect charts and run a local DuckDB query.
4. Select **Providers** to browse the sample catalog and inspect capability descriptions and input schemas.
5. Select **Workflows** to open a synthetic example. Choose **Validate and plan**, review the plan, then choose **Run simulation**.
6. Inspect the step results and event timeline in execution history.

The public static simulation uses synthetic fixtures only. Provider discovery in that build does not connect to a real MCP server.

## Run the offline edition

Open the generated standalone HTML in a supported desktop browser. It embeds the application assets and synthetic fixtures. Offline mode cannot connect to the local reader.

## Run the local reader

The portable package includes the local reader and registry UI. Install dependencies, then start the reader using the supplied launch command. Open the local provider page shown by the startup output. Register a provider, explicitly enable it, approve only the needed capabilities, and connect before attempting an invocation.

Use only providers and capabilities you are authorized to operate. Keep pairing material and local configuration private. Do not expose the reader to the public internet.

## Build and test

Follow [the repository instructions](../README.md) and [validation guide](../VALIDATION.md). The complete regression suite requires the Python MCP example environment and native DuckDB. Public static and offline simulations do not require those services.

## Current limits

Live workflow orchestration is not globally enabled. Discovery, schema inspection or a valid plan does not grant permission to invoke. Automatic skill generation, external log ingestion and automated telemetry correlation are proposed future directions.
