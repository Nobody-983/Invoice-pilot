import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { Asset, Networks } from '@stellar/stellar-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const networkPassphrase =
  process.env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;

const xlmSacAddress =
  process.env.STELLAR_XLM_SAC_ADDRESS ||
  Asset.native().contractId(networkPassphrase);

// Official Circle Stellar Testnet USDC issuer: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
const usdcIssuer =
  process.env.STELLAR_USDC_ISSUER ||
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const usdcSacAddress =
  process.env.STELLAR_USDC_SAC_ADDRESS ||
  new Asset('USDC', usdcIssuer).contractId(networkPassphrase);

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  jwtSecret:
    process.env.JWT_SECRET || 'invoicepilot_dev_secret_change_in_production',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://acknowlege@/invoicepilot?host=/var/run/postgresql',
  stellar: {
    network: process.env.STELLAR_NETWORK || 'TESTNET',
    rpcUrl: process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org',
    horizonUrl:
      process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org',
    networkPassphrase,
    escrowContractId: process.env.STELLAR_ESCROW_CONTRACT_ID || '',
    resolverPublicKey: process.env.STELLAR_RESOLVER_PUBLIC_KEY || '',
    xlmSacAddress,
    usdcIssuer,
    usdcSacAddress,
  },
};
