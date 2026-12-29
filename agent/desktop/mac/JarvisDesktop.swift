// JARVIS's eyes and hands in Mac programs: the counterpart of ../JarvisDesktop.cs, spoken to in the same lines of JSON by
// agent/sidecars/desktop-helper.js, which builds it on this Mac with swiftc. Switched off unless config/server/policy.json says computerUse.mac.
//   - It reads a window through the Accessibility API (AXUIElement) and answers with the role names Windows uses, so manager.js and rules.js are shared.
//   - It acts through AXPress and AXValue, and with posted mouse and keyboard events only where a program offers neither.
//   - Everything it does is drawn first: a line around the window, a pointer of its own, a notch under the menu bar. Esc stops it.
//   - Before each real key or click the right program must be in front. Password fields are never read or written.
// It never asks macOS for a permission itself: without Accessibility and Screen Recording every command says where to allow them.
// One file, system frameworks only. Coordinates are those of Accessibility and events (top left of the main screen) until a panel is placed.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

struct Refused: Error { let why: String; init(_ w: String) { why = w } }
typealias Dict = [String: Any]
let STOPPED = "The user pressed Esc: they want you to stop using the computer. Do not go on; say what is done and what is not."

func onMain<T>(_ work: () -> T) -> T { if Thread.isMainThread { return work() }; return DispatchQueue.main.sync(execute: work) }
func pause(_ ms: Int) { Thread.sleep(forTimeInterval: Double(ms) / 1000) }
func now() -> Double { return ProcessInfo.processInfo.systemUptime }

// ---- Accessibility
enum AX {
  static func get(_ e: AXUIElement, _ a: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success ? v : nil }
  static func str(_ e: AXUIElement, _ a: String) -> String? { return get(e, a) as? String }
  static func flag(_ e: AXUIElement, _ a: String) -> Bool? { return (get(e, a) as? NSNumber)?.boolValue }
  static func one(_ e: AXUIElement, _ a: String) -> AXUIElement? { guard let v = get(e, a), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }; return (v as! AXUIElement) }
  static func list(_ e: AXUIElement, _ a: String) -> [AXUIElement] { return (get(e, a) as? [AXUIElement]) ?? [] }
  static func role(_ e: AXUIElement) -> String { return str(e, "AXRole") ?? "" }
  static func secure(_ e: AXUIElement) -> Bool { return str(e, "AXSubrole") == "AXSecureTextField" || role(e) == "AXSecureTextField" }
  static func pid(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(e, &p); return p }
  static func frame(_ e: AXUIElement) -> CGRect {
    guard let p = get(e, "AXPosition"), let s = get(e, "AXSize"), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return .zero }
    var at = CGPoint.zero; var size = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &at); AXValueGetValue(s as! AXValue, .cgSize, &size)
    return CGRect(origin: at, size: size)
  }
  static func settable(_ e: AXUIElement, _ a: String) -> Bool { var s = DarwinBoolean(false); return AXUIElementIsAttributeSettable(e, a as CFString, &s) == .success && s.boolValue }
  @discardableResult static func set(_ e: AXUIElement, _ a: String, _ v: CFTypeRef) -> Bool { return AXUIElementSetAttributeValue(e, a as CFString, v) == .success }
  static func actions(_ e: AXUIElement) -> [String] { var n: CFArray?; AXUIElementCopyActionNames(e, &n); return (n as? [String]) ?? [] }
  // The window number of an accessibility window. Not in a public header; window managers have used it for years.
  typealias WindowNumber = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
  static let windowNumber: WindowNumber? = { guard let s = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow") else { return nil }; return unsafeBitCast(s, to: WindowNumber.self) }()
  static func id(_ w: AXUIElement) -> CGWindowID { var n: CGWindowID = 0; if let f = windowNumber { _ = f(w, &n) }; return n }
  static func app(_ pid: pid_t) -> AXUIElement { let a = AXUIElementCreateApplication(pid); AXUIElementSetMessagingTimeout(a, 2.0); return a } // a hung program does not hang this one
  static var frontPid: pid_t {
    if let a = one(AXUIElementCreateSystemWide(), "AXFocusedApplication") { return pid(a) }
    return onMain { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
  }
  static func focused(_ pid: pid_t) -> AXUIElement? { return one(app(pid), "AXFocusedUIElement") }
}

// The same cut as Clean in JarvisDesktop.cs: one space for any white space, no control or private signs, 160 long
func clean(_ s: String?, _ max: Int = 160) -> String {
  guard let s = s, !s.isEmpty else { return "" }
  var out = String.UnicodeScalarView(); var length = 0; var last: Unicode.Scalar = "x"
  for c in s.unicodeScalars {
    if c.properties.isWhitespace { if length > 0 && last != " " { out.append(" "); last = " "; length += 1 } }
    else if c.value >= 0x20 && !(c.value >= 0x7F && c.value <= 0x9F) && !(c.value >= 0xE000 && c.value <= 0xF8FF) { out.append(c); last = c; length += 1 }
    if length >= max { out.append(contentsOf: "...".unicodeScalars); break }
  }
  return String(out).trimmingCharacters(in: .whitespaces)
}

// ---- windows
struct Win { let id: CGWindowID; let pid: pid_t; let element: AXUIElement; let app: String; let bundle: String; let title: String; let minimised: Bool }
enum Windows {
  // The name of the program's file, which is the same in every language of the Mac, so that the never-list cannot be walked around by a translation
  static func name(_ a: NSRunningApplication) -> String { return clean(a.bundleURL?.deletingPathExtension().lastPathComponent ?? a.localizedName) }
  static func onScreen() -> [Dict] { return (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [Dict]) ?? [] }
  static func all() -> [Win] {
    let apps = onMain { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != getpid() } }
    var order: [CGWindowID: Int] = [:]
    for (i, w) in onScreen().enumerated() { if let n = w[kCGWindowNumber as String] as? NSNumber { order[n.uint32Value] = i } }
    var found: [Win] = []
    for a in apps {
      let pid = a.processIdentifier
      for w in AX.list(AX.app(pid), "AXWindows") {
        let id = AX.id(w), title = clean(AX.str(w, "AXTitle"), 400), small = AX.flag(w, "AXMinimized") ?? false
        if id == 0 || title.isEmpty || (!small && order[id] == nil) { continue } // no title, or on another Space
        found.append(Win(id: id, pid: pid, element: w, app: name(a), bundle: a.bundleIdentifier ?? "", title: title, minimised: small))
      }
    }
    return found.sorted { (order[$0.id] ?? Int.max) < (order[$1.id] ?? Int.max) }
  }
  // Also a window without a title, which a dialog may be
  static func find(_ id: CGWindowID) -> Win? {
    for a in onMain({ NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != getpid() } }) {
      for w in AX.list(AX.app(a.processIdentifier), "AXWindows") where AX.id(w) == id {
        return Win(id: id, pid: a.processIdentifier, element: w, app: name(a), bundle: a.bundleIdentifier ?? "", title: clean(AX.str(w, "AXTitle"), 400), minimised: AX.flag(w, "AXMinimized") ?? false)
      }
    }
    return nil
  }
  static func inFront(_ w: Win) -> Bool {
    if AX.frontPid != w.pid { return false }
    guard let f = AX.one(AX.app(w.pid), "AXFocusedWindow") else { return true }
    let id = AX.id(f); if id == w.id || id == 0 { return true }
    let sub = AX.str(f, "AXSubrole") ?? ""; return AX.role(f) == "AXSheet" || sub == "AXDialog" || sub == "AXSystemDialog" // a dialog of the same program over it
  }
  static func front(_ w: Win) throws {
    if w.minimised { AX.set(w.element, "AXMinimized", kCFBooleanFalse) }
    for _ in 0..<6 {
      if inFront(w) { return }
      AX.set(AX.app(w.pid), "AXFrontmost", kCFBooleanTrue); _ = AXUIElementPerformAction(w.element, "AXRaise" as CFString)
      onMain { _ = NSRunningApplication(processIdentifier: w.pid)?.activate(options: [.activateIgnoringOtherApps]) }
      pause(100)
    }
    if !inFront(w) { throw Refused("macOS does not let that window come to the front: ask the user to click on it once") }
  }
}

// ---- looking
struct Item { let element: AXUIElement; let window: CGWindowID; let box: CGRect; let menu: CGRect?; let name: String; let role: String; let password: Bool }

// The Mac's roles under the names manager.js and rules.js know
func roleOf(_ e: AXUIElement) -> String {
  let r = AX.role(e), sub = AX.str(e, "AXSubrole") ?? ""
  switch r {
  case "AXButton", "AXDisclosureTriangle": return sub == "AXTabButton" ? "TabItem" : "Button"
  case "AXMenuButton": return "SplitButton"
  case "AXPopUpButton", "AXComboBox": return "ComboBox"
  case "AXTextField", "AXTextArea", "AXSecureTextField": return "Edit"
  case "AXCheckBox": return "CheckBox"
  case "AXRadioButton": return sub == "AXTabButton" ? "TabItem" : "RadioButton"
  case "AXRow": return sub == "AXOutlineRow" ? "TreeItem" : "ListItem"
  case "AXLink": return "Hyperlink"
  case "AXMenuItem", "AXMenuBarItem": return "MenuItem"
  case "AXSlider": return "Slider"
  case "AXIncrementor": return "Spinner"
  case "AXStaticText", "AXHeading": return "Text"
  case "AXImage": return "Image"
  case "AXGroup", "AXCell", "AXScrollArea", "AXSplitGroup", "AXLayoutArea": return "Group"
  case "AXList", "AXTable", "AXOutline": return "List"
  case "AXToolbar", "AXTabGroup", "AXWebArea": return "Pane"
  case "AXWindow", "AXSheet": return "Window"
  default: return "Custom"
  }
}
let TAKES: Set<String> = ["Button", "CheckBox", "ComboBox", "Edit", "Hyperlink", "ListItem", "MenuItem", "RadioButton", "Slider", "Spinner", "SplitButton", "TabItem", "TreeItem"]

// Rows and some buttons carry no name of their own: the words inside them are it
func words(_ e: AXUIElement) -> String {
  var said: [String] = [], stack = AX.list(e, "AXChildren"), seen = 0
  while !stack.isEmpty && said.count < 3 && seen < 40 {
    let c = stack.removeFirst(); seen += 1; if AX.secure(c) { continue }
    if AX.role(c) == "AXStaticText" { let t = clean(AX.str(c, "AXValue") ?? AX.str(c, "AXTitle")); if !t.isEmpty { said.append(t) } }
    else { stack.insert(contentsOf: AX.list(c, "AXChildren"), at: 0) }
  }
  return clean(said.joined(separator: ", "))
}
func nameOf(_ e: AXUIElement, _ role: String) -> String {
  var n = clean(AX.str(e, "AXTitle"))
  if n.isEmpty { n = clean(AX.str(e, "AXDescription")) }
  if n.isEmpty, let t = AX.one(e, "AXTitleUIElement") { n = clean(AX.str(t, "AXValue") ?? AX.str(t, "AXTitle")) }
  if n.isEmpty && role == "Text" && !AX.secure(e) { n = clean(AX.str(e, "AXValue")) }
  if n.isEmpty { n = clean(AX.str(e, "AXHelp")) }
  if n.isEmpty && ["ListItem", "TreeItem", "Button", "Hyperlink", "MenuItem", "TabItem"].contains(role) { n = words(e) }
  if n.isEmpty && role == "Edit" { n = clean(AX.str(e, "AXPlaceholderValue")) }
  return n
}

final class Looked { var items: [Int: Item] = [:]; var window: CGWindowID = 0 }
let looked = Looked()

func walk(_ w: Win, _ box: CGRect) -> (lines: [Dict], cut: Bool) {
  var lines: [Dict] = []; var cut = false, seen = 0, next = 1; var said = Set<String>(); let began = now()
  looked.items = [:]
  var stack: [(AXUIElement, Int, CGRect)] = [(w.element, 0, box)]
  for menu in AX.list(AX.app(w.pid), "AXChildren") where AX.role(menu) == "AXMenu" { stack.append((menu, 1, AX.frame(menu))) } // an open right-click menu
  while let top = stack.popLast() {
    let (e, depth, outer) = top
    seen += 1; if seen > 2500 || now() - began > 4 || lines.count >= 400 { cut = true; break }
    var clip = outer
    let frame = AX.frame(e)
    if AX.role(e) == "AXMenu" && !frame.isEmpty { clip = frame } // a menu reaches past its window
    let secure = AX.secure(e)
    if depth > 0 {
      let visible = frame.isEmpty ? CGRect.zero : frame.intersection(clip)
      if !frame.isEmpty && (visible.isNull || visible.width < 2 || visible.height < 2) { continue } // scrolled away
      let role = roleOf(e); let name = nameOf(e, role)
      let takes = TAKES.contains(role) || (role != "Text" && role != "Group" && role != "Window" && role != "Pane" && role != "List" && AX.actions(e).contains("AXPress"))
      if takes && visible.width > 1 {
        var value: String? = nil; var state: [String] = []
        if secure { value = "(hidden)" } // its value is never asked for
        else {
          let v = AX.get(e, "AXValue")
          if role == "CheckBox" || role == "RadioButton", let n = v as? NSNumber { state.append(n.intValue == 1 ? "on" : n.intValue == 0 ? "off" : "partly on") }
          else if let s = v as? String { if s != name { value = clean(s, 300) } }
          else if let n = v as? NSNumber { value = NSNumber(value: (n.doubleValue * 100).rounded() / 100).stringValue }
        }
        if AX.flag(e, "AXSelected") == true { state.append("selected") }
        if let open = AX.flag(e, "AXExpanded") { state.append(open ? "open" : "closed") }
        if AX.flag(e, "AXEnabled") == false { state.append("greyed out") }
        if AX.flag(e, "AXFocused") == true { state.append("focused") }
        looked.items[next] = Item(element: e, window: w.id, box: visible, menu: clip == box ? nil : clip, name: name, role: role, password: secure)
        lines.append(["ref": next, "role": role, "name": name, "value": value.map { $0 as Any } ?? NSNull(), "state": state, "depth": depth]); next += 1
        if !name.isEmpty { said.insert(name) }
        if role == "ListItem" || role == "TreeItem" { said.formUnion(name.components(separatedBy: ", ")) }
      } else if !name.isEmpty && ["Text", "Group", "Window", "Pane", "List"].contains(role) && said.insert(name).inserted { lines.append(["role": role, "name": name, "depth": depth]) }
    }
    if depth < 40 && !secure { for c in AX.list(e, "AXChildren").reversed() { stack.append((c, depth + 1, clip)) } }
  }
  return (lines, cut)
}

// ---- pictures
// The old call, taken by name: the newest SDK no longer lets code name it, and its successor needs macOS 14.
typealias Shot = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
let shot: Shot? = { guard let s = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else { return nil }; return unsafeBitCast(s, to: Shot.self) }()

// A picture of that window alone, with the numbers of the list on it, password fields black
func picture(_ w: Win, _ frame: CGRect, only: Int) throws -> String {
  // 8: this window alone. 1 and 16: without its shadow, one dot for each point.
  guard let full = shot?(CGRect.null, 8, w.id, 1 | 16)?.takeRetainedValue(), frame.width > 1 else { throw Refused("that window cannot be pictured") }
  var part = frame
  if only > 0, let one = looked.items[only] { part = near(one.box, frame) }
  let per = CGFloat(full.width) / frame.width
  guard let cropped = full.cropping(to: CGRect(x: (part.minX - frame.minX) * per, y: (part.minY - frame.minY) * per, width: part.width * per, height: part.height * per)) else { throw Refused("that window cannot be pictured") }
  let s = min(1, 1280 / max(part.width, part.height)); let ow = max(1, Int(part.width * s)), oh = max(1, Int(part.height * s))
  guard let g = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Refused("that window cannot be pictured") }
  g.interpolationQuality = .high; g.draw(cropped, in: CGRect(x: 0, y: 0, width: ow, height: oh))
  g.translateBy(x: 0, y: CGFloat(oh)); g.scaleBy(x: 1, y: -1)
  NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: g, flipped: true)
  for (n, item) in looked.items {
    let r = CGRect(x: (item.box.minX - part.minX) * s, y: (item.box.minY - part.minY) * s, width: item.box.width * s, height: item.box.height * s)
    if item.password { NSColor.black.setFill(); r.fill() }
    if only == 0 {
      Art.teal.setStroke(); let edge = NSBezierPath(rect: r); edge.lineWidth = 1; edge.stroke()
      let label = "\(n)", font = NSFont.systemFont(ofSize: 12, weight: .semibold), size = Art.size(label, font)
      let tag = CGRect(x: max(0, r.minX), y: max(0, r.minY), width: size.width + 2, height: 15); Art.bg.setFill(); tag.fill()
      Art.put(label, CGRect(x: tag.minX + 1, y: tag.minY, width: size.width + 2, height: 15), font, .white)
    } else if n == only { Art.target(r.insetBy(dx: -4, dy: -4), .asking) } // for the person: the same mark as on the screen, no numbers
  }
  NSGraphicsContext.restoreGraphicsState()
  guard let out = g.makeImage(), let jpeg = NSBitmapImageRep(cgImage: out).representation(using: .jpeg, properties: [.compressionFactor: 0.78]) else { throw Refused("that window cannot be pictured") }
  return jpeg.base64EncodedString()
}

// ---- the drawings: the same colours, sizes and shapes as Art in JarvisDesktop.cs. Flat; nothing moves by itself or repeats.
enum Mood { case working, asking, stopped }
enum Art {
  static func rgb(_ r: Int, _ g: Int, _ b: Int, _ a: Int = 255) -> NSColor { return NSColor(srgbRed: CGFloat(r) / 255, green: CGFloat(g) / 255, blue: CGFloat(b) / 255, alpha: CGFloat(a) / 255) }
  static var high: Bool { return NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast }
  static var moves: Bool { return !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  static var bg: NSColor { return high ? .windowBackgroundColor : rgb(18, 23, 24) }
  static var line: NSColor { return high ? .labelColor : rgb(54, 66, 68) }
  static var ink: NSColor { return high ? .labelColor : rgb(233, 239, 237) }
  static var ink2: NSColor { return high ? .labelColor : rgb(179, 192, 190) }
  static var ink3: NSColor { return high ? .labelColor : rgb(148, 163, 161) }
  static var teal: NSColor { return high ? .selectedContentBackgroundColor : rgb(63, 193, 176) }
  static func of(_ m: Mood) -> NSColor { return !high && m == .stopped ? ink3 : teal } // stopping is the person's choice and no fault: grey, not red

  static func attrs(_ font: NSFont, _ color: NSColor, _ wrap: Bool, _ align: NSTextAlignment) -> [NSAttributedString.Key: Any] {
    let p = NSMutableParagraphStyle(); p.lineBreakMode = wrap ? .byWordWrapping : .byTruncatingTail; p.alignment = align
    return [.font: font, .foregroundColor: color, .paragraphStyle: p]
  }
  static func size(_ s: String, _ font: NSFont) -> CGSize { let z = (s as NSString).size(withAttributes: [.font: font]); return CGSize(width: ceil(z.width), height: ceil(z.height)) }
  static func tall(_ s: String, _ font: NSFont, _ width: CGFloat) -> CGFloat { return ceil((s as NSString).boundingRect(with: CGSize(width: width, height: 4000), options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attrs(font, .black, true, .left)).height) }
  static func put(_ s: String, _ r: CGRect, _ font: NSFont, _ color: NSColor, wrap: Bool = false, align: NSTextAlignment = .left) { (s as NSString).draw(in: r, withAttributes: attrs(font, color, wrap, align)) }
  static func round(_ r: CGRect, _ rad: CGFloat) -> NSBezierPath { return NSBezierPath(roundedRect: r, xRadius: rad, yRadius: rad) }

  // The line around the window: teal outside, a thin dark line inside, since teal alone is too faint on a white window
  static func frame(_ b: CGRect, _ m: Mood, _ full: Bool) {
    let rad: CGFloat = full ? 0 : 10
    let inner = round(b.insetBy(dx: 2.5, dy: 2.5), max(0, rad - 2.5)); inner.lineWidth = 1; (high ? NSColor.windowBackgroundColor : rgb(18, 23, 24, 170)).setStroke(); inner.stroke()
    let outer = round(b.insetBy(dx: 1, dy: 1), max(0, rad - 1)); outer.lineWidth = 2; of(m).setStroke(); outer.stroke()
  }
  // His pointer: one flat arrow in teal with a dark and a light rim, never taken for the person's own
  static func pointer(_ scale: CGFloat) {
    let p = NSBezierPath()
    p.move(to: CGPoint(x: 4 * scale, y: 4 * scale)); p.line(to: CGPoint(x: 11.4 * scale, y: 27 * scale)); p.line(to: CGPoint(x: 16 * scale, y: 16 * scale)); p.line(to: CGPoint(x: 27 * scale, y: 11.4 * scale)); p.close()
    p.lineJoinStyle = .round
    p.lineWidth = 5.5 * scale; NSColor.white.withAlphaComponent(0.82).setStroke(); p.stroke()
    p.lineWidth = 3 * scale; bg.setStroke(); p.stroke()
    of(.working).setFill(); p.fill(); p.lineWidth = scale; of(.working).setStroke(); p.stroke()
  }
  // The thing he is about to use; dashed while he waits for the person's yes
  static func target(_ b: CGRect, _ m: Mood) {
    let p = round(b.insetBy(dx: 1.5, dy: 1.5), 8)
    p.lineWidth = 3; rgb(18, 23, 24, 150).setStroke(); p.stroke()
    p.lineWidth = 2; if m == .asking { let dash: [CGFloat] = [6, 4]; p.setLineDash(dash, count: 2, phase: 0) }; of(m).setStroke(); p.stroke()
  }
  // One ring that opens at the press and is gone. t: 0 to 1
  static func ring(_ t: CGFloat) { let r = 5 + 20 * t; let p = NSBezierPath(ovalIn: CGRect(x: 28 - r, y: 28 - r, width: 2 * r, height: 2 * r)); p.lineWidth = 2.5 - t; of(.working).withAlphaComponent(0.9 * (1 - t)).setStroke(); p.stroke() }

  // The notch: under the menu bar, always the same place. State mark, program, what he does, how to stop him.
  static let small = NSFont.systemFont(ofSize: 13)
  static func notchWidths(_ app: String, _ what: String, _ key: String, _ hint: String) -> (CGFloat, CGFloat, CGFloat, CGFloat, CGFloat) {
    let wide = { (s: String, most: CGFloat) -> CGFloat in s.isEmpty ? 0 : min(most, size(s, small).width + 1) }
    let a = wide(app, 160), c = wide(what, 340), e1 = wide(key, 200), e2 = wide(hint, 200)
    var w: CGFloat = 28 + 8 + 8 + a + (a > 0 ? 8 : 0) + c + (e1 + e2 > 0 ? 24 : 0) + e1
    w += (e1 > 0 && e2 > 0 ? 4 : 0) + e2 + 28
    return (a, c, e1, e2, max(176, ceil(w)))
  }
  static func notch(_ app: String, _ what: String, _ key: String, _ hint: String, _ m: Mood, _ foot: Bool, _ b: CGRect) {
    let (a, c, e1, e2, _) = notchWidths(app, what, key, hint); let w = b.width, h = b.height
    let y = { (v: CGFloat) -> CGFloat in foot ? h - v : v }
    let body = NSBezierPath()
    body.move(to: CGPoint(x: 0.5, y: y(0))); body.line(to: CGPoint(x: 0.5, y: y(19.5))); body.line(to: CGPoint(x: 9, y: y(h - 0.5)))
    body.line(to: CGPoint(x: w - 9, y: y(h - 0.5))); body.line(to: CGPoint(x: w - 0.5, y: y(19.5))); body.line(to: CGPoint(x: w - 0.5, y: y(0)))
    bg.setFill(); body.fill(); body.lineWidth = 1; body.lineJoinStyle = .round; line.setStroke(); body.stroke()
    var x: CGFloat = 28; let mid = h / 2
    of(m).setFill(); of(m).setStroke()
    if m == .working { NSBezierPath(ovalIn: CGRect(x: x, y: mid - 4, width: 8, height: 8)).fill() } // each state has its own shape, not only its colour
    else if m == .asking { let p = NSBezierPath(ovalIn: CGRect(x: x, y: mid - 4, width: 8, height: 8)); p.lineWidth = 1.75; let dash: [CGFloat] = [2.6, 1.7]; p.setLineDash(dash, count: 2, phase: 0); p.stroke() }
    else { CGRect(x: x + 0.5, y: mid - 3.5, width: 7, height: 7).fill() }
    let text = { (s: String, room: CGFloat, color: NSColor, at: CGFloat) -> Void in if room > 0 { put(s, CGRect(x: at, y: mid - 9, width: room + 2, height: 18), small, color) } }
    x += 16; text(app, a, ink, x); x += a + (a > 0 ? 8 : 0); text(what, c, a > 0 ? ink2 : ink, x)
    text(key, e1, ink2, w - 28 - e2 - (e1 > 0 && e2 > 0 ? 4 : 0) - e1); text(hint, e2, ink3, w - 28 - e2)
  }
}

// The question beside his pointer
struct Question {
  let title: String, note: String, quote: String, yes: String, no: String
  static let head = NSFont.systemFont(ofSize: 14.5)
  func layout() -> (size: CGSize, keys: [CGRect], h1: CGFloat, h2: CGFloat, h3: CGFloat) {
    let nw = Art.size(no, Art.small).width + 28, yw = Art.size(yes, Art.small).width + 28
    let w = max(304, ceil(nw + yw + 8 + 32)), room = w - 32
    let h1 = Art.tall(title, Question.head, room), h2 = Art.tall(note, Art.small, room), h3 = quote.isEmpty ? 0 : Art.tall(quote, Art.small, room - 20) + 16
    let below = 16 + h1 + 6 + h2 + (quote.isEmpty ? 0 : 12) + h3 + 16
    let ky = CGRect(x: w - 16 - yw, y: below, width: yw, height: 32), kn = CGRect(x: ky.minX - 8 - nw, y: below, width: nw, height: 32)
    return (CGSize(width: w, height: below + 48), [kn, ky], h1, h2, h3)
  }
  // over: the button under the mouse (0 no, 1 yes)
  func draw(_ over: Int, _ down: Bool) {
    let l = layout(), w = l.size.width, room = w - 32
    let back = Art.round(CGRect(x: 0.5, y: 0.5, width: w - 1, height: l.size.height - 1), 12); Art.bg.setFill(); back.fill(); back.lineWidth = 1; Art.line.setStroke(); back.stroke()
    Art.put(title, CGRect(x: 16, y: 16, width: room, height: l.h1 + 2), Question.head, Art.ink, wrap: true)
    let a = 16 + l.h1 + 6; Art.put(note, CGRect(x: 16, y: a, width: room, height: l.h2 + 2), Art.small, Art.ink2, wrap: true)
    if !quote.isEmpty { let c = a + l.h2 + 12; let p = Art.round(CGRect(x: 16, y: c, width: room, height: l.h3), 8); Art.line.setStroke(); p.stroke(); Art.put(quote, CGRect(x: 26, y: c + 8, width: room - 20, height: l.h3 - 8), Art.small, Art.ink, wrap: true) }
    let kn = Art.round(l.keys[0], 8), ky = Art.round(l.keys[1], 8)
    if over == 0 && !Art.high { (down ? Art.rgb(28, 35, 36) : Art.rgb(38, 47, 49)).setFill(); kn.fill() }
    Art.line.setStroke(); kn.stroke()
    let fill = over != 1 || Art.high ? Art.teal : down ? Art.rgb(52, 168, 153) : Art.rgb(96, 212, 197); fill.setFill(); ky.fill()
    let label = { (s: String, k: CGRect, color: NSColor) in Art.put(s, CGRect(x: k.minX, y: k.minY + 8, width: k.width, height: 18), Art.small, color, align: .center) }
    label(no, l.keys[0], Art.ink); label(yes, l.keys[1], Art.high ? .alternateSelectedControlTextColor : Art.rgb(18, 23, 24))
  }
}

// Where his pointer stands while he asks: at the lower right of a small thing, so that its word can still be read
func rest(_ r: CGRect) -> CGPoint { return r.width > 200 || r.height > 120 ? CGPoint(x: r.midX, y: r.midY) : CGPoint(x: r.maxX - min(12, r.width / 5), y: r.maxY - min(9, r.height / 3)) }
// Where the question goes: next to the thing or, when that is large, next to the pointer; whole on the screen, over neither the thing nor the notch
func beside(_ thing: CGRect, _ tip: CGPoint, _ c: CGSize, _ s: CGRect, _ notch: CGRect) -> CGPoint {
  let gap: CGFloat = 12, arrow: CGFloat = 26, wide = thing.width > 200, high = thing.height > 120
  let r = CGRect(x: wide ? tip.x : thing.minX, y: high ? tip.y : thing.minY, width: wide ? arrow : max(thing.width, tip.x + arrow - thing.minX), height: high ? arrow : max(thing.height, tip.y + arrow - thing.minY))
  let fit = { (v: CGFloat, lo: CGFloat, hi: CGFloat) -> CGFloat in max(lo, min(hi, v)) }
  let x = fit(r.minX, s.minX + gap, s.maxX - c.width - gap), y = fit(r.minY - gap, s.minY + gap, s.maxY - c.height - gap)
  let right = CGPoint(x: r.maxX + gap, y: y), left = CGPoint(x: r.minX - gap - c.width, y: y), below = CGPoint(x: x, y: r.maxY + gap), above = CGPoint(x: x, y: r.minY - gap - c.height)
  for p in wide && !high ? [below, above, right, left] : [right, left, below, above] { let q = CGRect(origin: p, size: c); if s.contains(q) && !q.intersects(notch) { return p } }
  return CGPoint(x: x, y: y)
}
// The part of a window around the thing a question is about
func near(_ thing: CGRect, _ w: CGRect) -> CGRect {
  let vw = min(w.width, max(720, thing.width * 1.6)), vh = min(w.height, max(vw * 0.5, thing.height * 1.6))
  return CGRect(x: max(w.minX, min(w.maxX - vw, thing.midX - vw / 2)), y: max(w.minY, min(w.maxY - vh, thing.midY - vh / 2)), width: vw, height: vh)
}

// ---- the panels. Small, borderless, never the keyboard's; left out of pictures.
func primaryHeight() -> CGFloat { return NSScreen.screens.first?.frame.height ?? 0 }
func flip(_ r: CGRect) -> CGRect { return CGRect(x: r.minX, y: primaryHeight() - r.maxY, width: r.width, height: r.height) } // between events' and AppKit's coordinates
func screenOf(_ r: CGRect) -> NSScreen { let c = flip(r); return NSScreen.screens.first { $0.frame.contains(CGPoint(x: c.midX, y: c.midY)) } ?? NSScreen.screens[0] }

final class Canvas: NSView {
  var paint: ((CGRect) -> Void)?
  var pressed: ((CGPoint) -> Void)?, released: ((CGPoint) -> Void)?, moved: ((CGPoint) -> Void)?
  override var isFlipped: Bool { return true }
  override func draw(_ dirtyRect: NSRect) { paint?(bounds) }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { return true }
  override func mouseDown(with event: NSEvent) { pressed?(convert(event.locationInWindow, from: nil)) }
  override func mouseUp(with event: NSEvent) { released?(convert(event.locationInWindow, from: nil)) }
  override func mouseMoved(with event: NSEvent) { moved?(convert(event.locationInWindow, from: nil)) }
  override func mouseExited(with event: NSEvent) { moved?(CGPoint(x: -1, y: -1)) }
  override func updateTrackingAreas() { super.updateTrackingAreas(); for a in trackingAreas { removeTrackingArea(a) }; addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways], owner: self, userInfo: nil)) }
}
final class Panel: NSPanel {
  override var canBecomeKey: Bool { return false }
  override var canBecomeMain: Bool { return false }
}
final class Layer {
  let panel: Panel; let canvas = Canvas()
  init(mouse: Bool = false, above: Int = 0) {
    panel = Panel(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false; panel.ignoresMouseEvents = !mouse; panel.acceptsMouseMovedEvents = mouse
    panel.level = NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue + above); panel.sharingType = .none; panel.hidesOnDeactivate = false; panel.isReleasedWhenClosed = false; panel.animationBehavior = .none
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]; panel.contentView = canvas
  }
  func put(_ r: CGRect, _ paint: @escaping (CGRect) -> Void) { canvas.paint = paint; panel.setFrame(flip(r), display: false); canvas.needsDisplay = true; panel.orderFrontRegardless(); panel.display() }
  func move(_ to: CGPoint) { panel.setFrameOrigin(CGPoint(x: to.x, y: primaryHeight() - to.y - panel.frame.height)) }
  func hide() { panel.orderOut(nil) }
}

// Called from the thread that reads commands; everything on the screen is done on the main one
final class Overlay {
  let line = Layer(), target = Layer(above: 1), ring = Layer(above: 2), pointer = Layer(above: 3), notch = Layer(above: 4), card = Layer(mouse: true, above: 5)
  var at = CGPoint.zero, shown = false, foot = false, carded = false, box = CGRect.zero, notchBox = CGRect.zero, app = "", what = "", mood = Mood.working
  var timer: Timer?
  var over = -1, down = -1, cardAt = CGRect.zero, cardSince = 0.0

  // bare: no line around a window, since that window is not in sight
  func begin(_ w: CGRect, _ app: String, _ what: String, _ mood: Mood, bare: Bool = false) {
    var first = false
    onMain {
      first = !self.shown; self.drop(); self.carded = false; self.app = app; self.what = what; self.mood = mood; self.box = w
      if first { self.foot = false; self.at = CGPoint(x: w.midX, y: w.midY); self.shown = true }
      if bare { self.line.hide(); self.pointer.hide(); self.target.hide() }
      else { let full = w.width >= screenOf(w).frame.width && w.height >= screenOf(w).visibleFrame.height; self.line.put(w) { b in Art.frame(b, mood, full) } }
      if mood == .stopped { self.pointer.hide(); self.target.hide(); self.ring.hide() }
      if !first { self.drawNotch(0) }
      self.timer?.invalidate(); self.timer = Timer.scheduledTimer(withTimeInterval: mood == .stopped ? 2.5 : mood == .asking ? 125 : 45, repeats: false) { [weak self] _ in self?.hide() }
    }
    if first { run(200, { false }) { p in onMain { self.drawNotch(1 - ease(p, 0.16, 1, 0.3, 1)) } } } // it comes out from under the menu bar, once
  }
  // away: how much of it is still beyond its edge
  func drawNotch(_ away: CGFloat) {
    let s = flip(screenOf(box).visibleFrame); let esc = mood == .working || carded
    let key = esc ? "Esc" : "", hint = esc ? "stop" : mood == .asking ? "Answer in JARVIS" : "Write to go on"
    let w = Art.notchWidths(app, what, key, hint).4; let h: CGFloat = 36
    let y = foot ? s.maxY - h + h * away : s.minY - h * away
    notchBox = CGRect(x: s.midX - w / 2, y: y, width: w, height: h)
    let (a, t, m, f) = (app, what, mood, foot); notch.put(notchBox) { b in Art.notch(a, t, key, hint, m, f, b) }
  }
  func say(_ what: String) { onMain { if !self.shown || self.mood == .stopped { return }; self.drop(); self.carded = false; self.what = what; self.mood = .working; self.target.hide(); self.drawNotch(0) } }
  func drop() { card.hide(); card.canvas.pressed = nil; card.canvas.released = nil; card.canvas.moved = nil }
  // The question, next to the thing it is about; under the notch when there is no such thing in sight. A yes or no counts only from a real press.
  func question(_ q: Question, _ thing: CGRect, _ answer: @escaping (Bool) -> Void) {
    onMain {
      self.carded = true; self.drawNotch(0); self.over = -1; self.down = -1
      let l = q.layout(), s = flip(screenOf(self.box).visibleFrame)
      let p = thing.isEmpty ? CGPoint(x: s.midX - l.size.width / 2, y: self.foot ? self.notchBox.minY - 8 - l.size.height : self.notchBox.maxY + 8) : beside(thing, self.at, l.size, flip(screenOf(thing).visibleFrame), self.notchBox)
      self.cardAt = CGRect(origin: p, size: l.size); self.cardSince = now()
      let paint = { self.card.put(self.cardAt) { _ in q.draw(self.over, self.down >= 0 && self.down == self.over) } }
      let which = { (at: CGPoint) -> Int in l.keys.firstIndex { $0.contains(at) } ?? -1 }
      self.card.canvas.moved = { at in let n = which(at); if n != self.over { self.over = n; paint() } }
      self.card.canvas.pressed = { at in
        let n = which(at); self.over = n
        self.down = n >= 0 && now() - self.cardSince > 0.5 && person.pressed(l.keys[n].offsetBy(dx: self.cardAt.minX, dy: self.cardAt.minY)) ? n : -1; paint()
      }
      self.card.canvas.released = { at in
        let n = which(at), was = self.down; self.down = -1
        if was >= 0 && was == n && person.releasedReal() { self.drop(); answer(n == 1); self.say("Thinking") } else { paint() }
      }
      paint()
    }
  }
  // The pointer goes to the thing. The notch only goes to the other edge if it would lie over it, and stays there.
  func go(_ thing: CGRect, _ to: CGPoint, _ stop: () -> Bool) {
    let r = thing.insetBy(dx: -4, dy: -4); let from = at
    onMain {
      if r.intersects(self.notchBox.insetBy(dx: -4, dy: -4)) { self.foot.toggle(); self.drawNotch(0) }
      let m = self.mood; self.target.put(r) { b in Art.target(b, m) }
      self.pointer.put(CGRect(x: from.x - 4, y: from.y - 4, width: 34, height: 34)) { _ in Art.pointer(1) }
    }
    let far = hypot(to.x - from.x, to.y - from.y)
    if far > 1 { run(Int(min(420, 180 + far * 0.25)), stop) { p in let t = ease(p, 0.45, 0, 0.15, 1); onMain { self.pointer.move(CGPoint(x: from.x + (to.x - from.x) * t - 4, y: from.y + (to.y - from.y) * t - 4)) } } }
    at = to
  }
  func press(_ stop: () -> Bool) {
    let p = at
    onMain { self.pointer.put(CGRect(x: p.x - 3.6, y: p.y - 3.6, width: 34, height: 34)) { _ in Art.pointer(0.9) } }
    if Art.moves { run(200, stop) { t in let e = ease(t, 0.16, 1, 0.3, 1); onMain { self.ring.put(CGRect(x: p.x - 28, y: p.y - 28, width: 56, height: 56)) { _ in Art.ring(e) } } } } else { pause(90) }
    onMain { self.ring.hide(); self.pointer.put(CGRect(x: p.x - 4, y: p.y - 4, width: 34, height: 34)) { _ in Art.pointer(1) } }
  }
  func hide() {
    onMain {
      self.timer?.invalidate(); self.timer = nil; if !self.shown { return }; self.shown = false
      self.line.hide(); self.pointer.hide(); self.target.hide(); self.ring.hide(); self.notch.hide(); self.drop(); person.unwatch()
    }
  }
}
// cubic-bezier as in the app: (0.16, 1, 0.3, 1) for what arrives, (0.45, 0, 0.15, 1) for what goes elsewhere
func ease(_ t: CGFloat, _ x1: CGFloat, _ y1: CGFloat, _ x2: CGFloat, _ y2: CGFloat) -> CGFloat {
  if t >= 1 { return 1 }
  var a: CGFloat = 0, b: CGFloat = 1, u = t
  for _ in 0..<24 { u = (a + b) / 2; let x = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u; if x < t { a = u } else { b = u } }
  return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u
}
// Reduce Motion: everything is simply there
func run(_ ms: Int, _ stop: () -> Bool, _ frame: (CGFloat) -> Void) {
  let length = Art.moves ? Double(ms) / 1000 : 0, began = now()
  while now() - began < length && !stop() { frame(CGFloat((now() - began) / length)); pause(12) }
  frame(1)
}

// ---- the person: Esc, and whether they are using mouse or keyboard. Only while something is shown; no key is kept.
// An event is the person's when no process posted it (source pid 0). For a yes on the card it must also carry the state of the hardware: events a
// program posts carry that program's pid, and ours a private state on top. A program that could forge both would already control the Mac.
final class Person {
  var tap: CFMachPort?, source: CFRunLoopSource?
  var lastUser = 0.0, turn = -1, stoppedTurn = -2
  var downAt = 0.0, downPoint = CGPoint.zero, downReal = false, upReal = false
  var stopped: Bool { return turn == stoppedTurn }
  func go() throws { if stopped { throw Refused(STOPPED) } }
  func pressed(_ on: CGRect) -> Bool { return downReal && now() - downAt < 1.5 && on.contains(downPoint) }
  func releasedReal() -> Bool { return upReal }

  func watch() throws {
    let on = onMain { () -> Bool in
      if self.tap != nil { return true }
      let kinds: [CGEventType] = [.keyDown, .keyUp, .leftMouseDown, .leftMouseUp, .rightMouseDown, .otherMouseDown, .mouseMoved, .leftMouseDragged, .scrollWheel]
      let mask = kinds.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << CGEventMask($1.rawValue)) }
      let call: CGEventTapCallBack = { _, type, event, _ in person.saw(type, event) ? Unmanaged.passUnretained(event) : nil }
      guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: call, userInfo: nil) else { return false }
      self.tap = t; self.source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, t, 0)
      CFRunLoopAddSource(CFRunLoopGetMain(), self.source, .commonModes); CGEvent.tapEnable(tap: t, enable: true); return true
    }
    if !on { throw Refused("macOS did not let JARVIS watch for Esc, so nothing was done: check Accessibility in System Settings, Privacy & Security") }
  }
  func unwatch() {
    if let t = tap { CGEvent.tapEnable(tap: t, enable: false); if let s = source { CFRunLoopRemoveSource(CFRunLoopGetMain(), s, .commonModes) }; CFMachPortInvalidate(t) }
    tap = nil; source = nil
  }
  // false: the program under it does not get this event
  func saw(_ type: CGEventType, _ e: CGEvent) -> Bool {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }; return true }
    let own = e.getIntegerValueField(.eventSourceUnixProcessID) != 0
    let hardware = !own && e.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
    if type == .leftMouseDown { downAt = now(); downPoint = e.location; downReal = hardware }
    if type == .leftMouseUp { upReal = hardware }
    if own { return true }
    lastUser = now()
    if (type == .keyDown || type == .keyUp) && e.getIntegerValueField(.keyboardEventKeycode) == 53 && overlay.shown { // Esc, also while a question is open: it is a no
      if type == .keyDown && !stopped {
        stoppedTurn = turn; send(["event": "stopped", "turn": turn])
        let w = overlay.box; DispatchQueue.main.async { overlay.begin(w, "", "Stopped", .stopped) }
      }
      return false
    }
    return true
  }
}

// ---- acting
enum Act {
  static let source = CGEventSource(stateID: .privateState) // not the state of the hardware, see Person
  static let codes: [String: CGKeyCode] = ["enter": 36, "tab": 48, "escape": 53, "esc": 53, "backspace": 51, "delete": 117, "space": 49, "up": 126, "down": 125, "left": 123, "right": 124, "home": 115, "end": 119, "pageup": 116, "pagedown": 121, "insert": 114,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111]
  // The key that makes this letter or digit on the keyboard in use. By position it would be wrong: Q sits where A is on a French one.
  static func code(for ch: String) -> CGKeyCode? {
    return onMain { () -> CGKeyCode? in
      guard let input = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let raw = TISGetInputSourceProperty(input, kTISPropertyUnicodeKeyLayoutData) else { return nil }
      let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
      return data.withUnsafeBytes { bytes -> CGKeyCode? in
        guard let layout = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return nil }
        for code in 0..<50 {
          var dead: UInt32 = 0; var n = UniCharCount(0); var out = [UniChar](repeating: 0, count: 4)
          UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDisplay), 0, UInt32(LMGetKbdType()), OptionBits(1), &dead, 4, &n, &out)
          if n == 1 && String(utf16CodeUnits: out, count: 1).lowercased() == ch { return CGKeyCode(code) }
        }
        return nil
      }
    }
  }
  // Before the real mouse or keyboard is used: not while the person uses theirs, and only while the right program is in front
  static func wait() throws {
    let from = now(); var said = false
    while now() - person.lastUser < 1.2 { if !said { said = true; overlay.say("Waiting for your mouse and keyboard") }; try person.go(); if now() - from > 20 { throw Refused("the user is using the mouse or keyboard now: ask them to say when you may go on") }; pause(80) }
    try person.go()
  }
  static func check(_ w: Win) throws { try person.go(); if !Windows.inFront(w) { throw Refused("another window came to the front, so nothing more was typed or clicked: look again") } }
  static func keyboardCheck(_ w: Win) throws { try check(w); if let f = AX.focused(w.pid), AX.secure(f) { throw Refused("that is a password field: the user fills it in") } }
  static func post(_ code: CGKeyCode, _ flags: CGEventFlags, _ units: [UniChar] = []) throws {
    for down in [true, false] {
      guard let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { throw Refused("macOS did not take the input") }
      e.flags = flags
      if !units.isEmpty { var u = units; e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: &u) }
      e.post(tap: .cghidEventTap)
    }
  }
  static func press(_ w: Win, _ combo: String) throws {
    var flags: CGEventFlags = []; var key = ""
    for part in combo.split(separator: "+") {
      let s = part.trimmingCharacters(in: .whitespaces).lowercased()
      switch s {
      case "cmd": flags.insert(.maskCommand)
      case "ctrl": flags.insert(.maskControl)
      case "alt", "option": flags.insert(.maskAlternate)
      case "shift": flags.insert(.maskShift)
      default: key = s
      }
    }
    var code = codes[key]
    if key == "delete" && flags.contains(.maskCommand) { code = 51 } // what Cmd+Delete means on a Mac
    if code == nil && key.count == 1 { code = self.code(for: key) }
    guard let c = code else { throw Refused("unknown key \(key)") }
    try keyboardCheck(w); try post(c, flags)
  }
  static func click(_ w: Win, _ p: CGPoint, times: Int, right: Bool) throws {
    try wait(); try check(w)
    // what lies on top at that place, our own panels aside
    let top = Windows.onScreen().first { d in
      guard let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary), r.contains(p) else { return false }
      let pid = (d[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0, owner = d[kCGWindowOwnerName as String] as? String ?? ""
      return pid != getpid() && owner != "Window Server" && owner != "Dock" && ((d[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0.05
    }
    if (top?[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value != w.pid { throw Refused("something else lies over that place: look again") }
    let old = CGEvent(source: nil)?.location
    for i in 1...times {
      for type in right ? [CGEventType.rightMouseDown, .rightMouseUp] : [CGEventType.leftMouseDown, .leftMouseUp] {
        guard let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: right ? .right : .left) else { throw Refused("macOS did not take the input") }
        e.setIntegerValueField(.mouseEventClickState, value: Int64(i)); e.post(tap: .cghidEventTap)
      }
      if i < times { pause(70) }
    }
    pause(60); if !right, let o = old { CGWarpMouseCursorPosition(o) }
  }
  // Through the list: the person's own mouse stays where it is. false when this thing does not offer it.
  static func byList(_ e: AXUIElement, _ action: String) -> Bool {
    if !AX.actions(e).contains(action) { return false }
    let r = AXUIElementPerformAction(e, action as CFString)
    return r == .success || r == .cannotComplete // it opened a dialog and answers only when that is closed
  }
  static func type(_ w: Win, _ item: Item?, _ to: CGPoint?, _ text: String, add: Bool) throws {
    if let it = item, !add, !text.contains(where: { $0.isNewline }), AX.settable(it.element, "AXValue") { // into the field at once, when it takes that
      AX.set(it.element, "AXFocused", kCFBooleanTrue); if AX.set(it.element, "AXValue", text as CFString) { pause(80); if AX.str(it.element, "AXValue") == text { return } }
    }
    if let it = item { AX.set(it.element, "AXFocused", kCFBooleanTrue); pause(60); if AX.flag(it.element, "AXFocused") != true, let p = to { try click(w, p, times: 1, right: false) } }
    else if let p = to { try click(w, p, times: 1, right: false) }
    try wait(); try keyboardCheck(w)
    if item != nil && !add { try press(w, "Cmd+A"); pause(40) }
    var n = 0
    for c in text.unicodeScalars { // by scalar: "\r\n" is one Character
      if c == "\r" { continue }
      try keyboardCheck(w)
      if c == "\n" { try post(36, []) } else if c == "\t" { try post(48, []) } else { try post(0, [], Array(String(c).utf16)) }
      n += 1; if n % 12 == 0 { pause(15) }
    }
  }
  static func scroll(_ w: Win, _ item: Item?, _ at: CGPoint, _ way: String) throws {
    let side = way == "left" || way == "right", less = way == "up" || way == "left"
    var e = item?.element
    for _ in 0..<12 { // the thing itself or what it lies in
      guard let here = e else { break }
      if AX.role(here) == "AXScrollArea", let bar = AX.one(here, side ? "AXHorizontalScrollBar" : "AXVerticalScrollBar"), AX.settable(bar, "AXValue"), let v = (AX.get(bar, "AXValue") as? NSNumber)?.doubleValue {
        if AX.set(bar, "AXValue", NSNumber(value: max(0, min(1, v + (less ? -0.2 : 0.2))))) { return }
      }
      e = AX.one(here, "AXParent")
    }
    try wait(); try check(w)
    let old = CGEvent(source: nil)?.location
    CGWarpMouseCursorPosition(at); pause(30)
    let by: Int32 = less ? 12 : -12
    guard let ev = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: side ? 0 : by, wheel2: side ? by : 0, wheel3: 0) else { throw Refused("macOS did not take the input") }
    ev.location = at; ev.post(tap: .cghidEventTap); pause(120)
    if let o = old { CGWarpMouseCursorPosition(o) }
  }
}

// ---- commands
let person = Person()
var overlay: Overlay! // made on the main thread before the first command is read
let pipe = NSLock()
func send(_ o: Dict) {
  guard var data = try? JSONSerialization.data(withJSONObject: o) else { return }
  data.append(10); pipe.lock(); FileHandle.standardOutput.write(data); pipe.unlock()
}

func str(_ c: Dict, _ k: String) -> String? { return c[k] as? String }
func int(_ c: Dict, _ k: String, _ or: Int) -> Int { return (c[k] as? NSNumber)?.intValue ?? or }
func bool(_ c: Dict, _ k: String) -> Bool { return (c[k] as? NSNumber)?.boolValue ?? false }

// One plain sentence, and no request to macOS: asking would open its prompt again and again
func permitted() throws {
  let me = CommandLine.arguments[0]
  let how = "allow JARVIS's helper (\(me)), or Terminal or node if JARVIS was started from there, then try again"
  if !AXIsProcessTrusted() { throw Refused("Using programs needs Accessibility: in System Settings, Privacy & Security, Accessibility, \(how)") }
  if !CGPreflightScreenCaptureAccess() { throw Refused("Using programs needs Screen Recording: in System Settings, Privacy & Security, Screen & System Audio Recording, \(how)") }
}

// What is at a place in the picture, so that rules.js can judge it like anything else
func spot(_ w: Win, _ x: Int, _ y: Int) throws -> CGPoint {
  if x < 0 || y < 0 || x > 1000 || y > 1000 { throw Refused("a place in the picture is given from 0 to 1000 across and down") }
  let f = AX.frame(w.element); return CGPoint(x: f.minX + f.width * CGFloat(x) / 1000, y: f.minY + f.height * CGFloat(y) / 1000)
}
func at(_ w: Win, _ p: CGPoint) -> Any {
  var found: AXUIElement?
  guard AXUIElementCopyElementAtPosition(AX.app(w.pid), Float(p.x), Float(p.y), &found) == .success, var e = found else { return NSNull() }
  // the words or the icon of a button: it is the button that is pressed
  for _ in 0..<3 { if ["AXStaticText", "AXImage"].contains(AX.role(e)), let up = AX.one(e, "AXParent"), AX.actions(up).contains("AXPress") { e = up } else { break } }
  let role = roleOf(e); return ["name": nameOf(e, role), "role": role, "password": AX.secure(e)] as Dict
}

// What has the keyboard in that window now, for the rules. With a ref the keyboard is put there first.
func focused(_ c: Dict, _ w: Win) throws -> Dict {
  if !Windows.inFront(w) { try Act.wait() }
  try Windows.front(w); let n = int(c, "ref", 0)
  if n > 0 {
    guard let it = looked.items[n], it.window == w.id else { throw Refused("there is no \(n) in the list any more: look again") }
    if AX.secure(it.element) { throw Refused("that is a password field: the user fills it in") }
    AX.set(it.element, "AXFocused", kCFBooleanTrue); pause(60)
    if AX.flag(it.element, "AXFocused") != true { throw Refused("the keyboard cannot be put there: click it first, then press the key") }
  }
  guard let f = AX.focused(w.pid) else { return ["known": false] }
  let role = roleOf(f), secret = AX.secure(f); if role == "Window" { return ["known": false] }
  return ["known": true, "role": role, "name": nameOf(f, role), "password": secret, "value": secret ? "" : AX.str(f, "AXValue") ?? ""]
}

func look(_ start: Win, _ app: String, _ say: String, _ pictured: Bool) throws -> Dict {
  var w = start
  if w.minimised { try Windows.front(w); pause(250) }
  if let f = AX.one(AX.app(w.pid), "AXFocusedWindow"), AX.id(f) != w.id, ["AXDialog", "AXSystemDialog"].contains(AX.str(f, "AXSubrole") ?? ""), let d = Windows.find(AX.id(f)) { w = d } // a dialog in front of it is what counts
  AX.set(AX.app(w.pid), "AXManualAccessibility", kCFBooleanTrue) // Electron programs build the list only when asked
  let box = AX.frame(w.element); try person.watch(); overlay.begin(box, app, say, .working)
  var found = walk(w, box)
  for _ in 0..<2 { if looked.items.count > 2 { break }; pause(500); found = walk(w, box) }
  looked.window = w.id
  var r: Dict = ["window": Int(w.id), "app": w.app, "bundle": w.bundle, "title": w.title, "items": found.lines, "cut": found.cut]
  if pictured { r["picture"] = try picture(w, box, only: 0) }
  overlay.say("Thinking"); return r // from here on it is the model's turn
}

func card(_ q: Dict, _ thing: CGRect) {
  let id = str(q, "id") ?? ""
  overlay.question(Question(title: str(q, "title") ?? "", note: str(q, "note") ?? "", quote: str(q, "text") ?? "", yes: str(q, "yes") ?? "Allow", no: str(q, "no") ?? "Don't allow"), thing) { yes in send(["event": "answer", "question": id, "yes": yes]) }
}

// Before a step that needs the person's yes: the thing is marked, and a picture goes to where they answer. With `card` it can be answered here.
func ask(_ c: Dict, _ w: Win) throws -> Dict {
  let q = c["card"] as? Dict
  if bool(c, "still") { // before he may use a program at all: nothing of it is read or brought to the front
    guard let question = q else { return [:] }
    let box = AX.frame(w.element)
    let top = Windows.onScreen().first { d in
      guard let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
      return (d[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 && r.contains(CGPoint(x: box.midX, y: box.midY))
    }
    let sight = !w.minimised && (top?[kCGWindowNumber as String] as? NSNumber)?.uint32Value == w.id
    try person.watch()
    let area = sight ? box : onMain { flip(NSScreen.screens[0].visibleFrame) }
    overlay.begin(area, str(c, "app") ?? "", str(c, "say") ?? "", .asking, bare: !sight); try person.go(); card(question, .zero); return ["shown": true]
  }
  try? Windows.front(w) // the mark means nothing on a window that lies behind another
  let box = AX.frame(w.element); try person.watch(); overlay.begin(box, str(c, "app") ?? "", str(c, "say") ?? "", .asking)
  let n = int(c, "ref", 0); var thing = CGRect.zero; var r: Dict = [:]
  if let it = looked.items[n] { let b = it.box.intersection(box); if !b.isNull && b.width > 1 && b.height > 1 { thing = b; overlay.go(b, rest(b)) { person.stopped } } }
  try person.go(); if let question = q { card(question, thing); r["shown"] = true }
  if let p = try? picture(w, box, only: n > 0 ? n : -1) { r["picture"] = p }
  return r
}

func act(_ c: Dict, _ w: Win) throws {
  let kind = str(c, "kind") ?? "", text = str(c, "text") ?? "", n = int(c, "ref", 0)
  var item: Item? = nil
  if n > 0 {
    guard let it = looked.items[n], it.window == w.id else { throw Refused("there is no \(n) in the list any more: look again") }
    if it.password || AX.secure(it.element) { throw Refused("that is a password field: the user fills it in") }
    if AX.flag(it.element, "AXEnabled") == false { throw Refused("that is greyed out and cannot be used now") }
    item = it
  }
  try person.watch(); overlay.begin(AX.frame(w.element), str(c, "app") ?? "", str(c, "say") ?? "Working", .working); try Windows.front(w)
  var box = CGRect.zero; var to: CGPoint? = nil
  if let it = item {
    var f = AX.frame(it.element)
    let within = it.menu ?? AX.frame(w.element) // as the window stands now, not as it stood at the look
    if !within.contains(f) && AX.actions(it.element).contains("AXScrollToVisible") { _ = AXUIElementPerformAction(it.element, "AXScrollToVisible" as CFString); pause(120); f = AX.frame(it.element) }
    if f.isEmpty { throw Refused("that is not on the screen now: look again") }
    box = f.intersection(within); if box.isNull || box.width < 1 || box.height < 1 { throw Refused("that is outside the window now: scroll or look again") }
    to = CGPoint(x: box.midX, y: box.midY)
  } else if c["x"] != nil { let p = try spot(w, int(c, "x", 0), int(c, "y", 0)); to = p; box = CGRect(x: p.x - 14, y: p.y - 14, width: 28, height: 28) }
  if !box.isEmpty, let p = to { overlay.go(box, p) { person.stopped } }
  try person.go()
  switch kind {
  case "click", "double", "right":
    guard let p = to else { throw Refused("say what: ref from the list, or point in a picture") }
    overlay.press { person.stopped }; try person.go()
    if kind == "click" { if let it = item, Act.byList(it.element, "AXPress") { } else { try Act.click(w, p, times: 1, right: false) } }
    else if kind == "right" { if let it = item, Act.byList(it.element, "AXShowMenu") { } else { try Act.click(w, p, times: 1, right: true) } }
    else { try Act.click(w, p, times: 2, right: false) }
  case "type": overlay.press { person.stopped }; try Act.type(w, item, to, text, add: bool(c, "add"))
  case "key": try Act.wait(); try Act.press(w, text)
  case "scroll": let f = AX.frame(w.element); try Act.scroll(w, item, to ?? CGPoint(x: f.midX, y: f.midY), text.isEmpty ? "down" : text)
  default: throw Refused("unknown action")
  }
  pause(350)
}

func command(_ c: Dict) throws -> Any {
  let what = str(c, "do") ?? ""; let t = int(c, "turn", -1); if t >= 0 { person.turn = t }
  if what == "end" { overlay.hide(); looked.items = [:]; return true }
  if what == "undo" { throw Refused("steps cannot be taken back on the Mac yet") } // act offers none here, so this is never asked
  if what == "teach" { throw Refused("showing JARVIS a task works on the Windows PC only so far") }
  if what == "tasks" { return true } // the task list by the notch is drawn on Windows only so far
  if what == "say" { overlay.say(str(c, "say") ?? "Thinking"); return true }
  try permitted()
  if what == "windows" {
    let front = AX.frontPid; var first = true
    return Windows.all().map { w -> Dict in let top = first && w.pid == front; if top { first = false }; return ["window": Int(w.id), "app": w.app, "bundle": w.bundle, "title": w.title, "front": top, "minimised": w.minimised] }
  }
  if t >= 0 && t == person.stoppedTurn { throw Refused(STOPPED) }
  guard let id = (c["window"] as? NSNumber)?.uint32Value, let w = Windows.find(id) else { throw Refused("that window is closed") }
  if what == "look" { return try look(w, str(c, "app") ?? "", str(c, "say") ?? "Looking", bool(c, "picture")) }
  if what == "ask" { return try ask(c, w) }
  if what == "focus" { return try focused(c, w) }
  if what == "at" { return at(w, try spot(w, int(c, "x", 0), int(c, "y", 0))) }
  if what == "act" { try act(c, w); return true }
  throw Refused("unknown command")
}

func readCommands() {
  send(["event": "ready"])
  while let l = readLine() {
    guard let data = l.data(using: .utf8), let c = (try? JSONSerialization.jsonObject(with: data)) as? Dict else { continue }
    let id: Any = c["id"] ?? NSNull()
    autoreleasepool {
      do { let data = try command(c); send(["id": id, "ok": true, "data": data]) }
      catch let e as Refused { send(["id": id, "ok": false, "error": e.why]) }
      catch { send(["id": id, "ok": false, "error": "\(error)"]) }
    }
  }
  exit(0) // the agent is gone
}

// Built with -parse-as-library: nothing runs before this
@main enum Main {
  static func main() {
    signal(SIGPIPE, SIG_IGN)
    let application = NSApplication.shared
    application.setActivationPolicy(.accessory)
    overlay = Overlay()
    Thread { readCommands() }.start()
    application.run()
  }
}
