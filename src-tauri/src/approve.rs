//! A yes that a script in the page cannot give (review of 2026-12-29, H1). Every command of this app
//! can be invoked by any script that runs in the window, so what widens its reach and was never put
//! to the user outside the page is put to him in a dialog of the system: a project folder that has
//! not been allowed before, and a program or address to open that no routine of his names.
use std::fs;
use std::path::Path;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const FOLDERS: &str = "project-folders.json";

fn folders(dir: &Path) -> Vec<String> {
    fs::read_to_string(dir.join(FOLDERS)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Whether he has allowed this folder before. `folder` is the canonical path, so that two spellings
/// or a link cannot pass for each other.
pub fn folder_allowed(dir: &Path, folder: &Path) -> bool {
    folders(dir).iter().any(|f| Path::new(f) == folder)
}

pub fn allow_folder(dir: &Path, folder: &Path) -> Result<(), String> {
    if folder_allowed(dir, folder) {
        return Ok(());
    }
    let mut list = folders(dir);
    list.push(folder.to_string_lossy().to_string());
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(FOLDERS), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Whether a routine in config/routines.json opens exactly this. Read at build time, so that a
/// script cannot add to the list by writing the file.
pub fn routine_opens(target: &str) -> bool {
    let config: serde_json::Value = serde_json::from_str(include_str!("../../config/routines.json")).expect("routines.json is valid JSON");
    let steps = config["routines"].as_array().into_iter().flatten().flat_map(|r| r["steps"].as_array().into_iter().flatten());
    steps.into_iter().any(|s| s["do"] == "open" && s["target"].as_str().is_some_and(|t| t.trim() == target.trim()))
}

/// Blocks until he answers, so only for commands that do not run on the window's thread.
pub fn ask(app: &tauri::AppHandle, title: &str, message: String) -> bool {
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Allow".into(), "Cancel".into()))
        .blocking_show()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_allowed_only_after_it_was_allowed() {
        let dir = std::env::temp_dir().join(format!("jarvis-approve-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let project = dir.join("project");
        assert!(!folder_allowed(&dir, &project));
        allow_folder(&dir, &project).unwrap();
        allow_folder(&dir, &project).unwrap();
        assert!(folder_allowed(&dir, &project));
        assert!(!folder_allowed(&dir, &dir), "the parent of an allowed folder is another folder");
        assert!(!folder_allowed(&dir, &project.join("inner")));
        assert_eq!(folders(&dir).len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_what_a_routine_names_opens_without_a_question() {
        assert!(routine_opens("steam://open/main"));
        assert!(!routine_opens(r"\\host\share\x.exe"));
        assert!(!routine_opens("steam://open/main/x"));
        assert!(!routine_opens("C:\\Windows\\System32\\cmd.exe"));
    }
}
