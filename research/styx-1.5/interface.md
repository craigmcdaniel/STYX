# Interface specification

## Creation

![Workflow creation wireframe](creation.png)

1. Advanced opens the workflow workspace. Providers remains the primary interaction surface.
2. Select a registered capability from the catalog. Show provider ID, tool name and schema digest.
3. Add ordered steps and map literal values or prior results. Only supported scalar fields are selectable.
4. Show validation beside each field. Save creates a new revision with an expected revision check.

## Execution

![Workflow execution wireframe](execution.png)

1. Show the selected revision, mode and eligibility before starting.
2. Start submits the pinned plan. The server authorizes each step independently.
3. Display current step, outcome and cancellation state. Cancel stops future dispatch and explains any in-flight uncertainty.
4. Simulation uses fixture data with a persistent simulation label. Live mode is available only through the paired local reader and current policy.

## Inspection

![Workflow inspection wireframe](inspection.png)

1. Select a run and inspect its ordered attempts.
2. Show decision, reason, duration and journal correlation ID. Keep raw schemas in a disclosure.
3. Link the attempt to the existing journal where an actual dispatch occurred. Show an explicit absence for skipped and preflight-denied steps.
4. Present bounded result projections only during the active session. Display history retention and restart limitations.

## Interaction rules

Keyboard focus follows step order. Announce status changes through a polite live region. Use text labels alongside color. Disable Start for invalid plans and explain why. Show stale revision conflicts with a reload option. Refreshing the page reads the current run; it never starts a new one. Existing job logs and job controls remain unchanged.
