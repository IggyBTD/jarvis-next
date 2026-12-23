// Opens a sign-in link in the default browser: the consent pages of Google and Microsoft, and the pages where a GitHub, Notion or Apple
// token is made. Nothing else is allowed, and no shell is involved.
use std::process::Command;

const PAGES: [&str; 5] = ["https://accounts.google.com/", "https://login.microsoftonline.com/", "https://github.com/settings/personal-access-tokens/", "https://app.notion.com/developers/", "https://account.apple.com/"];

pub fn allowed(url: &str) -> bool {
    PAGES.iter().any(|p| url.starts_with(p)) && !url.chars().any(|c| c.is_control() || c == ' ')
}

#[tauri::command]
pub fn open_signin(url: String) -> Result<(), String> {
    if !allowed(&url) {
        return Err("only the sign-in pages of connected services can be opened".into());
    }
    #[cfg(target_os = "windows")]
    let mut cmd = { let mut c = Command::new("rundll32"); c.args(["url.dll,FileProtocolHandler", &url]); c };
    #[cfg(target_os = "macos")]
    let mut cmd = { let mut c = Command::new("open"); c.arg(&url); c };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = { let mut c = Command::new("xdg-open"); c.arg(&url); c };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::allowed;
    #[test]
    fn only_sign_in_pages() {
        assert!(allowed("https://accounts.google.com/o/oauth2/v2/auth?client_id=x"));
        assert!(allowed("https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x"));
        assert!(allowed("https://github.com/settings/personal-access-tokens/new?name=JARVIS"));
        assert!(!allowed("https://github.com/someone/repo"));
        assert!(!allowed("https://accounts.google.com.evil.test/"));
        assert!(!allowed("file:///C:/Windows/System32/calc.exe"));
        assert!(!allowed("https://accounts.google.com/a b"));
    }
}
