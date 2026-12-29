use super::{invalid, Result, Target};
use git2::{
    AutotagOption, Cred, CredentialType, FetchOptions, Oid, PushOptions, Remote, RemoteCallbacks,
    RemoteRedirect, Repository, Signature,
};
use serde_json::{json, Value};
use std::cell::Cell;

pub(super) const TRACK: &str = "refs/remotes/lifelog/current";
const OUTGOING: &str = "refs/heads/lifelog-pending";

pub(super) struct Endpoint<'a> {
    pub target: &'a Target,
    pub url: String,
}
impl Endpoint<'_> {
    fn connect<'repo>(&self, repo: &'repo Repository) -> Result<Remote<'repo>> {
        // No stored origin, helper or token-bearing URL. Reject rewritten
        // destinations from machine-level Git config as well as redirects.
        let remote = repo.remote_anonymous(&self.url)?;
        if remote.url()? != self.url || remote.pushurl()?.is_some_and(|url| url != self.url) {
            return Err(invalid());
        }
        Ok(remote)
    }
    fn callbacks<'a>(&'a self, token: &'a str) -> RemoteCallbacks<'a> {
        let mut callbacks = RemoteCallbacks::new();
        let mut attempted = false;
        callbacks.credentials(move |url, _, allowed| {
            if attempted
                || !allowed.contains(CredentialType::USER_PASS_PLAINTEXT)
                || url.trim_end_matches('/') != self.url
                || token.is_empty()
            {
                return Err(git2::Error::from_str("credential unavailable"));
            }
            attempted = true;
            let user = if self.target.provider == "github" {
                "x-access-token"
            } else {
                &self.target.owner
            };
            Cred::userpass_plaintext(user, token)
        });
        callbacks
    }
    pub fn fetch(&self, repo: &Repository, token: &str) -> Result<Value> {
        let mut remote = self.connect(repo)?;
        let spec = format!("+refs/heads/{}:{TRACK}", self.target.branch);
        let mut options = FetchOptions::new();
        options
            .download_tags(AutotagOption::None)
            .follow_redirects(RemoteRedirect::None)
            .remote_callbacks(self.callbacks(token))
            .update_fetchhead(false);
        if repo.refname_to_id(TRACK).is_err() {
            options.depth(1);
        }
        remote.fetch(&[spec.as_str()], Some(&mut options), None)?;
        let head = repo.refname_to_id(TRACK)?;
        let commit = repo.find_commit(head)?;
        Ok(
            json!({"head":head.to_string(),"tree":commit.tree_id().to_string(),"shallow":repo.is_shallow()}),
        )
    }
    pub fn push(
        &self,
        repo: &Repository,
        token: &str,
        expected: Oid,
        batch: &str,
    ) -> Result<Value> {
        if repo.refname_to_id(TRACK)? != expected {
            return Ok(json!({"status":"stale"}));
        }
        let pending = super::pending_ref(expected, batch)?;
        let staged = repo.find_tree(repo.refname_to_id(&pending)?)?;
        let parent = repo.find_commit(expected)?;
        let who = Signature::now("LifeLog", "sync@lifelog.invalid")?;
        let message = format!("LifeLog · 更新时间记录\n\nTimeFlow-Batch: {batch}\n");
        let oid = repo.commit(None, &who, &who, &message, &staged, &[&parent])?;
        repo.reference(OUTGOING, oid, true, "pending")?;
        let destination = format!("refs/heads/{}", self.target.branch);
        let mut remote = self.connect(repo)?;
        let ack = Cell::new(false);
        let negotiated = Cell::new(false);
        let stale = Cell::new(false);
        let rejected = Cell::new(false);
        let result = {
            let mut cb = self.callbacks(token);
            cb.push_negotiation(|updates| {
                if updates.len() != 1 || updates[0].src() != expected || updates[0].dst() != oid {
                    stale.set(true);
                    return Err(git2::Error::from_str("branch moved"));
                }
                negotiated.set(true);
                Ok(())
            });
            cb.push_update_reference(|name, reason| {
                if name == destination {
                    if reason.is_some() {
                        rejected.set(true);
                    } else {
                        ack.set(true);
                    }
                }
                Ok(())
            });
            let mut opts = PushOptions::new();
            opts.remote_callbacks(cb)
                .follow_redirects(RemoteRedirect::None);
            let spec = format!("{OUTGOING}:{destination}");
            remote.push(&[spec.as_str()], Some(&mut opts))
        };
        // The negotiation callback runs before any update can be sent. Once
        // it has accepted the transaction, failure is not proof of rejection.
        let status = if stale.get()
            || matches!(&result,Err(e) if e.code()==git2::ErrorCode::NotFastForward)
        {
            "stale"
        } else if rejected.get() {
            "rejected"
        } else if ack.get() && result.is_ok() && negotiated.get() {
            let _ = repo.reference(TRACK, oid, true, "confirmed");
            "ok"
        } else if negotiated.get() {
            "uncertain"
        } else {
            "unavailable"
        };
        if let Ok(mut reference) = repo.find_reference(&pending) {
            let _ = reference.delete();
        }
        if let Ok(mut reference) = repo.find_reference(OUTGOING) {
            let _ = reference.delete();
        }
        Ok(json!({"status":status,"oid":oid.to_string()}))
    }
}
