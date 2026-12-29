// "Show JARVIS a task": while the person does something once, what they click and what a field holds when they leave it goes to the agent
// (watching.js), which keeps it as steps. Only they can start it, and only while it runs are there hooks. Their mouse and keys all go on to the
// programs, except Esc, which ends it. Kept of the keyboard: Enter, Tab, Delete, F keys and Ctrl combinations; every other key is let through
// unread. What is written is read from the field itself, never put together from keys. No pictures, no places on the screen.
// Nothing is read in a program before the agent has said it may be (rules.js), and no password field's content ever. Written in C# 5.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public static partial class Art {
  // off: the program in front is one he does not watch
  public static Bitmap Watching(int n, string off, float k, float t) {
    return Notch("", off != null ? "Not watching " + off : "Watching you: " + n + (n == 1 ? " step" : " steps"), "Esc", "stop", off != null ? Mood.Stopped : Mood.Working, false, k, t);
  }
}

public static partial class JarvisDesktop {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);

  class Seen { public string What, Key; public Point At; public IntPtr Window; public bool Right; public uint Time; }
  class Thing { public AutomationElement El; public IntPtr Window; public string App, Title, Role, Name; public int Nth, Of; }
  class Field { public Thing Thing; public string Was, Last; public bool Sent; }
  class Verdict { public string App, Title, Name; public bool Ok; }

  static volatile bool teaching;
  static Thread lessonThread; static IntPtr teachMouse, teachKey; static Win.HookProc onTeachMouse, onTeachKey; static Layer teachNote;
  static readonly Queue<Seen> seen = new Queue<Seen>(); static readonly AutoResetEvent saw = new AutoResetEvent(false), judged = new AutoResetEvent(false);
  static readonly Dictionary<long, Verdict> verdicts = new Dictionary<long, Verdict>();
  static volatile int taught; static string noted = ""; static Field field; static AutomationElement secretAt; static IntPtr snapOf; static Dictionary<int, Item> snap; static bool stale;

  static object Teach(Dictionary<string, object> c) {
    if (c.ContainsKey("may")) { // the agent's word on one window
      long h = Convert.ToInt64(c["may"]); lock (verdicts) { Verdict v; if (verdicts.TryGetValue(h, out v)) { v.Ok = B(c, "ok"); v.Name = Clean(S(c, "name"), 40); } } judged.Set(); return true;
    }
    if (c.ContainsKey("n")) { taught = I(c, "n", 0); return true; }
    if (B(c, "on")) { StartTeaching(); return true; }
    if (teaching) { Tell(new Seen { What = "stop" }); lessonThread.Join(6000); } // what is being written goes out before this is answered
    return true;
  }
  static void Tell(Seen s) { lock (seen) seen.Enqueue(s); saw.Set(); }
  static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  // The only keys that are ever kept, by name; null for every other one. Never with Alt or the Windows key: Ctrl+Alt is AltGr, which writes letters.
  static string Combo(uint vk) {
    bool ctrl = Down(0x11); if (Down(0x12) || Down(0x5B) || Down(0x5C)) return null;
    string name = vk == 13 ? "enter" : vk == 9 ? "tab" : vk == 46 ? "delete" : vk >= 112 && vk <= 123 ? "f" + (vk - 111) : null;
    if (name == null && ctrl) {
      if ((vk >= 65 && vk <= 90) || (vk >= 48 && vk <= 57)) name = char.ToLowerInvariant((char)vk).ToString();
      else { int i = Array.IndexOf(new uint[] { 32, 8, 33, 34, 35, 36, 37, 38, 39, 40, 45 }, vk); if (i >= 0) name = new[] { "space", "backspace", "pageup", "pagedown", "end", "home", "left", "up", "right", "down", "insert" }[i]; }
    }
    return name == null ? null : (ctrl ? "ctrl+" : "") + (Down(0x10) ? "shift+" : "") + name;
  }

  static void StartTeaching() {
    if (teaching) throw new Refused("a task is being shown already");
    ui.Invoke((Action)delegate {
      if (show.Busy) throw new Refused("JARVIS is using a program right now: stop it first");
      if (pointing) EndPointing(); show.Hide(); show.Tasks(null);
      lock (seen) seen.Clear(); lock (verdicts) verdicts.Clear(); taught = 0; noted = ""; field = null; secretAt = null; snap = null; snapOf = IntPtr.Zero; stale = true; teaching = true;
      onTeachMouse = delegate (int code, IntPtr w, IntPtr l) {
        if (code >= 0) {
          var m = (Win.MHOOK)Marshal.PtrToStructure(l, typeof(Win.MHOOK)); int msg = w.ToInt32();
          if ((m.flags & 3) == 0 && (msg == 0x201 || msg == 0x202 || msg == 0x204 || msg == 0x205)) { var p = new Point(m.pt.X, m.pt.Y); Tell(new Seen { What = msg == 0x201 || msg == 0x204 ? "down" : "up", At = p, Window = WindowAt(p), Right = msg >= 0x204, Time = m.time }); }
        }
        return Win.CallNextHookEx(teachMouse, code, w, l);
      };
      onTeachKey = delegate (int code, IntPtr w, IntPtr l) {
        if (code >= 0) {
          var x = (Win.KBHOOK)Marshal.PtrToStructure(l, typeof(Win.KBHOOK));
          if ((x.flags & 0x12) == 0) {
            bool press = w.ToInt32() == 0x100 || w.ToInt32() == 0x104;
            if (x.vk == 27) { if (press) Tell(new Seen { What = "esc" }); return new IntPtr(1); } // Esc ends it, and the program does not get it
            if (press) { string k = Combo(x.vk); if (k != null) Tell(new Seen { What = "key", Key = k, Window = Win.GetForegroundWindow() }); }
          }
        }
        return Win.CallNextHookEx(teachKey, code, w, l);
      };
      IntPtr mod = Win.GetModuleHandle(null); teachMouse = Win.SetWindowsHookEx(14, onTeachMouse, mod, 0); teachKey = Win.SetWindowsHookEx(13, onTeachKey, mod, 0);
      Say(0, null, Win.GetForegroundWindow());
    });
    lessonThread = new Thread(Learn) { IsBackground = true }; lessonThread.SetApartmentState(ApartmentState.MTA); lessonThread.Start();
  }
  // The notch at the top of the screen the person works on. Only on the interface's thread.
  static void Say(int n, string off, IntPtr at) {
    if (teachNote == null) teachNote = new Layer();
    var s = Screen.FromHandle(at).WorkingArea;
    using (var b = Art.Watching(n, off, Scale(at), Overlay.TextScale())) teachNote.Put(b, s.X + (s.Width - b.Width) / 2, s.Y);
  }

  // One thread does all the reading, in the order things happened, so the hooks never wait for another program
  static void Learn() {
    Seen down = null, before = null; Thing held = null, last = null; bool esc = false; var quiet = System.Diagnostics.Stopwatch.StartNew();
    while (true) {
      Seen e = null; lock (seen) { if (seen.Count > 0) e = seen.Dequeue(); }
      try {
        if (e == null) { if (!saw.WaitOne(120)) Glance(quiet.ElapsedMilliseconds > 600); continue; }
        if (e.What == "esc" || e.What == "stop") { esc = e.What == "esc"; Flush(false); break; }
        quiet.Reset(); quiet.Start();
        if (e.What == "key") { Key(e); stale = true; }
        else if (e.What == "down") { down = null; held = null; if (!Shell(e.Window) && May(e.Window)) Pressed(e, out down, out held); }
        else if (down != null && down.Right == e.Right) {
          if (Math.Abs(e.At.X - down.At.X) > 8 || Math.Abs(e.At.Y - down.At.Y) > 8) Gap(down.Window, "drag");
          else if (before != null && !e.Right && !before.Right && before.Window == down.Window && down.Time - before.Time <= SystemInformation.DoubleClickTime && Math.Abs(down.At.X - before.At.X) <= 4 && Math.Abs(down.At.Y - before.At.Y) <= 4) { Step("double", last, null); before = null; }
          else { if (held != null) Step(e.Right ? "right" : "click", held, null); else Gap(down.Window, "unnamed"); before = held != null ? down : null; last = held; }
          down = null; stale = true;
        }
      } catch (Exception) { } // it went away, or that program does not say
    }
    ui.Invoke((Action)delegate { Win.UnhookWindowsHookEx(teachMouse); Win.UnhookWindowsHookEx(teachKey); teachMouse = teachKey = IntPtr.Zero; teachNote.Hide(); });
    field = null; snap = null; secretAt = null; items = new Dictionary<int, Item>(); lock (seen) seen.Clear(); teaching = false;
    if (esc) Send(new Dictionary<string, object> { { "event", "watch_end" } });
  }
  // The desktop and the taskbar: that is switching programs, which the replay does by itself
  static bool Shell(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); string c = s.ToString(); return c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c == "Progman" || c == "WorkerW" || c == "XamlExplorerHostIslandWindow"; }
  static string AppOf(IntPtr h) { uint pid; string app = Proc(h, out pid); if (app.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) app = Inner(h) ?? app; return app; }
  static bool Own(IntPtr h) { uint pid; Win.GetWindowThreadProcessId(h, out pid); return pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id; }
  // Whether this window may be watched: asked of the agent, once for each window and title. No answer is a no.
  static bool May(IntPtr h) {
    if (h == IntPtr.Zero || !Win.IsWindow(h) || Own(h)) return false;
    long key = h.ToInt64(); string title = Title(h); Verdict v;
    lock (verdicts) { if (verdicts.TryGetValue(key, out v) && v.Title == title && v.Name != null) return v.Ok; verdicts[key] = v = new Verdict { App = AppOf(h), Title = title }; }
    judged.Reset(); Send(new Dictionary<string, object> { { "event", "watch_may" }, { "window", key }, { "app", v.App }, { "title", title } });
    for (int i = 0; i < 4 && v.Name == null; i++) judged.WaitOne(400);
    return v.Name != null && v.Ok;
  }
  // Between the person's steps: what the notch says, what the field in front holds, and a fresh list of that window for telling places apart
  static void Glance(bool rested) {
    IntPtr h = Win.GetForegroundWindow(); if (h == IntPtr.Zero || Own(h)) return;
    string off = null; if (!Shell(h) && !May(h)) { Verdict v; lock (verdicts) verdicts.TryGetValue(h.ToInt64(), out v); off = Title(h).IndexOf("JARVIS", StringComparison.OrdinalIgnoreCase) >= 0 ? "JARVIS" : v != null && !string.IsNullOrEmpty(v.Name) ? v.Name : "this program"; }
    string now = taught + " " + off + " " + Screen.FromHandle(h).DeviceName; if (now != noted) { noted = now; int n = taught; ui.BeginInvoke((Action)delegate { if (teaching && teachMouse != IntPtr.Zero) Say(n, off, h); }); }
    if (off != null || Shell(h)) { Flush(false); field = null; return; }
    Focus(h);
    if (rested && (stale || snapOf != h)) Snapshot(h);
  }
  static void Snapshot(IntPtr h) { items = new Dictionary<int, Item>(); Walk(h, Box(h), new List<object>()); snap = items; snapOf = h; stale = false; }

  // ---- what a thing is
  static Thing Describe(AutomationElement e, IntPtr h) {
    var c = e.Current; string name = Clean(c.Name); if (name.Length == 0) name = Clean(c.HelpText);
    var t = new Thing { El = e, Window = h, App = AppOf(h), Title = Title(h), Role = c.ControlType.ProgrammaticName.Replace("ControlType.", ""), Name = name };
    Place(t); return t;
  }
  // Which one it is among things of the same role and name, counted in the very list the replay will look in
  static void Place(Thing t) {
    for (int go = 0; go < 2; go++) {
      if (go == 1 || snap == null || snapOf != t.Window) Snapshot(t.Window);
      int of = 0, nth = 0;
      for (int i = 1; i <= snap.Count; i++) { Item it; if (!snap.TryGetValue(i, out it) || it.Role != t.Role || it.Name != t.Name) continue; of++; try { if (Automation.Compare(it.El, t.El)) nth = of; } catch (ElementNotAvailableException) { } }
      t.Of = of; t.Nth = nth; if (nth > 0) return;
    }
  }
  static bool Usable(AutomationElement e) {
    string role = e.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); object p;
    return TAKES.Contains(role) || (role != "Text" && e.TryGetCurrentPattern(InvokePattern.Pattern, out p));
  }
  // The button went down: what lies there is read now, before the program has answered
  static void Pressed(Seen e, out Seen down, out Thing held) {
    down = null; held = null;
    var x = AutomationElement.FromPoint(new System.Windows.Point(e.At.X, e.At.Y)); if (x == null || x.Current.ProcessId == System.Diagnostics.Process.GetCurrentProcess().Id) return;
    AutomationElement pick = null; var up = x;
    for (int i = 0; up != null && i < 5; i++) { if (up.Current.IsPassword) { Secret(e.Window, up); return; } if (pick == null && Usable(up)) pick = up; up = TreeWalker.ControlViewWalker.GetParent(up); }
    // a click in the field being written in only moves the cursor
    if (field != null && pick != null && (field.Thing.Role == "Edit" || field.Thing.Role == "Document") && Automation.Compare(pick, field.Thing.El)) return;
    Flush(false); if (field != null) field.Sent = true; // the click may send what is written, and the program then empties the field
    down = e; if (pick != null) held = Describe(pick, e.Window);
  }
  static string Read(AutomationElement e) { object p; if (!e.TryGetCurrentPattern(ValuePattern.Pattern, out p) || ((ValuePattern)p).Current.IsReadOnly) return null; return ((ValuePattern)p).Current.Value ?? ""; }
  // Follows the field that has the keyboard. True when that is a password field, which is never read.
  static bool Focus(IntPtr h) {
    var f = AutomationElement.FocusedElement; if (f == null || f.Current.ProcessId == System.Diagnostics.Process.GetCurrentProcess().Id || !Belongs(f, h)) return false; // the person may have gone to another program since h was asked about
    if (f.Current.IsPassword) { Flush(false); field = null; Secret(h, f); return true; }
    if (field != null && Automation.Compare(f, field.Thing.El)) {
      string v = Read(f); if (v == null) return false; if (field.Sent && v.Length == 0) field.Was = v; else if (v != field.Last) field.Sent = false; field.Last = v; return false;
    }
    Flush(false); field = null;
    string role = f.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); if (role != "Edit" && role != "ComboBox" && role != "Spinner" && role != "Document") return false;
    string value = Read(f); if (value != null && Win.GetForegroundWindow() == h) field = new Field { Thing = Describe(f, h), Was = value, Last = value };
    return false;
  }
  // The field was left, or Enter pressed: what it holds now, if that is not what it held before
  static void Flush(bool enter) {
    if (field == null) return;
    string v = null; try { if (!field.Thing.El.Current.IsPassword) v = Read(field.Thing.El); else { field = null; return; } } catch (ElementNotAvailableException) { }
    if (v == null || (enter && v.Length == 0) || (field.Sent && v.Length == 0)) v = field.Last;
    if (v == field.Was) return;
    field.Was = field.Last = v;
    if (field.Thing.Role == "Document") Gap(field.Thing.Window, "text"); else Step("type", field.Thing, v); // a whole document is not written back over
  }
  static readonly HashSet<string> EDITS = new HashSet<string> { "delete", "shift+delete", "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z", "ctrl+y", "ctrl+shift+z", "ctrl+delete", "ctrl+backspace", "ctrl+insert", "ctrl+left", "ctrl+right", "ctrl+up", "ctrl+down", "ctrl+home", "ctrl+end", "ctrl+shift+left", "ctrl+shift+right", "ctrl+shift+home", "ctrl+shift+end" };
  static void Key(Seen e) {
    if (Shell(e.Window) || !May(e.Window)) return;
    bool was = secretAt != null && field == null; if (Focus(e.Window) || (was && e.Key == "enter")) return; // nothing that was pressed in a password field
    bool writing = field != null && (field.Thing.Role == "Edit" || field.Thing.Role == "ComboBox" || field.Thing.Role == "Document");
    if (writing && EDITS.Contains(e.Key)) return; // part of what the field will hold
    if (e.Key.EndsWith("enter") || e.Key.EndsWith("tab")) { Flush(e.Key.EndsWith("enter")); if (field != null) field.Sent = true; }
    Send(new Dictionary<string, object> { { "event", "watched" }, { "kind", "key" }, { "app", AppOf(e.Window) }, { "title", Title(e.Window) }, { "key", e.Key } });
  }
  static void Secret(IntPtr h, AutomationElement e) { if (secretAt != null && Automation.Compare(secretAt, e)) return; Flush(false); field = null; secretAt = e; Gap(h, "secret"); }
  static void Gap(IntPtr h, string why) { Send(new Dictionary<string, object> { { "event", "watched" }, { "kind", "gap" }, { "gap", why }, { "app", AppOf(h) }, { "title", Title(h) } }); }
  static void Step(string kind, Thing t, string value) {
    if (t == null) return;
    var r = new Dictionary<string, object> { { "event", "watched" }, { "kind", kind }, { "app", t.App }, { "title", t.Title }, { "role", t.Role }, { "name", t.Name }, { "nth", t.Nth }, { "of", t.Of } };
    if (value != null) r["value"] = value;
    Send(r);
  }
}
