// The channel between this window and JARVIS's browser helper (sidecars/browser-guard/window-link.js), and what it may do. A socket on this
// computer only; the first line has to be a secret that is new for every run and stands in a file only this Windows user can read. Then one JSON
// per line, both ways. The rules are here, apart from the helper's own (guard.js), so that a fault over there cannot reach the person's tabs.
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    path::Path,
    sync::mpsc::{channel, Sender},
    thread,
    time::Duration,
};
use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};

pub enum Said { Joined(u64, Sender<String>), Line(u64, Value), Left(u64) }

const FIRST_LINE: u64 = 200;
const LONGEST: u64 = 64 << 20; // one message: a file for a page, never more

pub fn secret() -> String {
    let mut b = [0u8; 32];
    unsafe { BCryptGenRandom(None, &mut b, BCRYPT_USE_SYSTEM_PREFERRED_RNG).ok().expect("random") };
    b.iter().map(|x| format!("{x:02x}")).collect()
}

// Every character is looked at, so the time says nothing about how much was right.
pub fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |n, (x, y)| n | (x ^ y)) == 0 }

/// Whether another JARVIS window holds the tabs already: it answers at the place its file names. This one then has none, and shows the picture.
pub fn taken(file: &Path) -> bool {
    let port = fs::read_to_string(file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v["port"].as_u64());
    port.is_some_and(|p| TcpStream::connect_timeout(&([127, 0, 0, 1], p as u16).into(), Duration::from_millis(300)).is_ok())
}

/// Opens the channel and writes where it is, and the secret, to `file`.
pub fn listen(file: &Path, tell: impl Fn(Said) + Clone + Send + 'static) -> io::Result<()> {
    let door = TcpListener::bind(("127.0.0.1", 0))?;
    let key = secret();
    fs::write(file, json!({ "port": door.local_addr()?.port(), "secret": key, "pid": std::process::id() }).to_string())?;
    thread::spawn(move || {
        for (n, s) in door.incoming().flatten().enumerate() {
            let (key, tell) = (key.clone(), tell.clone());
            thread::spawn(move || { let _ = guest(n as u64 + 1, s, &key, tell); });
        }
    });
    Ok(())
}

fn guest(n: u64, s: TcpStream, key: &str, tell: impl Fn(Said)) -> io::Result<()> {
    s.set_nodelay(true)?;
    let mut from = BufReader::new(s.try_clone()?);
    from.get_ref().set_read_timeout(Some(Duration::from_secs(2)))?; // who does not say the secret at once is not ours
    let mut line = String::new();
    from.by_ref().take(FIRST_LINE).read_line(&mut line)?;
    if !same(line.trim_end(), key) { return s.shutdown(Shutdown::Both); }
    from.get_ref().set_read_timeout(None)?; // of this copy of the socket: on Windows each has its own
    let (tx, rx) = channel::<String>();
    let mut to = s.try_clone()?;
    thread::spawn(move || {
        for m in rx { if to.write_all(m.as_bytes()).and_then(|_| to.write_all(b"\n")).is_err() { break; } }
        let _ = to.shutdown(Shutdown::Both); // the window took another guest, or this one is gone
    });
    tell(Said::Joined(n, tx));
    loop {
        line.clear();
        match from.by_ref().take(LONGEST).read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => match serde_json::from_str(&line) { Ok(v) => tell(Said::Line(n, v)), Err(_) => break },
        }
    }
    tell(Said::Left(n));
    Ok(())
}

// ---- the rules -----------------------------------------------------------------------------------------------------------------------------

/// Who a tab belongs to. JARVIS may use his own, and one the person lent him for as long as it stays on the site it was lent on.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Whose { pub jarvis: bool, pub lent: Option<String>, pub home: bool }

impl Whose {
    pub fn his(&self) -> bool { !self.home && (self.jarvis || self.lent.is_some()) }
    /// Lends a tab of the person's. Never one that shows an address of their own network, and nothing that is not a site.
    pub fn lend(&mut self, url: &str) -> bool {
        if self.home || self.jarvis { return false; }
        self.lent = site(url);
        self.lent.is_some()
    }
    /// The page goes to another address: a lent tab that leaves its site is the person's again. True when it was taken back now.
    pub fn goes(&mut self, url: &str) -> bool {
        let out = self.lent.is_some() && site(url) != self.lent;
        if out { self.lent = None; }
        out
    }
}

/// The site of an address: scheme, host and port. www. is the same site; any other name is not (mail.example is not docs.example).
pub fn site(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" { return None; }
    let host = rest.split(['/', '?', '#', '\\']).next()?.rsplit('@').next()?.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    if host.is_empty() { None } else { Some(format!("{scheme}://{host}")) }
}

/// What a tab may open at all: the web, and what a page makes itself. Never a file, a program or a page of the engine.
pub fn opens(url: &str) -> bool {
    let u = url.to_ascii_lowercase();
    ["https://", "http://", "about:blank", "about:srcdoc", "blob:", "data:"].iter().any(|s| u.starts_with(s))
}

/// Only the JARVIS page speaks over window.ipc: its address has to begin with the one this window was started with.
pub fn ours(from: &str, home: &str) -> bool { let home = home.trim_end_matches('/'); from == home || from.strip_prefix(home).is_some_and(|r| r.starts_with('/')) }

// The DevTools methods JARVIS's helper needs for reading and using one page. Everything that looks past that page is missing on purpose: other
// targets, cookies and storage of the whole profile, the browser itself, permissions, tracing, settings of the machine.
const METHODS: &[&str] = &[
    "Accessibility.disable", "Accessibility.enable", "Accessibility.getFullAXTree",
    "DOM.describeNode", "DOM.disable", "DOM.enable", "DOM.getBoxModel", "DOM.getContentQuads", "DOM.getFrameOwner", "DOM.resolveNode", "DOM.scrollIntoViewIfNeeded", "DOM.setFileInputFiles",
    "Input.dispatchDragEvent", "Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText", "Input.setInterceptDrags",
    "Log.disable", "Log.enable", "Network.disable", "Network.enable",
    "Overlay.disable", "Overlay.enable", "Overlay.hideHighlight", "Overlay.highlightQuad",
    "Page.addScriptToEvaluateOnNewDocument", "Page.captureScreenshot", "Page.createIsolatedWorld", "Page.disable", "Page.enable", "Page.getFrameTree", "Page.getLayoutMetrics",
    "Page.getNavigationHistory", "Page.handleJavaScriptDialog", "Page.navigate", "Page.navigateToHistoryEntry", "Page.reload", "Page.removeScriptToEvaluateOnNewDocument",
    "Page.setInterceptFileChooserDialog", "Page.setLifecycleEventsEnabled", "Page.stopLoading",
    "Runtime.addBinding", "Runtime.callFunctionOn", "Runtime.disable", "Runtime.enable", "Runtime.evaluate", "Runtime.getProperties", "Runtime.releaseObject", "Runtime.runIfWaitingForDebugger",
    "Target.detachFromTarget", "Target.getTargetInfo", "Target.setAutoAttach",
];

/// Whether the helper may send this to this tab. Err: what it is told.
pub fn may(whose: Option<&Whose>, method: &str, params: &Value) -> Result<(), &'static str> {
    if !whose.is_some_and(Whose::his) { return Err("this tab is not JARVIS's"); }
    if !METHODS.contains(&method) { return Err("the window does not allow this"); }
    if method == "Target.getTargetInfo" && params.as_object().is_some_and(|p| !p.is_empty()) { return Err("only the tab itself may be asked about"); }
    if method == "Page.navigate" && !params["url"].as_str().is_some_and(opens) { return Err("this address is not opened"); }
    Ok(())
}

// What is switched off in a tab when it is the person's again
pub const UNDO: &[(&str, &str)] = &[
    ("Page.setInterceptFileChooserDialog", r#"{"enabled":false}"#), ("Input.setInterceptDrags", r#"{"enabled":false}"#), ("Target.setAutoAttach", r#"{"autoAttach":false,"waitForDebuggerOnStart":false,"flatten":true}"#),
    ("Overlay.disable", "{}"), ("DOM.disable", "{}"), ("Network.disable", "{}"), ("Log.disable", "{}"), ("Runtime.disable", "{}"), ("Page.disable", "{}"),
];

// The events of a page the helper listens to
pub const EVENTS: &[&str] = &[
    "Fetch.requestPaused", "Input.dragIntercepted", "Inspector.targetCrashed", "Inspector.targetReloadedAfterCrash", "Log.entryAdded",
    "Network.loadingFailed", "Network.loadingFinished", "Network.requestServedFromCache", "Network.requestWillBeSent", "Network.requestWillBeSentExtraInfo", "Network.responseReceived", "Network.responseReceivedExtraInfo",
    "Page.fileChooserOpened", "Page.frameAttached", "Page.frameDetached", "Page.frameNavigated", "Page.frameRequestedNavigation", "Page.javascriptDialogClosed", "Page.javascriptDialogOpening", "Page.lifecycleEvent", "Page.navigatedWithinDocument", "Page.windowOpen",
    "Runtime.bindingCalled", "Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Runtime.executionContextCreated", "Runtime.executionContextDestroyed", "Runtime.executionContextsCleared",
    "Target.attachedToTarget", "Target.detachedFromTarget",
];

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc::Receiver, time::Instant};

    fn his() -> Whose { Whose { jarvis: true, ..Default::default() } }

    #[test]
    fn a_tab_of_the_person_is_never_touched() {
        let none = json!({});
        assert!(may(Some(&his()), "Runtime.evaluate", &none).is_ok());
        assert!(may(Some(&Whose::default()), "Runtime.evaluate", &none).is_err());
        assert!(may(None, "Page.enable", &none).is_err());
        let mut lent = Whose::default();
        assert!(lent.lend("https://docs.example/x"));
        assert!(may(Some(&lent), "Runtime.evaluate", &none).is_ok());
        lent.lent = None;
        assert!(may(Some(&lent), "Runtime.evaluate", &none).is_err());
    }

    #[test]
    fn nothing_that_looks_past_the_page_is_allowed() {
        for m in ["Target.getTargets", "Target.attachToTarget", "Target.createTarget", "Target.closeTarget", "Network.getAllCookies", "Network.getCookies", "Storage.getCookies", "Browser.grantPermissions", "Browser.close", "Fetch.enable", "Emulation.setDeviceMetricsOverride", "Emulation.setUserAgentOverride", "Emulation.setAutomationOverride", "Page.setDownloadBehavior", "IO.read", "Tracing.start", ""] {
            assert!(may(Some(&his()), m, &json!({})).is_err(), "{m}");
        }
        assert!(may(Some(&his()), "Target.getTargetInfo", &json!({ "targetId": "X" })).is_err());
        assert!(may(Some(&his()), "Page.navigate", &json!({ "url": "file:///c:/x" })).is_err());
        assert!(may(Some(&his()), "Page.navigate", &json!({ "url": "https://a.example" })).is_ok());
    }

    #[test]
    fn a_lent_tab_comes_back_when_it_leaves_its_site() {
        let mut w = Whose::default();
        assert!(w.lend("https://www.docs.example/a?b"));
        assert!(!w.goes("https://docs.example/other#x"));
        assert!(w.his());
        for to in ["https://mail.docs.example/", "http://docs.example/", "https://docs.example:8443/", "https://docs.example@evil.example/", "about:blank", "https://docs.example.evil.example/"] {
            let mut w = Whose { lent: Some("https://docs.example".into()), ..Default::default() };
            assert!(w.goes(to), "{to}");
            assert!(!w.his());
        }
        let mut h = Whose { home: true, ..Default::default() };
        assert!(!h.lend("http://192.168.1.1/"), "the person's own network is never lent");
        assert!(!Whose::default().lend("about:blank"));
        assert!(!Whose { jarvis: true, lent: None, home: true }.his());
    }

    #[test]
    fn only_the_jarvis_page_is_heard_and_only_the_web_is_opened() {
        let home = "http://127.0.0.1:7410/";
        assert!(ours("http://127.0.0.1:7410/index.html#x", home) && ours("http://127.0.0.1:7410", home));
        for x in ["http://127.0.0.1:74100/", "http://127.0.0.1:7410.evil.example/", "https://127.0.0.1:7410/", "about:blank", "http://evil.example/http://127.0.0.1:7410/", ""] { assert!(!ours(x, home), "{x}"); }
        for x in ["file:///c:/windows/win.ini", "edge://settings", "javascript:alert(1)", "ms-settings:", "view-source:https://a.example", "chrome-extension://x/"] { assert!(!opens(x), "{x}"); }
    }

    fn door(name: &str) -> (Value, Receiver<Said>) {
        let file = std::env::temp_dir().join(format!("jarvis-link-{}-{name}.json", std::process::id()));
        let (tx, rx) = channel();
        listen(&file, move |s| { let _ = tx.send(s); }).unwrap();
        let v = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let _ = fs::remove_file(&file);
        (v, rx)
    }
    fn knock(v: &Value, first: &str) -> TcpStream { let mut s = TcpStream::connect(("127.0.0.1", v["port"].as_u64().unwrap() as u16)).unwrap(); s.write_all(first.as_bytes()).unwrap(); s }

    #[test]
    fn without_the_secret_the_door_stays_shut() {
        let (v, rx) = door("shut");
        let key = v["secret"].as_str().unwrap();
        assert_eq!(key.len(), 64);
        for wrong in ["\n".to_string(), format!("{}\n", &key[1..]), format!("{key}0\n"), "POST / HTTP/1.1\r\nHost: x\r\n\r\n".into(), "a".repeat(100_000)] {
            let mut s = knock(&v, &wrong);
            let _ = s.set_read_timeout(Some(Duration::from_secs(4)));
            assert!(matches!(s.read(&mut [0u8; 8]), Ok(0) | Err(_)), "closed without a word");
        }
        let quiet = Instant::now();
        let mut s = knock(&v, "");
        let _ = s.read(&mut [0u8; 8]);
        assert!(quiet.elapsed() < Duration::from_secs(4), "who says nothing is not waited for");
        assert!(rx.try_recv().is_err(), "the window never heard of them");
    }

    #[test]
    fn a_second_window_sees_that_the_tabs_are_taken() {
        let file = std::env::temp_dir().join(format!("jarvis-link-{}-taken.json", std::process::id()));
        assert!(!taken(&file), "no window yet");
        listen(&file, |_| {}).unwrap();
        assert!(taken(&file));
        fs::write(&file, "{\"port\":1}").unwrap();
        assert!(!taken(&file), "left behind by a window that is gone");
        let _ = fs::remove_file(&file);
    }

    #[test]
    fn with_it_lines_go_both_ways() {
        let (v, rx) = door("open");
        let mut s = knock(&v, &format!("{}\n{{\"id\":1}}\n", v["secret"].as_str().unwrap()));
        let Said::Joined(_, tx) = rx.recv().unwrap() else { panic!() };
        let Said::Line(_, m) = rx.recv().unwrap() else { panic!() };
        assert_eq!(m["id"], 1);
        thread::sleep(Duration::from_millis(2500)); // quiet for longer than the time to say the secret in
        assert!(rx.try_recv().is_err(), "it is still there");
        tx.send("{\"ok\":true}".into()).unwrap();
        let mut b = [0u8; 12];
        s.read_exact(&mut b).unwrap();
        assert_eq!(&b, b"{\"ok\":true}\n");
        drop(s);
        assert!(matches!(rx.recv().unwrap(), Said::Left(_)));
    }
}
