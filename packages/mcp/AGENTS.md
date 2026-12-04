# Vane MCP

- Apply the [TypeScript style skill](../../.agents/skills/typescript-style/SKILL.md) when working on the MCP package. Use the shared SDK for Vane chain operations.
- Use the [SDK's Testnet setup and decision logging](../sdk/README.md#set-up-an-audit-topic-and-record-a-decision-from-node) when wiring up agent tools. Keep the agent's signing keys on the server and use its account memo to discover its decision topic.
- Use the [Hedera Token Service skill](.agents/skills/hedera-token-service/SKILL.md) for token association and transfers with the Hiero JavaScript SDK.
