---
name: typescript-style
description: Apply Vane's TypeScript coding and API conventions, modeled on viem and wagmi, when creating, modifying, or reviewing code under packages/sdk/, packages/mcp/, apps/agents/, and apps/web/. Covers tooling, file layout, imports, naming, action signatures, types, functions, comments, errors, async code, on-chain values, and tests. Do not use for Solidity work.
---

# TypeScript Style

Apply these rules to Vane's TypeScript workspaces: `packages/sdk/`, `packages/mcp/`, and `apps/web/`. They also apply to `apps/agents/` if added. This skill lives at the repository root under `.agents/skills/`. Inspect neighboring files, the workspace's `tsconfig.json`, and the root `biome.json` when present before editing. Preserve established local structure unless this skill states a mandatory rule. Do not restyle generated code (`src/abis/`) or third-party code.

The conventions follow viem and wagmi. Keep functions small and group related functions, types, and helpers by responsibility so each module reads top to bottom.

## Tooling and files

- Use TypeScript `strict: true` with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Packages use `"module": "NodeNext"`; the web app uses Next.js defaults.
- Let Biome enforce formatting and linting: two-space indentation, single quotes, semicolons only where needed (`"semicolons": "asNeeded"`), trailing commas, and an 80-character line width. Do not hand-format against it.
- Use ES modules only. No CommonJS, no `require`.
- Give each module one responsibility. Related functions can share a `camelCase` file such as `actions/build/wallet.ts`, `actions/read/positions.ts`, or `fundingApprovals.ts`. Keep one-use types, constants, and helpers next to their callers. Split a module when its responsibilities, runtime dependencies, or framework entry points diverge.
- Name React components and their files `PascalCase.tsx`.
- Put TypeScript tests and shared fixtures in each workspace's top-level `test/` directory. Name test files `<file>.test.ts`.
- Group files by responsibility in folders: `actions/read/`, `actions/write/`, `actions/build/`, `utils/`, `errors/`, `constants/`.

## Imports

Group imports in this order, separated by blank lines:

1. Node built-ins (`node:fs`, `node:path`).
2. External packages (`viem`, `zod`, `@hiero-ledger/sdk`).
3. Workspace packages (`@vane/sdk`).
4. Local modules.

- Inside packages, write relative imports with the `.js` extension (`'./readBoard.js'`), as NodeNext ESM requires. The web app follows Next.js resolution and omits extensions.
- Use inline type imports for types: `import { type Address, createPublicClient } from 'viem'`.
- Use named exports only. No default exports, except where a framework requires one (Next.js pages and route handlers).
- Each package exposes its public API through `index.ts` files at the package root and at each published entry point (`@vane/sdk`, `@vane/sdk/hcs`). Do not add other barrel files. Internal code imports from the defining file.

## Naming

- `PascalCase` for types, classes, and React components.
- `camelCase` for functions, variables, parameters, object properties, and file names.
- `camelCase` for constants too, including module-level configuration (`gasLimits`, `mirrorPageSize`), matching viem. Reserve nothing for `SCREAMING_SNAKE_CASE`.
- Name actions with a verb that states their kind: `read*` for chain or mirror reads, `build*` for unsigned requests, `write*` for signed transactions, `watch*` for subscriptions, `explain*` and `describe*` for formatting.
- Name booleans as questions (`isLive`, `hasExpired`, `canBuy`).
- Put units in names wherever a value has one: `expirySec`, `pollMs`, `premiumUsdc`, `rateBps`, `valueWeibar`. Never leave a bare `amount`, `time`, or `price` when a unit applies.
- Match on-chain names exactly when mirroring contract fields (`agentAllowance`, `maxPremiumRateBps`), so readers can map TypeScript to Solidity without translation.

## Action signatures

Every SDK action takes a client first and a single parameters object second, and exports its parameter, return, and error types alongside it:

```ts
export type ReadBoardParameters = {
  /** Epoch whose offers to read. */
  epoch: bigint
}

export type ReadBoardReturnType = {
  epoch: bigint
  offers: readonly Offer[]
  failedVaults: readonly Address[]
}

export type ReadBoardErrorType = ReadVaultsErrorType | VaneErrorType

export async function readBoard(
  client: VaneClient,
  parameters: ReadBoardParameters,
): Promise<ReadBoardReturnType> {
  const { epoch } = parameters
  const vaults = await readVaults(client)
  if (vaults.length === 0) return { epoch, offers: [], failedVaults: [] }

  const results = await mapWithLimit(vaults, boardConcurrency, (vault) =>
    readVaultOffers(client, { vault, epoch }),
  )

  const offers = results.flatMap((result) => (result.ok ? result.value : []))
  const failedVaults = results
    .filter((result) => !result.ok)
    .map((result) => result.vault)

  return { epoch, offers, failedVaults }
}
```

- Destructure parameters on the first line of the body.
- Name the types `<ActionName>Parameters`, `<ActionName>ReturnType`, and `<ActionName>ErrorType`.
- Actions with no parameters take only the client.
- `createVane()` binds actions to a client as a convenience (`vane.read.board({ epoch })`). The standalone actions remain the source of truth and are tree-shakeable.
- MCP tools and agent steps call actions one-to-one. Do not reimplement chain logic outside the SDK.

## Types

- Prefer `type` aliases. Use `interface` only for object shapes meant to be extended or implemented.
- Never use `any`. Use `unknown` at untrusted boundaries and narrow it with zod or type guards.
- Model alternatives with discriminated unions (`{ kind: 'buy' } | { kind: 'skip' }`) rather than optional flags.
- Mark data that should not change as `readonly`, including arrays (`readonly Order[]`).
- Avoid type assertions (`as`). When one is unavoidable, add a one-line comment saying why it is safe. `as const` is always fine.
- Annotate every exported function's return type. Let inference handle short private helpers.

## File layout

Order the contents of each file as:

1. Imports.
2. Types (parameters, return type, error type, then supporting types).
3. Constants.
4. The exported function.
5. Private helpers.

Separate these groups with section comments, matching the Solidity code:

```ts
// ==================== Types ====================

// ==================== Constants ====================

// ==================== Action ====================

// ==================== Internal helpers ====================
```

Omit a section comment when that section would be empty, and omit all section comments in files under about 40 lines.

## Functions and whitespace

- Keep functions short: about 30 lines is a soft ceiling. Extract a named helper when a block needs a comment to explain what it does.
- Validate and return early. Put guard clauses at the top, separated from the main path by a blank line. Avoid nesting deeper than two levels.
- Validate at trust boundaries and use the resulting typed values downstream. Remove repeated checks when the same value is already guaranteed. Keep authorization, live chain state checks, and independent validation across process boundaries.
- Use one blank line between logical steps inside a function: gather inputs, validate, compute, act, return.
- Prefer pure functions. Isolate side effects (network, signing, logging, storage) at the edges and keep them out of computation.
- Prefer `const`. Use `let` only when reassignment is clearer than the alternative. Never use `var`.
- Prefer `for...of` and array methods over index loops, except where the index is meaningful.

## Comments

- Add a TSDoc block (`/** ... */`) to every exported function, type, field of an exported type, and constant. Cover purpose, units of every numeric value, thrown errors, and material edge cases. Include a short `@example` on public SDK actions.
- Comment why, not what. Do not restate code.
- Explain every non-obvious Hedera behavior where it is relied on (weibar versus tinybar, mirror node lag, HTS association) with a short comment.
- Do not leave context-free TODOs. A TODO names the follow-up and why it is deferred.

## Errors

- Extend a shared `BaseError` modeled on viem's: it carries `shortMessage`, optional `details`, `cause`, a stable `code` string, structured `data`, and a `walk()` method to find a cause in the chain.
- Name error classes `<Reason>Error` (`StaleOfferError`, `AgentAllowanceExceededError`) and export a matching `<Reason>ErrorType`.
- Decode contract reverts to their custom error name, using the combined ABI error set, before handling them. Handle known codes explicitly; rethrow unknown ones wrapped in `BaseError` with the original as `cause`.
- Return expected outcomes, such as a stale quote or an unavailable vault, as values (`{ ok: false, reason }`). Throw only for programmer errors and unexpected failures.
- Write `shortMessage` as a plain sentence a user could read: what happened, the relevant numbers, and what to do next.

## Async code

- Await every promise or explicitly hand it to a supervisor. No floating promises.
- A transaction is not done when it is sent. Simulate it from the intended sender, wait for the receipt, check its status, and decode its logs before reporting success.
- Bound concurrency for fan-out reads with a small helper. Do not fire unbounded `Promise.all` calls at the RPC or mirror node.
- Give every network call a timeout, and every polling loop an interval constant and a stop condition. `watch*` actions return an unsubscribe function.

## On-chain values

- Represent every on-chain amount as `bigint`. Never use `number` or floating point for money, units, or timestamps read from the chain.
- Convert to and from human values only through the SDK's units utilities, and only at display or input boundaries.
- Normalize addresses with `getAddress()` at boundaries and type them as viem's `Address`.
- Encode monetary values in JSON (MCP responses, HCS messages, API payloads) as decimal strings.
- Pass `chainId` explicitly wherever a request crosses a process boundary.

## Configuration and secrets

- Parse environment variables once, at startup, with a zod schema. Pass typed config down; do not read `process.env` deep in the code.
- Keep private keys in the environment or the keystore only. Never log them, include them in errors, or return them from tools.

## Tests

- Use Vitest. Name tests as behavior sentences (`'rejects an agent purchase over the epoch allowance'`).
- Structure each test as arrange, act, assert, separated by blank lines.
- Test units, decoding, error explanations, `describe` output, and request encoding with plain unit tests. Exercise live Hedera behavior in the smoke scripts, not in unit tests.
- Do not mock what you own. Mock only network boundaries.

## Validate

After TypeScript changes, run the configured checks from the repository root:

```bash
pnpm biome check --write
pnpm typecheck
pnpm test
```

Biome and Vitest are the target tooling. While a workspace uses Oxlint or the Node test runner, run its existing checks and report any unavailable commands. Use the package build for type checking where it runs `tsc` and a separate `typecheck` script is absent.

Explicit user instructions about verification take precedence. Report each command and its outcome, including skipped checks. Do not commit or push with known formatting, type, or test failures.
