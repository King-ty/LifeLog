//! One staged publication per command. Only the branch update is visible.
//! Never retry an ambiguous ref update through another transport.
use super::super::tree::writable;
use super::{encode, oid, Client, Result, INVALID};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
pub(super) const EMPTY: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const BAD: &str = "sync.uploadInvalid";
const UNCERTAIN: &str = "sync.publishUncertain";
const LIMIT: &str = "sync.giteeCapacity";
const TITLE: &str = "LifeLog · 更新时间记录";

pub(super) struct Batch {
    expected: String,
    id: String,
    upgrade: bool,
    paths: BTreeSet<String>,
    buffer: Vec<Value>,
    bytes: usize,
    base: Option<String>,
    prepared: Option<Value>,
}
impl Batch {
    fn start(head: &str, id: &str, upgrade: bool) -> Self {
        Self {
            expected: head.to_owned(),
            id: id.to_owned(),
            upgrade,
            paths: BTreeSet::new(),
            buffer: Vec::new(),
            bytes: 0,
            base: None,
            prepared: None,
        }
    }
    fn marker(&self) -> String {
        format!("TimeFlow-Batch: {}", self.id)
    }
    fn message(&self) -> String {
        format!("{TITLE}\n\n{}", self.marker())
    }
}

impl Client<'_> {
    pub fn write(&self, mut command: Value) -> Result<Value> {
        let mut input = command["changes"].take();
        let head = oid(&command["head"])?;
        let id = command["batch"]
            .as_str()
            .filter(|s| lifelog_core::day::valid_id(s))
            .ok_or(BAD)?;
        if command["init"] == true {
            return Err(BAD.into());
        }
        let push = command["op"] == "push";
        let upgrade = command["upgrade"] == true;
        let mut batch = if !push && command["first"] == true {
            if self.api.gitee && upgrade {
                return Err("migration.gitRequired".into());
            }
            Batch::start(head, id, upgrade)
        } else {
            self.api.pending.borrow_mut().take().ok_or(BAD)?
        };
        if head != batch.expected || id != batch.id || (!push && upgrade != batch.upgrade) {
            return Err(BAD.into());
        }
        if push {
            return if self.api.gitee {
                self.gitee(batch)
            } else {
                self.github(batch)
            };
        }
        let changes = input
            .as_array_mut()
            .filter(|v| !v.is_empty() && v.len() <= 100)
            .ok_or(BAD)?;
        if batch.prepared.is_some() {
            return Err(BAD.into());
        }
        if !self.api.gitee && !batch.buffer.is_empty() {
            self.flush(&mut batch)?;
        }
        for mut change in changes.drain(..) {
            let content = change
                .as_object_mut()
                .and_then(|m| m.remove("content"))
                .ok_or(BAD)?;
            let path = change["path"].as_str().ok_or(BAD)?;
            if !writable(path, content.is_null(), upgrade) || !batch.paths.insert(path.to_owned()) {
                return Err(BAD.into());
            }
            if let Some(text) = content.as_str() {
                if text.len() > 16 * 1024 * 1024 {
                    return Err("sync.capacity".into());
                }
                batch.bytes += text.len();
                change["content"] = content;
            } else if !content.is_null() {
                return Err(BAD.into());
            }
            batch.buffer.push(change);
            if self.api.gitee && (batch.buffer.len() > 1000 || batch.bytes > 8 * 1024 * 1024) {
                return Err(LIMIT.into());
            }
        }
        // For small changes one GraphQL operation is enough. Large pages
        // are reduced to immutable tree IDs as soon as the next page arrives.
        if !self.api.gitee && (batch.base.is_some() || batch.bytes > 512 * 1024) {
            self.flush(&mut batch)?;
        }
        let ack = json!({"tree":batch.base.as_deref().unwrap_or(head)});
        *self.api.pending.borrow_mut() = Some(batch);
        Ok(ack)
    }
    fn flush(&self, batch: &mut Batch) -> Result<()> {
        let tree = match batch.base.take() {
            Some(value) => value,
            None => oid(&self.commit(&batch.expected)?["tree"]["sha"])?.to_owned(),
        };
        let mut page = std::mem::take(&mut batch.buffer);
        for item in &mut page {
            item["mode"] = json!("100644");
            item["type"] = json!("blob");
            if item["content"].is_null() {
                item["sha"] = Value::Null;
            }
        }
        let mut data = json!({});
        if tree != EMPTY {
            data["base_tree"] = json!(tree);
        }
        data["tree"] = Value::Array(page);
        let response = self.request("/git/trees", Some(data))?;
        batch.base = Some(oid(&response["sha"])?.to_owned());
        Ok(())
    }
    fn changed(&self, head: &str) -> Result<Value> {
        if self.head()? != head {
            return Ok(json!({"status":"stale"}));
        }
        Err("sync.publishRejected".into())
    }
    fn github(&self, mut batch: Batch) -> Result<Value> {
        let mut after = None;
        let body = if let Some(tree) = &batch.base {
            let repo = self.get("")?;
            let key = repo["node_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or(INVALID)?;
            let commit = self.request(
                "/git/commits",
                Some(json!({"tree":tree,"parents":[batch.expected],"message":batch.message()})),
            )?;
            let next = oid(&commit["sha"])?.to_owned();
            let data = json!({"query":"mutation TimeFlowPublish($input:UpdateRefsInput!) { updateRefs(input:$input) { clientMutationId } }",
                "variables":{"input":{"repositoryId":key,"clientMutationId":batch.id,
                "refUpdates":[{"name":format!("refs/heads/{}",self.api.branch),"beforeOid":batch.expected,"afterOid":next,"force":false}]}}});
            after = Some(next);
            data
        } else {
            let mut additions = Vec::new();
            let mut deletions = Vec::new();
            for item in batch.buffer.drain(..) {
                let path = &item["path"];
                if let Some(text) = item["content"].as_str() {
                    additions.push(json!({"path":path,"contents":STANDARD.encode(text)}));
                } else {
                    deletions.push(json!({"path":path}));
                }
            }
            json!({"query":"mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}",
                "variables":{"input":{"branch":{"repositoryNameWithOwner":self.api.project,"branchName":self.api.branch},
                "expectedHeadOid":batch.expected,"fileChanges":{"additions":additions,"deletions":deletions},
                "message":{"headline":TITLE,"body":batch.marker()}}}})
        };
        let result = self
            .request("/graphql", Some(body))
            .map_err(publication_error)?;
        if result["errors"]
            .as_array()
            .is_some_and(|items| !items.is_empty())
        {
            return self.changed(&batch.expected);
        }
        let head = if let Some(next) = after {
            if result["data"]["updateRefs"]["clientMutationId"] != batch.id {
                return Err(UNCERTAIN.into());
            }
            next
        } else {
            oid(&result["data"]["createCommitOnBranch"]["commit"]["oid"])
                .map_err(|_| UNCERTAIN)?
                .to_owned()
        };
        Ok(json!({"status":"ok","oid":head}))
    }
    // Count the actual UTF-8 request, including file guards and JSON escaping,
    // before recording any durable flight or starting a visible operation.
    pub fn prepare(&self) -> Result<()> {
        if self.api.gitee {
            let mut batch = self.api.pending.borrow_mut().take().ok_or(BAD)?;
            batch.prepared = Some(self.gitee_request(&mut batch)?);
            *self.api.pending.borrow_mut() = Some(batch);
        }
        Ok(())
    }
    fn gitee_request(&self, batch: &mut Batch) -> Result<Value> {
        if batch.upgrade {
            return Err("migration.gitRequired".into());
        }
        let commit = self.commit(&batch.expected)?;
        let root = oid(&commit["tree"]["sha"])?;
        let mut seen = BTreeMap::new();
        let mut actions = Vec::new();
        for mut change in batch.buffer.drain(..) {
            let path = change["path"].as_str().ok_or(BAD)?;
            let existing = self.exists(root, path, &mut seen)?;
            let mut action = json!({"path":path});
            if existing {
                let path = format!(
                    "/commits?sha={}&path={}&per_page=1",
                    batch.expected,
                    encode(path)
                );
                let history = self.get(&path)?;
                action["last_commit_id"] = json!(oid(&history[0]["sha"])?);
            }
            if change["content"].is_string() {
                action["action"] = json!(if existing { "update" } else { "create" });
                action["encoding"] = json!("text");
                action["content"] = change["content"].take();
            } else if existing {
                action["action"] = json!("delete");
            } else {
                return Err(INVALID.into());
            }
            actions.push(action);
        }
        let mut data = json!({"message":batch.message(),"branch":self.api.branch});
        data["actions"] = Value::Array(actions);
        if data.to_string().len() > 8 * 1024 * 1024 {
            return Err(LIMIT.into());
        }
        Ok(data)
    }
    fn gitee(&self, mut batch: Batch) -> Result<Value> {
        let data = match batch.prepared.take() {
            Some(body) => body,
            None => self.gitee_request(&mut batch)?,
        };
        if self.head()? != batch.expected {
            return Ok(json!({"status":"stale"}));
        }
        let result = match self.request("/commits", Some(data)) {
            Ok(r) => r,
            Err(e)
                if matches!(
                    e.as_str(),
                    "sync.http#400" | "sync.http#409" | "sync.http#422"
                ) =>
            {
                return self.changed(&batch.expected)
            }
            Err(e) => return Err(publication_error(e)),
        };
        let head = oid(&result["sha"]).map_err(|_| UNCERTAIN)?;
        // Gitee guards each file separately. A concurrent edit of another
        // file can change our parent. Never advance the local proof blindly.
        let actual = self.commit(head).map_err(|_| UNCERTAIN)?;
        if actual["parents"].as_array().is_none_or(|p| p.len() != 1) {
            return Err(UNCERTAIN.into());
        }
        if actual["parents"][0]["sha"] != batch.expected {
            return Ok(json!({"status":"concurrent","oid":head}));
        }
        Ok(json!({"status":"ok","oid":head}))
    }
    fn exists(
        &self,
        root: &str,
        path: &str,
        seen: &mut BTreeMap<String, BTreeMap<String, (String, bool)>>,
    ) -> Result<bool> {
        let mut tree = root.to_owned();
        let mut parts = path.split('/').peekable();
        while let Some(part) = parts.next() {
            if !seen.contains_key(&tree) {
                let mut listing = BTreeMap::new();
                let rows = self.tree(&tree)?;
                for node in rows["tree"].as_array().ok_or(INVALID)? {
                    let name = node["path"].as_str().ok_or(INVALID)?;
                    if listing
                        .insert(
                            name.to_owned(),
                            (oid(&node["sha"])?.to_owned(), node["type"] == "tree"),
                        )
                        .is_some()
                    {
                        return Err(INVALID.into());
                    }
                }
                seen.insert(tree.clone(), listing);
            }
            let Some((id, folder)) = seen[&tree].get(part) else {
                return Ok(false);
            };
            if *folder != parts.peek().is_some() {
                return Err(INVALID.into());
            }
            tree = id.clone();
        }
        Ok(true)
    }
}
fn publication_error(code: String) -> String {
    match code.as_str() {
        "sync.network" | "sync.invalidSnapshot" => UNCERTAIN.into(),
        s if s.starts_with("sync.http#5") => UNCERTAIN.into(),
        _ => code,
    }
}
