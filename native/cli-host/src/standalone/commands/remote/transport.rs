//! Repository and token are scoped to one command. Never put either in a
//! diagnostic. Git-only endpoints do not even issue a vault request.
use super::{api::Api, credentials, supplied, target::Target, token, Args, Result, Store, BAD};
use serde_json::{json, Value};
pub const INVALID: &str = "sync.invalidSnapshot";
pub fn locked<T>(store: &Store, task: impl FnOnce() -> Result<T>) -> Result<T> {
    let key = store.call("sync_acquire", Value::Null)?;
    if key.as_str().is_none_or(str::is_empty) {
        return Err("sync.busy".into());
    }
    let result = task();
    store.call("sync_release", json!({"token":key}))?;
    result
}
fn error(code: &str) -> String {
    match code {
        "git.notRepository" | "git.targetNotEmpty" => "sync.foreignFolder",
        "git.foreignRepository" => "sync.foreignRepository",
        "git.unsupported" | "git.nonBareUnsupported" => "sync.unsupportedEndpoint",
        "git.branchExists" | "git.branchMissing" => "sync.branchStateChanged",
        "git.pathTooLong" => "sync.pathTooLong",
        _ => "sync.gitUnavailable",
    }
    .to_owned()
}
pub struct Git<'a> {
    store: &'a Store,
    destination: Value,
    lease: Option<Value>,
    secret: String,
    api: Option<Api>,
}
impl<'a> Git<'a> {
    pub fn open(store: &'a Store, t: &Target, args: &Args) -> Result<Self> {
        let r = &t.stored;
        let branch = &r["branch"];
        let mut lease = None;
        let mut secret = String::new();
        let destination = match t.kind {
            "path" => json!({"kind":"path","path":r["url"],"branch":branch}),
            "url" => r.clone(),
            _ => {
                let (provider, rest) = t.key.split_once(':').ok_or(BAD)?;
                let (name, _) = rest.split_once(':').ok_or(BAD)?;
                let (owner, repo) = name.split_once('/').ok_or(BAD)?;
                secret = supplied(args, false);
                if args.command() == "sync"
                    && !secret.is_empty()
                    && args.has("remember")
                    && matches!(args.get("remember"), Some("true") | None)
                {
                    super::save(store, &t.key, &secret)?;
                }
                let saved = credentials(store)?;
                if secret.is_empty() {
                    secret = token(&saved, &t.key)
                        .ok_or("sync.tokenRequired")?
                        .to_owned();
                }
                lease = Some(saved["generation"].clone());
                json!({"provider":provider,"owner":owner,"repo":repo,"branch":branch})
            }
        };
        let api = t.hosted().then(|| Api::new(&destination)).transpose()?;
        Ok(Self {
            api,
            store,
            destination,
            lease,
            secret,
        })
    }
    pub fn valid(&self) -> Result<()> {
        if let Some(generation) = &self.lease {
            if credentials(self.store)?["generation"] != *generation {
                return Err("sync.revoked".into());
            }
        }
        Ok(())
    }
    pub fn visibility(&self) -> Result<&'static str> {
        self.valid()?;
        match &self.api {
            None => Ok("local"),
            Some(api) => api.connect(&self.secret, &|| self.valid()).visibility(),
        }
    }
    pub fn gitee(&self) -> bool {
        self.api.as_ref().is_some_and(|a| a.gitee)
    }
    pub fn prepare(&self) -> Result<()> {
        if let Some(api) = self.api.as_ref().filter(|a| a.posting.get() == Some(true)) {
            api.connect(&self.secret, &|| self.valid()).prepare()?;
        }
        Ok(())
    }
    pub fn call(&self, command: Value) -> Result<Value> {
        if let Some(api) = &self.api {
            if matches!(command["op"].as_str(), Some("stage" | "push")) {
                self.valid()?;
                if command["op"] == "stage" && command["first"] == true {
                    api.posting.set(Some(api.reading.get()));
                }
                if api.posting.get().ok_or("sync.uploadInvalid")? {
                    return api.connect(&self.secret, &|| self.valid()).write(command);
                }
                let result = self.native(command)?;
                self.valid()?;
                return Ok(result);
            }
            if matches!(
                command["op"].as_str(),
                Some("fetch" | "commit" | "tree" | "blobs")
            ) {
                self.valid()?;
                if !api.reading.get() {
                    if let Ok(data) = self.native(command.clone()) {
                        return Ok(data);
                    }
                    // A missing historical object can be a shallow boundary.
                    // Keep native publication when the live ref was fetched.
                    if command["op"] == "fetch" {
                        api.reading.set(true);
                    }
                }
                return api.connect(&self.secret, &|| self.valid()).read(&command);
            }
        }
        self.native(command)
    }
    fn native(&self, mut command: Value) -> Result<Value> {
        if matches!(command["op"].as_str(), Some("fetch" | "push")) {
            self.valid()?;
            command["token"] = json!(self.secret);
        }
        let mut operation = json!({"target":self.destination});
        operation["command"] = command;
        self.store
            .call("git_cache", json!({"operation":operation}))
            .map_err(|e| error(&e))
    }
    pub fn fetch(&self) -> Result<Option<(String, String)>> {
        let response = self.call(json!({"op":"fetch"}))?;
        self.valid()?;
        if response["empty"] == true {
            return Ok(None);
        }
        Ok(Some((
            response["head"].as_str().ok_or(INVALID)?.into(),
            response["tree"].as_str().ok_or(INVALID)?.into(),
        )))
    }
    pub fn root(&self, head: &str) -> Result<String> {
        self.call(json!({"op":"commit","oid":head}))?["tree"]["sha"]
            .as_str()
            .map(str::to_owned)
            .ok_or(INVALID.into())
    }
}

// The fake has no network destination or credential lease. Native cache
// reads necessarily miss, exercising the identical fallback decision.
#[cfg(test)]
impl<'a> Git<'a> {
    pub fn simulated(store: &'a Store, api: Api) -> Self {
        Self {
            store,
            destination: Value::Null,
            api: Some(api),
            lease: None,
            secret: "ephemeral".into(),
        }
    }
}
