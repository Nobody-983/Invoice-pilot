import {
  StrKey,
  rpc as StellarRpc,
  Horizon,
  Contract,
  TransactionBuilder,
  Address,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { config } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const rpcServer = new StellarRpc.Server(config.stellar.rpcUrl);
const horizonServer = new Horizon.Server(config.stellar.horizonUrl);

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
    const account = await rpcServer.getAccount(sourcePublicKey);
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
    throw new AppError(400, `Failed to prepare Soroban transaction (${method}): ${err.message}`);
  }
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
