# Vane Solidity Contracts

## Conventions

- Read and apply the [Solidity style skill](.agents/skills/solidity-style/SKILL.md) for work in `src/`, `test/`, or `script/`.
- Use the [HTS system contract skill](.agents/skills/hts-system-contract/SKILL.md) when working with Hedera native tokens in Solidity.
- Use the compiler and EVM target in `foundry.toml`. Run `pnpm deps` from this package to install the Soldeer lockfile dependencies and regenerate `remappings.txt`.
- When changing an ABI, check the corresponding interface, callers, tests, and deployment script together. Regenerate and check the generated ABIs using the [SDK instructions](../sdk/AGENTS.md).
- Use the [contracts guide](README.md) for price units, epoch boundaries, collateral accounting, and Hedera services. Keep deployment values explicit and list input keys in [the environment example](.env.example).

## Verification

- Run `pnpm format`, `pnpm build`, and `pnpm test` from this package after Solidity changes.
- Exercise authorization and failure paths when changing purchases, custody, or settlement. `pnpm test` runs the focused suite in `test/Protocol.t.sol` on a pinned Hedera Testnet fork. The fork uses upstream HTS emulation. Report live Testnet results separately.
