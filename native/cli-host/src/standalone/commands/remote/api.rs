//! Read the same immutable Git objects through either provider when native
//! Git cannot fetch them. A local path or arbitrary URL has no API fallback.
use super::{transport::INVALID, Result, BAD};
use crate::http;
use base64::{engine::general_purpose::STANDARD, Engine};
use lifelog_core::remote::portable;
use serde_json::{json, Value};
use std::{
    cell::{Cell, OnceCell},
    collections::BTreeMap,
};

type Send = dyn Fn(http::Request) -> Result<http::Response>;
pub struct Api {
    gitee: bool,
    root: String,
    branch: String,
    send: Box<Send>,
    pub reading: Cell<bool>,
}

fn encode(text: &str) -> String {
    url::form_urlencoded::byte_serialize(text.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}
fn oid(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|s| {
            s.len() == 40
                && s.bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        })
        .ok_or(INVALID.into())
}

impl Api {
    pub fn new(target: &Value) -> Result<Self> {
        let field = |name: &str| target[name].as_str().ok_or(BAD);
        let (service, owner, project, branch) = (
            field("provider")?,
            field("owner")?,
            field("repo")?,
            field("branch")?,
        );
        if owner.contains(['/', ':'])
            || project.contains(['/', ':'])
            || !matches!(service, "github" | "gitee")
            || !portable(&format!("{service}:{owner}/{project}:{branch}"))
        {
            return Err(BAD.into());
        }
        let gitee = service == "gitee";
        let origin = if gitee {
            "https://gitee.com/api/v5"
        } else {
            "https://api.github.com"
        };
        let agent = OnceCell::new();
        Ok(Self {
            gitee,
            root: format!("{origin}/repos/{owner}/{project}"),
            branch: branch.to_owned(),
            reading: Cell::new(false),
            send: Box::new(move |data| {
                http::send(agent.get_or_init(http::client), data).map_err(|_| "sync.network".into())
            }),
        })
    }
    pub fn connect<'a>(&'a self, token: &'a str, guard: &'a dyn Fn() -> Result<()>) -> Client<'a> {
        Client {
            api: self,
            token,
            guard,
        }
    }
}
pub struct Client<'a> {
    api: &'a Api,
    token: &'a str,
    guard: &'a dyn Fn() -> Result<()>,
}
impl Client<'_> {
    fn get(&self, path: &str) -> Result<Value> {
        (self.guard)()?;
        let accept = if self.api.gitee {
            "application/json"
        } else {
            "application/vnd.github+json"
        };
        let headers = BTreeMap::from([
            ("Accept".into(), accept.into()),
            ("Content-Type".into(), "application/json".into()),
            ("Authorization".into(), format!("Bearer {}", self.token)),
            ("Cache-Control".into(), "no-store".into()),
        ]);
        let res = (self.api.send)(http::Request {
            url: format!("{}{path}", self.api.root),
            headers,
            method: "GET".into(),
            body: None,
        })?;
        (self.guard)()?;
        let limited = res.status == 429
            || res.status == 403
                && (res
                    .headers
                    .get("x-ratelimit-remaining")
                    .is_some_and(|s| s == "0")
                    || res.headers.contains_key("retry-after"));
        if limited {
            return Err("sync.rateLimited".into());
        }
        match res.status {
            200..=299 => serde_json::from_str(&res.body).map_err(|_| INVALID.into()),
            401 => Err("sync.unauthorized".into()),
            403 => Err("sync.forbidden".into()),
            404 => Err("sync.notFound".into()),
            n => Err(format!("sync.http#{n}")),
        }
    }
    fn head(&self) -> Result<String> {
        let path = if self.api.gitee {
            "/branches/"
        } else {
            "/git/ref/heads/"
        };
        let res = self.get(&format!("{path}{}", encode(&self.api.branch)))?;
        let field = if self.api.gitee { "commit" } else { "object" };
        Ok(oid(&res[field]["sha"])?.into())
    }
    fn commit(&self, id: &str) -> Result<Value> {
        let path = if self.api.gitee {
            "/commits/"
        } else {
            "/git/commits/"
        };
        let mut data = self.get(&format!("{path}{id}"))?;
        if !data["sha"].is_null() && data["sha"] != id {
            return Err(INVALID.into());
        }
        let parents = data["parents"].take();
        for p in parents.as_array().ok_or(INVALID)? {
            oid(&p["sha"])?;
        }
        let body = if self.api.gitee {
            &data["commit"]
        } else {
            &data
        };
        let tree = oid(&body["tree"]["sha"])?;
        let message = body["message"].as_str().ok_or(INVALID)?;
        Ok(json!({"tree":{"sha":tree},"message":message,"parents":parents}))
    }
    fn tree(&self, id: &str) -> Result<Value> {
        let data = self.get(&format!("/git/trees/{id}"))?;
        if data["truncated"] == true {
            return Err("sync.capacity".into());
        }
        if !data["sha"].is_null() && data["sha"] != id {
            return Err(INVALID.into());
        }
        for row in data["tree"].as_array().ok_or(INVALID)? {
            oid(&row["sha"])?;
            if row.get("size").is_some_and(|v| !v.is_u64()) {
                return Err(INVALID.into());
            }
        }
        Ok(data)
    }
    fn blob(&self, id: &str) -> Result<String> {
        let data = self.get(&format!("/git/blobs/{id}"))?;
        if data["encoding"] != "base64" {
            return Err(INVALID.into());
        }
        let encoded = data["content"].as_str().ok_or(INVALID)?;
        let clean = encoded
            .bytes()
            .filter(|c| !c.is_ascii_whitespace())
            .collect::<Vec<_>>();
        if clean.len() > (64 * 1024 * 1024_usize).div_ceil(3) * 4 {
            return Err("sync.capacity".into());
        }
        let bytes = STANDARD.decode(clean).map_err(|_| INVALID)?;
        if bytes.len() > 64 * 1024 * 1024 || super::tree::blob_oid(&bytes) != id {
            return Err(INVALID.into());
        }
        String::from_utf8(bytes).map_err(|_| INVALID.into())
    }
    pub fn read(&self, cmd: &Value) -> Result<Value> {
        match cmd["op"].as_str() {
            Some("fetch") => {
                let head = self.head()?;
                let info = self.commit(&head)?;
                Ok(json!({"head":head,"tree":info["tree"]["sha"]}))
            }
            Some("commit") => self.commit(oid(&cmd["oid"])?),
            Some("tree") if cmd["offset"] == 0 => self.tree(oid(&cmd["oid"])?),
            Some("blobs") => {
                let ids = cmd["oids"].as_array().ok_or(INVALID)?;
                let mut out = Vec::new();
                for id in ids {
                    out.push(Value::String(self.blob(oid(id)?)?));
                }
                Ok(Value::Array(out))
            }
            _ => Err(INVALID.into()),
        }
    }
}

#[cfg(test)]
mod tests;
