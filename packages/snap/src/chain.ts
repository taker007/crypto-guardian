/**
 * Phase 6C — which chains this Snap is allowed to speak about.
 *
 * `endowment:transaction-insight` cannot be scoped to a chain: its only
 * allowed caveats are TransactionOrigin and MaxRequestTime
 * (@metamask/snaps-rpc-methods, endowments/transaction-insight). So
 * `onTransaction` fires on every EVM network the user transacts on.
 *
 * The transaction simulator resolves exactly one RPC — snap-platform
 * `txSimulator.ts:35-37` returns a URL only for `chainId === 'eth'`. The
 * shipped Snap nevertheless discarded the real chain and labelled every
 * transaction 'eth', so a Base or Polygon transaction was simulated against
 * Ethereum mainnet, where the same address is a different contract entirely.
 * The user was then shown a verdict about something they were not signing.
 *
 * This module keeps that decision in one testable place.
 */

/** CAIP-2 references this Snap can actually analyse. Ethereum mainnet only. */
const SUPPORTED_EIP155_REFERENCES = new Set(['1']);

/**
 * True only when the transaction's chain is one the simulator genuinely
 * supports.
 *
 * A missing or unparseable chainId returns false. That is deliberate: if we
 * cannot tell which chain a transaction is on, we cannot claim anything about
 * it, and guessing "probably Ethereum" is how the original defect worked.
 */
export function isSupportedTransactionChain(chainId?: string): boolean {
  if (typeof chainId !== 'string' || chainId.length === 0) {
    return false;
  }
  const parts = chainId.split(':');
  if (parts.length !== 2 || parts[0] !== 'eip155') {
    return false;
  }
  return SUPPORTED_EIP155_REFERENCES.has(parts[1] as string);
}

/**
 * The simulator's own chain vocabulary, for the dapp-invoked
 * `simulateTransaction` RPC method, which receives a plain backend chain id
 * ('eth', 'polygon', …) rather than a CAIP-2 string.
 *
 * This path was UNGATED until Phase 6C: a connected website could invoke it
 * with `chainId: 'polygon'` and the Snap would send `from`, `to`, `data` and
 * `value` for a chain the simulator cannot resolve an RPC for
 * (snap-platform txSimulator.ts:35-37 returns a URL only for 'eth'). Two
 * consequences — a meaningless result rendered as a verdict, and transaction
 * data leaving the wallet for a network no public disclosure covers. Found by
 * independent privacy review, which noted it also made the proposed
 * Directory-listing sentence "on every other network the Snap sends nothing"
 * false as written.
 */
const SUPPORTED_SIMULATION_CHAINS = new Set(['eth']);

export function isSupportedSimulationChain(chainId?: string): boolean {
  if (chainId === undefined) {
    // The RPC parameter is optional and simulationClient defaults it to 'eth'.
    return true;
  }
  return typeof chainId === 'string' && SUPPORTED_SIMULATION_CHAINS.has(chainId.toLowerCase());
}
