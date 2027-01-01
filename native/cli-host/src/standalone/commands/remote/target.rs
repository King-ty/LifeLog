//! Parse the public CLI syntax without passing a credential-bearing address
//! to Git, the workspace or the console. Only hosted targets use the vault.
use super::{document, Args, Result, BAD};
use lifelog_core::remote::{branch_name, portable};
use serde_json::{json, Value};
use std::path::Path;
use url::Url;

#[derive(Clone)]
pub struct Target {
    pub stored: Value,
    pub key: String,
    pub label: String,
    pub kind: &'static str,
}
fn kind(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
}
fn direct(s: &str) -> bool {
    if s.chars().any(|c| c.is_control()) || s.starts_with('-') {
        return false;
    }
    if let Some((user, path)) = s.split_once('@') {
        if let Some((host, repo)) = path.split_once(':') {
            if kind(user) && kind(host) && !repo.is_empty() {
                return true;
            }
        }
    }
    let Ok(u) = Url::parse(s) else { return false };
    u.host_str().is_some()
        && u.password().is_none()
        && u.fragment().is_none()
        && u.query().is_none()
        && match u.scheme() {
            "ssh" => true,
            "https" => u.username().is_empty(),
            _ => false,
        }
}
fn local(s: &str) -> bool {
    s.starts_with('/')
        || (s.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
            && s.as_bytes().get(1) == Some(&b':')
            && matches!(s.as_bytes().get(2), Some(b'/' | b'\\')))
}
impl Target {
    pub fn read(v: &Value) -> Result<Self> {
        let data = v["url"].as_str().ok_or(BAD)?;
        let branch = v["branch"].as_str().ok_or(BAD)?;
        if !branch_name(branch) {
            return Err(BAD.into());
        }
        let key = document::identity(v).ok_or(BAD)?;
        let (kind, label) = if v["kind"] == "path" && local(data) {
            ("path", format!("{data}#{branch}"))
        } else if v["kind"] == "url" && direct(data) {
            ("url", format!("{data}#{branch}"))
        } else if v["kind"].is_null() && portable(&key) {
            let (provider, tail) = key.split_once(':').ok_or(BAD)?;
            let (repo, _) = tail.split_once(':').ok_or(BAD)?;
            ("hosted", format!("{provider}:{repo}#{branch}"))
        } else {
            return Err(BAD.into());
        };
        Ok(Self {
            stored: v.clone(),
            key,
            label,
            kind,
        })
    }
    pub fn hosted(&self) -> bool {
        self.kind == "hosted"
    }
    pub fn parse(args: &Args) -> Result<Self> {
        let text = args.pos.get(2).ok_or(BAD)?.trim();
        let branch = args.get("branch").unwrap_or("main").trim();
        if !branch_name(branch) || text.is_empty() || text.chars().any(char::is_control) {
            return Err(BAD.into());
        }
        let hosted = |key: &str| {
            if !portable(key) {
                return Err(BAD.into());
            }
            let (service, rest) = key.split_once(':').ok_or(BAD)?;
            let (repo, _) = rest.split_once(':').ok_or(BAD)?;
            Self::read(&json!({"url":format!("https://{service}.com/{repo}.git"),"branch":branch}))
        };
        if ["owner", "repo", "provider"].iter().any(|k| args.has(k)) {
            let provider = args.get("provider").unwrap_or("github");
            let owner = args.get("owner").ok_or(BAD)?.to_ascii_lowercase();
            let repo = args.get("repo").ok_or(BAD)?.to_ascii_lowercase();
            if !matches!(provider, "github" | "gitee") || !kind(&owner) || !kind(&repo) {
                return Err(BAD.into());
            }
            return hosted(&format!("{provider}:{owner}/{repo}:{branch}"));
        }
        if let Some((owner, repo)) = text.split_once('/') {
            if kind(owner) && kind(repo) {
                return hosted(&format!("github:{}:{branch}", text.to_ascii_lowercase()));
            }
        }
        if let Some(key) = document::identity(&json!({"branch":branch,"url":text})) {
            return hosted(&key);
        }
        if local(text) || text == "~" || text.starts_with("~/") {
            let path = if let Some(rest) = text.strip_prefix('~') {
                std::env::home_dir()
                    .ok_or(BAD)?
                    .join(rest.trim_start_matches('/'))
            } else if Path::new(text).is_absolute() {
                super::super::args::absolute(Path::new(text)).ok_or(BAD)?
            } else {
                Path::new(text).to_path_buf()
            };
            return Self::read(
                &json!({"kind":"path","url":path.to_str().ok_or(BAD)?,"branch":branch}),
            );
        }
        Self::read(&json!({"kind":"url","url":text,"branch":branch}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(text: &str) -> Result<Target> {
        Target::parse(&Args::parse(
            ["remote", "set", text, "--branch", "test/日志"].map(str::to_string),
        ))
    }
    #[test]
    fn normalize() {
        for name in [
            "Example/Work",
            "git@github.com:Example/Work.git",
            "ssh://git@github.com:22/Example/WORK.git",
            "https://GITHUB.com/Example/Work",
        ] {
            assert_eq!(parse(name).unwrap().key, "github:example/work:test/日志");
        }
        assert_eq!(parse("D:\\data\\sync.git").unwrap().kind, "path");
        assert_eq!(
            parse("git@git.example.invalid:dir/data.git").unwrap().kind,
            "url"
        );
        for name in [
            "https://user@example.invalid/repo",
            "https://example.invalid/repo?key=no",
            "ssh://git:secret@example.invalid/work",
            "file:///tmp/test",
            "--flag",
        ] {
            assert!(parse(name).is_err());
        }
    }
}
