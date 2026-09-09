import { isSupportedTransactionChain, isSupportedSimulationChain } from '../src/chain';

/**
 * Phase 6C — the chain gate.
 *
 * REGRESSION. `onTransaction` used to read:
 *
 *     let chain = 'eth';
 *     if (chainId) {
 *       const parts = chainId.split(':');
 *       const numericId = parts.length > 1 ? parts[1] : parts[0];
 *       if (numericId === '1' || numericId === undefined) { chain = 'eth'; }
 *     }
 *
 * Every branch assigns 'eth' and the initialiser is 'eth', so the real chain
 * was discarded unconditionally. Since transaction-insight cannot be scoped to
 * a chain, this fired on Polygon, Base, Arbitrum, BSC and every other EVM
 * network, and each time sent the transaction to a simulator that only has an
 * Ethereum RPC. The verdict shown described a different contract.
 */
describe('chain gate', () => {
  it('REGRESSION: a non-mainnet chain is NOT treated as Ethereum', () => {
    for (const chainId of [
      'eip155:137', // Polygon
      'eip155:8453', // Base
      'eip155:42161', // Arbitrum
      'eip155:56', // BSC
      'eip155:10', // Optimism
      'eip155:43114', // Avalanche
    ]) {
      expect(isSupportedTransactionChain(chainId)).toBe(false);
    }
  });

  it('CONTROL: Ethereum mainnet is supported', () => {
    expect(isSupportedTransactionChain('eip155:1')).toBe(true);
  });

  it('an absent or unparseable chainId is not assumed to be Ethereum', () => {
    // Guessing is exactly how the original defect worked.
    for (const chainId of [undefined, '', '1', 'eip155', 'eip155:1:2', 'solana:mainnet']) {
      expect(isSupportedTransactionChain(chainId)).toBe(false);
    }
  });

  it('is not fooled by a prefix that merely starts with the right digits', () => {
    expect(isSupportedTransactionChain('eip155:11')).toBe(false);
    expect(isSupportedTransactionChain('eip155:100')).toBe(false);
  });
});

describe('chain gate · the dapp-invoked simulate path', () => {
  it('REGRESSION: a website cannot make the Snap simulate a non-Ethereum chain', () => {
    // Until Phase 6C this RPC method was ungated. A connected site could pass
    // chainId:'polygon' and the Snap would send from/to/data/value for a chain
    // the simulator cannot resolve — a result about a different contract, and
    // transaction data leaving the wallet for a network no disclosure covers.
    for (const chainId of ['polygon', 'base', 'arbitrum', 'bnb', 'sol', 'optimism']) {
      expect(isSupportedSimulationChain(chainId)).toBe(false);
    }
  });

  it('CONTROL: eth is supported, in any casing, and an omitted chainId defaults', () => {
    expect(isSupportedSimulationChain('eth')).toBe(true);
    expect(isSupportedSimulationChain('ETH')).toBe(true);
    // simulationClient defaults an absent chainId to 'eth'.
    expect(isSupportedSimulationChain(undefined)).toBe(true);
  });
});
