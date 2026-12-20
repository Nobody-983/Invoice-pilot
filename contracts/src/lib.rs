#![no_std]
//! InvoicePilot milestone escrow for Stellar Testnet (Soroban).
//!
//! One deployed contract hosts many escrows keyed by a `u64` id (the InvoicePilot
//! project id). Each escrow holds the full project amount in a single Stellar
//! Asset Contract (XLM SAC or USDC SAC) and releases milestone allocations only
//! under the rules below. On-chain state is authoritative for funds.
//!
//! Rules enforced here (not in the database):
//!  * only the client funds the escrow (full amount, single transfer);
//!  * only the freelancer submits a milestone, before deadline + grace;
//!  * only the client approves, requests a revision (up to max_revisions),
//!    claims a refund for never-submitted work, or opens a dispute;
//!  * an on-time submission is protected from refunds; if the client stays
//!    silent past review_period + grace_period the freelancer can claim it;
//!  * disputed funds are frozen until the authorised resolver signs a resolution;
//!  * released milestones are never reversed by a later dispute;
//!  * deadline extensions and agreement amendments need BOTH parties' auth.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, BytesN, Env, Vec};

/// Storage TTL extension (~60 days) so demo escrows stay live without manual restore.
const TTL_EXTEND: u32 = 1_036_800;
const TTL_THRESHOLD: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    AlreadyExists = 1,
    NotFound = 2,
    NotAuthorized = 3,
    InvalidState = 4,
    InvalidArgs = 5,
    DeadlinePassed = 6,
    GracePeriodActive = 7,
    ReviewPeriodActive = 8,
    RevisionLimitReached = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MilestoneStatus {
    Pending = 0,
    Submitted = 1,
    RevisionRequested = 2,
    Approved = 3,
    Disputed = 4,
    Resolved = 5,
    Refunded = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EscrowStatus {
    Created = 0,
    Funded = 1,
    Completed = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    /// Unix seconds. For Pending: agreed deadline. While RevisionRequested:
    /// resubmission deadline (= revision request time + review_period).
    pub deadline: u64,
    pub status: MilestoneStatus,
    pub submitted_at: u64,
    pub revisions_used: u32,
    pub evidence_hash: BytesN<32>,
    /// Award recorded when the milestone is settled (release / refund / split).
    pub freelancer_award: i128,
    pub client_award: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub id: u64,
    pub client: Address,
    pub freelancer: Address,
    pub resolver: Address,
    /// Address of the Stellar Asset Contract that holds the funds (XLM or USDC).
    pub token: Address,
    pub total: i128,
    pub agreement_hash: BytesN<32>,
    pub agreement_version: u32,
    pub review_period: u64,
    pub grace_period: u64,
    pub max_revisions: u32,
    pub status: EscrowStatus,
    pub funded_at: u64,
    pub milestones: Vec<Milestone>,
}

#[contracttype]
pub enum DataKey {
    Escrow(u64),
}

fn is_final(status: &MilestoneStatus) -> bool {
    matches!(
        status,
        MilestoneStatus::Approved | MilestoneStatus::Resolved | MilestoneStatus::Refunded
    )
}

fn load(env: &Env, id: u64) -> Result<Escrow, EscrowError> {
    let key = DataKey::Escrow(id);
    let escrow: Escrow = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(EscrowError::NotFound)?;
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    Ok(escrow)
}

fn save(env: &Env, escrow: &Escrow) {
    let key = DataKey::Escrow(escrow.id);
    env.storage().persistent().set(&key, escrow);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn milestone_at(escrow: &Escrow, index: u32) -> Result<Milestone, EscrowError> {
    escrow.milestones.get(index).ok_or(EscrowError::InvalidArgs)
}

fn set_milestone(escrow: &mut Escrow, index: u32, m: Milestone) {
    escrow.milestones.set(index, m);
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
    }
}

fn maybe_complete(escrow: &mut Escrow) {
    if escrow.status != EscrowStatus::Funded {
        return;
    }
    let mut all_final = true;
    for m in escrow.milestones.iter() {
        if !is_final(&m.status) {
            all_final = false;
            break;
        }
    }
    if all_final {
        escrow.status = EscrowStatus::Completed;
    }
}

#[contract]
pub struct EscrowContract;

#[contractimpl]
impl EscrowContract {
    /// Create an unfunded escrow. Funds move only in `fund_escrow`.
    #[allow(clippy::too_many_arguments)]
    pub fn create_escrow(
        env: Env,
        id: u64,
        client: Address,
        freelancer: Address,
        resolver: Address,
        token: Address,
        total: i128,
        agreement_hash: BytesN<32>,
        amounts: Vec<i128>,
        deadlines: Vec<u64>,
        max_revisions: u32,
        review_period: u64,
        grace_period: u64,
    ) -> Result<(), EscrowError> {
        client.require_auth();

        if env.storage().persistent().has(&DataKey::Escrow(id)) {
            return Err(EscrowError::AlreadyExists);
        }
        if amounts.len() == 0 || amounts.len() != deadlines.len() {
            return Err(EscrowError::InvalidArgs);
        }
        if total <= 0 || review_period == 0 || grace_period == 0 {
            return Err(EscrowError::InvalidArgs);
        }
        if client == freelancer || resolver == client || resolver == freelancer {
            return Err(EscrowError::InvalidArgs);
        }

        let mut sum: i128 = 0;
        let mut milestones = Vec::new(&env);
        for i in 0..amounts.len() {
            let amount = amounts.get(i).unwrap();
            let deadline = deadlines.get(i).unwrap();
            if amount <= 0 || deadline == 0 {
                return Err(EscrowError::InvalidArgs);
            }
            sum = sum.checked_add(amount).ok_or(EscrowError::InvalidArgs)?;
            milestones.push_back(Milestone {
                amount,
                deadline,
                status: MilestoneStatus::Pending,
                submitted_at: 0,
                revisions_used: 0,
                evidence_hash: BytesN::from_array(&env, &[0u8; 32]),
                freelancer_award: 0,
                client_award: 0,
            });
        }
        if sum != total {
            return Err(EscrowError::InvalidArgs);
        }

        let escrow = Escrow {
            id,
            client,
            freelancer,
            resolver,
            token,
            total,
            agreement_hash,
            agreement_version: 1,
            review_period,
            grace_period,
            max_revisions,
            status: EscrowStatus::Created,
            funded_at: 0,
            milestones,
        };
        save(&env, &escrow);
        Ok(())
    }

    /// Client deposits the FULL project amount into the contract.
    pub fn fund_escrow(env: Env, id: u64) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        if escrow.status != EscrowStatus::Created {
            return Err(EscrowError::InvalidState);
        }
        token::Client::new(&env, &escrow.token).transfer(
            &escrow.client,
            &env.current_contract_address(),
            &escrow.total,
        );
        escrow.status = EscrowStatus::Funded;
        escrow.funded_at = env.ledger().timestamp();
        save(&env, &escrow);
        Ok(())
    }

    /// Freelancer submits delivery evidence for a milestone.
    pub fn submit_milestone(
        env: Env,
        id: u64,
        index: u32,
        evidence_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.freelancer.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if !matches!(
            m.status,
            MilestoneStatus::Pending | MilestoneStatus::RevisionRequested
        ) {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now > m.deadline.saturating_add(escrow.grace_period) {
            return Err(EscrowError::DeadlinePassed);
        }
        m.status = MilestoneStatus::Submitted;
        m.submitted_at = now;
        m.evidence_hash = evidence_hash;
        set_milestone(&mut escrow, index, m);
        save(&env, &escrow);
        Ok(())
    }

    /// Client asks for a permitted revision. Grants a resubmission window equal
    /// to the agreed review period.
    pub fn request_revision(env: Env, id: u64, index: u32) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(EscrowError::InvalidState);
        }
        if m.revisions_used >= escrow.max_revisions {
            return Err(EscrowError::RevisionLimitReached);
        }
        m.status = MilestoneStatus::RevisionRequested;
        m.revisions_used += 1;
        m.submitted_at = 0;
        m.deadline = env.ledger().timestamp().saturating_add(escrow.review_period);
        set_milestone(&mut escrow, index, m);
        save(&env, &escrow);
        Ok(())
    }

    /// Client approves a submitted milestone; its allocation is paid to the
    /// freelancer immediately. Cannot run twice (status leaves Submitted).
    pub fn approve_milestone(env: Env, id: u64, index: u32) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(EscrowError::InvalidState);
        }
        pay(&env, &escrow.token, &escrow.freelancer, m.amount);
        m.status = MilestoneStatus::Approved;
        m.freelancer_award = m.amount;
        set_milestone(&mut escrow, index, m);
        maybe_complete(&mut escrow);
        save(&env, &escrow);
        Ok(())
    }

    /// Either party can freeze a submitted / under-revision milestone. The
    /// party calling must authenticate (`by` must be client or freelancer).
    pub fn open_dispute(env: Env, id: u64, index: u32, by: Address) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        by.require_auth();
        if by != escrow.client && by != escrow.freelancer {
            return Err(EscrowError::NotAuthorized);
        }
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if !matches!(
            m.status,
            MilestoneStatus::Submitted | MilestoneStatus::RevisionRequested
        ) {
            return Err(EscrowError::InvalidState);
        }
        m.status = MilestoneStatus::Disputed;
        set_milestone(&mut escrow, index, m);
        save(&env, &escrow);
        Ok(())
    }

    /// Authorised resolver settles a disputed milestone, in full or as a split.
    pub fn resolve_dispute(
        env: Env,
        id: u64,
        index: u32,
        freelancer_award: i128,
        client_award: i128,
    ) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.resolver.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if m.status != MilestoneStatus::Disputed {
            return Err(EscrowError::InvalidState);
        }
        if freelancer_award < 0
            || client_award < 0
            || freelancer_award.checked_add(client_award) != Some(m.amount)
        {
            return Err(EscrowError::InvalidArgs);
        }
        pay(&env, &escrow.token, &escrow.freelancer, freelancer_award);
        pay(&env, &escrow.token, &escrow.client, client_award);
        m.status = MilestoneStatus::Resolved;
        m.freelancer_award = freelancer_award;
        m.client_award = client_award;
        set_milestone(&mut escrow, index, m);
        maybe_complete(&mut escrow);
        save(&env, &escrow);
        Ok(())
    }

    /// Client reclaims a milestone that was never submitted, after the agreed
    /// deadline + grace period. Timely submissions can never be refunded here.
    pub fn claim_refund(env: Env, id: u64, index: u32) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if !matches!(
            m.status,
            MilestoneStatus::Pending | MilestoneStatus::RevisionRequested
        ) {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now <= m.deadline.saturating_add(escrow.grace_period) {
            return Err(EscrowError::GracePeriodActive);
        }
        pay(&env, &escrow.token, &escrow.client, m.amount);
        m.status = MilestoneStatus::Refunded;
        m.client_award = m.amount;
        set_milestone(&mut escrow, index, m);
        maybe_complete(&mut escrow);
        save(&env, &escrow);
        Ok(())
    }

    /// Freelancer claims an on-time submission the client ignored for longer
    /// than review_period + grace_period. Protects against indefinite silence.
    pub fn claim_timeout(env: Env, id: u64, index: u32) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.freelancer.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if m.status != MilestoneStatus::Submitted || m.submitted_at == 0 {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        let timeout_at = m
            .submitted_at
            .saturating_add(escrow.review_period)
            .saturating_add(escrow.grace_period);
        if now <= timeout_at {
            return Err(EscrowError::ReviewPeriodActive);
        }
        pay(&env, &escrow.token, &escrow.freelancer, m.amount);
        m.status = MilestoneStatus::Approved;
        m.freelancer_award = m.amount;
        set_milestone(&mut escrow, index, m);
        maybe_complete(&mut escrow);
        save(&env, &escrow);
        Ok(())
    }

    /// Both parties must authorise a deadline extension.
    pub fn extend_deadline(
        env: Env,
        id: u64,
        index: u32,
        new_deadline: u64,
    ) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        escrow.freelancer.require_auth();
        if escrow.status != EscrowStatus::Funded {
            return Err(EscrowError::InvalidState);
        }
        let mut m = milestone_at(&escrow, index)?;
        if !matches!(
            m.status,
            MilestoneStatus::Pending | MilestoneStatus::RevisionRequested
        ) {
            return Err(EscrowError::InvalidState);
        }
        if new_deadline <= m.deadline {
            return Err(EscrowError::InvalidArgs);
        }
        m.deadline = new_deadline;
        set_milestone(&mut escrow, index, m);
        save(&env, &escrow);
        Ok(())
    }

    /// Both parties must authorise an agreement hash/version amendment. Not
    /// allowed while a milestone is disputed or after the escrow completed.
    pub fn amend_agreement(
        env: Env,
        id: u64,
        new_hash: BytesN<32>,
        new_version: u32,
    ) -> Result<(), EscrowError> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();
        escrow.freelancer.require_auth();
        if escrow.status == EscrowStatus::Completed {
            return Err(EscrowError::InvalidState);
        }
        if new_version <= escrow.agreement_version {
            return Err(EscrowError::InvalidArgs);
        }
        for m in escrow.milestones.iter() {
            if m.status == MilestoneStatus::Disputed {
                return Err(EscrowError::InvalidState);
            }
        }
        escrow.agreement_hash = new_hash;
        escrow.agreement_version = new_version;
        save(&env, &escrow);
        Ok(())
    }

    // ----------------------------- views -----------------------------

    pub fn get_escrow(env: Env, id: u64) -> Result<Escrow, EscrowError> {
        load(&env, id)
    }

    pub fn get_milestone(env: Env, id: u64, index: u32) -> Result<Milestone, EscrowError> {
        let escrow = load(&env, id)?;
        milestone_at(&escrow, index)
    }
}

#[cfg(test)]
mod tests;
