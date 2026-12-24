// Trial, not part of the app: a real browser view (WebView2) inside a JARVIS-like window, next to the page, instead of a picture of a hidden Chrome.
// Visits a few sites without signing in or answering any banner, notes what each site shows, and checks that the same view can also be read,
// clicked and typed in from the program itself: through the view's own DevTools channel, with no debugging port that other programs could reach.
//   cargo run --example browser_trial -- <folder for results and its throw-away profile>
use std::{fs, path::PathBuf, sync::{Arc, Mutex}, thread, time::Duration};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::WindowBuilder,
};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows_core::HSTRING;
use wry::{NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const LOOK: &str = r#"(() => { const t = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim(); return { url: location.href, title: document.title, words: t.split(' ').length, links: document.links.length,
  frames: [...document.querySelectorAll('iframe')].map((f) => { try { return new URL(f.src).host } catch { return '' } }).filter(Boolean).slice(0, 6), webdriver: navigator.webdriver, agent: navigator.userAgent, text: t.slice(0, 160) } })()"#;
const SMOOTH: &str = "window.__n = 0; { const s = performance.now(); const f = (t) => { window.__n++; scrollTo(0, (t - s) / 2); if (t - s < 3000) requestAnimationFrame(f); else window.__rate = Math.round(window.__n / 3); }; requestAnimationFrame(f); }";

enum Do { Go(&'static str), Script(&'static str), Note(&'static str, &'static str), Cdp(&'static str, String), Shot(&'static str), End }

fn cdp(view: &WebView, method: &str, params: &str, done: impl FnOnce(String) + 'static) {
    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |code, json| { done(if code.is_ok() { json } else { format!("{{\"error\":\"{code:?}\"}}") }); Ok(()) }));
    unsafe { let _ = view.webview().CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler); }
}

fn script(send: &EventLoopProxy<Do>) {
    let go = |d: Do| { let _ = send.send_event(d); };
    let wait = |ms| thread::sleep(Duration::from_millis(ms));
    wait(1500);
    if std::env::args().nth(2).is_none() { // "hand" as a second argument: only the part where the program uses the tab
    for (name, url) in [("wikipedia", "https://en.wikipedia.org/wiki/Christmas"), ("reddit", "https://www.reddit.com/r/technology/"), ("elpais", "https://elpais.com/"), ("google-signin", "https://accounts.google.com/"), ("stackoverflow", "https://stackoverflow.com/questions"), ("amazon", "https://www.amazon.es/")] {
        go(Do::Go(url)); wait(9000); go(Do::Note(name, LOOK)); wait(400); go(Do::Shot(name)); wait(900);
    }
    }
    go(Do::Go("https://en.wikipedia.org/wiki/Christmas")); wait(5000);
    go(Do::Script(SMOOTH)); wait(3600); go(Do::Note("smooth: pictures a second while scrolling", "window.__rate ?? null"));
    // the program's own hand in the same tab: find the search field, click it, type, press Enter
    go(Do::Go("https://www.wikipedia.org/")); wait(4000);
    go(Do::Cdp("click", String::new())); wait(900);
    go(Do::Cdp("Input.insertText", r#"{"text":"Santa Claus"}"#.into())); wait(1200);
    for kind in ["rawKeyDown", "char", "keyUp"] { go(Do::Cdp("Input.dispatchKeyEvent", format!(r#"{{"type":"{kind}","key":"Enter","code":"Enter","windowsVirtualKeyCode":13,"text":"\r"}}"#))); wait(60); }
    wait(6000); go(Do::Note("after the program searched for Santa Claus", LOOK)); wait(600);
    // is a site any stricter once the program has used the tab?
    go(Do::Go("https://www.reddit.com/r/technology/")); wait(9000); go(Do::Note("reddit, after the program used the tab", LOOK)); wait(800);
    go(Do::End);
}

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).expect("folder"));
    let _ = fs::create_dir_all(&dir);
    let events = EventLoopBuilder::<Do>::with_user_event().build();
    let window = WindowBuilder::new().with_title("JARVIS browser trial").with_decorations(false).with_focused(false).with_inner_size(LogicalSize::new(1400.0, 860.0)).build(&events).unwrap();
    let mut own = WebContext::new(Some(dir.join("profile-page")));
    let _page = WebViewBuilder::new_with_web_context(&mut own).with_focused(false)
        .with_html("<body style='margin:0;background:#0A0E14;color:#A9B6C4;font:14px system-ui;padding:24px;width:320px'><h3 style='color:#fff'>JARVIS browser trial</h3>The page on the right is a real browser inside this window. It closes by itself after about two minutes.")
        .build_as_child(&window).unwrap();
    let mut web = WebContext::new(Some(dir.join("profile-web"))); // its own storage: sites never share anything with the JARVIS page
    let view = WebViewBuilder::new_with_web_context(&mut web).with_url("about:blank").with_focused(false)
        .with_additional_browser_args("--force_low_power_gpu")
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_download_started_handler(|_, _| false)
        .build_as_child(&window).unwrap();
    let place = |w: f64, h: f64| {
        let _ = _page.set_bounds(Rect { position: LogicalPosition::new(0.0, 0.0).into(), size: LogicalSize::new(368.0, h).into() });
        let _ = view.set_bounds(Rect { position: LogicalPosition::new(368.0, 40.0).into(), size: LogicalSize::new(w - 376.0, h - 48.0).into() });
    };
    place(1400.0, 860.0);
    let send = events.create_proxy();
    thread::spawn(move || script(&send));
    let notes = Arc::new(Mutex::new(Vec::<String>::new()));
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(Do::Go(url)) => { let _ = view.load_url(url); }
            Event::UserEvent(Do::Script(js)) => { let _ = view.evaluate_script(js); }
            Event::UserEvent(Do::Note(name, js)) => { let notes = notes.clone(); let _ = view.evaluate_script_with_callback(js, move |r| notes.lock().unwrap().push(format!("{{\"step\":\"{name}\",\"result\":{}}}", if r.is_empty() { "null" } else { &r }))); }
            Event::UserEvent(Do::Cdp("click", _)) => {
                let v = view.webview();
                cdp(&view, "Runtime.evaluate", r#"{"expression":"(()=>{const r=(document.querySelector('#searchInput')??document.querySelector('input[name=search]')).getBoundingClientRect();return (r.x+r.width/2)+','+(r.y+r.height/2)})()"}"#, move |json| {
                    let Some(at) = json.split("\"value\":\"").nth(1).and_then(|s| s.split('"').next()).and_then(|s| s.split_once(',')) else { return };
                    for kind in ["mousePressed", "mouseReleased"] {
                        let p = format!(r#"{{"type":"{kind}","x":{},"y":{},"button":"left","clickCount":1}}"#, at.0, at.1);
                        unsafe { let _ = v.CallDevToolsProtocolMethod(&HSTRING::from("Input.dispatchMouseEvent"), &HSTRING::from(p), &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())))); }
                    }
                });
            }
            Event::UserEvent(Do::Cdp(method, params)) => cdp(&view, method, &params, |_| {}),
            Event::UserEvent(Do::Shot(name)) => { let file = dir.join(format!("{name}.shot.json")); cdp(&view, "Page.captureScreenshot", r#"{"format":"jpeg","quality":70}"#, move |json| { let _ = fs::write(file, json); }); }
            Event::UserEvent(Do::End) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => { let _ = fs::write(dir.join("notes.json"), format!("[{}]", notes.lock().unwrap().join(",\n"))); *flow = ControlFlow::Exit; }
            _ => {}
        }
    });
}
