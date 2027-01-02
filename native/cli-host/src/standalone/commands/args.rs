use super::contract;
use std::{
    collections::BTreeMap,
    env,
    path::{Component, PathBuf},
};

#[derive(Default, Clone)]
pub(super) struct Args {
    pub pos: Vec<String>,
    // None denotes a valueless option. A supplied string "true" is distinct.
    flags: BTreeMap<String, Option<String>>,
    duplicate: bool,
    pub(super) last_lock: super::diagnostics::LastLock,
}
impl Args {
    pub fn parse(values: impl IntoIterator<Item = String>) -> Self {
        let mut args = Self::default();
        let mut values = values.into_iter().peekable();
        while let Some(value) = values.next() {
            let Some(key) = value.strip_prefix("--") else {
                args.pos.push(value);
                continue;
            };
            let consume = !matches!(key, "json" | "help")
                && values
                    .peek()
                    .is_some_and(|s| !s.is_empty() && !s.starts_with("--"));
            let flag = if consume { values.next() } else { None };
            args.duplicate |= args.flags.insert(key.to_owned(), flag).is_some();
        }
        args
    }
    pub fn timer(&self) -> Option<Self> {
        let mut routed = self.clone();
        let id = self.pos.get(2)?.clone();
        routed.flags.insert(self.command().into(), Some(id));
        if self.command() == "task" {
            routed.flags.remove("plan");
        }
        routed.pos = vec!["start".into()];
        Some(routed)
    }
    pub fn has(&self, key: &str) -> bool {
        self.flags.contains_key(key)
    }
    pub fn get(&self, key: &str) -> Option<&str> {
        self.flags.get(key)?.as_deref()
    }
    pub fn command(&self) -> &str {
        self.pos.first().map_or("", String::as_str)
    }
    pub fn subcommand(&self) -> &str {
        self.pos.get(1).map_or("", String::as_str)
    }
    fn requested(&self) -> String {
        if self.has("lang") {
            self.get("lang").unwrap_or("").to_string()
        } else {
            env::var("TIMEFLOW_LANG").unwrap_or_else(|_| "auto".to_owned())
        }
    }
    pub fn locale(&self) -> &'static str {
        match self.requested().as_str() {
            "zh-CN" => "zh-CN",
            "en" => "en",
            _ => {
                let current = ["LC_ALL", "LC_MESSAGES", "LANG"]
                    .iter()
                    .find_map(|k| env::var(k).ok().filter(|s| !s.is_empty()))
                    .unwrap_or_else(|| "en-US".into());
                if current
                    .split(['-', '_', '.', '@'])
                    .next()
                    .is_some_and(|v| v.eq_ignore_ascii_case("en"))
                {
                    "en"
                } else {
                    "zh-CN"
                }
            }
        }
    }
    pub fn valid_agent(&self) -> bool {
        !self.duplicate
            && self.pos.len() <= 2
            && self
                .flags
                .keys()
                .all(|key| matches!(key.as_str(), "path" | "timezone" | "json" | "lang" | "help"))
            && self.valid_path()
            && (!self.has("lang") || matches!(self.get("lang"), Some("zh-CN" | "auto" | "en")))
    }
    pub fn only(&self, keys: &[&str]) -> bool {
        !self.duplicate
            && matches!(self.requested().as_str(), "zh-CN" | "auto" | "en")
            && self.flags.keys().all(|f| {
                matches!(
                    f.as_str(),
                    "json" | "path" | "lang" | "timezone" | "host-bin"
                ) || keys.contains(&f.as_str())
            })
    }
    fn valid_path(&self) -> bool {
        !self.has("path") || self.get("path").is_some_and(|s| !s.trim().is_empty())
    }
    pub fn valid_locale(&self) -> bool {
        matches!(self.requested().as_str(), "zh-CN" | "auto" | "en")
    }
    pub fn options(&self) -> Result<(), &'static str> {
        let bad = "cli.invalidOption";
        let options = contract()["flags"].as_array().expect("compiled options");
        if self.duplicate
            || !self.valid_path()
            || self
                .flags
                .keys()
                .any(|key| !options.iter().any(|f| f == key.as_str()))
        {
            return Err(bad);
        }
        let output = self.get("output").is_some_and(|s| !s.trim().is_empty());
        if self.command() == "convert-backup" {
            if !self.only(&["output"]) {
                return Err(bad);
            }
            if self.pos.len() != 2 || !output {
                return Err("file.compactUsage");
            }
            return Ok(());
        }
        if self.has("output") && !output {
            return Err(bad);
        }
        if self.command() == "import" {
            if self.pos.len() != 2
                || !self.only(&["backup", "replace", "details", "preview", "expect-review"])
            {
                return Err(bad);
            }
        } else if !(self.command() == "backup" && self.subcommand() == "restore")
            && ["replace", "details", "preview", "expect-review"]
                .iter()
                .any(|key| self.has(key))
        {
            return Err(bad);
        }
        Ok(())
    }
    pub fn root(&self) -> Option<PathBuf> {
        let value = if self.has("path") {
            PathBuf::from(self.get("path")?)
        } else if let Some(path) = env::var_os("TIMEFLOW_DIR").filter(|s| !s.is_empty()) {
            PathBuf::from(path)
        } else {
            let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
            env::var_os(key)
                .map(PathBuf::from)
                .or_else(env::home_dir)?
                .join(".local/share/timeflow")
        };
        absolute(&value)
    }
}

pub(super) fn absolute(value: &std::path::Path) -> Option<PathBuf> {
    let mut result = PathBuf::new();
    for part in std::path::absolute(value).ok()?.components() {
        if part == Component::ParentDir {
            result.pop();
        } else {
            result.push(part.as_os_str());
        }
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn booleans_and_option_values_stay_distinct() {
        let a = Args::parse(["--json", "agent", "help", "--lang", "en"].map(str::to_owned));
        assert_eq!(a.command(), "agent");
        assert_eq!(a.subcommand(), "help");
        assert_eq!(a.locale(), "en");
        assert!(a.valid_agent());
        let b = Args::parse(["list", "--path", "a", "--path", "b"].map(str::to_owned));
        assert_eq!(b.options(), Err("cli.invalidOption"));
        assert_eq!(b.get("path"), Some("b"));
        assert!(!Args::parse(["agent", "context", "--path"].map(str::to_owned)).valid_agent());
    }
}
