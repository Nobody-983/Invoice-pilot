import { Keypair } from '@stellar/stellar-sdk';
import { pool, withTransaction } from '../src/db/pool.js';
import { config } from '../src/config/env.js';
import { canonicalSha256 } from '../src/utils/crypto.js';

const U = (dollars) => (BigInt(dollars) * 10_000_000n).toString();

function lineItemsFor(title, amountUnits) {
  return JSON.stringify([
    {
      description: title,
      quantity: '1',
      unitPriceUnits: amountUnits,
      lineTotalUnits: amountUnits,
    },
  ]);
}

async function seed() {
  await withTransaction(async (client) => {
    const existing = await client.query(
      'SELECT id FROM projects WHERE is_demo = TRUE LIMIT 1'
    );
    if (existing.rows.length > 0) {
      console.log('Demo seed data already present. Skipping.');
      return;
    }

    const freelancerWallet = Keypair.random().publicKey();
    const clientWallet = Keypair.random().publicKey();
    const resolverWallet = Keypair.random().publicKey();

    const freelancerRes = await client.query(
      `INSERT INTO users (wallet_address, username, role, company)
       VALUES ($1, 'elena', 'freelancer', 'Vance Studio')
       RETURNING id`,
      [freelancerWallet]
    );
    const clientRes = await client.query(
      `INSERT INTO users (wallet_address, username, role, company)
       VALUES ($1, 'marcus', 'client', 'Northstar Labs')
       RETURNING id`,
      [clientWallet]
    );
    const resolverRes = await client.query(
      `INSERT INTO users (wallet_address, username, role, company)
       VALUES ($1, 'resolver', 'resolver', 'InvoicePilot Mediation')
       RETURNING id`,
      [resolverWallet]
    );

    const freelancerId = freelancerRes.rows[0].id;
    const clientId = clientRes.rows[0].id;
    const resolverId = resolverRes.rows[0].id;

    for (const [userId, wallet] of [
      [freelancerId, freelancerWallet],
      [clientId, clientWallet],
      [resolverId, resolverWallet],
    ]) {
      await client.query(
        `INSERT INTO wallets (user_id, public_key, network, provider, is_primary, verified_at)
         VALUES ($1, $2, 'TESTNET', 'Seed', TRUE, NOW())
         ON CONFLICT (user_id, public_key, network) DO NOTHING`,
        [userId, wallet]
      );
    }

    // Seed Project 1 (Atlas Treasury Dashboard v2 - IN_PROGRESS, MS1 released, MS2 submitted)
    const atlasTerms = {
      revisionAllowance: 2,
      reviewPeriodHours: 72,
      gracePeriodHours: 48,
      refundRule:
        'Unstarted or missed milestones eligible for refund after deadline + 48h grace period unless submitted on time.',
      disputeCondition: '48h negotiation followed by authorized resolver split or full settlement.',
      handoverRequirement: 'Repository transfer & docs after final milestone confirmation.',
    };
    const atlasHash = canonicalSha256({ title: 'Atlas Treasury Dashboard v2', terms: atlasTerms });

    const p1Res = await client.query(
      `INSERT INTO projects (
        title, description, freelancer_id, client_id, client_name, client_wallet_address,
        asset_code, asset_address, network, total_amount_units, status, deadline_at, is_demo
      ) VALUES (
        'Atlas Treasury Dashboard v2',
        'Multi-currency treasury console with cashflow forecasting and Stellar audit logs.',
        $1, $2, 'Northstar Labs', $3,
        'USDC', $4, 'TESTNET', $5, 'IN_PROGRESS', '2027-01-15T23:59:59Z', TRUE
      ) RETURNING id`,
      [freelancerId, clientId, clientWallet, config.stellar.usdcSacAddress, U(4800)]
    );
    const p1Id = p1Res.rows[0].id;

    const ag1Res = await client.query(
      `INSERT INTO agreements (
        project_id, version, terms_json, agreement_hash, status, freelancer_accepted_at, client_accepted_at, created_by
      ) VALUES ($1, 1, $2, $3, 'FINALIZED', NOW() - INTERVAL '18 days', NOW() - INTERVAL '17 days', $4)
      RETURNING id`,
      [p1Id, JSON.stringify(atlasTerms), atlasHash, freelancerId]
    );
    const ag1Id = ag1Res.rows[0].id;

    const esc1Res = await client.query(
      `INSERT INTO escrows (
        project_id, contract_id, asset_code, asset_address, network, agreement_hash,
        total_amount_units, released_amount_units, status, funded_tx_hash, funded_at, is_demo
      ) VALUES (
        $1, 'DEMO_SEED_CONTRACT_ATLAS', 'USDC', $2, 'TESTNET', $3,
        $4, $5, 'IN_PROGRESS', 'demo_seed_tx_atlas_funded_0001', NOW() - INTERVAL '16 days', TRUE
      ) RETURNING id`,
      [p1Id, config.stellar.usdcSacAddress, atlasHash, U(4800), U(1000)]
    );
    const esc1Id = esc1Res.rows[0].id;

    const ms1Res = await client.query(
      `INSERT INTO milestones (
        project_id, agreement_id, milestone_index, title, acceptance_criteria, amount_units, due_at, status, submitted_at, approved_at, released_at
      ) VALUES (
        $1, $2, 1, 'System Architecture & Design Tokens', 'Design system tokens and OpenAPI schema.',
        $3, '2026-12-05T23:59:59Z', 'RELEASED', NOW() - INTERVAL '12 days', NOW() - INTERVAL '11 days', NOW() - INTERVAL '11 days'
      ) RETURNING id`,
      [p1Id, ag1Id, U(1000)]
    );

    const ms2Res = await client.query(
      `INSERT INTO milestones (
        project_id, agreement_id, milestone_index, title, acceptance_criteria, amount_units, due_at, status, revisions_used, submitted_at
      ) VALUES (
        $1, $2, 2, 'Core Ledger & Role Permissions UI', 'Interactive ledger table, CSV export, and RBAC guards.',
        $3, '2026-12-19T23:59:59Z', 'SUBMITTED', 1, NOW() - INTERVAL '1 day'
      ) RETURNING id`,
      [p1Id, ag1Id, U(1400)]
    );

    await client.query(
      `INSERT INTO milestones (project_id, agreement_id, milestone_index, title, acceptance_criteria, amount_units, due_at, status)
       VALUES
       ($1, $2, 3, 'Cashflow Forecasting & Alerts Engine', '90-day projection model and threshold alerts.', $3, '2027-01-04T23:59:59Z', 'IN_PROGRESS'),
       ($1, $2, 4, 'Security Audit, QA & Source Handover', 'Passing E2E suite and Git repo handover.', $4, '2027-01-15T23:59:59Z', 'LOCKED')`,
      [p1Id, ag1Id, U(1400), U(1000)]
    );

    await client.query(
      `INSERT INTO deliverables (milestone_id, project_id, submitted_by, summary, preview_url, evidence_hash)
       VALUES ($1, $2, $3, 'Implemented multi-account ledger view with filter pipeline and unit tests.', 'https://preview.invoicepilot.demo/atlas-ledger', $4)`,
      [ms2Res.rows[0].id, p1Id, freelancerId, canonicalSha256({ ms: 2, preview: 'atlas-ledger' })]
    );

    await client.query(
      `INSERT INTO transactions (
        project_id, escrow_id, milestone_id, tx_hash, tx_type, asset_code, asset_address, amount_units, network, status, confirmed_at, is_demo
      ) VALUES (
        $1, $2, $3, 'demo_seed_tx_atlas_ms1_release_0002', 'RELEASE_MILESTONE', 'USDC', $4, $5, 'TESTNET', 'CONFIRMED', NOW() - INTERVAL '11 days', TRUE
      )`,
      [p1Id, esc1Id, ms1Res.rows[0].id, config.stellar.usdcSacAddress, U(1000)]
    );

    const inv1Res = await client.query(
      `INSERT INTO invoices (
        invoice_number, project_id, milestone_id, freelancer_id, client_id, client_name,
        project_title, milestone_title, asset_code, subtotal_units, discount_units, tax_bps,
        tax_units, total_units, description, line_items, status, issued_at, due_at, paid_at,
        tx_hash, freelancer_wallet, client_wallet, payment_instructions, is_demo
      ) VALUES (
        'IP-2026-001', $1, $2, $3, $4, 'Northstar Labs',
        'Atlas Treasury Dashboard v2', 'System Architecture & Design Tokens', 'USDC', $5, 0, 0,
        0, $5, 'Design system and API contract for Atlas Treasury Dashboard.', $6, 'PAID',
        NOW() - INTERVAL '12 days', NOW() - INTERVAL '9 days', NOW() - INTERVAL '11 days',
        'demo_seed_tx_atlas_ms1_release_0002', $7, $8, 'Paid via milestone release on Stellar Testnet.', TRUE
      ) RETURNING id`,
      [
        p1Id,
        ms1Res.rows[0].id,
        freelancerId,
        clientId,
        U(1000),
        lineItemsFor('System Architecture & Design Tokens', U(1000)),
        freelancerWallet,
        clientWallet,
      ]
    );

    await client.query(
      `INSERT INTO invoices (
        invoice_number, project_id, milestone_id, freelancer_id, client_id, client_name,
        project_title, milestone_title, asset_code, subtotal_units, discount_units, tax_bps,
        tax_units, total_units, description, line_items, status, issued_at, due_at,
        freelancer_wallet, client_wallet, payment_instructions, is_demo
      ) VALUES (
        'IP-2026-002', $1, $2, $3, $4, 'Northstar Labs',
        'Atlas Treasury Dashboard v2', 'Core Ledger & Role Permissions UI', 'USDC', $5, 0, 0,
        0, $5, 'Interactive ledger table, filters, CSV export, and RBAC guards.', $6, 'SENT',
        NOW() - INTERVAL '1 day', NOW() + INTERVAL '2 days',
        $7, $8, 'Send USDC on Stellar Testnet with memo IP-2026-002.', TRUE
      )`,
      [
        p1Id,
        ms2Res.rows[0].id,
        freelancerId,
        clientId,
        U(1400),
        lineItemsFor('Core Ledger & Role Permissions UI', U(1400)),
        freelancerWallet,
        clientWallet,
      ]
    );

    const inv4Res = await client.query(
      `INSERT INTO invoices (
        invoice_number, freelancer_id, client_id, client_name, project_title, milestone_title,
        asset_code, subtotal_units, discount_units, tax_bps, tax_units, total_units,
        description, line_items, status, issued_at, due_at, freelancer_wallet, client_wallet,
        payment_instructions, is_demo
      ) VALUES (
        'IP-2026-004', $1, $2, 'Boreal Analytics', 'Boreal Analytics Retainer', 'November Metric Pipeline',
        'USDC', $3, 0, 0, 0, $3, 'Monthly analytics pipeline maintenance retainer.', $4,
        'OVERDUE', NOW() - INTERVAL '27 days', NOW() - INTERVAL '12 days', $5, $6,
        'Send USDC on Stellar Testnet with memo IP-2026-004.', TRUE
      ) RETURNING id`,
      [
        freelancerId,
        clientId,
        U(950),
        lineItemsFor('November Metric Pipeline', U(950)),
        freelancerWallet,
        clientWallet,
      ]
    );

    await client.query(
      `INSERT INTO invoice_payments (
        invoice_id, amount_units, asset_code, tx_hash, payer_wallet, status, ledger, paid_at
      ) VALUES ($1, $2, 'USDC', 'demo_seed_tx_atlas_ms1_release_0002', $3, 'CONFIRMED', 100, NOW() - INTERVAL '11 days')`,
      [inv1Res.rows[0].id, U(1000), clientWallet]
    );

    // Seed Project 2 (Disputed Solstice project)
    const p2Res = await client.query(
      `INSERT INTO projects (
        title, description, freelancer_id, client_id, client_name, client_wallet_address,
        asset_code, asset_address, network, total_amount_units, status, deadline_at, is_demo
      ) VALUES (
        'Solstice Brand & WebGL Launchpad',
        'Interactive launch site with 3D showcase and CMS templates.',
        $1, $2, 'Solstice AI', $3,
        'USDC', $4, 'TESTNET', $5, 'DISPUTED', '2026-12-28T23:59:59Z', TRUE
      ) RETURNING id`,
      [freelancerId, clientId, clientWallet, config.stellar.usdcSacAddress, U(3200)]
    );
    const p2Id = p2Res.rows[0].id;
    const solHash = canonicalSha256({ title: 'Solstice Brand & WebGL Launchpad' });
    const ag2Res = await client.query(
      `INSERT INTO agreements (project_id, version, terms_json, agreement_hash, status, freelancer_accepted_at, client_accepted_at, created_by)
       VALUES ($1, 1, $2, $3, 'FINALIZED', NOW() - INTERVAL '25 days', NOW() - INTERVAL '24 days', $4) RETURNING id`,
      [p2Id, JSON.stringify(atlasTerms), solHash, freelancerId]
    );
    const esc2Res = await client.query(
      `INSERT INTO escrows (
        project_id, contract_id, asset_code, asset_address, network, agreement_hash,
        total_amount_units, released_amount_units, status, funded_tx_hash, funded_at, is_demo
      ) VALUES (
        $1, 'DEMO_SEED_CONTRACT_SOLSTICE', 'USDC', $2, 'TESTNET', $3,
        $4, $5, 'DISPUTED', 'demo_seed_tx_solstice_funded_0003', NOW() - INTERVAL '23 days', TRUE
      ) RETURNING id`,
      [p2Id, config.stellar.usdcSacAddress, solHash, U(3200), U(1400)]
    );
    const solMs2Res = await client.query(
      `INSERT INTO milestones (project_id, agreement_id, milestone_index, title, acceptance_criteria, amount_units, due_at, status)
       VALUES ($1, $2, 2, 'Pricing Engine & CMS Templates', 'Dynamic tier toggle and headless CMS bindings.', $3, '2026-12-14T23:59:59Z', 'DISPUTED')
       RETURNING id`,
      [p2Id, ag2Res.rows[0].id, U(1800)]
    );

    await client.query(
      `INSERT INTO disputes (
        project_id, milestone_id, escrow_id, opened_by, reason, disputed_amount_units,
        status, negotiation_deadline_at, messages_json, is_demo
      ) VALUES (
        $1, $2, $3, $4,
        'Client requested 3 additional custom ROI calculators outside Agreement v1.',
        $5, 'MEDIATION', NOW() + INTERVAL '24 hours',
        $6, TRUE
      )`,
      [
        p2Id,
        solMs2Res.rows[0].id,
        esc2Res.rows[0].id,
        clientId,
        U(1800),
        JSON.stringify([
          {
            id: 'msg_seed_1',
            author: 'Marcus Chen (client)',
            role: 'client',
            timestamp: new Date().toISOString(),
            body: 'We expected three custom ROI calculator embeds inside the pricing templates.',
          },
          {
            id: 'msg_seed_2',
            author: 'Elena Vance (freelancer)',
            role: 'freelancer',
            timestamp: new Date().toISOString(),
            body: 'Agreement v1 specifies dynamic tier toggle & CMS bindings, both live in preview.',
          },
          {
            id: 'msg_seed_3',
            author: 'InvoicePilot Resolver',
            role: 'resolver',
            timestamp: new Date().toISOString(),
            body: `Resolver (${resolverId}) reviewing Agreement SHA-256 and preview evidence.`,
          },
        ]),
      ]
    );

    console.log(
      `Seeded InvoicePilot demo users and records (is_demo = TRUE). Invoice ${inv4Res.rows[0].id} overdue.`
    );
  });

  await pool.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
