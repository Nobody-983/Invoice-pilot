import * as freighterApiNamespace from '@stellar/freighter-api'
import { Keypair, Networks, TransactionBuilder, Address, authorizeEntry, xdr } from '@stellar/stellar-sdk'
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils'
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk'

// The Freighter/Varial API is a UMD bundle. Read it through the module
// namespace and prefer the shape that carries the API functions.
const freighterNamespace = freighterApiNamespace
const freighter = freighterNamespace['module.exports'] || freighterNamespace.default

const {
  isConnected,
  getAddress,
  getNetwork: getFreighterNetwork,
  requestAccess,
  signMessage: freighterSignMessage,
  signTransaction: freighterSignTransaction,
} = freighter

if (
  typeof isConnected !== 'function' ||
  typeof getAddress !== 'function' ||
  typeof requestAccess !== 'function'
) {
  throw new Error('Freighter/Varial API is unavailable')
}

export const EXPECTED_NETWORK_PASSPHRASE =
  import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;
export const EXPECTED_NETWORK_LABEL = import.meta.env.VITE_STELLAR_NETWORK || 'TESTNET'

/**
 * Freighter was renamed Varial (https://varialwallet.com). The browser
 * extension, the mobile app and the web wallet all use the same SEP-10
 * / Freighter API, so the same installation link covers them.
 */
export const FREIGHTER_INSTALL_URL = 'https://varialwallet.com/download'

const REJECT_PATTERN = /declin|reject|cancel|denied|closed|user refused|\buser said no/i
const NOT_INSTALLED_PATTERN = /not.*install|is not installed|please install|extension.*not found|no wallet|connect.*wallet.*first|getNetworkDetails.*error|requestAccess.*not allowed|permission.*denied/i
const NETWORK_MISMATCH_PATTERN = /wrong.*network|unsupported.*network|network.*mismatch|not.*on.*testnet|testnet.*not|expected.*network|switch.*network/i

/**
 * Classify a wallet error so the user gets an actionable message instead of
 * a raw SDK error. Rejection is the only case where no signature exists, so
 * the caller can safely let the user retry.
 */
export function normalizeWalletError(err) {
  const raw =
    typeof err === 'string'
      ? err
      : err?.message || err?.ext || err?.error?.message || 'Wallet operation failed'
  const text = String(raw || '')
  if (REJECT_PATTERN.test(text)) {
    return new Error('Wallet request rejected. No signature was provided. You can try again.')
  }
  if (NOT_INSTALLED_PATTERN.test(text)) {
    return new Error(
      'Freighter was not detected. Install the Varial (formerly Freighter) wallet, open it, connect to Stellar Testnet, then try again.'
    )
  }
  if (NETWORK_MISMATCH_PATTERN.test(text)) {
    return new Error(
      `Your wallet is not on ${EXPECTED_NETWORK_LABEL}. Open your wallet, switch to Stellar Testnet, then try again.`
    )
  }
  if (text.includes('No wallet has been connected')) {
    return new Error('No Freighter wallet is connected. Click Connect Freighter and approve the connection request.')
  }
  return new Error(text)
}

/**
 * Detect a reachable Freighter/Varial extension. Returns false when the
 * extension is missing or not connected, so the UI can offer the install
 * link instead of a generic failure.
 */
export async function detectFreighter() {
  if (typeof window === 'undefined') return false
  // Mobile and platform wrappers expose a provider too, but their connection
  // flow is handled by the wallet SDK below; only report a direct install
  // state for browser extensions.
  const provider = window.stellar?.provider
  if (provider === 'freighter' || provider === 'varial') {
    try {
      const res = await isConnected()
      if (res?.isConnected) return true
    } catch {
      // Fall through to a direct API probe.
    }
    return false
  }
  try {
    const res = await isConnected()
    if (res?.isConnected) return true
    return Boolean(res?.error || window.freighter || window.stellar?.provider)
  } catch (err) {
    const message = String(err?.message || '')
    if (/not.*installed|is not installed|please install|no wallet|extension/i.test(message)) return false
    return false
  }
}

/**
 * Connect Freighter and return its verified public address and network.
 * Uses the Freighter API directly so the connection request is explicit and
 * so we can tell the difference between: not installed, rejected, network
 * mismatch and a successful connection. The wallet SDK is kept for other
 * wallets and for its own fallback path.
 */
async function connectWithKit(providerId) {
  initKit()
  try {
    let address
    if (providerId) {
      StellarWalletsKit.setWallet(providerId)
      const result = await StellarWalletsKit.fetchAddress()
      address = result.address
    } else {
      const result = await StellarWalletsKit.authModal()
      address = result.address
    }
    if (!address) throw new Error('Wallet did not return a public address')
    let networkPassphrase = EXPECTED_NETWORK_PASSPHRASE
    try {
      const net = await StellarWalletsKit.getNetwork()
      networkPassphrase = net?.networkPassphrase
    } catch {
      throw new Error('Could not verify your wallet network. Open your wallet, select Stellar Testnet, and retry.')
    }
    assertNetwork(networkPassphrase)
    connectedMode = 'kit'
    const provider = WALLET_PROVIDERS.find((p) => p.id === providerId)?.name || 'Stellar Wallet'
    return { address, networkPassphrase, provider }
  } catch (err) {
    throw normalizeWalletError(err)
  }
};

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

function assertNetwork(networkPassphrase) {
  if (!networkPassphrase || networkPassphrase !== EXPECTED_NETWORK_PASSPHRASE) {
    throw new Error(
      `Unsupported Stellar network. InvoicePilot requires Stellar ${EXPECTED_NETWORK_LABEL}. Switch your wallet network and try again.`
    );
  }
}

/**
 * Connect a Stellar wallet and return its verified public address + network.
 * providerId: 'varial' (Freighter, default) | 'albedo' | 'xbull' |
 * undefined (picker) | 'dev' (dev builds only)
 *
 * Freighter connects through the Freighter/Varial API directly so a missing
 * extension, a rejected request and a network mismatch produce distinct,
 * actionable errors. The wallet kit handles the other supported wallets.
 */
export async function connectFreighter() {
  initKit()
  try {
    const connected = await isConnected()
    if (connected?.isConnected) {
      const existing = await getAddress()
      if (existing?.address) {
        assertNetwork((await getFreighterNetwork())?.networkPassphrase)
        connectedMode = 'freighter'
        return {
          address: existing.address,
          networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
          provider: 'Freighter',
          isFreighter: true,
        }
      }
    }
    const requested = await requestAccess()
    if (requested?.error || !requested?.address) {
      throw new Error(
        requested?.error?.message || 'Freighter did not return a public address.'
      )
    }
    const net = await getFreighterNetwork()
    if (net?.error) throw new Error(net.error.message || 'Could not read wallet network')
    assertNetwork(net?.networkPassphrase)
    connectedMode = 'freighter'
    return {
      address: requested.address,
      networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
      provider: 'Freighter',
      isFreighter: true,
    }
  } catch (err) {
    throw normalizeWalletError(err)
  }
}

export async function connectWallet(providerId = 'varial') {
  if (providerId === 'varial' || providerId === undefined) {
    return connectFreighter()
  }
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

  try {
    return await connectWithKit(providerId);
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

  if (connectedMode === 'freighter') {
    try {
      const net = await getFreighterNetwork();
      if (net?.error) throw new Error(net.error.message || 'Could not read wallet network');
      assertNetwork(net?.networkPassphrase);
      const result = await freighterSignTransaction(xdrString, {
        address,
        networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
      });
      if (result?.error || !result?.signedTxXdr) {
        throw new Error(
          result?.error?.message || 'Freighter did not return a signed transaction'
        );
      }
      return result.signedTxXdr;
    } catch (err) {
      throw normalizeWalletError(err);
    }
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

/**
 * Sign an arbitrary message (SEP-10 challenge) with the connected wallet.
 * Freighter signs with signMessage, which is a real wallet signature; the
 * server verifies it with WebAuth.verifyChallengeSignedMessage (never a
 * client-side or custom check).
 */
export async function signMessageWithWallet(message, address) {
  if (connectedMode === 'dev' && devKeypair) {
    // Keypair.signMessage signs the raw UTF-8 message; SEP-10 message signing
    // is just a signature over that text, verified server-side with the same
    // call the SDK uses for account-domain auth.
    const signature = devKeypair.signMessage(new TextEncoder().encode(message))
    return {
      address: address || devKeypair.publicKey(),
      signedMessage: signature.toString(),
      signerAddress: address || devKeypair.publicKey(),
    }
  }

  if (connectedMode === 'freighter') {
    const result = await freighterSignMessage(message, {
      address,
      networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
    })
    if (result?.error || !result?.signedMessage) {
      throw new Error(result?.error?.message || 'Freighter did not sign the message')
    }
    return {
      address: result.signerAddress || address,
      signedMessage: result.signedMessage,
      signerAddress: result.signerAddress,
    }
  }

  initKit()
  try {
    const result = await StellarWalletsKit.signMessage(message, {
      networkPassphrase: EXPECTED_NETWORK_PASSPHRASE,
      address,
    })
    if (!result?.signedMessage) throw new Error('Wallet did not return a signed message')
    return {
      address: result.signerAddress || address,
      signedMessage: result.signedMessage,
      signerAddress: result.signerAddress,
    }
  } catch (err) {
    throw normalizeWalletError(err)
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
