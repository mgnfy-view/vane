import { buildBuyCover } from './actions/build/buildBuyCover.js'
import { buildClaimPayout } from './actions/build/buildClaimPayout.js'
import { buildClearCoverCaps } from './actions/build/buildClearCoverCaps.js'
import { buildCreateVault } from './actions/build/buildCreateVault.js'
import { buildCreateWallet } from './actions/build/buildCreateWallet.js'
import { buildPauseOffer } from './actions/build/buildPauseOffer.js'
import { buildPostPrice } from './actions/build/buildPostPrice.js'
import { buildRegisterAgentIdentity } from './actions/build/buildRegisterAgentIdentity.js'
import { buildReportPrice } from './actions/build/buildReportPrice.js'
import { buildSetAgent } from './actions/build/buildSetAgent.js'
import { buildSetCoverCaps } from './actions/build/buildSetCoverCaps.js'
import { buildSetLimits } from './actions/build/buildSetLimits.js'
import { buildSetPricer } from './actions/build/buildSetPricer.js'
import { buildSetRiskLimits } from './actions/build/buildSetRiskLimits.js'
import { buildSetSalesPaused } from './actions/build/buildSetSalesPaused.js'
import { buildSettleBatch } from './actions/build/buildSettleBatch.js'
import { buildSettlePosition } from './actions/build/buildSettlePosition.js'
import { buildSetupVault } from './actions/build/buildSetupVault.js'
import { buildSetupWallet } from './actions/build/buildSetupWallet.js'
import { buildTransferHbar } from './actions/build/buildTransferHbar.js'
import { buildTransferUsdc } from './actions/build/buildTransferUsdc.js'
import { buildUpdateAgentIdentity } from './actions/build/buildUpdateAgentIdentity.js'
import { buildWithdraw } from './actions/build/buildWithdraw.js'
import { buildWithdrawUnlocked } from './actions/build/buildWithdrawUnlocked.js'
import { readBoard } from './actions/read/readBoard.js'
import { readEpoch } from './actions/read/readEpoch.js'
import { readEventSources } from './actions/read/readEventSources.js'
import { readFeeds } from './actions/read/readFeeds.js'
import { readPosition } from './actions/read/readPosition.js'
import { readQuote } from './actions/read/readQuote.js'
import { readVault } from './actions/read/readVault.js'
import { readVaultOffers } from './actions/read/readVaultOffers.js'
import { readWallet } from './actions/read/readWallet.js'
import { writeBuyCover } from './actions/write/writeBuyCover.js'
import { writeCall } from './actions/write/writeCall.js'
import { writeClaimPayout } from './actions/write/writeClaimPayout.js'
import { writeClearCoverCaps } from './actions/write/writeClearCoverCaps.js'
import { writeCreateVault } from './actions/write/writeCreateVault.js'
import { writeCreateWallet } from './actions/write/writeCreateWallet.js'
import { writePauseOffer } from './actions/write/writePauseOffer.js'
import { writePostPrice } from './actions/write/writePostPrice.js'
import { writeReportPrice } from './actions/write/writeReportPrice.js'
import { writeSetAgent } from './actions/write/writeSetAgent.js'
import { writeSetCoverCaps } from './actions/write/writeSetCoverCaps.js'
import { writeSetLimits } from './actions/write/writeSetLimits.js'
import { writeSetPricer } from './actions/write/writeSetPricer.js'
import { writeSetRiskLimits } from './actions/write/writeSetRiskLimits.js'
import { writeSetSalesPaused } from './actions/write/writeSetSalesPaused.js'
import { writeSettleBatch } from './actions/write/writeSettleBatch.js'
import { writeSettlePosition } from './actions/write/writeSettlePosition.js'
import { writeTransferHbar } from './actions/write/writeTransferHbar.js'
import { writeTransferUsdc } from './actions/write/writeTransferUsdc.js'
import { writeWithdraw } from './actions/write/writeWithdraw.js'
import { writeWithdrawUnlocked } from './actions/write/writeWithdrawUnlocked.js'
import { units } from './constants/units.js'
import {
  createVaneClient,
  type VaneClient,
  type VaneConfig,
} from './createVaneClient.js'
import { explain } from './explain.js'
import { makeDescribe } from './makeDescribe.js'
import { makeLinks } from './makeLinks.js'
import { makeTargets } from './makeTargets.js'
import { watchEvents } from './watchEvents.js'

// ==================== Types ====================

/** Client and its bound read, build, write, and event actions. */
export type Vane = ReturnType<typeof bindActions>

// ==================== Action ====================

/**
 * Create the SDK convenience API around a Hedera client.
 * @example createVane({ network: 'testnet', deployment })
 */
export function createVane(config: VaneConfig): Vane {
  return bindActions(createVaneClient(config))
}

// ==================== Internal helpers ====================

function bindActions(client: VaneClient) {
  const { deployment, mirror, network, publicClient } = client
  const bind =
    <Parameters, Result>(
      action: (client: VaneClient, parameters: Parameters) => Result,
    ) =>
    (parameters: Parameters): Result =>
      action(client, parameters)
  const targets = makeTargets(publicClient, deployment)

  return {
    client,
    read: {
      epoch: () => readEpoch(client),
      feeds: () => readFeeds(client),
      vaultOffers: bind(readVaultOffers),
      board: bind(readBoard),
      wallet: bind(readWallet),
      vault: bind(readVault),
      quote: bind(readQuote),
      position: bind(readPosition),
    },
    build: {
      buyCover: bind(buildBuyCover),
      postPrice: bind(buildPostPrice),
      pauseOffer: bind(buildPauseOffer),
      setSalesPaused: bind(buildSetSalesPaused),
      createWallet: bind(buildCreateWallet),
      createVault: bind(buildCreateVault),
      registerAgentIdentity: bind(buildRegisterAgentIdentity),
      updateAgentIdentity: bind(buildUpdateAgentIdentity),
      setLimits: bind(buildSetLimits),
      setCoverCaps: bind(buildSetCoverCaps),
      clearCoverCaps: bind(buildClearCoverCaps),
      setAgent: bind(buildSetAgent),
      setPricer: bind(buildSetPricer),
      setRiskLimits: bind(buildSetRiskLimits),
      settleBatch: bind(buildSettleBatch),
      settlePosition: bind(buildSettlePosition),
      claimPayout: bind(buildClaimPayout),
      withdraw: bind(buildWithdraw),
      withdrawUnlocked: bind(buildWithdrawUnlocked),
      transferUsdc: bind(buildTransferUsdc),
      transferHbar: bind(buildTransferHbar),
      reportPrice: bind(buildReportPrice),
      setupWallet: bind(buildSetupWallet),
      setupVault: bind(buildSetupVault),
    },
    write: {
      buyCover: bind(writeBuyCover),
      postPrice: bind(writePostPrice),
      pauseOffer: bind(writePauseOffer),
      setSalesPaused: bind(writeSetSalesPaused),
      createWallet: bind(writeCreateWallet),
      createVault: bind(writeCreateVault),
      setLimits: bind(writeSetLimits),
      setCoverCaps: bind(writeSetCoverCaps),
      clearCoverCaps: bind(writeClearCoverCaps),
      setAgent: bind(writeSetAgent),
      setPricer: bind(writeSetPricer),
      setRiskLimits: bind(writeSetRiskLimits),
      settleBatch: bind(writeSettleBatch),
      settlePosition: bind(writeSettlePosition),
      claimPayout: bind(writeClaimPayout),
      withdraw: bind(writeWithdraw),
      withdrawUnlocked: bind(writeWithdrawUnlocked),
      transferUsdc: bind(writeTransferUsdc),
      transferHbar: bind(writeTransferHbar),
      reportPrice: bind(writeReportPrice),
      send: bind(writeCall),
    },
    explain,
    describe: makeDescribe(targets, client.chain.id),
    isKnownTarget: targets.isKnownTarget,
    events: { discover: bind(readEventSources), watch: bind(watchEvents) },
    mirror,
    links: network === 'testnet' ? makeLinks() : undefined,
    units,
  }
}
