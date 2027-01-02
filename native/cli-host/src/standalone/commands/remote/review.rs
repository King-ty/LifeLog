//! One prompt per reviewed action. CI and pipes never implicitly consent.
use super::{super::archive, sync::Session, Args, Result};
use std::io::{self, IsTerminal, Write};

#[derive(Clone, Copy)]
pub enum Action {
    Init,
    Upgrade,
    Upload,
    Merge,
}
pub fn ask(s: &Session<'_>, args: &Args, action: Action) -> Result<String> {
    let target = &s.target.label;
    let en = args.locale() == "en";
    let note = match (action, en) {
        (Action::Upgrade, true) => format!("Convert repository layout at {target}"),
        (Action::Upgrade, false) => format!("转换远端仓库布局（{target}）"),
        (Action::Init, true) => {
            format!("Initialize sync repository at {target} and write first commit")
        }
        (Action::Init, false) => format!("初始化同步仓库（{target}）并写入首批提交"),
        (Action::Merge, true) => format!("Merge local records with {target}"),
        (Action::Merge, false) => format!("将本机记录与 {target} 合并"),
        (Action::Upload, true) => format!("Upload local records to {target}"),
        (Action::Upload, false) => format!("将本机记录上传至 {target}"),
    };
    let note = match (s.git.visibility()?, en) {
        ("public", true) => format!("{note} (public repository)"),
        ("public", false) => format!("{note}（公开仓库）"),
        ("unknown", true) => format!("{note} (repository visibility unknown)"),
        ("unknown", false) => format!("{note}（无法确认仓库可见性）"),
        _ => note,
    };
    if !args.has("yes") {
        const STOP: &str = "review.cancelled";
        let (input, mut output) = (io::stdin(), io::stderr());
        if !input.is_terminal() || !output.is_terminal() {
            return Err(STOP.into());
        }
        let prompt = if en {
            "Proceed? [y/N]"
        } else {
            "确认继续？[y/N]"
        };
        write!(output, "{prompt} {note} ")
            .and_then(|()| output.flush())
            .map_err(|_| STOP)?;
        let mut answer = String::new();
        input.read_line(&mut answer).map_err(|_| STOP)?;
        if !matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes") {
            return Err(STOP.into());
        }
    }
    // A layout conversion only rewrites the reviewed repository. Any
    // following merge must still take its own requested local safety copy.
    if !matches!(action, Action::Upgrade) {
        archive::protect(args, s.store).ok_or("file.backupInvalid")??;
    }
    Ok(note)
}
