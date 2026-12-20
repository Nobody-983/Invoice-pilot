import {
  Keypair,
  Networks,
  TransactionBuilder,
  Address,
  authorizeEntry,
  xdr,
} from '@stellar/stellar-sdk';
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';

export const EXPECTED_NETWORK_PASSPHRASE =
  import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;
export const EXPECTED_NETWORK_LABEL =
  import.meta.env.VITE_STELLAR_NETWORK || 'TESTNET';

const IS_DEV = import.meta.env.DEV;

export const WALLET_PROVIDERS = [
  {
    id: 'varial',
    name: 'Freighter',
    desc: 'Recommended · Official Stellar browser wallet',
  },
  { id: 'albedo', name: 'Albedo', desc: 'Web-based Stellar signing portal' },
  { id: 'xbull', name: 'xBull', desc: 'Multi-platform Stellar wallet' },
];

let kitInitialized = false;
let connectedMode = null; // 'kit' | 'dev'
let devKeypair = null;

function initKit() {
  if (kitInitialized) return;
  const modules = defaultModules({
    filterBy: (m) => ['varial', 'albedo', 'xbull', 'rabet'].includes(m.productId),
  });
  // Prioritise Freighter (Varial module) in the wallet picker
  modules.sort((a, b) => Number(b.productId === 'varial') - Number(a.productId === 'varial'));
  StellarWalletsKit.init({
    modules,
    network: Networks.TESTNET,
    authModal: { showInstallLabel: true, hideUnsupportedWallets: true },
  });
  kitInitialized = true;
}

function normalizeWalletError(err) {
  const raw =
    typeof err === 'string'
      ? err
      : err?.message || err?.ext || 'Wallet operation failed';
  if (/declin|reject|cancel|denied|closed/i.test(raw) || err?.code === -4) {
    return new Error('Wallet request was rejected. No signature was provided.');
  }
  if (/not.*available|install|not.*connected|extension/i.test(raw)) {
    return new Error(
      'Wallet extension not detected. Install Freighter or choose another supported Stellar wallet.'
    );
  }
  return new Error(raw);
}

function assertNetwork(networkPassphrase) {
  if (!networkPassphrase || networkPassphrase !== EXPECTED_NETWORK_PASSPHRASE) {
    throw new Error(
      `Unsupported Stellar network. InvoicePilot requires Stellar ${EXPECTED_NETWORK_LABEL}. Switch your wallet network and try again.`
    );
  }
}

/**
 * Connect a Stellar wallet and return its verified public address + network.
 * providerId: 'varial' (Freighter) | 'albedo' | 'xbull' | undefined (picker) | 'dev' (dev builds only)
 */
export async function connectWallet(providerId) {
  if (providerId === 'dev') {
    if (!IS_DEV) {
      throw new Error('The development signer is only available in local development builds.');
    }
    devKeypair = Keypair.random();
    connectedMode = 'dev';
    return {
      address: devKeypair.publicKey(),
      networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
      provider: 'Dev Ephemeral Wallet',
      isDev: true,
    };
  }

  initKit();
  try {
    let address;
    if (providerId) {
      StellarWalletsKit.setWallet(providerId);
      const result = await StellarWalletsKit.fetchAddress();
      address = result.address;
    } else {
      const result = await StellarWalletsKit.authModal();
      address = result.address;
    }
    if (!address) throw new Error('Wallet did not return a public address');
    let networkPassphrase = EXPECTED_NETWORK_PASSPHRASE;
    try {
      const net = await StellarWalletsKit.getNetwork();
      networkPassphrase = net?.networkPassphrase;
    } catch {
      throw new Error(
        'Could not verify your wallet network. Open your wallet, select Stellar Testnet, and retry.'
      );
    }
    assertNetwork(networkPassphrase);
    connectedMode = 'kit';
    const provider =
      WALLET_PROVIDERS.find((p) => p.id === providerId)?.name || 'Stellar Wallet';
    return { address, networkPassphrase, provider };
  } catch (err) {
    throw normalizeWalletError(err);
  }
}

/**
 * Sign a Stellar transaction XDR (used for SEP-10 challenges and Soroban calls)
 * using the currently connected wallet identity. For multi-party Soroban calls
 * (e.g. extend_deadline), the local dev signer also signs the authorization
 * entries that belong to its address so both parties can sign sequentially.
 */
export async function signTransactionWithWallet(xdrString, address, options = {}) {
  if (connectedMode === 'dev' && devKeypair) {
    let signingXdr = xdrString;
    let parsed = TransactionBuilder.fromXDR(signingXdr, EXPECTED_NETWORK_PASSPHRASE);
    const op = (parsed.operations || []).find((o) => o.type === 'invokeHostFunction');
    const rawEnv = xdr.TransactionEnvelope.fromXDR(signingXdr, 'base64');
    const rawOp = rawEnv?.v1?.tx?.operations?.[0];
    const ihf =
      rawOp?.body?.type === 'invokeHostFunction' ? rawOp.body.invokeHostFunctionOp : null;
    const entries = ihf?.auth || op?.auth || [];

    if (entries.length) {
      let validUntil = options.validUntilLedgerSeq;
      if (!validUntil) {
        try {
          const res = await fetch('https://soroban-testnet.stellar.org', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestLedger' }),
          });
          const data = await res.json();
          validUntil = Number(data?.result?.sequence || 0) + 1000;
        } catch {
          throw new Error(
            'Could not determine the latest Stellar ledger for signing Soroban authorization entries.'
          );
        }
      }
      let changed = false;
      const newAuth = [];
      for (const entry of entries) {
        try {
          const creds = entry.credentials;
          if (!creds || creds.type === 'sorobanCredentialsSourceAccount') {
            newAuth.push(entry);
            continue;
          }
          const node = creds.address || creds.addressV2 || creds.addressWithDelegates?.addressCredentials;
          const entryAddress = node?.address
            ? Address.fromScAddress(node.address).toString()
            : null;
          if (entryAddress && entryAddress === devKeypair.publicKey()) {
            const signed = await authorizeEntry(
              entry,
              devKeypair,
              validUntil,
              EXPECTED_NETWORK_PASSPHRASE
            );
            newAuth.push(signed);
            changed = true;
          } else {
            newAuth.push(entry);
          }
        } catch {
          newAuth.push(entry);
        }
      }
      if (changed && ihf) {
        ihf.auth = newAuth;
        signingXdr = rawEnv.toXDR('base64');
        parsed = TransactionBuilder.fromXDR(signingXdr, EXPECTED_NETWORK_PASSPHRASE);
      }
    }

    // Only the transaction source account adds an envelope signature for
    // Soroban invocations. Non-source Soroban signers (e.g. the freelancer on
    // extend_deadline) sign only their authorization entry; an extra envelope
    // signature is rejected (txBadAuthExtra).
    // Classic transactions such as SEP-10 challenges can require an envelope
    // signature from a wallet that is an operation source even though the
    // transaction source is the server auth account.
    const txSource = parsed.source || parsed.sourceAccount;
    const operations = parsed.operations || [];
    const hasSorobanInvocation = operations.some((op) => op.type === 'invokeHostFunction');
    const isClassicOperationSource = operations.some(
      (op) => (op.source || txSource) === devKeypair.publicKey()
    );
    if (
      txSource === devKeypair.publicKey() ||
      (!hasSorobanInvocation && isClassicOperationSource)
    ) {
      parsed.sign(devKeypair);
    }
    return parsed.toXDR();
  }
  initKit();
  try {
    const net = await StellarWalletsKit.getNetwork();
    assertNetwork(net?.networkPassphrase);

    // Freighter (Varial) signs the transaction envelope via signTransaction,
    // but Soroban authorization entries must be signed separately via
    // signAuthEntry. Without this, the RPC rejects the transaction with
    // txBadAuth because the client's auth entries (added by prepareTransaction)
    // remain unsigned. Both create_escrow and fund_escrow require
    // client.require_auth(), so every wallet-signed escrow tx is affected.
    let signingXdr = xdrString;
    try {
      const rawEnv = xdr.TransactionEnvelope.fromXDR(xdrString, 'base64');
      const rawOp = rawEnv?.v1?.tx?.operations?.[0];
      const ihf = rawOp?.body?.type === 'invokeHostFunction' ? rawOp.body.invokeHostFunctionOp : null;
      const entries = ihf?.auth || [];
      if (entries.length) {
        const newAuth = [];
        let changed = false;
        for (const entry of entries) {
          try {
            const creds = entry.credentials;
            const node = creds.address || creds.addressV2 || creds.addressWithDelegates?.addressCredentials;
            const entryAddress = node?.address
              ? Address.fromScAddress(node.address).toString()
              : null;
            if (entryAddress && entryAddress === address) {
              const signed = await StellarWalletsKit.signAuthEntry(entry.toXDR('base64'), {
                networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
                address,
              });
              const signedEntry = xdr.SorobanAuthorizationEntry.fromXDR(signed.signedAuthEntry, 'base64');
              newAuth.push(signedEntry);
              changed = true;
            } else {
              newAuth.push(entry);
            }
          } catch {
            newAuth.push(entry);
          }
        }
        if (changed && ihf) {
          ihf.auth = newAuth;
          signingXdr = rawEnv.toXDR('base64');
        }
      }
    } catch {
      // If auth entry parsing/modification fails, proceed with the original
      // XDR and let signTransaction handle what it can.
    }

    const result = await StellarWalletsKit.signTransaction(signingXdr, {
      networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
      address,
    });
    if (!result?.signedTxXdr) throw new Error('Wallet did not return a signed transaction');
    return result.signedTxXdr;
  } catch (err) {
    throw normalizeWalletError(err);
  }
}

export async function disconnectWallet() {
  devKeypair = null;
  connectedMode = null;
  if (kitInitialized) {
    try {
      await StellarWalletsKit.disconnect();
    } catch {
      // ignore wallet-side disconnect errors
    }
  }
}

const HORIZON_URL =
  import.meta.env.VITE_STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';

async function accountExistsOnHorizon(publicKey) {
  try {
    const res = await fetch(`${HORIZON_URL}/accounts/${encodeURIComponent(publicKey)}`);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ensure a Stellar Testnet account exists on-ledger. If it is unfunded, use
 * the real Testnet Friendbot and wait until Horizon can see the account before
 * preparing a Soroban transaction from it.
 */
export async function ensureTestnetAccountFunded(publicKey) {
  if (!publicKey) return false;
  if (await accountExistsOnHorizon(publicKey)) return true;
  if (EXPECTED_NETWORK_LABEL !== 'TESTNET') return false;

  try {
    const res = await fetch(
      `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (!/already|exist/i.test(text)) return false;
    }
  } catch {
    // fall through to visibility polling below
  }
  // Friendbot submits a ledger transaction; wait until Horizon can see the
  // account before preparing a Soroban transaction from it.
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await accountExistsOnHorizon(publicKey)) return true;
  }
  return false;
}

/** Fund an ephemeral dev wallet via Friendbot so it can pay Testnet fees. */
export async function ensureDevWalletFunded() {
  if (connectedMode !== 'dev' || !devKeypair) return false;
  return ensureTestnetAccountFunded(devKeypair.publicKey());
}

export function isDevSigner() {
  return connectedMode === 'dev';
}

export function devWalletAvailable() {
  return IS_DEV;
}
