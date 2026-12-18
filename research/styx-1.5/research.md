# Research and applicability

Primary documentation reviewed 17 December 2026. Patterns below are interpretations for STYX.

| System | Documented pattern | STYX decision |
|---|---|---|
| Dagu | YAML steps, dependencies, retry policy, run history and separate retry attempts. | Borrow explicit step identity and readable history. Reserve lifecycle integration for 1.6. [Workflow basics](https://docs.dagu.sh/writing-workflows/basics) · [Concepts](https://docs.dagu.sh/getting-started/concepts) |
| Temporal | Deterministic workflow code and activities separate orchestration from external effects. Event history supports replay. | Keep planning pure and isolate invocation. Fixture replay in 1.5 does not promise durable recovery. [Workflow definition](https://docs.temporal.io/workflow-definition) · [Activities](https://docs.temporal.io/activity-definition) |
| Prefect | Flows compose tasks; tasks have states, retries and observable execution. | Use explicit run and step states. Avoid automatic retry of ambiguous MCP calls. [Flows](https://docs.prefect.io/v3/concepts/flows) · [Tasks](https://docs.prefect.io/v3/concepts/tasks) |
| Airflow | DAGs define dependencies and task instances track executions. | Separate definition from run and attempt. Sequential order is sufficient for the initial engine. [Tasks](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/tasks.html) |
| n8n | Workflows expose execution failures and can use error workflows. | Surface actionable failure codes and step context. Do not add arbitrary error handlers. [Error handling](https://docs.n8n.io/flow-logic/error-handling/) |
| OpenAI Agents SDK | Runner coordinates tools and handoffs; tracing captures spans for tool calls and other activity. | Borrow parent-child correlation and explicit tool boundaries. Model-driven planning remains outside scope. [Running agents](https://openai.github.io/openai-agents-python/running_agents/) · [Tracing](https://openai.github.io/openai-agents-python/tracing/) |
| MCP | Tools advertise input schemas and annotations. Host applications control user consent and invocation. | Treat annotations as hints and enforce local policy independently. [Tools specification](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) |

STYX owns planning, authorization checks, correlation and presentation. Providers own their tool behavior and transport responses. Durable scheduling, distributed workers and external side effects remain the responsibility of separately authorized systems. No platform dependency is required for the first sequential engine.
