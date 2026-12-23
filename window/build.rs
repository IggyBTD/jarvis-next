fn main() {
    println!("cargo:rerun-if-changed=../src-tauri/icons/icon.ico");
    tauri_winres::WindowsResource::new().set_icon_with_id("../src-tauri/icons/icon.ico", "1").compile().unwrap();
}
