// JARVIS's eyes and hands in Windows programs, and what the person sees of them. One small program per agent (agent/sidecars/desktop-helper.js builds
// it on this computer with the compiler that comes with Windows, and talks to it in lines of JSON).
//   - It reads a window through UI Automation, the list of buttons, fields and texts Windows keeps for screen readers, not through pictures.
//   - It acts through that same list where a program allows it, and with the real mouse and keyboard only where it does not.
//   - Everything it does is drawn on the screen first: a frame around the window, a pointer of its own, a line saying what is being done.
//   - Esc stops it. While the person uses the mouse or keyboard it waits. It notices only that they do and whether it was Esc; no key is kept.
// Which programs it may touch and what needs a question is decided in rules.js and manager.js; here every action checks again that the window is
// the one it was told, so nothing is typed into another program that came to the front.
// Written in C# 5: that is what Windows' own compiler takes.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int W, H; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSE { public int dx, dy; public int data; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSE mi; [FieldOffset(0)] public KEY ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct KBHOOK { public uint vk, scan, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct MHOOK { public POINT pt; public uint data, flags, time; public IntPtr extra; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr m, uint t);
  [DllImport("user32.dll")] public static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string n);
  [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr h, uint a);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
  [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT at, ref SIZE size, IntPtr src, ref POINT from, int key, ref BLEND b, int f);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, out bool v, uint f);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
}

// The drawings. Flat, in the teal of the app; nothing here moves by itself or repeats. Kept apart from the windows so that they can be looked at
// without Windows (tests/desktop).
public static class Art {
  static readonly Color Teal = Color.FromArgb(63, 193, 176), Deep = Color.FromArgb(10, 138, 124), Ink = Color.FromArgb(19, 24, 25), Pale = Color.FromArgb(233, 238, 236), Dim = Color.FromArgb(160, 176, 173), Red = Color.FromArgb(232, 106, 98);
  static Graphics On(Bitmap b) { var g = Graphics.FromImage(b); g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.PixelOffsetMode = PixelOffsetMode.HighQuality; return g; }
  public static GraphicsPath Round(RectangleF r, float rad) {
    var p = new GraphicsPath(); float d = Math.Max(1, Math.Min(rad * 2, Math.Min(r.Width, r.Height)));
    p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
  }
  public static Bitmap Bar(int w, int h, bool stopped) { var b = new Bitmap(Math.Max(1, w), Math.Max(1, h), PixelFormat.Format32bppPArgb); using (var g = Graphics.FromImage(b)) g.Clear(stopped ? Red : Teal); return b; }
  // His pointer: an arrow of the plastic of the app with an atom bonded to it, so it is never taken for the person's own. down: at the click.
  public static Bitmap Pointer(float k, bool down) {
    int s = (int)(44 * k); var b = new Bitmap(s, s, PixelFormat.Format32bppPArgb);
    using (var g = On(b)) {
      g.ScaleTransform(k, k); if (down) { g.TranslateTransform(1.5f, 1.5f); g.ScaleTransform(0.88f, 0.88f); }
      using (var rod = new Pen(Dim, 3)) g.DrawLine(rod, 14, 15, 31, 32);
      using (var a = new SolidBrush(Teal)) using (var e = new Pen(Ink, 1.6f)) { g.FillEllipse(a, 25, 26, 13, 13); g.DrawEllipse(e, 25, 26, 13, 13); }
      var arrow = new[] { new PointF(2, 2), new PointF(8.5f, 23), new PointF(12.8f, 13.2f), new PointF(22.6f, 9) };
      using (var f = new SolidBrush(Deep)) using (var e = new Pen(Color.White, 2) { LineJoin = LineJoin.Round }) { g.DrawPolygon(e, arrow); g.FillPolygon(f, arrow); }
    }
    return b;
  }
  public static Bitmap Target(int w, int h, float k) {
    var b = new Bitmap(Math.Max(8, w), Math.Max(8, h), PixelFormat.Format32bppPArgb);
    using (var g = On(b)) { var r = new RectangleF(1.5f * k, 1.5f * k, b.Width - 3 * k, b.Height - 3 * k); using (var p = Round(r, 6 * k)) using (var f = new SolidBrush(Color.FromArgb(36, Teal))) using (var e = new Pen(Teal, 2.5f * k)) { g.FillPath(f, p); g.DrawPath(e, p); } }
    return b;
  }
  // The line at the foot of the window: who, what, and how to stop it
  public static Bitmap Line(string what, string how, bool stopped, float k) {
    using (var bold = new Font("Segoe UI Semibold", 13 * k, FontStyle.Regular, GraphicsUnit.Pixel)) using (var font = new Font("Segoe UI", 13 * k, FontStyle.Regular, GraphicsUnit.Pixel)) {
      float a, c, d; using (var m = new Bitmap(1, 1)) using (var g = On(m)) { a = g.MeasureString("JARVIS", bold).Width; c = g.MeasureString(what, font, (int)(520 * k), One).Width; d = g.MeasureString(how, font).Width; }
      float pad = 14 * k, dot = 9 * k, gap = 8 * k; int h = (int)(36 * k), w = (int)(pad + dot + gap * 1.75f + a + c + gap * 2 + d + pad);
      var b = new Bitmap(w, h, PixelFormat.Format32bppPArgb);
      using (var g = On(b)) {
        using (var p = Round(new RectangleF(0.5f, 0.5f, w - 1, h - 1), 10 * k)) using (var f = new SolidBrush(Ink)) using (var e = new Pen(Color.FromArgb(70, 84, 82), 1)) { g.FillPath(f, p); g.DrawPath(e, p); }
        float x = pad, y = (h - 18 * k) / 2; using (var f = new SolidBrush(stopped ? Red : Teal)) g.FillEllipse(f, x, (h - dot) / 2, dot, dot); x += dot + gap;
        using (var f = new SolidBrush(stopped ? Red : Teal)) g.DrawString("JARVIS", bold, f, x, y); x += a + gap * 0.75f;
        using (var f = new SolidBrush(Pale)) g.DrawString(what, font, f, new RectangleF(x, y, c + 2, 20 * k), One); x += c + gap * 2;
        using (var f = new SolidBrush(Dim)) g.DrawString(how, font, f, x, y);
      }
      return b;
    }
  }
  static readonly StringFormat One = new StringFormat(StringFormatFlags.NoWrap) { Trimming = StringTrimming.EllipsisCharacter };
  // The numbers of the list on a picture of the window
  public static void Marks(Bitmap b, IEnumerable<KeyValuePair<int, Rectangle>> marks) {
    using (var g = On(b)) using (var font = new Font("Segoe UI Semibold", 12, FontStyle.Regular, GraphicsUnit.Pixel)) using (var f = new SolidBrush(Deep)) using (var white = new SolidBrush(Color.White)) using (var e = new Pen(Teal, 1))
      foreach (var m in marks) { string t = m.Key.ToString(); var s = g.MeasureString(t, font); g.DrawRectangle(e, m.Value); var r = new RectangleF(Math.Max(0, m.Value.X), Math.Max(0, m.Value.Y), s.Width, 15); g.FillRectangle(f, r); g.DrawString(t, font, white, r.X, r.Y - 1); }
  }
}

// One small window with see-through edges that the mouse goes through. Small ones, not one over the whole screen: that would be drawn by the processor
// for every step of the pointer.
class Layer : Form {
  public bool Hidden_ = true; // whether Windows leaves it out of pictures
  public Layer() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true; }
  protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000 | 0x8; return c; } }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Hidden_ = Win.SetWindowDisplayAffinity(Handle, 0x11); }
  public void Put(Bitmap b, int x, int y) {
    IntPtr screen = Win.GetDC(IntPtr.Zero), mem = Win.CreateCompatibleDC(screen), bits = b.GetHbitmap(Color.FromArgb(0)), old = Win.SelectObject(mem, bits);
    try { var at = new Win.POINT { X = x, Y = y }; var size = new Win.SIZE { W = b.Width, H = b.Height }; var zero = new Win.POINT(); var bl = new Win.BLEND { Alpha = 255, Format = 1 }; Win.UpdateLayeredWindow(Handle, screen, ref at, ref size, mem, ref zero, 0, ref bl, 2); }
    finally { Win.SelectObject(mem, old); Win.DeleteObject(bits); Win.DeleteDC(mem); Win.ReleaseDC(IntPtr.Zero, screen); }
    if (!Visible) Show();
    Win.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10);
  }
  public void To(int x, int y) { Win.SetWindowPos(Handle, new IntPtr(-1), x, y, 0, 0, 0x1 | 0x10); }
}

class Overlay {
  readonly Form ui; readonly Layer[] frame = { new Layer(), new Layer(), new Layer(), new Layer() }; readonly Layer pointer = new Layer(), target = new Layer(), line = new Layer();
  Point at; bool shown; float k = 1; readonly System.Windows.Forms.Timer rest = new System.Windows.Forms.Timer { Interval = 45000 };
  public event Action Gone;
  public Overlay(Form ui) { this.ui = ui; rest.Tick += delegate { Hide(); }; }
  void Do(Action a) { if (ui.InvokeRequired) ui.Invoke(a); else a(); }
  public bool Shown { get { return shown; } }
  public void Begin(IntPtr h, Rectangle w, string what, bool stopped) {
    Do(delegate {
      k = Math.Max(1, Win.GetDpiForWindow(h) / 96f); int t = (int)(3 * k);
      using (var b = Art.Bar(w.Width, t, stopped)) { frame[0].Put(b, w.X, w.Y); frame[1].Put(b, w.X, w.Bottom - t); }
      using (var b = Art.Bar(t, w.Height, stopped)) { frame[2].Put(b, w.X, w.Y); frame[3].Put(b, w.Right - t, w.Y); }
      using (var b = Art.Line(what, stopped ? "" : "Esc stops", stopped, k)) { var s = Screen.FromRectangle(w).WorkingArea; line.Put(b, Math.Max(s.X + 8, Math.Min(s.Right - b.Width - 8, w.X + (w.Width - b.Width) / 2)), Math.Max(s.Y + 8, Math.Min(s.Bottom - b.Height - 8, w.Bottom - b.Height - (int)(16 * k)))); }
      if (!shown) { at = new Point(w.X + w.Width / 2, w.Y + w.Height / 2); shown = true; }
      if (stopped) { pointer.Hide(); target.Hide(); }
      rest.Stop(); rest.Interval = stopped ? 2500 : 45000; rest.Start();
    });
  }
  // The pointer goes to the place, slower at the end; the whole way takes a third of a second at most
  public void Go(Rectangle box, Point to, Func<bool> stop) {
    Do(delegate { using (var b = Art.Target(box.Width + (int)(8 * k), box.Height + (int)(8 * k), k)) target.Put(b, box.X - (int)(4 * k), box.Y - (int)(4 * k)); using (var b = Art.Pointer(k, false)) pointer.Put(b, at.X, at.Y); });
    bool moves; if (!Win.SystemParametersInfo(0x1042, 0, out moves, 0)) moves = true; // "Animation effects" off in Windows: it is simply there
    var from = at; double far = Math.Sqrt(Math.Pow(to.X - from.X, 2) + Math.Pow(to.Y - from.Y, 2)); int ms = moves ? (int)Math.Min(340, 120 + far * 0.25) : 0; var c = Stopwatch.StartNew();
    while (c.ElapsedMilliseconds < ms && !stop()) { double p = 1 - Math.Pow(1 - c.ElapsedMilliseconds / (double)ms, 3); int x = (int)(from.X + (to.X - from.X) * p), y = (int)(from.Y + (to.Y - from.Y) * p); Do(delegate { pointer.To(x, y); }); Thread.Sleep(12); }
    at = to; Do(delegate { pointer.To(to.X, to.Y); });
  }
  public void Press() { Do(delegate { using (var b = Art.Pointer(k, true)) pointer.Put(b, at.X, at.Y); }); Thread.Sleep(90); Do(delegate { using (var b = Art.Pointer(k, false)) pointer.Put(b, at.X, at.Y); }); }
  public void Done() { Do(delegate { target.Hide(); }); }
  public void Hide() { Do(delegate { rest.Stop(); if (!shown) return; shown = false; foreach (var f in frame) f.Hide(); pointer.Hide(); target.Hide(); line.Hide(); if (Gone != null) Gone(); }); }
}

class Item { public AutomationElement El; public IntPtr Wnd; public Rectangle Box; public string Name, Role; public bool Password; }
class Refused : Exception { public Refused(string m) : base(m) { } }

public static class JarvisDesktop {
  static Form ui; static Overlay show; static readonly object pipe = new object(); static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 40 };
  static Dictionary<int, Item> items = new Dictionary<int, Item>(); static IntPtr lookedAt;
  static volatile int lastUser, stoppedTurn = -1, turn; static IntPtr mouseHook, keyHook; static Win.HookProc onMouse, onKey; static Win.POINT lastMouse;

  static void Send(object o) { string s = json.Serialize(o); lock (pipe) { Console.Out.WriteLine(s); Console.Out.Flush(); } }

  [STAThread] public static void Main() {
    try { Win.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
    Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)));
    Application.EnableVisualStyles();
    ui = new Form { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, Opacity = 0, Size = new Size(1, 1) }; IntPtr h = ui.Handle;
    show = new Overlay(ui); show.Gone += Unwatch; lastUser = Environment.TickCount - 60000;
    var t = new Thread(Read) { IsBackground = true }; t.SetApartmentState(ApartmentState.MTA); t.Start();
    Application.Run();
  }
  static void Read() {
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)); string l;
    Send(new Dictionary<string, object> { { "event", "ready" } });
    while ((l = input.ReadLine()) != null) {
      object id = null;
      try { var c = json.Deserialize<Dictionary<string, object>>(l); c.TryGetValue("id", out id); var r = Run(c); Send(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "data", r } }); }
      catch (ElementNotAvailableException) { Send(Bad(id, "that is no longer there: look at the window again")); }
      catch (Exception e) { Send(Bad(id, e is Refused ? e.Message : e.GetType().Name + ": " + e.Message)); }
    }
    ui.Invoke((Action)Application.Exit); // the agent is gone
  }
  static Dictionary<string, object> Bad(object id, string why) { return new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", why } }; }
  static string S(Dictionary<string, object> c, string k) { object v; return c.TryGetValue(k, out v) && v != null ? v.ToString() : null; }
  static int I(Dictionary<string, object> c, string k, int or) { object v; return c.TryGetValue(k, out v) && v != null ? Convert.ToInt32(v) : or; }
  static bool B(Dictionary<string, object> c, string k) { object v; return c.TryGetValue(k, out v) && v is bool && (bool)v; }

  static object Run(Dictionary<string, object> c) {
    string what = S(c, "do"); int t = I(c, "turn", -1); if (t >= 0) turn = t;
    if (what == "windows") return Windows();
    if (what == "end") { show.Hide(); items.Clear(); return true; }
    if (t >= 0 && t == stoppedTurn) throw new Refused(STOPPED);
    var h = new IntPtr(Convert.ToInt64(c["window"])); if (!Win.IsWindow(h)) throw new Refused("that window is closed");
    if (what == "look") return Look(h, S(c, "say"), B(c, "picture"));
    if (what == "at") return At(h, I(c, "x", 0), I(c, "y", 0));
    if (what == "act") { Act(c, h); return true; }
    throw new Refused("unknown command");
  }
  const string STOPPED = "The user pressed Esc: they want you to stop using the computer. Do not go on; say what is done and what is not.";
  static bool Stopped { get { return turn == stoppedTurn; } }
  static void Go() { if (Stopped) throw new Refused(STOPPED); }

  // ---- windows
  static string Proc(IntPtr h, out uint pid) { Win.GetWindowThreadProcessId(h, out pid); try { using (var p = Process.GetProcessById((int)pid)) return p.ProcessName; } catch (Exception) { return ""; } } // it just ended
  static Rectangle Box(IntPtr h) { Win.RECT r; if (Win.DwmGetWindowAttribute(h, 9, out r, 16) != 0) Win.GetWindowRect(h, out r); return Rectangle.FromLTRB(r.L, r.T, r.R, r.B); }
  static string Title(IntPtr h) { var s = new StringBuilder(400); Win.GetWindowText(h, s, 400); return s.ToString(); }
  static object Windows() {
    var list = new List<object>(); IntPtr front = Win.GetForegroundWindow(); uint me = (uint)Process.GetCurrentProcess().Id;
    Win.EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!Win.IsWindowVisible(h)) return true; int cloaked; if (Win.DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true; // on another desktop, or asleep
      string title = Title(h); if (title.Length == 0 || (Win.GetWindowLong(h, -20) & 0x80) != 0) return true; uint pid; string proc = Proc(h, out pid); if (pid == me) return true;
      if (proc.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) { string inner = Inner(h); if (inner != null) proc = inner; }
      list.Add(new Dictionary<string, object> { { "window", h.ToInt64() }, { "app", proc }, { "title", title }, { "front", h == front }, { "minimised", Win.IsIconic(h) } }); return true;
    }, IntPtr.Zero);
    return list;
  }
  // A Store app sits in a frame that belongs to Windows: the app is the window inside it
  static string Inner(IntPtr h) { try { uint outer; Win.GetWindowThreadProcessId(h, out outer); foreach (AutomationElement e in AutomationElement.FromHandle(h).FindAll(TreeScope.Children, Condition.TrueCondition)) if (e.Current.ProcessId != outer && e.Current.ProcessId > 0) using (var p = Process.GetProcessById(e.Current.ProcessId)) return p.ProcessName; } catch (Exception) { } return null; }

  static void Front(IntPtr h) {
    if (Win.IsIconic(h)) Win.ShowWindow(h, 9);
    for (int i = 0; i < 6; i++) {
      IntPtr f = Win.GetForegroundWindow(); if (Same(f, h)) return;
      uint x, me = Win.GetCurrentThreadId(), other = Win.GetWindowThreadProcessId(f, out x); bool on = other != me && Win.AttachThreadInput(me, other, true);
      Win.BringWindowToTop(h); Win.SetForegroundWindow(h); if (on) Win.AttachThreadInput(me, other, false); Thread.Sleep(80);
    }
    if (!Same(Win.GetForegroundWindow(), h)) throw new Refused("Windows does not let that window come to the front: ask the user to click on it once");
  }
  // the same window, or a dialog of the same program over it
  static bool Same(IntPtr f, IntPtr h) {
    if (f == h) return true; if (f == IntPtr.Zero) return false; if (Win.GetWindow(f, 4) == h) return true;
    uint a, b; Win.GetWindowThreadProcessId(f, out a); if (Win.GetWindowThreadProcessId(h, out b) == 0 || a != b || a == 0) return false;
    uint x; return !Proc(h, out x).Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase); // all Store apps share that one, so there it says nothing
  }

  // ---- looking
  static readonly HashSet<string> TAKES = new HashSet<string> { "Button", "CheckBox", "ComboBox", "Edit", "Hyperlink", "ListItem", "MenuItem", "RadioButton", "Slider", "Spinner", "SplitButton", "TabItem", "TreeItem", "DataItem", "Document", "HeaderItem" };
  static Dictionary<string, object> Look(IntPtr h, string say, bool picture) {
    if (Win.IsIconic(h)) { Front(h); Thread.Sleep(250); }
    IntPtr top = Win.GetForegroundWindow(); if (top != h && Same(top, h) && Title(top).Length > 0) h = top; // a dialog in front of it is what counts
    var w = Box(h); Watch(); show.Begin(h, w, say ?? "Looking", false);
    var lines = new List<object>(); bool cut = false;
    for (int go = 0; go < 3; go++) { lines.Clear(); items = new Dictionary<int, Item>(); cut = Walk(h, w, lines); if (items.Count > 2 || go == 2) break; Thread.Sleep(500); } // Chromium programs build the list only once somebody asks
    lookedAt = h; uint pid; var r = new Dictionary<string, object> { { "window", h.ToInt64() }, { "app", Proc(h, out pid) }, { "title", Title(h) }, { "items", lines }, { "cut", cut } };
    if (picture) r["picture"] = Picture(h, w);
    return r;
  }
  static bool Walk(IntPtr h, Rectangle w, List<object> lines) {
    var ask = new CacheRequest { TreeScope = TreeScope.Element, TreeFilter = Automation.ControlViewCondition };
    foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.IsKeyboardFocusableProperty, AutomationElement.HelpTextProperty,
      AutomationElement.IsInvokePatternAvailableProperty, ValuePattern.ValueProperty, ValuePattern.IsReadOnlyProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty, ExpandCollapsePattern.ExpandCollapseStateProperty, RangeValuePattern.ValueProperty }) ask.Add(p);
    var clock = Stopwatch.StartNew(); int seen = 0, next = 1; bool cut = false; var said = new HashSet<string>(); var stack = new Stack<KeyValuePair<AutomationElement, int>>();
    AutomationElement root; using (ask.Activate()) root = AutomationElement.FromHandle(h); stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
    while (stack.Count > 0) {
      if (++seen > 2500 || clock.ElapsedMilliseconds > 4000 || lines.Count >= 400) { cut = true; break; }
      var n = stack.Pop(); var e = n.Key; int depth = n.Value;
      if (depth > 0) {
        var c = e.Cached; var r = c.BoundingRectangle; if (c.IsOffscreen && !r.IsEmpty) continue;
        string role = c.ControlType.ProgrammaticName.Replace("ControlType.", ""), name = Clean(c.Name), value = null; var state = new List<string>(); object v;
        if (name.Length == 0) name = Clean(c.HelpText);
        Rectangle box = r.IsEmpty ? Rectangle.Empty : Rectangle.Intersect(Rectangle.FromLTRB((int)r.Left, (int)r.Top, (int)r.Right, (int)r.Bottom), w);
        if (!r.IsEmpty && (box.Width < 2 || box.Height < 2)) continue; // scrolled away
        bool invoke = Equals(e.GetCachedPropertyValue(AutomationElement.IsInvokePatternAvailableProperty), true), takes = TAKES.Contains(role) || (invoke && role != "Text");
        if (takes && box.Width > 1) {
          if (c.IsPassword) value = "(hidden)"; else { v = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true); if (v is string && (string)v != name) value = Clean((string)v, 300); else { v = e.GetCachedPropertyValue(RangeValuePattern.ValueProperty, true); if (v is double) value = Math.Round((double)v, 2).ToString(System.Globalization.CultureInfo.InvariantCulture); } }
          v = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true); if (v is ToggleState) state.Add((ToggleState)v == ToggleState.On ? "on" : (ToggleState)v == ToggleState.Off ? "off" : "partly on");
          v = e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true); if (true.Equals(v)) state.Add("selected");
          v = e.GetCachedPropertyValue(ExpandCollapsePattern.ExpandCollapseStateProperty, true); if (v is ExpandCollapseState && (ExpandCollapseState)v == ExpandCollapseState.Expanded) state.Add("open"); else if (v is ExpandCollapseState && (ExpandCollapseState)v == ExpandCollapseState.Collapsed) state.Add("closed");
          if (!c.IsEnabled) state.Add("greyed out"); if (c.HasKeyboardFocus && role != "Document") state.Add("focused");
          items[next] = new Item { El = e, Wnd = h, Box = box, Name = name, Role = role, Password = c.IsPassword };
          lines.Add(new Dictionary<string, object> { { "ref", next++ }, { "role", role }, { "name", name }, { "value", value }, { "state", state }, { "depth", depth } }); if (name.Length > 0) said.Add(name);
        } else if (name.Length > 0 && (role == "Text" || role == "Group" || role == "Window" || role == "Pane" || role == "List" || role == "Header" || role == "StatusBar") && said.Add(name)) lines.Add(new Dictionary<string, object> { { "role", role }, { "name", name }, { "depth", depth } });
      }
      if (depth < 40) { AutomationElementCollection kids; try { using (ask.Activate()) kids = e.FindAll(TreeScope.Children, Condition.TrueCondition); } catch (ElementNotAvailableException) { continue; } for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], depth + 1)); }
    }
    return cut;
  }
  static string Clean(string s, int max = 160) { if (string.IsNullOrEmpty(s)) return ""; var b = new StringBuilder(); foreach (char ch in s) { if (char.IsWhiteSpace(ch)) { if (b.Length > 0 && b[b.Length - 1] != ' ') b.Append(' '); } else if (!char.IsControl(ch) && !(ch >= '\uE000' && ch <= '\uF8FF')) b.Append(ch); if (b.Length >= max) { b.Append("..."); break; } } return b.ToString().Trim(); }

  // A picture of that window alone, never of what lies beside or over it, with the numbers of the list on it
  static string Picture(IntPtr h, Rectangle w) {
    Win.RECT full; Win.GetWindowRect(h, out full); int fw = Math.Max(1, full.R - full.L), fh = Math.Max(1, full.B - full.T);
    using (var b = new Bitmap(fw, fh, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(b)) { IntPtr dc = g.GetHdc(); try { if (!Win.PrintWindow(h, dc, 2)) throw new Refused("that window cannot be pictured"); } finally { g.ReleaseHdc(dc); } }
      double s = Math.Min(1, 1280.0 / Math.Max(w.Width, w.Height)); int ow = Math.Max(1, (int)(w.Width * s)), oh = Math.Max(1, (int)(w.Height * s));
      using (var o = new Bitmap(ow, oh, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(o)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(b, new Rectangle(0, 0, ow, oh), new Rectangle(w.X - full.L, w.Y - full.T, w.Width, w.Height), GraphicsUnit.Pixel); }
        var marks = new List<KeyValuePair<int, Rectangle>>(); foreach (var i in items) { var r = i.Value.Box; if (i.Value.Password) using (var g = Graphics.FromImage(o)) g.FillRectangle(Brushes.Black, (float)((r.X - w.X) * s), (float)((r.Y - w.Y) * s), (float)(r.Width * s), (float)(r.Height * s)); marks.Add(new KeyValuePair<int, Rectangle>(i.Key, new Rectangle((int)((r.X - w.X) * s), (int)((r.Y - w.Y) * s), (int)(r.Width * s), (int)(r.Height * s)))); }
        Art.Marks(o, marks);
        using (var m = new MemoryStream()) { var q = new EncoderParameters(1); q.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 78L); ImageCodecInfo jpg = null; foreach (var x in ImageCodecInfo.GetImageEncoders()) if (x.MimeType == "image/jpeg") jpg = x; o.Save(m, jpg, q); return Convert.ToBase64String(m.ToArray()); }
      }
    }
  }
  static Point Spot(IntPtr h, int x, int y) { var w = Box(h); if (x < 0 || y < 0 || x > 1000 || y > 1000) throw new Refused("a place in the picture is given from 0 to 1000 across and down"); return new Point(w.X + (int)(w.Width * x / 1000.0), w.Y + (int)(w.Height * y / 1000.0)); }
  // What is at a place in the picture, so that rules.js can judge it like anything else
  static object At(IntPtr h, int x, int y) { var p = Spot(h, x, y); try { var e = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y)); uint pid; Win.GetWindowThreadProcessId(h, out pid); if (e.Current.ProcessId != (int)pid) return null; return new Dictionary<string, object> { { "name", Clean(e.Current.Name) }, { "role", e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") }, { "password", e.Current.IsPassword } }; } catch (ElementNotAvailableException) { return null; } }

  // ---- acting
  static void Act(Dictionary<string, object> c, IntPtr h) {
    string kind = S(c, "kind"), text = S(c, "text"); Item it = null; int n = I(c, "ref", 0);
    if (n > 0) { if (!items.TryGetValue(n, out it) || !Same(it.Wnd, h)) throw new Refused("there is no " + n + " in the list any more: look again"); if (it.Password) throw new Refused("that is a password field: the user fills it in"); if (!it.El.Current.IsEnabled) throw new Refused("that is greyed out and cannot be used now"); }
    var w = Box(h); Watch(); show.Begin(h, w, S(c, "say") ?? "Working", false); Front(h);
    var box = Rectangle.Empty; Point to = Point.Empty;
    if (it != null) {
      object sp; if (it.El.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sp) && !w.Contains(it.Box)) { try { ((ScrollItemPattern)sp).ScrollIntoView(); Thread.Sleep(120); } catch (InvalidOperationException) { } }
      var r = it.El.Current.BoundingRectangle; if (r.IsEmpty) throw new Refused("that is not on the screen now: look again"); box = Rectangle.Intersect(Rectangle.FromLTRB((int)r.Left, (int)r.Top, (int)r.Right, (int)r.Bottom), Box(it.Wnd)); if (box.Width < 1 || box.Height < 1) throw new Refused("that is outside the window now: scroll or look again");
      System.Windows.Point cp; to = it.El.TryGetClickablePoint(out cp) && box.Contains((int)cp.X, (int)cp.Y) ? new Point((int)cp.X, (int)cp.Y) : new Point(box.X + box.Width / 2, box.Y + box.Height / 2);
    } else if (c.ContainsKey("x")) { to = Spot(h, I(c, "x", 0), I(c, "y", 0)); box = new Rectangle(to.X - 14, to.Y - 14, 28, 28); }
    if (!box.IsEmpty) show.Go(box, to, delegate { return Stopped; }); Go();
    try {
      if (kind == "click") { show.Press(); if (it == null || !ByList(it)) Mouse(h, to, 1, false); }
      else if (kind == "double") { show.Press(); Mouse(h, to, 2, false); }
      else if (kind == "right") { show.Press(); Mouse(h, to, 1, true); }
      else if (kind == "type") { show.Press(); Type(h, it, to, text ?? "", B(c, "add")); }
      else if (kind == "key") { Wait(); Check(h); Press(text ?? ""); }
      else if (kind == "scroll") Scroll(h, it, box.IsEmpty ? new Point(w.X + w.Width / 2, w.Y + w.Height / 2) : to, text ?? "down");
      else throw new Refused("unknown action");
    } finally { show.Done(); }
    Thread.Sleep(350);
  }
  // Through the list: the person's own mouse stays where it is. False when this thing does not offer it.
  static bool ByList(Item it) {
    object p; Action a = null;
    if (it.El.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var x = (TogglePattern)p; a = x.Toggle; }
    else if (it.El.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { var x = (InvokePattern)p; a = x.Invoke; }
    else if (it.El.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p) && it.Role != "ListItem" && it.Role != "DataItem") { var x = (SelectionItemPattern)p; a = x.Select; }
    else if (it.El.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) { var x = (ExpandCollapsePattern)p; if (x.Current.ExpandCollapseState == ExpandCollapseState.LeafNode) return false; a = x.Current.ExpandCollapseState == ExpandCollapseState.Expanded ? (Action)x.Collapse : x.Expand; }
    if (a == null) return false;
    Exception bad = null; var t = new Thread(delegate () { try { a(); } catch (Exception e) { bad = e; } }) { IsBackground = true }; t.Start();
    if (!t.Join(2500)) return true; // it opened a dialog and answers only when that is closed
    if (bad is ElementNotAvailableException) throw bad; return bad == null;
  }
  // Before the real mouse or keyboard is used: not while the person uses theirs, and only while the right program is in front
  static void Wait() { int from = Environment.TickCount; while (Environment.TickCount - lastUser < 1200) { Go(); if (Environment.TickCount - from > 20000) throw new Refused("the user is using the mouse or keyboard now: ask them to say when you may go on"); Thread.Sleep(80); } Go(); }
  static void Check(IntPtr h) { Go(); if (!Same(Win.GetForegroundWindow(), h)) throw new Refused("another window came to the front, so nothing more was typed or clicked: look again"); }
  static void Mouse(IntPtr h, Point p, int times, bool right) {
    Wait(); Check(h); var pt = new Win.POINT { X = p.X, Y = p.Y }; IntPtr there = Win.GetAncestor(Win.WindowFromPoint(pt), 2); if (!Same(there, h)) throw new Refused("something else lies over that place: look again");
    Win.POINT old; Win.GetCursorPos(out old); Win.SetCursorPos(p.X, p.Y); Thread.Sleep(40);
    for (int i = 0; i < times; i++) { Input(new[] { M(right ? 8u : 2u, 0), M(right ? 16u : 4u, 0) }); if (i + 1 < times) Thread.Sleep(70); }
    Thread.Sleep(60); if (!right) Win.SetCursorPos(old.X, old.Y);
  }
  static Win.INPUT M(uint flags, int data) { var i = new Win.INPUT { type = 0 }; i.u.mi = new Win.MOUSE { flags = flags, data = data }; return i; }
  static Win.INPUT K(ushort vk, ushort scan, uint flags) { var i = new Win.INPUT { type = 1 }; i.u.ki = new Win.KEY { vk = vk, scan = scan, flags = flags }; return i; }
  static void Input(Win.INPUT[] i) { if (Win.SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(Win.INPUT))) != i.Length) throw new Refused("Windows did not take the input: that program may run as administrator, which JARVIS cannot use"); }

  static void Type(IntPtr h, Item it, Point to, string text, bool add) {
    if (it != null && !add && text.IndexOf('\n') < 0) { // into the field at once, when it takes that
      object p; if (it.El.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly) { try { try { it.El.SetFocus(); } catch (InvalidOperationException) { } ((ValuePattern)p).SetValue(text); Thread.Sleep(80); if (((ValuePattern)p).Current.Value == text) return; } catch (InvalidOperationException) { } }
    }
    if (it != null) { bool on = false; try { it.El.SetFocus(); Thread.Sleep(60); on = it.El.Current.HasKeyboardFocus; } catch (InvalidOperationException) { } if (!on) Mouse(h, to, 1, false); } else if (!to.IsEmpty) Mouse(h, to, 1, false);
    var f = AutomationElement.FocusedElement; if (f != null && f.Current.IsPassword) throw new Refused("that is a password field: the user fills it in");
    Wait(); Check(h); if (it != null && !add) { Press("Ctrl+A"); Thread.Sleep(40); }
    for (int i = 0; i < text.Length; i++) {
      if (i % 12 == 0) { Check(h); Thread.Sleep(15); }
      char ch = text[i]; if (ch == '\r') continue;
      if (ch == '\n' || ch == '\t') { ushort vk = (ushort)(ch == '\n' ? 13 : 9); Input(new[] { K(vk, 0, 0), K(vk, 0, 2) }); } else Input(new[] { K(0, ch, 4), K(0, ch, 6) });
    }
  }
  static readonly Dictionary<string, ushort> KEYS = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase) { { "Enter", 13 }, { "Tab", 9 }, { "Escape", 27 }, { "Esc", 27 }, { "Backspace", 8 }, { "Delete", 46 }, { "Space", 32 }, { "Up", 38 }, { "Down", 40 }, { "Left", 37 }, { "Right", 39 }, { "Home", 36 }, { "End", 35 }, { "PageUp", 33 }, { "PageDown", 34 }, { "Insert", 45 }, { "Ctrl", 17 }, { "Shift", 16 }, { "Alt", 18 } };
  static void Press(string combo) {
    var down = new List<Win.INPUT>(); var up = new List<Win.INPUT>();
    foreach (var raw in combo.Split('+')) {
      string s = raw.Trim(); ushort vk; int fn; if (KEYS.TryGetValue(s, out vk)) { } else if (s.Length == 1 && char.IsLetterOrDigit(s[0]) && s[0] < 128) vk = (ushort)char.ToUpperInvariant(s[0]); else if (s.Length > 1 && (s[0] == 'F' || s[0] == 'f') && int.TryParse(s.Substring(1), out fn) && fn >= 1 && fn <= 12) vk = (ushort)(111 + fn); else throw new Refused("unknown key " + s);
      uint ext = vk >= 33 && vk <= 46 ? 1u : 0u; down.Add(K(vk, 0, ext)); up.Insert(0, K(vk, 0, ext | 2));
    }
    down.AddRange(up); Input(down.ToArray());
  }
  static void Scroll(IntPtr h, Item it, Point at, string way) {
    bool up = way == "up", side = way == "left" || way == "right"; AutomationElement e = it != null ? it.El : null; if (e == null) { try { e = AutomationElement.FromPoint(new System.Windows.Point(at.X, at.Y)); } catch (ElementNotAvailableException) { } }
    for (int i = 0; e != null && i < 12; i++) { // the thing itself or what it lies in
      object p; if (e.TryGetCurrentPattern(ScrollPattern.Pattern, out p)) { var s = (ScrollPattern)p; if (side ? s.Current.HorizontallyScrollable : s.Current.VerticallyScrollable) { try { if (side) s.ScrollHorizontal(way == "left" ? ScrollAmount.LargeDecrement : ScrollAmount.LargeIncrement); else s.ScrollVertical(up ? ScrollAmount.LargeDecrement : ScrollAmount.LargeIncrement); return; } catch (InvalidOperationException) { } } }
      e = TreeWalker.ControlViewWalker.GetParent(e);
    }
    Wait(); Check(h); Win.POINT old; Win.GetCursorPos(out old); Win.SetCursorPos(at.X, at.Y); Thread.Sleep(30); Input(new[] { M(side ? 0x1000u : 0x800u, way == "up" || way == "right" ? 480 : -480) }); Thread.Sleep(120); Win.SetCursorPos(old.X, old.Y);
  }

  // ---- the person: Esc, and whether they are using the mouse or keyboard. Only while something is shown on the screen.
  static void Watch() {
    ui.Invoke((Action)delegate {
      if (keyHook != IntPtr.Zero) return;
      onMouse = delegate (int code, IntPtr w, IntPtr l) {
        if (code >= 0) { var m = (Win.MHOOK)Marshal.PtrToStructure(l, typeof(Win.MHOOK)); if ((m.flags & 3) == 0) { bool moved = Math.Abs(m.pt.X - lastMouse.X) + Math.Abs(m.pt.Y - lastMouse.Y) > 3; if (w.ToInt32() != 0x200 || moved) lastUser = Environment.TickCount; lastMouse = m.pt; } }
        return Win.CallNextHookEx(mouseHook, code, w, l);
      };
      onKey = delegate (int code, IntPtr w, IntPtr l) {
        if (code >= 0) { var x = (Win.KBHOOK)Marshal.PtrToStructure(l, typeof(Win.KBHOOK)); if ((x.flags & 0x12) == 0) { lastUser = Environment.TickCount; if (x.vk == 27 && show.Shown) { if (w.ToInt32() == 0x100 && !Stopped) { stoppedTurn = turn; Send(new Dictionary<string, object> { { "event", "stopped" }, { "turn", turn } }); IntPtr h = lookedAt; ui.BeginInvoke((Action)delegate { if (Win.IsWindow(h)) show.Begin(h, Box(h), "Stopped", true); }); } return new IntPtr(1); } } }
        return Win.CallNextHookEx(keyHook, code, w, l);
      };
      Win.GetCursorPos(out lastMouse); IntPtr mod = Win.GetModuleHandle(null); mouseHook = Win.SetWindowsHookEx(14, onMouse, mod, 0); keyHook = Win.SetWindowsHookEx(13, onKey, mod, 0);
    });
  }
  static void Unwatch() { if (keyHook != IntPtr.Zero) Win.UnhookWindowsHookEx(keyHook); if (mouseHook != IntPtr.Zero) Win.UnhookWindowsHookEx(mouseHook); keyHook = mouseHook = IntPtr.Zero; }
}
