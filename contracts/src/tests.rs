extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Env, IntoVal, Val,
};

const DAY: u64 = 86_400;
const T0: u64 = 1_800_000_000;

fn hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

struct World {
    env: Env,
    contract: Address,
    token: Address,
    client: Address,
    freelancer: Address,
    resolver: Address,
}

impl World {
    fn new(mock_all: bool) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let admin = Address::generate(&env);
        let contract = env.register(EscrowContract, ());
        let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let client = Address::generate(&env);
        let freelancer = Address::generate(&env);
        let resolver = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&client, &10_000_0000000i128);
        if !mock_all {
            env.set_auths(&[]);
        }
        World { env, contract, token, client, freelancer, resolver }
    }

    fn escrow(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract)
    }

    fn token_client(&self) -> TokenClient<'_> {
        TokenClient::new(&self.env, &self.token)
    }

    fn balance(&self, who: &Address) -> i128 {
        self.token_client().balance(who)
    }

    fn contract_balance(&self) -> i128 {
        self.token_client().balance(&self.contract)
    }

    /// Creates escrow id=1. Amounts are in base units.
    fn create(&self, amounts: &[i128], deadlines: &[u64], max_rev: u32, review: u64, grace: u64) {
        let env = &self.env;
        let mut amts = Vec::new(env);
        let mut dls = Vec::new(env);
        let mut total: i128 = 0;
        for i in 0..amounts.len() {
            amts.push_back(amounts[i]);
            dls.push_back(deadlines[i]);
            total += amounts[i];
        }
        self.escrow().create_escrow(
            &1u64,
            &self.client,
            &self.freelancer,
            &self.resolver,
            &self.token,
            &total,
            &hash(env, 1),
            &amts,
            &dls,
            &max_rev,
            &review,
            &grace,
        );
    }

    /// Creates and funds a standard escrow: [100, 200, 300], deadline T0+10d.
    fn funded_standard(&self) -> (i128, i128, i128) {
        self.create(&[100, 200, 300], &[T0 + 10 * DAY, T0 + 20 * DAY, T0 + 30 * DAY], 2, DAY, DAY);
        self.escrow().fund_escrow(&1u64);
        (100, 200, 300)
    }

    fn mock_one(&self, addr: &Address, fn_name: &'static str, args: Vec<Val>) {
        let invoke = MockAuthInvoke {
            contract: &self.contract,
            fn_name,
            args,
            sub_invokes: &[],
        };
        self.env.mock_auths(&[MockAuth { address: addr, invoke: &invoke }]);
    }
}

#[test]
fn full_lifecycle_funds_and_releases_milestones() {
    let w = World::new(true);
    let (a0, a1, _a2) = w.funded_standard();

    // Full project amount left the client and is held by the contract.
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 600);
    assert_eq!(w.contract_balance(), 600);
    assert_eq!(w.balance(&w.freelancer), 0);

    let e = w.escrow().get_escrow(&1u64);
    assert_eq!(e.status, EscrowStatus::Funded);
    assert_eq!(e.total, 600);
    assert_eq!(e.milestones.len(), 3);
    assert_eq!(e.funded_at, T0);

    // Milestone 0: submit -> approve -> paid immediately.
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 0xAA));
    let m0 = w.escrow().get_milestone(&1u64, &0u32);
    assert_eq!(m0.status, MilestoneStatus::Submitted);
    assert_eq!(m0.submitted_at, T0);
    assert_eq!(m0.evidence_hash, hash(&w.env, 0xAA));

    w.escrow().approve_milestone(&1u64, &0u32);
    assert_eq!(w.balance(&w.freelancer), a0);
    assert_eq!(w.contract_balance(), 600 - a0);
    let m0 = w.escrow().get_milestone(&1u64, &0u32);
    assert_eq!(m0.status, MilestoneStatus::Approved);
    assert_eq!(m0.freelancer_award, a0);

    // Duplicate release is rejected.
    assert_eq!(
        w.escrow().try_approve_milestone(&1u64, &0u32),
        Err(Ok(EscrowError::InvalidState))
    );
    assert_eq!(w.balance(&w.freelancer), a0);

    // Remaining milestones.
    w.escrow().submit_milestone(&1u64, &1u32, &hash(&w.env, 0xBB));
    w.escrow().approve_milestone(&1u64, &1u32);
    assert_eq!(w.escrow().get_escrow(&1u64).status, EscrowStatus::Funded);
    w.escrow().submit_milestone(&1u64, &2u32, &hash(&w.env, 0xCC));
    w.escrow().approve_milestone(&1u64, &2u32);

    assert_eq!(w.balance(&w.freelancer), a0 + a1 + 300);
    assert_eq!(w.contract_balance(), 0);
    assert_eq!(w.escrow().get_escrow(&1u64).status, EscrowStatus::Completed);
}

#[test]
fn only_assigned_parties_can_perform_each_action() {
    let w = World::new(false);

    // create_escrow requires the client's auth.
    assert!(w
        .escrow()
        .try_create_escrow(
            &1u64,
            &w.client,
            &w.freelancer,
            &w.resolver,
            &w.token,
            &100i128,
            &hash(&w.env, 1),
            &vec![&w.env, 100i128],
            &vec![&w.env, T0 + DAY],
            &1u32,
            &DAY,
            &DAY,
        )
        .is_err());

    w.mock_one(
        &w.client,
        "create_escrow",
        vec![
            &w.env,
            1u64.into_val(&w.env),
            w.client.clone().into_val(&w.env),
            w.freelancer.clone().into_val(&w.env),
            w.resolver.clone().into_val(&w.env),
            w.token.clone().into_val(&w.env),
            100i128.into_val(&w.env),
            hash(&w.env, 1).into_val(&w.env),
            vec![&w.env, 100i128].into_val(&w.env),
            vec![&w.env, T0 + DAY].into_val(&w.env),
            1u32.into_val(&w.env),
            DAY.into_val(&w.env),
            DAY.into_val(&w.env),
        ],
    );
    w.escrow().create_escrow(
        &1u64,
        &w.client,
        &w.freelancer,
        &w.resolver,
        &w.token,
        &100i128,
        &hash(&w.env, 1),
        &vec![&w.env, 100i128],
        &vec![&w.env, T0 + DAY],
        &1u32,
        &DAY,
        &DAY,
    );

    // Freelancer cannot fund the escrow.
    w.mock_one(&w.freelancer, "fund_escrow", vec![&w.env, 1u64.into_val(&w.env)]);
    assert!(w.escrow().try_fund_escrow(&1u64).is_err());

    // Client funds it properly (includes token transfer sub-invocation auth).
    w.env.mock_auths(&[MockAuth {
        address: &w.client,
        invoke: &MockAuthInvoke {
            contract: &w.contract,
            fn_name: "fund_escrow",
            args: vec![&w.env, 1u64.into_val(&w.env)],
            sub_invokes: &[MockAuthInvoke {
                contract: &w.token,
                fn_name: "transfer",
                args: (w.client.clone(), w.contract.clone(), 100i128).into_val(&w.env),
                sub_invokes: &[],
            }],
        },
    }]);
    w.escrow().fund_escrow(&1u64);

    let submit_args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
        hash(&w.env, 9).into_val(&w.env),
    ];
    // Client cannot submit work on the freelancer's behalf.
    w.mock_one(&w.client, "submit_milestone", submit_args.clone());
    assert!(w.escrow().try_submit_milestone(&1u64, &0u32, &hash(&w.env, 9)).is_err());

    // Freelancer submits.
    w.mock_one(&w.freelancer, "submit_milestone", submit_args);
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 9));

    let approve_args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
    ];
    // Freelancer and resolver cannot approve/release.
    w.mock_one(&w.freelancer, "approve_milestone", approve_args.clone());
    assert!(w.escrow().try_approve_milestone(&1u64, &0u32).is_err());
    w.mock_one(&w.resolver, "approve_milestone", approve_args.clone());
    assert!(w.escrow().try_approve_milestone(&1u64, &0u32).is_err());

    // Client can approve.
    w.mock_one(&w.client, "approve_milestone", approve_args);
    w.escrow().approve_milestone(&1u64, &0u32);
    assert_eq!(w.balance(&w.freelancer), 100);
}

#[test]
fn open_dispute_only_accepts_the_two_parties_and_resolution_only_the_resolver() {
    let w = World::new(false);
    // Setup with mocked auths for the happy path.
    w.env.mock_all_auths();
    let _ = w.funded_standard();
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 0x11));

    let stranger = Address::generate(&w.env);
    let open_args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
        stranger.clone().into_val(&w.env),
    ];
    w.mock_one(&stranger, "open_dispute", open_args);
    assert_eq!(
        w.escrow().try_open_dispute(&1u64, &0u32, &stranger),
        Err(Ok(EscrowError::NotAuthorized))
    );

    // Freelancer opens the dispute.
    let open_args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
        w.freelancer.clone().into_val(&w.env),
    ];
    w.mock_one(&w.freelancer, "open_dispute", open_args);
    w.escrow().open_dispute(&1u64, &0u32, &w.freelancer);
    assert_eq!(
        w.escrow().get_milestone(&1u64, &0u32).status,
        MilestoneStatus::Disputed
    );

    // Client or freelancer cannot resolve; only the resolver.
    let resolve_args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
        50i128.into_val(&w.env),
        50i128.into_val(&w.env),
    ];
    w.mock_one(&w.client, "resolve_dispute", resolve_args.clone());
    assert!(w.escrow().try_resolve_dispute(&1u64, &0u32, &50i128, &50i128).is_err());
    w.mock_one(&w.freelancer, "resolve_dispute", resolve_args.clone());
    assert!(w.escrow().try_resolve_dispute(&1u64, &0u32, &50i128, &50i128).is_err());

    w.mock_one(&w.resolver, "resolve_dispute", resolve_args);
    w.escrow().resolve_dispute(&1u64, &0u32, &50i128, &50i128);
    assert_eq!(w.balance(&w.freelancer), 50);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 600 + 50);
}

#[test]
fn revision_flow_respects_allowance_and_grants_resubmission_window() {
    let w = World::new(true);
    w.create(&[100, 200], &[T0 + 10 * DAY, T0 + 20 * DAY], 1, 2 * DAY, DAY);
    w.escrow().fund_escrow(&1u64);

    // Approving or revising a pending milestone is invalid.
    assert_eq!(
        w.escrow().try_approve_milestone(&1u64, &0u32),
        Err(Ok(EscrowError::InvalidState))
    );
    assert_eq!(
        w.escrow().try_request_revision(&1u64, &0u32),
        Err(Ok(EscrowError::InvalidState))
    );

    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 1));
    w.env.ledger().set_timestamp(T0 + 3 * DAY);
    w.escrow().request_revision(&1u64, &0u32);

    let m = w.escrow().get_milestone(&1u64, &0u32);
    assert_eq!(m.status, MilestoneStatus::RevisionRequested);
    assert_eq!(m.revisions_used, 1);
    assert_eq!(m.submitted_at, 0);
    // Resubmission window = request time + review period.
    assert_eq!(m.deadline, T0 + 3 * DAY + 2 * DAY);
    // No money moved.
    assert_eq!(w.contract_balance(), 300);

    // Freelancer resubmits inside the new window.
    w.env.ledger().set_timestamp(T0 + 4 * DAY);
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 2));

    // Allowance exhausted -> second revision rejected.
    assert_eq!(
        w.escrow().try_request_revision(&1u64, &0u32),
        Err(Ok(EscrowError::RevisionLimitReached))
    );

    w.escrow().approve_milestone(&1u64, &0u32);
    assert_eq!(w.balance(&w.freelancer), 100);
}

#[test]
fn dispute_freezes_only_the_disputed_milestone_and_never_reverses_released_funds() {
    let w = World::new(true);
    w.funded_standard(); // [100, 200, 300]

    // Milestone 0 released before any dispute.
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 1));
    w.escrow().approve_milestone(&1u64, &0u32);
    assert_eq!(w.balance(&w.freelancer), 100);

    // Milestone 1 disputed by the client.
    w.escrow().submit_milestone(&1u64, &1u32, &hash(&w.env, 2));
    w.escrow().open_dispute(&1u64, &1u32, &w.client);

    // Frozen: cannot approve, revise, or re-submit while disputed.
    assert_eq!(
        w.escrow().try_approve_milestone(&1u64, &1u32),
        Err(Ok(EscrowError::InvalidState))
    );
    assert_eq!(
        w.escrow().try_request_revision(&1u64, &1u32),
        Err(Ok(EscrowError::InvalidState))
    );
    assert_eq!(
        w.escrow().try_submit_milestone(&1u64, &1u32, &hash(&w.env, 3)),
        Err(Ok(EscrowError::InvalidState))
    );

    // Other milestones are unaffected by the frozen one.
    w.escrow().submit_milestone(&1u64, &2u32, &hash(&w.env, 4));
    w.escrow().approve_milestone(&1u64, &2u32);
    assert_eq!(w.balance(&w.freelancer), 400);

    // Resolver split settlement 120 / 80 on the disputed 200.
    assert_eq!(
        w.escrow().try_resolve_dispute(&1u64, &1u32, &150i128, &60i128),
        Err(Ok(EscrowError::InvalidArgs))
    );
    assert_eq!(
        w.escrow().try_resolve_dispute(&1u64, &1u32, &120i128, &80i128),
        Ok(Ok(()))
    );

    let m1 = w.escrow().get_milestone(&1u64, &1u32);
    assert_eq!(m1.status, MilestoneStatus::Resolved);
    assert_eq!(m1.freelancer_award, 120);
    assert_eq!(m1.client_award, 80);

    // Released milestone 0 was not touched; freelancer got 100 + 120 + 300.
    assert_eq!(w.balance(&w.freelancer), 520);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 600 + 80);
    assert_eq!(w.contract_balance(), 0);
    assert_eq!(w.escrow().get_escrow(&1u64).status, EscrowStatus::Completed);

    // Cannot resolve twice.
    assert_eq!(
        w.escrow().try_resolve_dispute(&1u64, &1u32, &120i128, &80i128),
        Err(Ok(EscrowError::InvalidState))
    );
}

#[test]
fn resolver_can_award_full_refund_to_client() {
    let w = World::new(true);
    w.funded_standard();
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 1));
    w.escrow().open_dispute(&1u64, &0u32, &w.freelancer);
    w.escrow().resolve_dispute(&1u64, &0u32, &0i128, &100i128);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 500);
    assert_eq!(w.balance(&w.freelancer), 0);
    assert_eq!(w.escrow().get_milestone(&1u64, &0u32).client_award, 100);
}

#[test]
fn refund_requires_missed_deadline_plus_grace_and_never_refunds_submitted_work() {
    let w = World::new(true);
    w.create(&[100, 200], &[T0 + 10 * DAY, T0 + 10 * DAY], 2, DAY, 2 * DAY);
    w.escrow().fund_escrow(&1u64);

    // Milestone 1 is submitted on time; milestone 0 never is.
    w.env.ledger().set_timestamp(T0 + 5 * DAY);
    w.escrow().submit_milestone(&1u64, &1u32, &hash(&w.env, 5));

    // Before deadline + grace, no refund is possible.
    w.env.ledger().set_timestamp(T0 + 12 * DAY - 1);
    assert_eq!(
        w.escrow().try_claim_refund(&1u64, &0u32),
        Err(Ok(EscrowError::GracePeriodActive))
    );

    // Deadline + grace elapsed -> client may claim the unsubmitted milestone.
    w.env.ledger().set_timestamp(T0 + 12 * DAY + 1);
    w.escrow().claim_refund(&1u64, &0u32);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 200);
    assert_eq!(w.escrow().get_milestone(&1u64, &0u32).status, MilestoneStatus::Refunded);

    // Duplicate refund rejected.
    assert_eq!(
        w.escrow().try_claim_refund(&1u64, &0u32),
        Err(Ok(EscrowError::InvalidState))
    );

    // The timely submission (t = T0+5d) is NOT refundable, even long after the deadline.
    assert_eq!(
        w.escrow().try_claim_refund(&1u64, &1u32),
        Err(Ok(EscrowError::InvalidState))
    );

    // Client silence: timeout = submitted_at + review + grace = T0 + 5d + 1d + 2d.
    w.env.ledger().set_timestamp(T0 + 8 * DAY);
    assert_eq!(
        w.escrow().try_claim_timeout(&1u64, &1u32),
        Err(Ok(EscrowError::ReviewPeriodActive))
    );
    w.env.ledger().set_timestamp(T0 + 8 * DAY + 1);
    w.escrow().claim_timeout(&1u64, &1u32);

    assert_eq!(w.escrow().get_milestone(&1u64, &1u32).status, MilestoneStatus::Approved);
    assert_eq!(w.balance(&w.freelancer), 200);
    assert_eq!(w.escrow().get_escrow(&1u64).status, EscrowStatus::Completed);
    assert_eq!(w.contract_balance(), 0);

    // Client can no longer approve after timeout release.
    assert_eq!(
        w.escrow().try_approve_milestone(&1u64, &1u32),
        Err(Ok(EscrowError::InvalidState))
    );
}

#[test]
fn late_submission_past_grace_fails_and_refund_succeeds() {
    let w = World::new(true);
    w.create(&[100], &[T0 + DAY], 2, DAY, DAY);
    w.escrow().fund_escrow(&1u64);

    w.env.ledger().set_timestamp(T0 + DAY + DAY + 1);
    assert_eq!(
        w.escrow().try_submit_milestone(&1u64, &0u32, &hash(&w.env, 1)),
        Err(Ok(EscrowError::DeadlinePassed))
    );
    w.escrow().claim_refund(&1u64, &0u32);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128);
    assert_eq!(w.escrow().get_escrow(&1u64).status, EscrowStatus::Completed);
}

#[test]
fn extend_deadline_requires_both_parties_and_moves_refund_eligibility() {
    let w = World::new(false);
    w.env.mock_all_auths();
    w.create(&[100], &[T0 + DAY], 2, DAY, DAY);
    w.escrow().fund_escrow(&1u64);
    w.env.mock_auths(&[]);

    let new_deadline = T0 + 5 * DAY;
    let args = vec![
        &w.env,
        1u64.into_val(&w.env),
        0u32.into_val(&w.env),
        new_deadline.into_val(&w.env),
    ];

    // Client alone is not enough.
    w.mock_one(&w.client, "extend_deadline", args.clone());
    assert!(w.escrow().try_extend_deadline(&1u64, &0u32, &new_deadline).is_err());

    // Both parties together succeed.
    let invoke = MockAuthInvoke {
        contract: &w.contract,
        fn_name: "extend_deadline",
        args,
        sub_invokes: &[],
    };
    w.env.mock_auths(&[
        MockAuth { address: &w.client, invoke: &invoke },
        MockAuth { address: &w.freelancer, invoke: &invoke },
    ]);
    w.escrow().extend_deadline(&1u64, &0u32, &new_deadline);
    assert_eq!(w.escrow().get_milestone(&1u64, &0u32).deadline, new_deadline);

    // After the old deadline + grace the client still cannot refund.
    w.env.mock_all_auths();
    w.env.ledger().set_timestamp(T0 + DAY + DAY + 1);
    assert_eq!(
        w.escrow().try_claim_refund(&1u64, &0u32),
        Err(Ok(EscrowError::GracePeriodActive))
    );

    // A shorter or equal deadline is rejected.
    assert_eq!(
        w.escrow().try_extend_deadline(&1u64, &0u32, &new_deadline),
        Err(Ok(EscrowError::InvalidArgs))
    );

    // After the new deadline + grace the refund is allowed.
    w.env.ledger().set_timestamp(new_deadline + DAY + 1);
    w.escrow().claim_refund(&1u64, &0u32);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128);
}

#[test]
fn amend_agreement_requires_both_parties_and_bumps_version() {
    let w = World::new(false);
    w.env.mock_all_auths();
    w.funded_standard();

    let args = vec![
        &w.env,
        1u64.into_val(&w.env),
        hash(&w.env, 0xEE).into_val(&w.env),
        2u32.into_val(&w.env),
    ];

    // Client alone fails.
    w.env.mock_auths(&[]);
    w.mock_one(&w.client, "amend_agreement", args.clone());
    assert!(w.escrow().try_amend_agreement(&1u64, &hash(&w.env, 0xEE), &2u32).is_err());

    // Both parties succeed.
    let invoke = MockAuthInvoke {
        contract: &w.contract,
        fn_name: "amend_agreement",
        args,
        sub_invokes: &[],
    };
    w.env.mock_auths(&[
        MockAuth { address: &w.client, invoke: &invoke },
        MockAuth { address: &w.freelancer, invoke: &invoke },
    ]);
    w.escrow().amend_agreement(&1u64, &hash(&w.env, 0xEE), &2u32);
    let e = w.escrow().get_escrow(&1u64);
    assert_eq!(e.agreement_hash, hash(&w.env, 0xEE));
    assert_eq!(e.agreement_version, 2);

    // Version must increase; amendments are blocked during a dispute.
    w.env.mock_all_auths();
    assert_eq!(
        w.escrow().try_amend_agreement(&1u64, &hash(&w.env, 0xEF), &2u32),
        Err(Ok(EscrowError::InvalidArgs))
    );
    w.escrow().submit_milestone(&1u64, &0u32, &hash(&w.env, 1));
    w.escrow().open_dispute(&1u64, &0u32, &w.client);
    assert_eq!(
        w.escrow().try_amend_agreement(&1u64, &hash(&w.env, 0xEF), &3u32),
        Err(Ok(EscrowError::InvalidState))
    );
}

#[test]
fn create_and_fund_validate_inputs_and_state() {
    let w = World::new(true);
    let env = &w.env;

    // Mismatched vector lengths.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.resolver, &w.token, &100i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY, T0 + 2 * DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );
    // Total does not equal sum of milestones.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.resolver, &w.token, &150i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );
    // Zero review period.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.resolver, &w.token, &100i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY], &1u32, &0u64, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );
    // Non-positive amount.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.resolver, &w.token, &0i128, &hash(&w.env, 1),
            &vec![env, 0i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );
    // Resolver must be a third party.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.client, &w.token, &100i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );
    // Client and freelancer must differ.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.client, &w.resolver, &w.token, &100i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::InvalidArgs))
    );

    w.create(&[100], &[T0 + DAY], 1, DAY, DAY);
    // Duplicate id.
    assert_eq!(
        w.escrow().try_create_escrow(
            &1u64, &w.client, &w.freelancer, &w.resolver, &w.token, &100i128, &hash(&w.env, 1),
            &vec![env, 100i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
        ),
        Err(Ok(EscrowError::AlreadyExists))
    );
    // Missing escrow.
    assert_eq!(
        w.escrow().try_fund_escrow(&99u64),
        Err(Ok(EscrowError::NotFound))
    );
    // Cannot submit before funding.
    assert_eq!(
        w.escrow().try_submit_milestone(&1u64, &0u32, &hash(&w.env, 1)),
        Err(Ok(EscrowError::InvalidState))
    );
    // Out-of-range milestone index.
    w.escrow().fund_escrow(&1u64);
    assert_eq!(
        w.escrow().try_submit_milestone(&1u64, &7u32, &hash(&w.env, 1)),
        Err(Ok(EscrowError::InvalidArgs))
    );

    // Second funding rejected (no double deposit).
    assert_eq!(
        w.escrow().try_fund_escrow(&1u64),
        Err(Ok(EscrowError::InvalidState))
    );
    assert_eq!(w.contract_balance(), 100);
    assert_eq!(w.balance(&w.client), 10_000_0000000i128 - 100);
}

#[test]
fn funding_fails_when_client_lacks_balance() {
    let w = World::new(true);
    let poor = Address::generate(&w.env);
    // Build an escrow whose client is an account with zero balance.
    let env = &w.env;
    w.escrow().create_escrow(
        &1u64, &poor, &w.freelancer, &w.resolver, &w.token, &500i128, &hash(&w.env, 1),
        &vec![env, 500i128], &vec![env, T0 + DAY], &1u32, &DAY, &DAY,
    );
    // The token contract rejects the transfer; funding does not succeed.
    assert!(w.escrow().try_fund_escrow(&1u64).is_err());
    let e = w.escrow().get_escrow(&1u64);
    assert_eq!(e.status, EscrowStatus::Created);
    assert_eq!(w.contract_balance(), 0);
}
