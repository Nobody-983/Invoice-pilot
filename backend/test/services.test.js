import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Contract,
  Account,
  TransactionBuilder,
  Networks,
  nativeToScVal,
} from '@stellar/stellar-sdk';
import {
  computeInvoiceTotals,
  deriveInvoiceStatus,
  findMatchingPaymentOperation,
  decimalStringToBaseUnits,
} from '../src/services/invoiceService.js';
import { extractContractInvocation } from '../src/services/stellarService.js';
import {
  escrowStatus,
  milestoneStatus,
  computeEscrowTotals,
  allMilestonesFinal,
  bytesEqualHex,
} from '../src/utils/stellarState.js';

test('invoice integer totals: line items, discount, tax basis points', () => {
  const totals = computeInvoiceTotals({
    lineItems: [
      { description: 'Design', quantity: '2', unitPriceUnits: '1000000000' }, // 2 x 100 = 200
      { description: 'Build', quantity: 1, unitPriceUnits: '500000000' }, // 1 x 50 = 50
    ],
    discountUnits: '100000000', // 10
    taxBps: 500, // 5%
  });
  assert.equal(totals.subtotalUnits, '2500000000');
  assert.equal(totals.discountUnits, '100000000');
  // 240 * 5% = 12
  assert.equal(totals.taxUnits, '120000000');
  assert.equal(totals.totalUnits, '2520000000');
  assert.equal(totals.lineItems[0].lineTotalUnits, '2000000000');
});

test('invoice integer totals never use floating point and reject bad input', () => {
  assert.throws(() =>
    computeInvoiceTotals({
      lineItems: [{ description: 'X', quantity: '1', unitPriceUnits: '10.5' }],
    })
  );
  assert.throws(() =>
    computeInvoiceTotals({
      lineItems: [{ description: 'X', quantity: '1', unitPriceUnits: '100' }],
      discountUnits: '101',
    })
  );
  assert.throws(() =>
    computeInvoiceTotals({
      lineItems: [{ description: 'X', quantity: '0', unitPriceUnits: '100' }],
    })
  );
});

test('invoice status derivation separates paid, partial and overdue', () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000).toISOString();
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'DRAFT', totalUnits: '100', paidUnits: '0', dueDate: past }),
    'DRAFT'
  );
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'CANCELLED', totalUnits: '100', paidUnits: '100', dueDate: past }),
    'CANCELLED'
  );
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'SENT', totalUnits: '100', paidUnits: '0', dueDate: past }),
    'OVERDUE'
  );
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'SENT', totalUnits: '100', paidUnits: '40', dueDate: past }),
    'PARTIALLY_PAID'
  );
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'PARTIALLY_PAID', totalUnits: '100', paidUnits: '100', dueDate: future }),
    'PAID'
  );
  assert.equal(
    deriveInvoiceStatus({ currentStatus: 'VIEWED', totalUnits: '100', paidUnits: '0', dueDate: future }),
    'VIEWED'
  );
});

test('Stellar payment operation matching verifies destination, asset and amount', () => {
  const ops = [
    { type: 'payment', to: 'GOTHER', asset_type: 'native', amount: '10.0000000' },
    { type: 'payment', to: 'GCLIENT', asset_type: 'credit_alphanum4', asset_code: 'USDC', amount: '250.5000000' },
  ];
  assert.ok(
    findMatchingPaymentOperation(ops, {
      destination: 'GCLIENT',
      assetCode: 'USDC',
      amountUnits: '2500000000',
    })
  );
  assert.equal(
    findMatchingPaymentOperation(ops, {
      destination: 'GCLIENT',
      assetCode: 'USDC',
      amountUnits: '2505000001', // 1 stroop more than paid
    }),
    null
  );
  assert.equal(
    findMatchingPaymentOperation(ops, {
      destination: 'GOTHER',
      assetCode: 'USDC',
      amountUnits: '1',
    }),
    null
  );
  assert.equal(
    findMatchingPaymentOperation(ops, {
      destination: 'GOTHER',
      assetCode: 'XLM',
      amountUnits: '100000000',
    }).amountUnits,
    '100000000'
  );
  assert.equal(decimalStringToBaseUnits('0.0000001'), 1n);
});

test('Soroban invocation extraction verifies contract, method and arguments', () => {
  const contractId = 'CBHC7G6F5SMYIG4FGVBJS547JO7XYQ2UGHHIVBEIXOFDZYP4M2NNOXWD';
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(
    new Account('GB6C2XSUHHNYTK33TXO2FDLXXPHPNUZPBIXQTNXABBVEHCGCDKOIRHXO', '1'),
    { fee: '100', networkPassphrase: Networks.TESTNET }
  )
    .addOperation(contract.call('fund_escrow', nativeToScVal(123n, { type: 'u64' })))
    .setTimeout(60)
    .build();
  const parsed = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET);
  const invocation = extractContractInvocation(parsed);
  assert.ok(invocation);
  assert.equal(invocation.contractId, contractId);
  assert.equal(invocation.method, 'fund_escrow');
  assert.equal(String(invocation.args[0]), '123');
});

test('on-chain escrow/milestone state normalization and award totals', () => {
  assert.equal(escrowStatus({ status: 0 }), 'Created');
  assert.equal(escrowStatus({ status: 1 }), 'Funded');
  assert.equal(escrowStatus({ status: 2 }), 'Completed');
  assert.equal(milestoneStatus({ status: 1 }), 'Submitted');
  assert.equal(milestoneStatus({ status: 3 }), 'Approved');
  assert.equal(milestoneStatus({ status: 5 }), 'Resolved');
  assert.equal(milestoneStatus({ status: 6 }), 'Refunded');

  const state = {
    status: 2,
    milestones: [
      { status: 3, freelancer_award: 100n, client_award: 0n },
      { status: 5, freelancer_award: 60n, client_award: 40n },
      { status: 6, freelancer_award: 0n, client_award: 50n },
    ],
  };
  assert.deepEqual(computeEscrowTotals(state), {
    releasedAmountUnits: '160',
    refundedAmountUnits: '90',
  });
  assert.equal(allMilestonesFinal(state), true);
  assert.equal(
    allMilestonesFinal({ milestones: [{ status: 1 }] }),
    false
  );
  assert.equal(bytesEqualHex(Buffer.from('abcd', 'hex'), 'ABCD'), true);
});
