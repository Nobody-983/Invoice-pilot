import {
  StrKey,
  rpc as StellarRpc,
  Horizon,
  Contract,
  TransactionBuilder,
  Account,
  Address,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { config } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { findMatchingPaymentOperation } from './invoiceService.js';

const rpcServer = new StellarRpc.Server(config.stellar.rpcUrl);
const horizonServer = new Horizon.Server(config.stellar.horizonUrl);

/** Latest ledger sequence for Soroban authorization entry expiry. */
export async function getLatestLedgerSequence() {
  const latest = await rpcServer.getLatestLedger();
  return Number(latest.sequence);
}

export function getSupportedAsset(assetCode) {
  if (assetCode === 'XLM') {
    return {
      assetCode: 'XLM',
      assetAddress: config.stellar.xlmSacAddress,
      network: config.stellar.network,
    };
  }
  if (assetCode === 'USDC') {
    return {
      assetCode: 'USDC',
      assetAddress: config.stellar.usdcSacAddress,
      issuer: config.stellar.usdcIssuer,
      network: config.stellar.network,
    };
  }
  throw new AppError(400, `Unsupported asset: ${assetCode}. Supported assets are XLM and USDC.`);
}

export function assertValidStellarPublicKey(publicKey) {
  if (!publicKey || !StrKey.isValidEd25519PublicKey(publicKey)) {
    throw new AppError(400, 'Invalid Stellar Ed25519 public key');
  }
}

export async function getTestnetAccountBalances(publicKey) {
  assertValidStellarPublicKey(publicKey);
  try {
    const account = await horizonServer.loadAccount(publicKey);
    return {
      publicKey,
      network: config.stellar.network,
      balances: account.balances.map((b) => ({
        asset: b.asset_type === 'native' ? 'XLM' : b.asset_code,
        issuer: b.asset_issuer || null,
        balance: b.balance,
      })),
    };
  } catch (err) {
    if (err?.response?.status === 404) {
      return { publicKey, network: config.stellar.network, unfunded: true, balances: [] };
    }
    throw new AppError(502, `Failed to query Stellar Horizon: ${err.message}`);
  }
}

/**
 * Verify a Stellar transaction on Testnet RPC / Horizon before recording settlement in PostgreSQL.
 */
export async function verifyStellarTransaction(txHash) {
  if (!txHash || typeof txHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new AppError(400, 'Invalid Stellar transaction hash format (expected 64-char hex)');
  }

  // Try Soroban RPC first
  try {
    const rpcTx = await rpcServer.getTransaction(txHash);
    if (rpcTx.status === StellarRpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        verified: true,
        txHash,
        ledger: rpcTx.ledger,
        confirmedAt: rpcTx.createdAt
          ? new Date(Number(rpcTx.createdAt) * 1000).toISOString()
          : new Date().toISOString(),
        raw: {
          status: rpcTx.status,
          ledger: rpcTx.ledger,
          txHash: rpcTx.txHash || txHash,
        },
      };
    }
    if (rpcTx.status === StellarRpc.Api.GetTransactionStatus.FAILED) {
      throw new AppError(400, 'Stellar transaction failed on-chain');
    }
    if (rpcTx.status === StellarRpc.Api.GetTransactionStatus.NOT_FOUND) {
      // Fallback check on Horizon in case it was a classic/older tx
      try {
        const hTx = await horizonServer.transactions().transaction(txHash).call();
        if (hTx.successful) {
          return {
            verified: true,
            txHash,
            ledger: hTx.ledger_attr,
            confirmedAt: hTx.created_at,
            raw: { id: hTx.id, ledger: hTx.ledger_attr, successful: hTx.successful },
          };
        }
        throw new AppError(400, 'Stellar transaction was not successful');
      } catch (hErr) {
        if (hErr instanceof AppError) throw hErr;
        throw new AppError(404, 'Transaction not yet found or confirmed on Stellar Testnet');
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(502, `Stellar RPC verification failed: ${err.message}`);
  }
}

/**
 * Load the source account for Soroban transaction preparation.
 * Distinguish an unfunded/unknown account (Horizon 404) from a temporary RPC
 * indexing lag after Friendbot funding, and never bypass the ledger lookup.
 */
async function loadSourceAccountForSoroban(publicKey) {
  try {
    return await rpcServer.getAccount(publicKey);
  } catch (rpcErr) {
    if (!/account not found/i.test(rpcErr?.message || '')) throw rpcErr;

    try {
      await horizonServer.loadAccount(publicKey);
    } catch (horizonErr) {
      if (horizonErr?.response?.status === 404) {
        const fundingHint =
          config.stellar.network === 'TESTNET'
            ? ` Fund the account with testnet XLM (for example via Friendbot: https://friendbot.stellar.org/?addr=${publicKey}) and retry.`
            : ` Fund the account on Stellar ${config.stellar.network} and retry.`;
        throw new AppError(
          400,
          `Stellar account ${publicKey} is not funded on Stellar ${config.stellar.network}.${fundingHint}`
        );
      }
      throw rpcErr;
    }

    // Account is visible on Horizon (e.g. just funded); give Soroban RPC time
    // to reflect the account ledger entry before failing.
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      try {
        return await rpcServer.getAccount(publicKey);
      } catch (retryErr) {
        if (!/account not found/i.test(retryErr?.message || '')) throw retryErr;
      }
    }
    throw new AppError(
      502,
      `Stellar account ${publicKey} exists on Horizon but Soroban RPC has not indexed it yet. Retry in a few seconds.`
    );
  }
}

/**
 * Prepare an unsigned Soroban contract invocation XDR for the user's connected Stellar wallet to sign.
 */
export async function prepareContractInvocationXdr({
  sourcePublicKey,
  method,
  args = [],
}) {
  assertValidStellarPublicKey(sourcePublicKey);
  if (!config.stellar.escrowContractId) {
    throw new AppError(
      503,
      'STELLAR_ESCROW_CONTRACT_ID is not configured yet. Deploy the Soroban contract first.'
    );
  }

  try {
    const account = await loadSourceAccountForSoroban(sourcePublicKey);
    const contract = new Contract(config.stellar.escrowContractId);
    const tx = new TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: config.stellar.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(300)
      .build();

    const prepared = await rpcServer.prepareTransaction(tx);
    return {
      xdr: prepared.toXDR(),
      networkPassphrase: config.stellar.networkPassphrase,
      contractId: config.stellar.escrowContractId,
      method,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, `Failed to prepare Soroban transaction (${method}): ${err.message}`);
  }
}

/**
 * Verify a Stellar transaction that pays an invoice: confirmed on the
 * configured network AND contains a matching classic payment operation to the
 * invoice's destination wallet in the right asset and amount.
 */
export async function verifyPaymentTransaction(txHash, expected) {
  const verification = await verifyStellarTransaction(txHash);
  let operations;
  try {
    const page = await horizonServer
      .operations()
      .forTransaction(txHash)
      .limit(100)
      .call();
    operations = page.records || [];
  } catch (err) {
    throw new AppError(502, `Failed to inspect payment operations: ${err.message}`);
  }
  const match = findMatchingPaymentOperation(operations, expected);
  if (!match) {
    throw new AppError(
      400,
      `Transaction does not contain a confirmed ${expected.assetCode} payment to the invoice destination wallet for the requested amount`
    );
  }
  return { verification, operation: match.operation, amountUnits: match.amountUnits };
}

function jsonSafe(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Buffer.from(value).toString('hex');
  }
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]));
  }
  return value;
}

function normalizeInvocationArg(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return String(value);
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Buffer.from(value).toString('hex').toLowerCase();
  }
  if (typeof value === 'string') return value;
  return value;
}

function invocationArgsMatch(actual, expected) {
  if (expected === undefined) return true;
  const a = normalizeInvocationArg(actual);
  const e = normalizeInvocationArg(expected);
  if (typeof a === 'string' && typeof e === 'string') {
    if (a.toLowerCase() === e.toLowerCase()) return true;
    if (/^-?\d+$/.test(a) && /^-?\d+$/.test(e)) return BigInt(a) === BigInt(e);
    return false;
  }
  return JSON.stringify(a) === JSON.stringify(e);
}

/**
 * Extract the contract invocation from a Soroban transaction envelope.
 * Returns null when the transaction does not invoke a contract.
 */
export function extractContractInvocation(transaction) {
  for (const op of transaction.operations || []) {
    if (op.type !== 'invokeHostFunction') continue;
    const fn = op.func;
    if (!fn || fn.switch().name !== 'hostFunctionTypeInvokeContract') continue;
    const ic = fn.invokeContract();
    const scAddress =
      typeof ic.contractAddress === 'function' ? ic.contractAddress() : ic.contractAddress;
    const fnName =
      typeof ic.functionName === 'function' ? ic.functionName() : ic.functionName;
    const rawArgs = typeof ic.args === 'function' ? ic.args() : ic.args;
    return {
      contractId: Address.fromScAddress(scAddress).toString(),
      method: Buffer.from(fnName).toString('utf8'),
      args: (rawArgs || []).map((arg) => scValToNative(arg)),
    };
  }
  return null;
}

/**
 * Verify that a confirmed Stellar transaction invoked the configured escrow
 * contract with the expected method and arguments. This prevents arbitrary
 * confirmed transaction hashes from being recorded as escrow actions.
 */
export async function verifyContractInvocation(txHash, { method, expectedArgs = [] }) {
  if (!config.stellar.escrowContractId) {
    throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured');
  }
  if (!txHash || typeof txHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new AppError(400, 'Invalid Stellar transaction hash format (expected 64-char hex)');
  }

  let rpcTx;
  try {
    rpcTx = await rpcServer.getTransaction(txHash);
  } catch (err) {
    throw new AppError(502, `Stellar RPC verification failed: ${err.message}`);
  }

  if (rpcTx.status === StellarRpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new AppError(404, 'Transaction not yet found or confirmed on Stellar Testnet');
  }
  if (rpcTx.status === StellarRpc.Api.GetTransactionStatus.FAILED) {
    throw new AppError(400, 'Stellar transaction failed on-chain');
  }
  if (rpcTx.status !== StellarRpc.Api.GetTransactionStatus.SUCCESS) {
    throw new AppError(400, 'Stellar transaction is not confirmed yet');
  }

  let parsed;
  try {
    parsed = TransactionBuilder.fromXDR(rpcTx.envelopeXdr, config.stellar.networkPassphrase);
  } catch (err) {
    throw new AppError(400, `Unable to decode Stellar transaction envelope: ${err.message}`);
  }
  const invocation = extractContractInvocation(parsed);
  if (!invocation) {
    throw new AppError(400, 'Transaction does not contain a Soroban contract invocation');
  }
  if (invocation.contractId !== config.stellar.escrowContractId) {
    throw new AppError(400, 'Transaction does not invoke the configured escrow contract');
  }
  if (invocation.method !== method) {
    throw new AppError(
      400,
      `Transaction invoked ${invocation.method}, expected ${method} on the escrow contract`
    );
  }
  for (let i = 0; i < expectedArgs.length; i++) {
    if (!invocationArgsMatch(invocation.args[i], expectedArgs[i])) {
      throw new AppError(
        400,
        `Transaction ${method} argument ${i + 1} does not match the expected escrow action`
      );
    }
  }

  return {
    verified: true,
    txHash,
    ledger: rpcTx.ledger,
    confirmedAt: rpcTx.createdAt
      ? new Date(Number(rpcTx.createdAt) * 1000).toISOString()
      : new Date().toISOString(),
    invocation: {
      contractId: invocation.contractId,
      method: invocation.method,
      args: jsonSafe(invocation.args),
    },
    raw: {
      status: rpcTx.status,
      ledger: rpcTx.ledger,
      txHash: rpcTx.txHash || txHash,
    },
  };
}

async function simulateContractView(method, args = []) {
  if (!config.stellar.escrowContractId) {
    throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured');
  }
  const contract = new Contract(config.stellar.escrowContractId);
  const source = new Account(config.auth.serverKeypair.publicKey(), '0');
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: config.stellar.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await rpcServer.simulateTransaction(tx);
  if (StellarRpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error || 'Simulation failed');
  }
  return scValToNative(sim.result.retval);
}

/**
 * Read the authoritative on-chain escrow struct from the Soroban contract via
 * simulation (view call). Used to reconcile escrow custody and balance.
 */
export async function getContractEscrowState(onchainEscrowId) {
  if (!config.stellar.escrowContractId) {
    throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured; on-chain escrow state unavailable');
  }
  try {
    const native = await simulateContractView('get_escrow', [scVal.u64(onchainEscrowId)]);
    return {
      contractId: config.stellar.escrowContractId,
      onchainEscrowId: String(onchainEscrowId),
      state: jsonSafe(native),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(502, `Failed to read on-chain escrow state: ${err.message}`);
  }
}

/**
 * Read the authoritative on-chain milestone struct from the Soroban contract.
 */
export async function getContractMilestoneState(onchainEscrowId, milestoneIndex) {
  if (!config.stellar.escrowContractId) {
    throw new AppError(503, 'STELLAR_ESCROW_CONTRACT_ID is not configured; on-chain milestone state unavailable');
  }
  try {
    const native = await simulateContractView('get_milestone', [
      scVal.u64(onchainEscrowId),
      scVal.u32(milestoneIndex),
    ]);
    return {
      contractId: config.stellar.escrowContractId,
      onchainEscrowId: String(onchainEscrowId),
      milestoneIndex: Number(milestoneIndex),
      state: jsonSafe(native),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(502, `Failed to read on-chain milestone state: ${err.message}`);
  }
}

/**
 * Submit an already wallet-signed Stellar transaction XDR and wait briefly for
 * ledger confirmation. Never signs on the server — only relays the user's
 * signed payload and reports verified status.
 */
export async function submitSignedTransaction(signedXdr, pollAttempts = 6, pollDelayMs = 1500) {
  if (!signedXdr || typeof signedXdr !== 'string') {
    throw new AppError(400, 'signedXdr is required');
  }
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(signedXdr, config.stellar.networkPassphrase);
  } catch {
    throw new AppError(400, 'Signed transaction is not valid for the configured Stellar network');
  }

  let sendResult;
  try {
    sendResult = await rpcServer.sendTransaction(tx);
  } catch (err) {
    throw new AppError(502, `Stellar submission failed: ${err.message}`);
  }
  const txHash = sendResult.hash;
  if (!txHash) {
    throw new AppError(502, 'Stellar RPC did not return a transaction hash');
  }
  if (sendResult.status === 'ERROR') {
    throw new AppError(400, `Stellar rejected the transaction: ${JSON.stringify(sendResult.errorResult || sendResult.status)}`);
  }

  for (let i = 0; i < pollAttempts; i++) {
    try {
      const result = await rpcServer.getTransaction(txHash);
      if (result.status === StellarRpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          txHash,
          status: 'SUCCESS',
          ledger: result.ledger,
          confirmedAt: result.createdAt
            ? new Date(Number(result.createdAt) * 1000).toISOString()
            : new Date().toISOString(),
        };
      }
      if (result.status === StellarRpc.Api.GetTransactionStatus.FAILED) {
        throw new AppError(400, 'Stellar transaction failed on-chain');
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
    }
    if (i < pollAttempts - 1) {
      await new Promise((r) => setTimeout(r, pollDelayMs));
    }
  }
  return { txHash, status: 'PENDING' };
}

/**
 * Helper encoders for Soroban contract calls
 */
export const scVal = {
  address: (addr) => new Address(addr).toScVal(),
  i128: (val) => nativeToScVal(BigInt(val), { type: 'i128' }),
  u64: (val) => nativeToScVal(BigInt(val), { type: 'u64' }),
  u32: (val) => nativeToScVal(Number(val), { type: 'u32' }),
  bytes32Hex: (hex) => {
    const buf = Buffer.from(hex.padStart(64, '0').slice(0, 64), 'hex');
    return xdr.ScVal.scvBytes(buf);
  },
  vecI128: (arr) =>
    xdr.ScVal.scvVec(arr.map((v) => nativeToScVal(BigInt(v), { type: 'i128' }))),
  vecU64: (arr) =>
    xdr.ScVal.scvVec(arr.map((v) => nativeToScVal(BigInt(v), { type: 'u64' }))),
};
