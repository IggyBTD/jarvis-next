// "Ask about this": the person presses the hotkey, points at anything on the screen and clicks it. Only they can start it (a registered hotkey of
// Windows) and only a real press of their mouse chooses. The click does not reach the program below. While this is not running there is no window
// and no hook. Nothing is read until the agent has looked at which program it is (agent/desktop/pointing.js). Written in C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public static partial class Art {
  // say null: what to do and how to leave it; else one sentence on its own
  public static Bitmap Pointing(string say, float k, float t) { return Notch("", say ?? "Click what you want to ask about", say == null ? "Esc" : "", say == null ? "cancel" : "", say == null ? Mood.Asking : Mood.Stopped, false, k, t); }
}

partial class Overlay {
  public bool Busy { get { return shown && mood != Mood.Stopped; } } // he is using a program
  public static float TextScale() { object t = Reg(@"Software\Microsoft\Accessibility", "TextScaleFactor"); return t is int ? Math.Max(1, Math.Min(2.25f, (int)t / 100f)) : 1; }
}

// A window nobody sees, to which Windows sends the hotkey
class HotKeys : NativeWindow {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  readonly Action pressed;
  public HotKeys(Action pressed) { this.pressed = pressed; CreateHandle(new CreateParams()); }
  public bool Set(uint mods, uint vk) { UnregisterHotKey(Handle, 1); return RegisterHotKey(Handle, 1, mods | 0x4000, vk); } // 0x4000: holding it down counts once
  protected override void WndProc(ref Message m) { if (m.Msg == 0x312) pressed(); base.WndProc(ref m); }
}

public static partial class JarvisDesktop {
  static HotKeys hot; static volatile bool pointing; static int round; static bool heldPress;
  static Layer pointNote, pointMark; static IntPtr pointMouse, pointKey; static Win.HookProc onPointMouse, onPointKey;
  static System.Windows.Forms.Timer pointEnd, noteEnd;

  static object Pointing(string what, Dictionary<string, object> c) {
    if (what == "take") return Take(new IntPtr(Convert.ToInt64(c["window"])), new Point(I(c, "x", 0), I(c, "y", 0)));
    var r = new Dictionary<string, object>();
    if (what == "hotkey") {
      ui.Invoke((Action)delegate { if (hot == null) hot = new HotKeys(Hotkey); r["registered"] = hot.Set((uint)I(c, "mods", 0), (uint)I(c, "vk", 0)); });
      return r;
    }
    if (B(c, "front")) { ComeForward(); return r; }
    string say = S(c, "say"); ui.Invoke((Action)delegate { if (say != null) Tell(say); else r["started"] = StartPointing(); });
    return r;
  }
  // the hotkey again leaves it; while JARVIS uses a program it does nothing, so his notch and "Esc stop" stay as they are
  static void Hotkey() { if (pointing) EndPointing(); else if (!show.Busy && !teaching) Send(new Dictionary<string, object> { { "event", "hotkey" } }); }

  static void Note(string say) {
    Win.POINT p; Win.GetCursorPos(out p); var at = new Point(p.X, p.Y); var s = Screen.FromPoint(at).WorkingArea; if (pointNote == null) pointNote = new Layer();
    using (var b = Art.Pointing(say, Scale(Win.WindowFromPoint(p)), Overlay.TextScale())) pointNote.Put(b, s.X + (s.Width - b.Width) / 2, s.Y);
  }
  static float Scale(IntPtr h) { uint dpi = h == IntPtr.Zero ? 96 : Win.GetDpiForWindow(h); return Math.Max(1, dpi / 96f); }
  static void Tell(string say) {
    if (pointing) EndPointing(); if (show.Busy || teaching) return; show.Hide(); Note(say);
    if (noteEnd == null) { noteEnd = new System.Windows.Forms.Timer { Interval = 2500 }; noteEnd.Tick += delegate { noteEnd.Stop(); if (!pointing) pointNote.Hide(); }; }
    noteEnd.Stop(); noteEnd.Start();
  }

  static bool StartPointing() {
    if (pointing || show.Busy || teaching) return false;
    show.Hide(); if (noteEnd != null) noteEnd.Stop(); pointing = true; heldPress = false; int mine = ++round; Note(null);
    onPointMouse = delegate (int code, IntPtr w, IntPtr l) {
      if (code >= 0) {
        var m = (Win.MHOOK)Marshal.PtrToStructure(l, typeof(Win.MHOOK)); int msg = w.ToInt32();
        if (msg == 0x201 && (m.flags & 3) == 0) { heldPress = true; return new IntPtr(1); } // the same test for a real press as for his card
        if (msg == 0x202 && heldPress) { heldPress = false; var at = new Point(m.pt.X, m.pt.Y); ui.BeginInvoke((Action)delegate { Choose(at); }); return new IntPtr(1); }
      }
      return Win.CallNextHookEx(pointMouse, code, w, l);
    };
    onPointKey = delegate (int code, IntPtr w, IntPtr l) { // only whether it is Esc; no key is kept
      if (code >= 0) { var x = (Win.KBHOOK)Marshal.PtrToStructure(l, typeof(Win.KBHOOK)); if ((x.flags & 0x12) == 0 && x.vk == 27) { ui.BeginInvoke((Action)EndPointing); return new IntPtr(1); } }
      return Win.CallNextHookEx(pointKey, code, w, l);
    };
    IntPtr mod = Win.GetModuleHandle(null); pointMouse = Win.SetWindowsHookEx(14, onPointMouse, mod, 0); pointKey = Win.SetWindowsHookEx(13, onPointKey, mod, 0);
    if (pointEnd == null) { pointEnd = new System.Windows.Forms.Timer { Interval = 20000 }; pointEnd.Tick += delegate { EndPointing(); }; }
    pointEnd.Stop(); pointEnd.Start();
    var t = new Thread(delegate () { Follow(mine); }) { IsBackground = true }; t.SetApartmentState(ApartmentState.MTA); t.Start();
    return true;
  }
  static void EndPointing() {
    if (!pointing) return; pointing = false; pointEnd.Stop();
    Win.UnhookWindowsHookEx(pointMouse); Win.UnhookWindowsHookEx(pointKey); pointMouse = pointKey = IntPtr.Zero;
    pointNote.Hide(); if (pointMark != null) pointMark.Hide();
  }
  // The window at a place, never one of this program's own
  static IntPtr WindowAt(Point p) { IntPtr h = Win.GetAncestor(Win.WindowFromPoint(new Win.POINT { X = p.X, Y = p.Y }), 2); uint pid; if (h == IntPtr.Zero) return h; Win.GetWindowThreadProcessId(h, out pid); return pid == (uint)Process.GetCurrentProcess().Id ? IntPtr.Zero : h; }

  // The mark on what lies under the person's mouse. On its own thread, about 11 times a second at most, so the mouse never waits for another program.
  static void Follow(int mine) {
    var last = Rectangle.Empty; var from = new Point(-1, -1); var since = Stopwatch.StartNew();
    while (pointing && mine == round) {
      Thread.Sleep(85); Win.POINT c; Win.GetCursorPos(out c); var p = new Point(c.X, c.Y); if (p == from && since.ElapsedMilliseconds < 500) continue; from = p; since.Reset(); since.Start();
      var r = Rectangle.Empty; float k = 1;
      try {
        IntPtr h = WindowAt(p); if (h != IntPtr.Zero) { var e = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y)); if (e.Current.ProcessId != Process.GetCurrentProcess().Id) { var b = e.Current.BoundingRectangle; if (!b.IsEmpty) r = Rectangle.Intersect(Rectangle.FromLTRB((int)b.Left, (int)b.Top, (int)b.Right, (int)b.Bottom), Box(h)); k = Scale(h); } }
      } catch (Exception) { } // it went away, or that program does not say
      if (r == last) continue; last = r; var box = r; float at = k;
      ui.BeginInvoke((Action)delegate {
        if (!pointing || mine != round) return; if (pointMark == null) pointMark = new Layer(); if (box.Width < 2 || box.Height < 2) { pointMark.Hide(); return; }
        var o = Rectangle.Inflate(box, (int)(4 * at), (int)(4 * at)); using (var b = Art.Target(o.Width, o.Height, at, Mood.Working)) pointMark.Put(b, o.X, o.Y);
      });
    }
  }
  // Chosen: only which program it is goes out first. The rest is read when the agent asks for it.
  static void Choose(Point p) {
    if (!pointing) return; EndPointing();
    var t = new Thread(delegate () {
      IntPtr h = WindowAt(p); if (h == IntPtr.Zero) return; uint pid; string app = Proc(h, out pid);
      if (app.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) app = Inner(h) ?? app;
      Send(new Dictionary<string, object> { { "event", "chosen" }, { "window", h.ToInt64() }, { "app", app }, { "title", Title(h) }, { "x", p.X }, { "y", p.Y } });
    }) { IsBackground = true }; t.SetApartmentState(ApartmentState.MTA); t.Start();
  }

  // What was chosen: name, role, value and a picture of that window alone around it, with every password field black
  static object Take(IntPtr h, Point p) {
    if (!Win.IsWindow(h) || WindowAt(p) != h) throw new Refused("that is no longer there");
    var e = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y)); if (e.Current.ProcessId == Process.GetCurrentProcess().Id) throw new Refused("that is JARVIS's own");
    bool password = false; var up = e; for (int i = 0; up != null && i < 4; i++) { if (up.Current.IsPassword) password = true; up = TreeWalker.ControlViewWalker.GetParent(up); }
    string name = Clean(e.Current.Name, 2000); if (name.Length == 0) name = Clean(e.Current.HelpText, 500);
    string value = ""; object v; if (!password && e.TryGetCurrentPattern(ValuePattern.Pattern, out v)) { value = ((ValuePattern)v).Current.Value ?? ""; if (value.Length > 2000) value = value.Substring(0, 2000); }
    uint pid; string app = Proc(h, out pid); if (app.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) app = Inner(h) ?? app;
    var r = new Dictionary<string, object> { { "app", app }, { "title", Title(h) }, { "name", name }, { "role", e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") }, { "value", value }, { "password", password } };
    try {
      var w = Box(h); var b = e.Current.BoundingRectangle; var thing = b.IsEmpty ? Rectangle.Empty : Rectangle.Intersect(Rectangle.FromLTRB((int)b.Left, (int)b.Top, (int)b.Right, (int)b.Bottom), w);
      if (thing.Width < 2 || thing.Height < 2) thing = new Rectangle(p.X - 14, p.Y - 14, 28, 28);
      var list = new Dictionary<int, Item>(); list[1] = new Item { Box = thing, Password = password }; int n = 2;
      foreach (AutomationElement x in AutomationElement.FromHandle(h).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsPasswordProperty, true))) { var q = x.Current.BoundingRectangle; if (!q.IsEmpty) list[n++] = new Item { Box = Rectangle.FromLTRB((int)q.Left, (int)q.Top, (int)q.Right, (int)q.Bottom), Password = true }; }
      r["picture"] = Picture(h, w, 1, list);
    } catch (Exception) { } // without knowing where the password fields are there is no picture
    return r;
  }
  // The window of the app, after the choice. A browser cannot be brought forward in the same way, so only the app's own counts.
  static void ComeForward() {
    IntPtr found = IntPtr.Zero;
    Win.EnumWindows(delegate (IntPtr h, IntPtr l) { uint pid; if (!Win.IsWindowVisible(h) || Title(h) != "JARVIS Next") return true; string p = Proc(h, out pid).ToLowerInvariant(); if (p != "app" && !p.StartsWith("jarvis")) return true; found = h; return false; }, IntPtr.Zero);
    if (found != IntPtr.Zero) try { Front(found); } catch (Refused) { }
  }
}
