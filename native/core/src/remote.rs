//! Identity strings allowed to travel with a backup. In particular an
//! arbitrary Git endpoint, local path, URL or credential must never pass.
pub fn branch_name(name: &str) -> bool {
    !name.is_empty()
        && name != "@"
        && !name.contains("..")
        && !name.contains("@{")
        && !name
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c))
        && name.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with('.')
                && !part.ends_with(".lock")
        })
}
pub fn portable(name: &str) -> bool {
    if let Some(d) = name.strip_prefix("git-local:") {
        return d.len() == 64
            && d.bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
    }
    let Some((service, tail)) = name.split_once(':') else {
        return false;
    };
    let Some((repo, branch)) = tail.split_once(':') else {
        return false;
    };
    let Some((owner, project)) = repo.split_once('/') else {
        return false;
    };
    matches!(service, "github" | "gitee")
        && !owner.is_empty()
        && !matches!(project, "" | "." | "..")
        && owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || (service == "gitee" && c == b'_'))
        && project
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        && branch_name(branch)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_is_not_a_git_endpoint() {
        assert!(portable("gitee:team_one/calendar:日志/main"));
        assert!(portable("github:team-one/calendar:journal"));
        assert!(portable(&format!("git-local:{}", "ab".repeat(32))));
        for bad in [
            "github:team_one/log:main",
            "github:team/log:bad/.ref",
            "github:a/b:main..tip",
            "git-path:/local#main",
            "https://example.invalid/example",
            "github:team/log:HEAD.lock",
            "github:a/b:bad:branch",
        ] {
            assert!(!portable(bad));
        }
    }
}
