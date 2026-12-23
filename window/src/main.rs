// The JARVIS NEXT window on Windows: the page the server serves, with no title bar of any kind. The page draws its own minimise, maximise and
// close buttons (src/core/window-controls.js) and says over `window.ipc` what they were asked to do. scripts/launch-app.js starts it:
//   jarvis-next.exe <address> <folder for its profile>
// Build: npm run window
#![windows_subsystem = "windows"]
use std::{fs, path::PathBuf, process::Command};
use tao::{
    dpi::{LogicalSize, PhysicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::{IconExtWindows, WindowBuilderExtWindows},
    window::{Icon, ResizeDirection, WindowBuilder},
};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows};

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

    let events = EventLoopBuilder::<String>::with_user_event().build();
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
    let window = builder.build(&events).expect("window");
    let mut normal = if let [w, h, _] = last[..] { PhysicalSize::new(w, h) } else { window.inner_size() };

    let home = format!("{}/", url.trim_end_matches('/'));
    let proxy = events.create_proxy();
    let mut context = WebContext::new(Some(dir));
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(&home)
        .with_background_color((10, 14, 20, 255))
        // the integrated GPU draws the interface, so the big one stays free for the model (as in src-tauri/src/lib.rs)
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,Translate --autoplay-policy=no-user-gesture-required --force_low_power_gpu")
        .with_ipc_handler(move |m| { let _ = proxy.send_event(m.into_body()); })
        .with_navigation_handler(move |to| {
            let ours = to.starts_with(&home) || to.starts_with("about:");
            if !ours { open_outside(&to); }
            ours
        })
        .with_new_window_req_handler(|to, _| { open_outside(&to); NewWindowResponse::Deny })
        .build(&window)
        .expect("page");

    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let tell = || { let _ = view.evaluate_script(&format!("window.dispatchEvent(new CustomEvent('jarvis:window', {{ detail: {{ maximized: {} }} }}))", window.is_maximized())); };
        let mut close = false;
        match event {
            Event::UserEvent(what) => match what.as_str() {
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
                tell();
            }
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => { let _ = view.focus(); }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => close = true,
            _ => {}
        }
        if close {
            let _ = fs::write(&place, format!("{} {} {}", normal.width, normal.height, window.is_maximized() as u8));
            *flow = ControlFlow::Exit;
        }
    });
}
