// The JARVIS NEXT window on Windows: the page the server serves, with no title bar of any kind. The page draws its own minimise, maximise and
// close buttons (src/core/window-controls.js) and says over `window.ipc` what they were asked to do. The tabs of the Browser panel are real
// browser views over that page (tabs.rs), and JARVIS's browser helper reaches those that are his through link.rs. scripts/launch-app.js starts it:
//   jarvis-next.exe <address> <folder for its profile>
// Next to that folder it keeps window-web and window-home (the storage of the web tabs) and, while it runs, window-link.json.
// Build: npm run window
#![windows_subsystem = "windows"]
mod link;
mod tabs;
use std::{fs, path::PathBuf, process::Command};
use tao::{
    dpi::{LogicalSize, PhysicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows},
    window::{Icon, ResizeDirection, WindowBuilder},
};
use webview2_com::FocusChangedEventHandler;
use windows::Win32::{Foundation::HWND, UI::{Input::KeyboardAndMouse::GetAsyncKeyState, WindowsAndMessaging::{SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOSIZE, SWP_SHOWWINDOW}}};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

pub enum Msg { Page(String), PageFocus, Link(link::Said), Tab(u32, tabs::Ev) }

// A web address goes to the default browser; anything else is dropped (never a file or a program).
fn open_outside(url: &str) {
    if url.starts_with("https://") || url.starts_with("http://") {
        let _ = Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", url]).spawn();
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(url), Some(dir)) = (args.next(), args.next().map(PathBuf::from)) else {
        // started by itself (pinned to the taskbar): go through the launcher, which starts the server when it is not running
        let _ = Command::new("wscript.exe").arg(concat!(env!("CARGO_MANIFEST_DIR"), "\\..\\scripts\\jarvis-next.vbs")).spawn();
        return;
    };
    let _ = fs::create_dir_all(&dir);
    // the size it had last time: "width height maximized"
    let place = dir.join("window.txt");
    let last: Vec<u32> = fs::read_to_string(&place).unwrap_or_default().split_whitespace().filter_map(|n| n.parse().ok()).collect();

    let events = EventLoopBuilder::<Msg>::with_user_event().build();
    let mut builder = WindowBuilder::new()
        .with_title("JARVIS NEXT")
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_background_color((10, 14, 20, 255))
        .with_min_inner_size(LogicalSize::new(640.0, 480.0))
        .with_inner_size(LogicalSize::new(1440.0, 900.0))
        .with_window_icon(Icon::from_resource(1, None).ok())
        .with_taskbar_icon(Icon::from_resource(1, Some(PhysicalSize::new(64, 64))).ok());
    if let [w, h, max] = last[..] {
        builder = builder.with_inner_size(PhysicalSize::new(w, h)).with_maximized(max == 1);
    }
    // for tests: "x y width height", opened behind everything and without taking the keyboard from anybody
    let test: Vec<i32> = std::env::var("JARVIS_WINDOW_TEST").unwrap_or_default().split_whitespace().filter_map(|n| n.parse().ok()).collect();
    if let [_, _, w, h] = test[..] { builder = builder.with_maximized(false).with_focused(false).with_visible(false).with_inner_size(PhysicalSize::new(w, h)); }
    let window = builder.build(&events).expect("window");
    if let [x, y, ..] = test[..] { unsafe { let _ = SetWindowPos(HWND(window.hwnd() as _), Some(HWND_BOTTOM), x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW); } }
    let mut normal = if let [w, h, _] = last[..] { PhysicalSize::new(w, h) } else { window.inner_size() };

    let home = format!("{}/", url.trim_end_matches('/'));
    let proxy = events.create_proxy();
    let data = dir.parent().map(PathBuf::from).unwrap_or_else(|| dir.clone());
    let mut context = WebContext::new(Some(dir));
    let door = data.join("window-link.json");
    let holds = !link::taken(&door); // the web tabs: one window has them
    let (from, focus, tell_link) = (home.clone(), events.create_proxy(), events.create_proxy());
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(&home)
        .with_focused(test.is_empty())
        .with_background_color((10, 14, 20, 255))
        // the integrated GPU draws the interface, so the big one stays free for the model (as in src-tauri/src/lib.rs)
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,Translate --autoplay-policy=no-user-gesture-required --force_low_power_gpu")
        .with_initialization_script_for_main_only(if holds { "window.jarvisTabs = 1;" } else { "" }, true) // the page knows by this that the Browser panel can hold real tabs
        .with_ipc_handler(move |m| { if link::ours(&m.uri().to_string(), &from) { let _ = proxy.send_event(Msg::Page(m.into_body())); } })
        .with_navigation_handler(move |to| {
            let ours = to.starts_with(&home) || to.starts_with("about:");
            if !ours { open_outside(&to); }
            ours
        })
        .with_new_window_req_handler(|to, _| { open_outside(&to); NewWindowResponse::Deny })
        .build(&window)
        .expect("page");

    let mut tabs = tabs::Tabs::new(tabs::Page(view.webview(), view.environment()), events.create_proxy(), data.clone());
    unsafe { let _ = view.controller().add_GotFocus(&FocusChangedEventHandler::create(Box::new(move |_, _| { let _ = focus.send_event(Msg::PageFocus); Ok(()) })), &mut 0); }
    if holds { let _ = fs::remove_dir_all(data.join("window-downloads")); let _ = link::listen(&door, move |s| { let _ = tell_link.send_event(Msg::Link(s)); }); } // (files of the last run that JARVIS did not keep)
    let mut was_web = false; // where the keys went when the window was left

    events.run(move |event, _, flow| {
        let tell = || { let _ = view.evaluate_script(&format!("window.dispatchEvent(new CustomEvent('jarvis:window', {{ detail: {{ maximized: {} }} }}))", window.is_maximized())); };
        let mut close = false;
        match event {
            Event::UserEvent(Msg::Link(link::Said::Joined(n, tx))) => tabs.joined(n, tx),
            Event::UserEvent(Msg::Link(link::Said::Line(n, v))) => tabs.line(&window, n, &v),
            Event::UserEvent(Msg::Link(link::Said::Left(n))) => tabs.left(n),
            Event::UserEvent(Msg::Tab(id, e)) => tabs.event(&window, id, e),
            Event::UserEvent(Msg::PageFocus) => tabs.web_focus = false,
            Event::UserEvent(Msg::Page(what)) if what.starts_with('{') => {
                if let Ok(m) = serde_json::from_str::<serde_json::Value>(&what) { tabs.person(&window, &m); if m["web"] == "focus" { if window.is_focused() { let _ = view.focus(); } else { was_web = false; } } }
            }
            Event::UserEvent(Msg::Page(what)) => match what.as_str() {
                "min" => window.set_minimized(true),
                "max" => window.set_maximized(!window.is_maximized()),
                "close" => close = true,
                "drag" => { let _ = window.drag_window(); }
                "state" => tell(),
                edge => {
                    let _ = window.drag_resize_window(match edge {
                        "n" => ResizeDirection::North,
                        "s" => ResizeDirection::South,
                        "e" => ResizeDirection::East,
                        "w" => ResizeDirection::West,
                        "ne" => ResizeDirection::NorthEast,
                        "nw" => ResizeDirection::NorthWest,
                        "se" => ResizeDirection::SouthEast,
                        "sw" => ResizeDirection::SouthWest,
                        _ => return,
                    });
                }
            },
            Event::WindowEvent { event: WindowEvent::Resized(size), .. } => {
                if !window.is_maximized() && !window.is_minimized() && size.width > 0 { normal = size; }
                tabs.minimize(window.is_minimized());
                tell();
            }
            Event::WindowEvent { event: WindowEvent::Moved(_), .. } => tabs.moved(),
            Event::WindowEvent { event: WindowEvent::Focused(false), .. } => was_web = tabs.web_focus,
            // back where the keys were; a press of the mouse that brought the window up decides for itself
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => if unsafe { GetAsyncKeyState(1) } >= 0 && !(was_web && tabs.focus()) { let _ = view.focus(); },
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => close = true,
            _ => {}
        }
        *flow = tabs.hands(&window).map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        if close {
            if holds { let _ = fs::remove_file(&door); }
            let _ = fs::write(&place, format!("{} {} {}", normal.width, normal.height, window.is_maximized() as u8));
            *flow = ControlFlow::Exit;
        }
    });
}
