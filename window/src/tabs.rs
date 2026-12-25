// The web tabs of the Browser panel: real browser views (WebView2) lying over the JARVIS page, where the page says the panel is. One strip for the
// person and for JARVIS. The person's tabs, JARVIS's own and addresses of the person's own network each keep their cookies and storage apart. Every
// connection goes through the pinned proxy of the browser helper (pin-proxy.js), loopback included; without the helper nothing opens. What JARVIS
// may do in which tab is decided in link.rs. Web tabs have no way to speak to this program.
use crate::link::{self, Whose};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    rc::Rc,
    result::Result,
    sync::mpsc::Sender,
    time::{Duration, Instant},
};
use tao::{dpi::{PhysicalPosition, PhysicalSize}, event_loop::EventLoopProxy, window::Window};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::{BitBlt, ClientToScreen, CombineRgn, CreateCompatibleDC, CreateDIBSection, CreateRectRgn, DeleteDC, DeleteObject, GetDC, MonitorFromPoint, ReleaseDC, SelectObject, SetWindowRgn, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HRGN, MONITOR_DEFAULTTONULL, RGN_DIFF, SRCCOPY},
    System::Com::IStream,
    UI::{Input::KeyboardAndMouse::GetAsyncKeyState, WindowsAndMessaging::{GetAncestor, GetCursorPos, GetForegroundWindow, GetWindowRect, WindowFromPoint, GA_ROOT}},
};
use windows_core::{Interface, BOOL, HSTRING, PWSTR};
use wry::{Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

use crate::Msg;

const FAR: i32 = -20_000; // where a view is that has to go on drawing while nobody sees it

pub enum Ev { Title(String), Went, Starts(String), Paints, Ended, Icon(String), Back, Elsewhere(String), Popup, Closed, Focus, Key(&'static str), Download { name: String, state: &'static str, file: Option<PathBuf>, from: String } }

type To = Rc<RefCell<Option<Sender<String>>>>;
struct Popup { opener: u32, url: String, args: ICoreWebView2NewWindowRequestedEventArgs, wait: ICoreWebView2Deferral }

struct Tab { id: u32, whose: Rc<RefCell<Whose>>, view: WebView, url: String, title: String, icon: String, loading: bool, fresh: bool, listens: bool, seen: Option<(i32, i32, u32, u32, bool)>, zoom: f64 }

enum Then { Nothing, Load(String), Answer(u64) }

#[derive(Clone, Copy, Default)]
struct Place { x: i32, y: i32, w: u32, h: u32, on: bool, zoom: f64, dpr: f64 }

/// The page of JARVIS itself, to tell it things
#[derive(Clone)]
pub struct Page(pub ICoreWebView2, pub ICoreWebView2Environment);
impl Page {
    /// Hands over pixels (RGBA) as they are, in memory both can read.
    fn show(&self, about: &Value, pixels: &[u8]) -> windows_core::Result<()> {
        unsafe {
            let b = self.1.cast::<ICoreWebView2Environment12>()?.CreateSharedBuffer(pixels.len() as u64)?;
            let mut to = std::ptr::null_mut();
            b.Buffer(&mut to)?;
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), to, pixels.len());
            self.0.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(&b, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, &HSTRING::from(about.to_string()))
        }
    }
    pub fn tell(&self, v: &Value) {
        let js = HSTRING::from(format!("window.dispatchEvent(new CustomEvent('jarvis:web', {{ detail: {v} }}))"));
        unsafe { let _ = self.0.ExecuteScript(&js, &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(())))); }
    }
}

pub struct Tabs {
    page: Page,
    send: EventLoopProxy<Msg>,
    data: PathBuf,
    list: Vec<Tab>,
    shown: Option<u32>,
    next: u32,
    place: Place,
    cover: Option<u64>, // a still picture is asked for, or stands in for the view
    covered: bool,
    popups: Rc<RefCell<Vec<Popup>>>,
    // the helper
    guest: u64,
    to: To,
    ports: Rc<RefCell<[Option<u16>; 2]>>, // of its two proxies: for the web, and for the person's own network
    login: String, // their password, made here so that it outlives a restart of the helper
    opening: HashMap<u32, (bool, Then)>, // tabs that sign in to the proxy first: whether that is done, and what comes after
    homes: Rc<RefCell<HashSet<String>>>, // sites of their own network the person typed
    envs: [Option<ICoreWebView2Environment>; 2],
    ctx: Vec<WebContext>,
    asked: HashMap<u64, (Option<u32>, String)>,
    ask: u64,
    working: bool,
    pub web_focus: bool,
    minimized: bool,
    pressed: bool,
}

fn text(get: impl FnOnce(*mut PWSTR) -> windows_core::Result<()>) -> String { let mut p = PWSTR::null(); if get(&mut p).is_ok() { take_pwstr(p) } else { String::new() } }
fn cdp(v: &ICoreWebView2, method: &str, params: &str, done: impl FnOnce(bool, String) + 'static) {
    let h = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |code, json| { done(code.is_ok(), json); Ok(()) }));
    unsafe { let _ = v.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &h); }
}
fn put(to: &To, line: String) { if let Some(t) = &*to.borrow() { let _ = t.send(line); } }

impl Tabs {
    pub fn new(page: Page, send: EventLoopProxy<Msg>, data: PathBuf) -> Self {
        Tabs { page, send, ctx: vec![WebContext::new(Some(data.join("window-web"))), WebContext::new(Some(data.join("window-home")))], data, list: vec![], shown: None, next: 1, place: Place { w: 1280, h: 800, zoom: 1.0, dpr: 1.0, ..Default::default() }, cover: None, covered: false, popups: Default::default(), guest: 0, to: Default::default(), ports: Default::default(), login: link::secret(), opening: HashMap::new(), homes: Default::default(), envs: [None, None], asked: HashMap::new(), ask: 0, working: false, web_focus: false, minimized: false, pressed: false }
    }
    fn at(&self, id: u32) -> Option<usize> { self.list.iter().position(|t| t.id == id) }
    fn tab(&mut self, id: u32) -> Option<&mut Tab> { self.list.iter_mut().find(|t| t.id == id) }
    fn helper(&self, v: Value) { put(&self.to, v.to_string()); }
    fn note(&self, text: &str) { self.page.tell(&json!({ "type": "note", "text": text })); }

    // ---- a view ----------------------------------------------------------------------------------------------------------------------------
    fn build(&mut self, window: &Window, id: u32, whose: &Rc<RefCell<Whose>>) -> Result<WebView, String> {
        let (home, jarvis) = { let w = whose.borrow(); (w.home as usize, w.jarvis) };
        let port = self.ports.borrow()[home].ok_or("The browser helper of JARVIS is not running yet. Try again in a moment.")?;
        let hold = self.data.join("window-downloads");
        let ev = { let send = self.send.clone(); move |e: Ev| { let _ = send.send_event(Msg::Tab(id, e)); } };
        let env = self.envs[home].clone();
        let mut b = match &env { Some(e) => WebViewBuilder::new().with_environment(e.clone()), None => WebViewBuilder::new_with_web_context(&mut self.ctx[home]) };
        let starts = { let (whose, homes, ev) = (whose.clone(), self.homes.clone(), ev.clone()); move |to: String| {
            if !link::opens(&to) { return false; }
            if whose.borrow_mut().goes(&to) { ev(Ev::Back); }
            // a page of the person's own network links to somewhere else: that opens as any site does, without this network
            if whose.borrow().home && !to.starts_with("about:") && !link::site(&to).is_some_and(|s| homes.borrow().contains(&s)) { ev(Ev::Elsewhere(to)); return false; }
            ev(Ev::Starts(to));
            true
        } };
        let names: Rc<RefCell<HashMap<String, String>>> = Default::default();
        let saves = { let (ev, names) = (ev.clone(), names.clone()); let mut n = 0; move |from: String, path: &mut PathBuf| {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "download".into());
            if jarvis { n += 1; let _ = fs::create_dir_all(&hold); *path = hold.join(format!("{id}-{n}-{name}")); } else if let Some(d) = std::env::var_os("JARVIS_WINDOW_DOWNLOADS") { *path = PathBuf::from(d).join(&name); }
            names.borrow_mut().insert(from.clone(), name.clone());
            ev(Ev::Download { name, state: "started", file: None, from });
            true
        } };
        let saved = { let ev = ev.clone(); move |from: String, file: Option<PathBuf>, ok: bool| { let name = names.borrow_mut().remove(&from).unwrap_or_default(); ev(Ev::Download { name, state: if ok { "done" } else { "failed" }, file, from }); } };
        let title = { let ev = ev.clone(); move |t| ev(Ev::Title(t)) };
        b = b
            .with_profile_name(if jarvis { "jarvis" } else { "you" })
            .with_visible(false).with_focused(false).with_hotkeys_zoom(true)
            .with_additional_browser_args(format!("--proxy-server=http://127.0.0.1:{port} --proxy-bypass-list=<-loopback> --disable-features=msWebOOUI,msPdfOOUI --force_low_power_gpu"))
            .with_bounds(Rect { position: PhysicalPosition::new(FAR, 0).into(), size: PhysicalSize::new(self.place.w, self.place.h).into() })
            .with_navigation_handler(starts).with_download_started_handler(saves).with_download_completed_handler(saved).with_document_title_changed_handler(title);
        let view = b.build_as_child(window).map_err(|e| format!("The page could not be made: {e}"))?;
        self.envs[home].get_or_insert_with(|| view.environment());
        self.listen(&view, id, whose, ev).map_err(|e| format!("This Windows needs a newer WebView2: {}", e.message()))?;
        Ok(view)
    }

    // What the engine says about a view, and what wry leaves out
    fn listen(&self, view: &WebView, id: u32, whose: &Rc<RefCell<Whose>>, ev: impl Fn(Ev) + Clone + 'static) -> windows_core::Result<()> {
        let (v, c, mut n) = (view.webview(), view.controller(), 0i64);
        unsafe {
            v.Settings()?.SetIsWebMessageEnabled(false)?;
            // the proxy's password; any other question for one is the person's, asked by the engine
            let (ports, login) = (self.ports.clone(), self.login.clone());
            v.cast::<ICoreWebView2_10>()?.add_BasicAuthenticationRequested(&BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, a| {
                let Some(a) = a else { return Ok(()) };
                let uri = text(|p| a.Uri(p));
                let port = uri.strip_prefix("http://127.0.0.1:").or_else(|| uri.strip_prefix("127.0.0.1:")).and_then(|r| r.trim_end_matches('/').parse::<u16>().ok());
                if port.is_some() && ports.borrow().contains(&port) { let r = a.Response()?; r.SetUserName(&HSTRING::from("jarvis"))?; r.SetPassword(&HSTRING::from(&login))?; }
                Ok(())
            })), &mut n)?;
            let e = ev.clone();
            v.add_SourceChanged(&SourceChangedEventHandler::create(Box::new(move |_, _| { e(Ev::Went); Ok(()) })), &mut n)?;
            let e = ev.clone();
            v.add_HistoryChanged(&HistoryChangedEventHandler::create(Box::new(move |_, _| { e(Ev::Went); Ok(()) })), &mut n)?;
            let e = ev.clone();
            v.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(move |_, a| {
                let Some(a) = a else { return Ok(()) };
                let mut why = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                a.WebErrorStatus(&mut why)?;
                if why != COREWEBVIEW2_WEB_ERROR_STATUS_VALID_PROXY_AUTHENTICATION_REQUIRED { e(Ev::Ended); } // that one goes on by itself, with the password
                Ok(())
            })), &mut n)?;
            // a new tab shows its first page once there is something of it: until then the panel says what is being opened
            let e = ev.clone();
            v.add_ContentLoading(&ContentLoadingEventHandler::create(Box::new(move |_, _| { e(Ev::Paints); Ok(()) })), &mut n)?;
            let e = ev.clone();
            v.add_WindowCloseRequested(&WindowCloseRequestedEventHandler::create(Box::new(move |_, _| { e(Ev::Closed); Ok(()) })), &mut n)?;
            // a window a page opens is a tab. One that nobody pressed for is not opened at all.
            let (e, popups) = (ev.clone(), self.popups.clone());
            v.add_NewWindowRequested(&NewWindowRequestedEventHandler::create(Box::new(move |_, a| {
                let Some(a) = a else { return Ok(()) };
                a.SetHandled(true)?;
                let mut pressed = BOOL(0);
                a.IsUserInitiated(&mut pressed)?;
                let url = text(|p| a.Uri(p));
                if pressed.as_bool() && link::opens(&url) { let wait = a.GetDeferral()?; popups.borrow_mut().push(Popup { opener: id, url, args: a, wait }); e(Ev::Popup); }
                Ok(())
            })), &mut n)?;
            // The engine asks the person itself, in the view. In a tab that is JARVIS's to use the answer is no: he cannot be asked, and never says yes.
            let w = whose.clone();
            v.add_PermissionRequested(&PermissionRequestedEventHandler::create(Box::new(move |_, a| { if let (Some(a), true) = (a, w.borrow().his()) { a.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?; } Ok(()) })), &mut n)?;
            // other programs (mail, a game shop): the engine asks the person; in JARVIS's tabs nothing starts
            let w = whose.clone();
            if let Ok(v18) = v.cast::<ICoreWebView2_18>() { v18.add_LaunchingExternalUriScheme(&LaunchingExternalUriSchemeEventHandler::create(Box::new(move |_, a| { if let (Some(a), true) = (a, w.borrow().his()) { a.SetCancel(true)?; } Ok(()) })), &mut n)?; }
            let e = ev.clone();
            if let Ok(v15) = v.cast::<ICoreWebView2_15>() { let same = v15.clone(); v15.add_FaviconChanged(&FaviconChangedEventHandler::create(Box::new(move |_, _| {
                let e = e.clone();
                same.GetFavicon(COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG, &GetFaviconCompletedHandler::create(Box::new(move |_, s| { e(Ev::Icon(s.map(picture).unwrap_or_default())); Ok(()) })))
            })), &mut n)?; }
            let e = ev.clone();
            c.add_GotFocus(&FocusChangedEventHandler::create(Box::new(move |_, _| { e(Ev::Focus); Ok(()) })), &mut n)?;
            // the keys of a browser that belong to the strip and the address bar, not to the page
            let e = ev.clone();
            c.add_AcceleratorKeyPressed(&AcceleratorKeyPressedEventHandler::create(Box::new(move |_, a| {
                let Some(a) = a else { return Ok(()) };
                let (mut kind, mut key) = (COREWEBVIEW2_KEY_EVENT_KIND::default(), 0u32);
                a.KeyEventKind(&mut kind)?; a.VirtualKey(&mut key)?;
                let down = |k: i32| GetAsyncKeyState(k) < 0;
                if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN || !down(0x11) || down(0x12) { return Ok(()); }
                let what = match (key, down(0x10)) { (0x4C, false) => "address", (0x54, false) => "new", (0x57, false) => "close", (0x48, false) => "history", (0x1B, true) => "leave", _ => return Ok(()) };
                a.SetHandled(true)?;
                e(Ev::Key(what));
                Ok(())
            })), &mut n)?;
        }
        Ok(())
    }

    fn add(&mut self, window: &Window, whose: Whose, front: bool, popup: bool) -> Result<u32, String> {
        let id = self.next;
        let alike = |t: &Tab| { let w = t.whose.borrow(); (w.jarvis, w.home) == (whose.jarvis, whose.home) };
        let known = self.list.iter().any(alike);
        let whose = Rc::new(RefCell::new(whose));
        let view = self.build(window, id, &whose)?;
        self.next += 1;
        let after = self.shown.and_then(|s| self.at(s)).map_or(self.list.len(), |i| i + 1);
        self.list.insert(after, Tab { id, whose, view, url: "about:blank".into(), title: String::new(), icon: String::new(), loading: false, fresh: false, listens: false, seen: None, zoom: 0.0 });
        if front || self.shown.is_none() { self.shown = Some(id); }
        if !known && !popup { self.sign_in(id); }
        Ok(id)
    }
    // The first tab of a profile goes to an address the proxy always refuses, and is empty again after it: the engine then knows the proxy's
    // password for as long as the profile has a tab. Otherwise the first page would show an error for a moment, and the helper could open none at
    // all, because the engine only asks for a password when this program opens an address.
    fn sign_in(&mut self, id: u32) { self.opening.insert(id, (false, Then::Nothing)); if let Some(t) = self.tab(id) { let _ = t.view.load_url("http://10.0.0.0/"); } }
    fn load(&mut self, id: u32, url: String) {
        if let Some(o) = self.opening.get_mut(&id) { o.1 = Then::Load(url); return; }
        if let Some(t) = self.tab(id) { t.fresh |= t.url == "about:blank"; t.url = url.clone(); t.loading = true; let _ = t.view.load_url(&url); }
    }
    fn drop_tab(&mut self, id: u32) {
        let Some(i) = self.at(id) else { return };
        let t = self.list.remove(i);
        if let Some((_, Then::Answer(n))) = self.opening.remove(&id) { self.helper(json!({ "id": n, "error": "the tab was closed" })); }
        if t.whose.borrow().his() { self.helper(json!({ "gone": { "tab": id, "why": "closed" } })); }
        if self.shown == Some(id) { self.shown = self.list.get(i).or_else(|| self.list.get(i.wrapping_sub(1))).map(|t| t.id); if self.web_focus { self.web_focus = false; self.page.tell(&json!({ "type": "key", "key": "leave" })); } }
        drop(t);
        self.paint();
    }

    // ---- where things are, and what the page is told ------------------------------------------------------------------------------------------
    fn arrange(&mut self) {
        let (p, shown, open) = (self.place, self.shown, self.place.on && !self.covered && !self.minimized);
        for t in &mut self.list {
            let (front, his) = (shown == Some(t.id) && t.url != "about:blank" && !t.fresh, t.whose.borrow().his());
            // JARVIS goes on working in a tab that nobody looks at, and a picture that stands in for a view is short: both go on drawing, out of sight
            let alive = (his && self.working) || (front && p.on && self.covered);
            let want = if front && open { (p.x, p.y, p.w, p.h, true) } else { (FAR, 0, p.w, p.h, alive) };
            // sites give a narrow window their phone page: JARVIS's own tabs keep the width of a small desktop, drawn smaller
            let zoom = if t.whose.borrow().jarvis { p.zoom.min(p.w as f64 / p.dpr / 720.0).max(0.25) } else { p.zoom };
            if t.zoom != zoom { t.zoom = zoom; let _ = t.view.zoom(zoom); }
            if t.seen == Some(want) { continue; }
            let was = t.seen.is_some_and(|s| s.4);
            if !want.4 && was { let _ = t.view.set_visible(false); }
            let _ = t.view.set_bounds(Rect { position: PhysicalPosition::new(want.0, want.1).into(), size: PhysicalSize::new(want.2, want.3).into() });
            if want.4 && !was { let _ = t.view.set_visible(true); }
            unsafe { let _ = t.view.controller().NotifyParentWindowPositionChanged(); }
            t.seen = Some(want);
        }
    }
    fn paint(&mut self) {
        self.arrange();
        let (mut back, mut forward) = (false, false);
        let tabs: Vec<Value> = self.list.iter().map(|t| {
            let w = t.whose.borrow();
            if self.shown == Some(t.id) { back = t.view.can_go_back().unwrap_or(false); forward = t.view.can_go_forward().unwrap_or(false); }
            json!({ "id": t.id, "side": if w.jarvis { "jarvis" } else { "you" }, "lent": w.lent.is_some(), "home": w.home, "title": t.title, "url": t.url, "icon": t.icon, "loading": t.loading, "fresh": t.fresh })
        }).collect();
        self.page.tell(&json!({ "type": "state", "tabs": tabs, "shown": self.shown, "back": back, "forward": forward, "ready": self.ports.borrow()[0].is_some() }));
    }
    pub fn moved(&self) { for t in &self.list { unsafe { let _ = t.view.controller().NotifyParentWindowPositionChanged(); } } }
    pub fn minimize(&mut self, on: bool) { if self.minimized != on { self.minimized = on; self.arrange(); } }
    pub fn focus(&self) -> bool { self.shown.and_then(|s| self.at(s)).is_some_and(|i| self.list[i].seen.is_some_and(|s| s.4 && s.0 != FAR) && self.list[i].view.focus().is_ok()) }

    // What the screen shows where the view is, when all of it is there to be seen: exact, and in milliseconds
    fn pixels(&self, window: &Window) -> Option<Vec<u8>> {
        use tao::platform::windows::WindowExtWindows;
        let (w, h) = (self.place.w as i32, self.place.h as i32);
        let i = self.shown.and_then(|s| self.at(s))?;
        self.list[i].seen.filter(|s| s.4 && s.0 != FAR)?;
        let main = HWND(window.hwnd() as _);
        unsafe {
            let mut p = POINT { x: self.place.x, y: self.place.y };
            let _ = ClientToScreen(main, &mut p);
            let free = [(1, 1), (w - 2, 1), (1, h - 2), (w - 2, h - 2), (w / 2, h / 2)].into_iter().map(|(x, y)| POINT { x: p.x + x, y: p.y + y }).all(|p| !MonitorFromPoint(p, MONITOR_DEFAULTTONULL).is_invalid() && GetAncestor(WindowFromPoint(p), GA_ROOT) == main);
            if !free { return None; }
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let head = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let mut bits = std::ptr::null_mut();
            let made = CreateDIBSection(Some(mem), &head, DIB_RGB_COLORS, &mut bits, None, 0);
            let px = made.ok().and_then(|b| {
                let was = SelectObject(mem, b.into());
                let ok = BitBlt(mem, 0, 0, w, h, Some(screen), p.x, p.y, SRCCOPY).is_ok();
                let mut px = if ok { std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize).to_vec() } else { vec![] };
                for c in px.chunks_exact_mut(4) { c.swap(0, 2); c[3] = 255; }
                SelectObject(mem, was);
                let _ = DeleteObject(b.into());
                ok.then_some(px)
            });
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            px
        }
    }

    // Parts of the view cut away, so that what lies under them in the JARVIS page is seen and can be pressed at once
    fn cut(&self, holes: &[RECT]) {
        let Some(i) = self.shown.and_then(|s| self.at(s)) else { return };
        let mut hwnd = HWND::default();
        unsafe {
            if self.list[i].view.controller().ParentWindow(&mut hwnd).is_err() { return; }
            if holes.is_empty() { SetWindowRgn(hwnd, None, true); return; }
            let all: HRGN = CreateRectRgn(0, 0, self.place.w as i32, self.place.h as i32);
            for h in holes { let r = CreateRectRgn(h.left, h.top, h.right, h.bottom); CombineRgn(Some(all), Some(all), Some(r), RGN_DIFF); let _ = DeleteObject(r.into()); }
            SetWindowRgn(hwnd, Some(all), true); // the window owns the region now
        }
    }

    // ---- the person: what the JARVIS page passes on ------------------------------------------------------------------------------------------
    pub fn person(&mut self, window: &Window, m: &Value) {
        let id = m["tab"].as_u64().map(|n| n as u32).or(self.shown);
        let num = |k: &str| m[k].as_f64().filter(|n| n.is_finite()).unwrap_or(0.0);
        let what = m["web"].as_str().unwrap_or_default();
        // the bar used in a tab he is at work in: the person has it in hand
        if self.working && matches!(what, "go" | "back" | "forward" | "reload" | "stop") && id.and_then(|id| self.at(id)).is_some_and(|i| self.list[i].whose.borrow().his()) { self.helper(json!({ "person": { "tab": id } })); }
        match what {
            "hello" => self.paint(),
            "place" => {
                let was = self.place;
                self.place = Place { x: num("x") as i32, y: num("y") as i32, w: num("w").clamp(80.0, 16_000.0) as u32, h: num("h").clamp(80.0, 16_000.0) as u32, on: m["on"] == true, zoom: num("zoom").clamp(0.25, 5.0), dpr: num("dpr").clamp(0.25, 8.0) };
                if !self.place.on { self.place.w = was.w; self.place.h = was.h; self.place.zoom = was.zoom; self.place.dpr = was.dpr; }
                self.arrange();
            }
            "new" => { match self.add(window, Whose::default(), true, false) { Ok(_) => self.paint(), Err(e) => self.note(&e) } }
            "show" => if let Some(id) = id { if self.at(id).is_some() { self.shown = Some(id); self.covered = false; self.cover = None; self.cut(&[]); self.paint(); } },
            "close" => if let Some(id) = id { self.drop_tab(id); },
            "go" => {
                let url = m["url"].as_str().unwrap_or_default().to_string();
                if self.to.borrow().is_none() { self.page.tell(&json!({ "type": "refused", "url": url, "reason": "The browser helper of JARVIS is not running yet. Try again in a moment." })); return; }
                self.ask += 1;
                self.helper(json!({ "typed": { "n": self.ask, "url": url, "tab": id } }));
                self.asked.insert(self.ask, (id, url));
            }
            "back" => self.each(id, |t| { let _ = t.view.go_back(); }),
            "forward" => self.each(id, |t| { let _ = t.view.go_forward(); }),
            "reload" => self.each(id, |t| { let _ = t.view.reload(); }),
            "stop" => self.each(id, |t| { unsafe { let _ = t.view.webview().Stop(); } t.loading = false; }),
            "lend" => if let Some(i) = id.and_then(|id| self.at(id)) {
                let url = self.list[i].url.clone();
                if self.list[i].whose.borrow_mut().lend(&url) { self.offer(self.list[i].id); self.paint(); } else { self.note("Only a page of a website can be lent to JARVIS."); }
            },
            "take" => if let Some(id) = id { self.take_back(id, "taken"); },
            "focus" => { self.web_focus = false; }
            "in" => { self.focus(); }
            "cover" => {
                let n = m["n"].as_u64().unwrap_or(0);
                let holes: Vec<RECT> = m["holes"].as_array().into_iter().flatten().take(20).filter_map(|h| { let g = |i: usize| h[i].as_f64().map(|v| v as i32); Some(RECT { left: g(0)? - self.place.x, top: g(1)? - self.place.y, right: g(0)? + g(2)? - self.place.x, bottom: g(1)? + g(3)? - self.place.y }) }).collect();
                if self.covered { return; }
                // the pixels first, while nothing is cut away yet
                let seen = if self.cover.is_none() { self.pixels(window) } else { None };
                self.cut(&holes);
                if self.cover.replace(n).is_some() { return; } // the picture is on its way
                let page = self.page.clone();
                if seen.is_some_and(|px| page.show(&json!({ "type": "still", "n": n, "w": self.place.w, "h": self.place.h }), &px).is_ok()) { return; }
                // not all of it is on the screen: from the engine, which for a page at rest takes 1.5 s
                if let Some(i) = self.shown.and_then(|s| self.at(s)) { cdp(&self.list[i].view.webview(), "Page.captureScreenshot", r#"{"format":"jpeg","quality":92}"#, move |_, r| {
                    let data = serde_json::from_str::<Value>(&r).ok().and_then(|v| v["data"].as_str().map(|d| format!("data:image/jpeg;base64,{d}")));
                    page.tell(&json!({ "type": "still", "n": n, "src": data }));
                }); }
            }
            "covered" => if self.cover == m["n"].as_u64() { self.covered = true; self.arrange(); self.cut(&[]); },
            "uncover" => { self.cover = None; self.covered = false; self.cut(&[]); self.arrange(); }
            _ => {}
        }
    }
    fn each(&mut self, id: Option<u32>, f: impl FnOnce(&mut Tab)) { if let Some(t) = id.and_then(|id| self.tab(id)) { f(t); } self.paint(); }

    /// The helper said what kind of address was typed: web, home (the person's own network) or no.
    fn placed(&mut self, window: &Window, m: &Value) {
        let Some((tab, url)) = m["n"].as_u64().and_then(|n| self.asked.remove(&n)) else { return };
        let home = match m["as"].as_str() { Some("web") => false, Some("home") => true, _ => { self.page.tell(&json!({ "type": "refused", "url": url, "reason": m["reason"] })); return; } };
        let made = (|| -> Result<u32, String> {
            if home { if let Some(s) = link::site(&url) { self.homes.borrow_mut().insert(s); } }
            let Some(i) = tab.and_then(|id| self.at(id)) else { return self.add(window, Whose { home, ..Default::default() }, true, false) };
            let was = self.list[i].whose.borrow().clone();
            if home && was.his() { return Err("JARVIS's tabs open no address of your own network. Use a tab of yours.".into()); }
            if was.home != home { // the other kind of page needs another view, with the other proxy: the tab stays where it is
                let id = self.list[i].id;
                let whose = Rc::new(RefCell::new(Whose { home, ..Default::default() }));
                let view = self.build(window, id, &whose)?;
                let t = &mut self.list[i];
                (t.view, t.whose, t.seen, t.zoom, t.listens) = (view, whose, None, 0.0, false);
                (t.title, t.icon) = Default::default();
                self.sign_in(id);
            }
            Ok(self.list[i].id)
        })();
        match made {
            Ok(id) => self.load(id, url),
            Err(e) => self.page.tell(&json!({ "type": "refused", "url": url, "reason": e })),
        }
        self.paint();
    }

    // ---- JARVIS --------------------------------------------------------------------------------------------------------------------------------
    /// Tells the helper about a tab JARVIS may use, and passes on what happens in it for as long as he may.
    fn offer(&mut self, id: u32) {
        let (to, Some(t)) = (self.to.clone(), self.tab(id)) else { return };
        if !t.listens {
            t.listens = true;
            let v = t.view.webview();
            for name in link::EVENTS {
                let (to, whose) = (to.clone(), t.whose.clone());
                unsafe {
                    let Ok(r) = v.GetDevToolsProtocolEventReceiver(&HSTRING::from(*name)) else { continue };
                    let _ = r.add_DevToolsProtocolEventReceived(&DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, a| {
                        let Some(a) = a else { return Ok(()) };
                        if !whose.borrow().his() { return Ok(()); }
                        let session = a.cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>().map(|a| text(|p| a.SessionId(p))).unwrap_or_default();
                        put(&to, format!("{{\"tab\":{id},\"session\":{},\"event\":\"{name}\",\"params\":{}}}", Value::from(session), text(|p| a.ParameterObjectAsJson(p))));
                        Ok(())
                    })), &mut 0);
                }
            }
        }
        let lent = t.whose.borrow().lent.is_some();
        self.helper(json!({ "held": { "tab": id, "lent": lent } }));
    }
    fn take_back(&mut self, id: u32, why: &str) {
        let Some(t) = self.tab(id) else { return };
        t.whose.borrow_mut().lent = None;
        if t.whose.borrow().jarvis { return; }
        let v = t.view.webview();
        for (m, p) in link::UNDO { cdp(&v, m, p, |_, _| {}); }
        self.helper(json!({ "gone": { "tab": id, "why": why } }));
        if why == "left" { self.note("This tab went to another site, so it is yours alone again."); }
        self.paint();
    }
    pub fn joined(&mut self, n: u64, tx: Sender<String>) {
        self.guest = n;
        *self.to.borrow_mut() = Some(tx);
        self.helper(json!({ "hello": { "ports": *self.ports.borrow(), "login": self.login, "version": wry::webview_version().unwrap_or_default() } })); // the same ports again, or the views would have to be made anew
    }
    /// The helper is gone: what it was lent is the person's again; JARVIS's own tabs wait for it to come back.
    pub fn left(&mut self, n: u64) {
        if n != self.guest { return; }
        *self.to.borrow_mut() = None;
        self.working = false;
        for (_, (_, url)) in self.asked.drain() { self.page.tell(&json!({ "type": "refused", "url": url, "reason": "The browser helper of JARVIS stopped. Try again in a moment" })); }
        for id in self.list.iter().filter(|t| t.whose.borrow().lent.is_some()).map(|t| t.id).collect::<Vec<_>>() { self.take_back(id, "gone"); }
        self.page.tell(&json!({ "type": "say", "working": false, "paused": null, "helper": false }));
        self.arrange();
    }
    pub fn line(&mut self, window: &Window, n: u64, m: &Value) {
        if n != self.guest { return; }
        let id = m["id"].as_u64();
        let tab = m["tab"].as_u64().map(|t| t as u32);
        if let Some(p) = m["proxy"].as_object() {
            for (i, k) in ["web", "home"].iter().enumerate() {
                let Some(port) = p[*k].as_u64().map(|p| p as u16) else { continue };
                let had = self.ports.borrow_mut()[i].replace(port);
                if had.is_some_and(|had| had != port) { self.note("The browser needs a fresh start: close JARVIS and open it again."); } // somebody took its port meanwhile
            }
            for id in self.list.iter().filter(|t| t.whose.borrow().his()).map(|t| t.id).collect::<Vec<_>>() { self.offer(id); }
            self.helper(json!({ "id": id, "result": {} }));
            self.paint();
        } else if m["placed"].is_object() { self.placed(window, &m["placed"]); }
        else if m["say"].is_object() {
            self.working = m["say"]["working"] == true;
            self.arrange();
            let mut s = m["say"].clone();
            s["type"] = "say".into();
            self.page.tell(&s);
        } else if m["open"] == true {
            match self.add(window, Whose { jarvis: true, ..Default::default() }, false, false) {
                Ok(t) => { match self.opening.get_mut(&t) { Some(o) => o.1 = Then::Answer(id.unwrap_or(0)), None => { self.offer(t); self.helper(json!({ "id": id, "result": { "tab": t } })); } } self.paint(); }
                Err(e) => self.helper(json!({ "id": id, "error": e })),
            }
        } else if let Some(t) = m["close"].as_u64() {
            // his own tab is closed; one he was lent goes back, open as it is
            let (t, whose) = (t as u32, self.at(t as u32).map(|i| self.list[i].whose.borrow().clone()));
            match whose { Some(w) if w.jarvis => self.drop_tab(t), Some(w) if w.his() => self.take_back(t, "back"), _ => {} }
            self.helper(json!({ "id": id, "result": {} }));
        } else if let Some(method) = m["method"].as_str() {
            let i = tab.and_then(|t| self.at(t));
            if let Err(why) = link::may(i.map(|i| self.list[i].whose.borrow().clone()).as_ref(), method, &m["params"]) { self.helper(json!({ "id": id, "error": why, "method": method })); return; }
            let (v, to, n) = (self.list[i.unwrap()].view.webview(), self.to.clone(), id.unwrap_or(0));
            let params = if m["params"].is_object() { m["params"].to_string() } else { "{}".into() };
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |code, r| {
                let r = if r.is_empty() { "null" } else { &r };
                put(&to, if code.is_ok() { format!("{{\"id\":{n},\"result\":{r}}}") } else { format!("{{\"id\":{n},\"error\":{r}}}") });
                Ok(())
            }));
            unsafe {
                let sent = match m["session"].as_str().filter(|s| !s.is_empty()) {
                    Some(s) => v.cast::<ICoreWebView2_11>().and_then(|v| v.CallDevToolsProtocolMethodForSession(&HSTRING::from(s), &HSTRING::from(method), &HSTRING::from(params), &done)),
                    None => v.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &done),
                };
                if let Err(e) = sent { self.helper(json!({ "id": id, "error": e.message() })); }
            }
        }
    }

    /// While JARVIS works in the tab on screen: did the person press the mouse or a key in it? Then it is theirs, and the helper stops him.
    /// Asked of Windows, not of the page: what JARVIS does never moves the real mouse or the real keys.
    pub fn hands(&mut self, window: &Window) -> Option<Instant> {
        let i = self.shown.and_then(|s| self.at(s))?;
        if !self.working || !self.list[i].whose.borrow().his() || self.list[i].seen.is_none_or(|s| !s.4 || s.0 == FAR) { return None; }
        use tao::platform::windows::WindowExtWindows;
        let mut hwnd = HWND::default();
        let (mut p, mut r) = (POINT::default(), RECT::default());
        let front = unsafe { let _ = self.list[i].view.controller().ParentWindow(&mut hwnd); let _ = GetCursorPos(&mut p); let _ = GetWindowRect(hwnd, &mut r); GetForegroundWindow().0 as isize == window.hwnd() as isize };
        let down = |k: i32| unsafe { GetAsyncKeyState(k) < 0 };
        let over = p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom;
        let now = front && ((over && [1, 2, 4].into_iter().any(down)) || (self.web_focus && (8..=0xFE).any(down)));
        if now && !self.pressed { self.helper(json!({ "person": { "tab": self.list[i].id } })); }
        self.pressed = now;
        Some(Instant::now() + Duration::from_millis(40))
    }

    // ---- what happens in the views -----------------------------------------------------------------------------------------------------------
    pub fn event(&mut self, window: &Window, id: u32, e: Ev) {
        if let (Some((blank, _)), false) = (self.opening.get(&id), matches!(e, Ev::Closed | Ev::Focus | Ev::Key(_))) {
            if !matches!(e, Ev::Ended) { return; }
            if !blank { if let Some(o) = self.opening.get_mut(&id) { o.0 = true; } if let Some(t) = self.tab(id) { let _ = t.view.load_url("about:blank"); } return; }
            let then = self.opening.remove(&id).map(|o| o.1);
            if let Some(t) = self.tab(id) { cdp(&t.view.webview(), "Page.resetNavigationHistory", "{}", |_, _| {}); }
            match then { Some(Then::Load(url)) => self.load(id, url), Some(Then::Answer(n)) => { self.offer(id); self.helper(json!({ "id": n, "result": { "tab": id } })); } _ => {} }
            self.paint();
            return;
        }
        match e {
            Ev::Popup => { self.popup(window); return; }
            Ev::Closed => { self.drop_tab(id); return; }
            Ev::Back => { self.take_back(id, "left"); return; }
            Ev::Elsewhere(url) => { if let Ok(t) = self.add(window, Whose::default(), true, false) { self.load(t, url); } }
            Ev::Focus => { self.web_focus = true; self.page.tell(&json!({ "type": "focus" })); return; }
            Ev::Key(k) => { self.page.tell(&json!({ "type": "key", "key": k })); return; }
            Ev::Download { name, state, file, from } => {
                let his = self.at(id).is_some_and(|i| self.list[i].whose.borrow().jarvis);
                if his { if let Some(f) = file { self.helper(json!({ "download": { "tab": id, "name": name, "from": from, "file": f } })); } } else { self.page.tell(&json!({ "type": "note", "download": name, "state": state })); }
                return;
            }
            Ev::Title(s) => { if let Some(t) = self.tab(id) { t.title = s; } }
            Ev::Icon(s) => { if let Some(t) = self.tab(id) { t.icon = s; } }
            Ev::Starts(url) => { if let Some(t) = self.tab(id) { t.loading = true; if t.url == "about:blank" && url != "about:blank" { t.url = url; t.fresh = true; } } }
            Ev::Paints => { if let Some(t) = self.tab(id) { t.fresh = false; } }
            Ev::Ended => { if let Some(t) = self.tab(id) { t.loading = false; t.fresh = false; } }
            Ev::Went => { let Some(t) = self.tab(id) else { return }; let u = t.view.url().unwrap_or_default(); if u != "about:blank" || !t.loading { t.url = u.clone(); } if t.whose.borrow_mut().goes(&u) { self.take_back(id, "left"); } }
        }
        self.paint();
    }
    fn popup(&mut self, window: &Window) {
        let waiting: Vec<Popup> = self.popups.borrow_mut().drain(..).collect();
        for p in waiting {
            let whose = self.at(p.opener).map(|i| self.list[i].whose.borrow().clone());
            if let Some(w) = whose {
                // a lent page's new window is lent too when it is of the same site; anywhere else it is the person's alone
                let lent = w.lent.clone().filter(|s| link::site(&p.url).as_ref() == Some(s));
                if let Ok(id) = self.add(window, Whose { lent, ..w }, self.shown == Some(p.opener), true) {
                    if let Some(t) = self.tab(id) { t.url = p.url.clone(); t.loading = true; t.fresh = true; unsafe { let _ = p.args.SetNewWindow(&t.view.webview()); } }
                    if self.at(id).is_some_and(|i| self.list[i].whose.borrow().his()) { self.offer(id); }
                }
            }
            unsafe { let _ = p.wait.Complete(); }
        }
        self.paint();
    }
}

// A site's icon, or nothing when it is unreasonably large
fn picture(s: IStream) -> String {
    let (mut all, mut buf) = (Vec::new(), [0u8; 8192]);
    loop {
        let mut n = 0u32;
        if unsafe { s.Read(buf.as_mut_ptr() as _, buf.len() as u32, Some(&mut n)) }.is_err() || n == 0 { break; }
        all.extend_from_slice(&buf[..n as usize]);
        if all.len() > 64 << 10 { return String::new(); }
    }
    if all.is_empty() { String::new() } else { format!("data:image/png;base64,{}", STANDARD.encode(all)) }
}
