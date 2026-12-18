# STYX 1.5.4-A

Architecture gate only. This material does not enable live orchestration.

- [Engineering decision](decision.md)
- [Architecture and authorization](architecture.md)
- [Lifecycle and sequence diagrams](lifecycle.md)
- [Failure and acceptance matrices](matrices.md)
- [Implementation and acceptance plan](acceptance.md)
- [Evidence and sources](evidence.md)
- [Synthetic policy model](model.cjs), [original tests](model.test.cjs), [review tests](review.test.cjs) and [cross-provider fixture](cross-provider.json)

Baseline `be9ba12555991a99961567480bbd73cf1cd75724`. Review corrections build on `9ccae9b`. Independent architectural approval is required before implementation.

## Durable foundation

[Ledger and ownership](ledger.md) and [1.5.4-B acceptance](1.5.4-b-acceptance.md) document the isolated SQLite implementation. Registry integration remains gated.

## Restricted registry gateway

[Gateway architecture](gateway.md) and [1.5.4-C acceptance](1.5.4-c-acceptance.md) cover the opt-in internal integration and remaining production gates.

## Restricted coordinator integration

[Coordinator contract](coordinator-gateway.md) and [1.5.4-D acceptance](1.5.4-d-acceptance.md) describe isolated live Python integration. Production enablement remains gated.
