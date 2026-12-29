// JARVIS's eyes and hands in Windows programs, and what the person sees of them. One small program per agent (agent/sidecars/desktop-helper.js builds
// it on this computer with the compiler that comes with Windows, and talks to it in lines of JSON).
//   - It reads a window through UI Automation, the list of buttons, fields and texts Windows keeps for screen readers, not through pictures.
//   - It acts through that same list where a program allows it, and with the real mouse and keyboard only where it does not.
//   - Everything it does is drawn on the screen first: a line around the window, a pointer of its own, and a notch at the edge of the screen that says it.
//   - Esc stops it. While the person uses the mouse or keyboard it waits. It notices only that they do and whether it was Esc; no key is kept.
// Which programs it may touch and what needs a question is decided in rules.js and manager.js; here every action checks again that the window is
// the one it was told, so nothing is typed into another program that came to the front.
// Larger parts of their own stand in other .cs files of this folder (partial classes); they are built together.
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
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  public delegate bool ChildProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, ChildProc f, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUT { public uint size, time; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUT i);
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

// The drawings, in the hand of Jarvis Mode (src/ui/jarvis-mode.css): its notch, its thin lines, a word for the state and a quiet hint. Carbon in
// light and dark alike, as the rail of the app is, since it lies over windows of any colour. Flat; nothing moves by itself or repeats. Kept apart
// from the windows so that they can be looked at without Windows (tests/desktop/preview.cs). Colours: the dark values of src/nodes/tokens.css.
public enum Mood { Working, Asking, Stopped }
public static partial class Art {
  static readonly Color Bg = Color.FromArgb(18, 23, 24), Line = Color.FromArgb(54, 66, 68), Text = Color.FromArgb(233, 239, 237), Text2 = Color.FromArgb(179, 192, 190), Text3 = Color.FromArgb(148, 163, 161), Teal = Color.FromArgb(63, 193, 176);
  static Color Of(Mood m) { return SystemInformation.HighContrast ? SystemColors.Highlight : m == Mood.Stopped ? Text3 : Teal; } // stopping is the person's choice and no fault, so it is grey and not red
  static Color Hc(Color c, Color high) { return SystemInformation.HighContrast ? high : c; }
  static Graphics On(Bitmap b) { var g = Graphics.FromImage(b); g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.PixelOffsetMode = PixelOffsetMode.HighQuality; return g; }
  static Bitmap New(float w, float h) { return new Bitmap(Math.Max(1, (int)Math.Ceiling(w)), Math.Max(1, (int)Math.Ceiling(h)), PixelFormat.Format32bppPArgb); }
  public static GraphicsPath Round(RectangleF r, float rad) {
    var p = new GraphicsPath(); float d = Math.Max(1, Math.Min(rad * 2, Math.Min(r.Width, r.Height)));
    p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
  }
  // cubic-bezier as in the app: --ease-out for what arrives, --ease-move for what is on the screen and goes elsewhere
  public static double Ease(double t, double x1, double y1, double x2, double y2) { double a = 0, b = 1, u = t; for (int i = 0; i < 24; i++) { u = (a + b) / 2; double x = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u; if (x < t) a = u; else b = u; } return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u; }
  public static double Arrive(double t) { return t >= 1 ? 1 : Ease(t, 0.16, 1, 0.3, 1); }
  public static double Move(double t) { return t >= 1 ? 1 : Ease(t, 0.45, 0, 0.15, 1); }

  // The line around the window he uses: a side, and a corner with the roundness of the window itself. Teal outside and a thin dark line inside it,
  // since teal alone is too faint on a white window. edge: 0 top, 1 bottom, 2 left, 3 right
  public static Bitmap Side(int w, int h, int edge, int t, Mood m) {
    var b = New(w, h); using (var g = Graphics.FromImage(b)) { g.Clear(Under); using (var f = new SolidBrush(Of(m))) g.FillRectangle(f, edge == 3 ? w - t : 0, edge == 1 ? h - t : 0, edge < 2 ? w : t, edge < 2 ? t : h); } return b;
  }
  static Color Under { get { return SystemInformation.HighContrast ? SystemColors.Window : Color.FromArgb(170, Bg); } }
  // worked out dot by dot, so it meets the sides exactly at every size. all: teal and dark together; square: for a window that fills the screen
  public static Bitmap Corner(int rad, int t, int all, bool square, int which, Mood m) {
    var b = New(rad, rad); Color c = Of(m), u = Under; for (int x = 0; x < rad; x++) for (int y = 0; y < rad; y++) {
      double dx = which % 2 == 0 ? rad - x - 0.5 : x + 0.5, dy = which < 2 ? rad - y - 0.5 : y + 0.5, d = square ? Math.Max(dx, dy) : Math.Sqrt(dx * dx + dy * dy);
      double on = Clip(rad - d + 0.5), teal = on * Clip(d - (rad - t) + 0.5), dark = on * Clip(d - (rad - all) + 0.5) - teal; if (teal + dark <= 0) continue;
      double au = u.A / 255.0 * Math.Max(0, dark), a = teal + au; b.SetPixel(x, y, Color.FromArgb((int)(255 * Math.Min(1, a)), (int)((c.R * teal + u.R * au) / a), (int)((c.G * teal + u.G * au) / a), (int)((c.B * teal + u.B * au) / a)));
    } return b;
  }
  static double Clip(double v) { return Math.Max(0, Math.Min(1, v)); }
  // His pointer: one flat arrow in teal, with a dark rim and a light one, so it is seen on any window and never taken for the person's own
  public static Bitmap Pointer(float k, float size) {
    var b = New(34 * k, 34 * k); using (var g = On(b)) {
      g.ScaleTransform(k * size, k * size); var a = new[] { new PointF(4, 4), new PointF(11.4f, 27), new PointF(16, 16), new PointF(27, 11.4f) };
      using (var light = new Pen(Color.FromArgb(210, 255, 255, 255), 5.5f) { LineJoin = LineJoin.Round }) using (var dark = new Pen(Bg, 3) { LineJoin = LineJoin.Round }) using (var body = new Pen(Of(Mood.Working), 1) { LineJoin = LineJoin.Round }) using (var f = new SolidBrush(Of(Mood.Working))) { g.DrawPolygon(light, a); g.DrawPolygon(dark, a); g.FillPolygon(f, a); g.DrawPolygon(body, a); }
    } return b;
  }
  // The thing he is about to use; dashed while he waits for the person's yes, as a waiting disc in Jarvis Mode
  public static Bitmap Target(int w, int h, float k, Mood m) {
    var b = New(Math.Max(8, w), Math.Max(8, h)); using (var g = On(b)) using (var p = Round(new RectangleF(1.5f * k, 1.5f * k, b.Width - 3 * k, b.Height - 3 * k), 8 * k)) using (var under = new Pen(Color.FromArgb(150, Bg), 3 * k)) using (var e = new Pen(Of(m), 2 * k)) { if (m == Mood.Asking) e.DashPattern = new[] { 3f, 2f }; g.DrawPath(under, p); g.DrawPath(e, p); }
    return b;
  }
  // One ring that opens at the press and is gone. p: 0 to 1
  public static Bitmap Ring(float k, double p) { var b = New(56 * k, 56 * k); using (var g = On(b)) using (var e = new Pen(Color.FromArgb((int)(230 * (1 - p)), Of(Mood.Working)), (float)(2.5 - p) * k)) { float r = (float)(5 + 20 * p) * k, c = 28 * k; g.DrawEllipse(e, c - r, c - r, 2 * r, 2 * r); } return b; }

  static Font Face(float px) { foreach (var n in new[] { "Segoe UI Variable Text", "Segoe UI" }) { var f = new Font(n, px, FontStyle.Regular, GraphicsUnit.Pixel); if (f.Name == n) return f; f.Dispose(); } return new Font(FontFamily.GenericSansSerif, px, FontStyle.Regular, GraphicsUnit.Pixel); }
  static readonly StringFormat Tight = new StringFormat(StringFormat.GenericTypographic) { FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.MeasureTrailingSpaces, Trimming = StringTrimming.EllipsisCharacter };
  // The notch: at the edge of the screen, always the same place. State mark, program, what he does, and how to stop him. foot: hanging from below,
  // for when he works at the top. t: the person's text size in Windows, up to 2.25. job: a task list, shown as a second row while some of it is open.
  public static Bitmap Notch(string app, string what, string key, string hint, Mood m, bool foot, float k, float t, Job job = null) {
    float z = k * t; using (var font = Face(13 * z)) {
      Func<string, float, float> wide = delegate (string x, float max) { if (string.IsNullOrEmpty(x)) return 0; using (var one = new Bitmap(1, 1)) using (var g = On(one)) return Math.Min(max, (float)Math.Ceiling(g.MeasureString(x, font, new SizeF(4000, 100), Tight).Width) + 1); };
      float a = wide(app, 160 * z), c = wide(what, 340 * z), e1 = wide(key, 200 * z), e2 = wide(hint, 200 * z), side = 28 * z, dot = 8 * z, gap = 8 * z, far = 24 * z;
      float w = side + dot + gap + a + (a > 0 ? gap : 0) + c + (e1 + e2 > 0 ? far : 0) + e1 + (e1 > 0 && e2 > 0 ? 4 * z : 0) + e2 + side, h = 36 * z; w = Math.Max(w, 176 * z);
      bool list = job != null && job.Open; if (list) { w = Math.Max(w, RowWidth(job, z) + 2 * side); h += 18 * z; }
      var b = New(w, h); using (var g = On(b)) {
        w = b.Width; h = b.Height; float sh = 19.5f * z, cut = 9 * z, o = 0.5f * k; Func<float, float> y = delegate (float v) { return foot ? h - v : v; };
        var body = new[] { new PointF(o, y(0)), new PointF(o, y(sh)), new PointF(cut, y(h - o)), new PointF(w - cut, y(h - o)), new PointF(w - o, y(sh)), new PointF(w - o, y(0)) };
        using (var f = new SolidBrush(Hc(Bg, SystemColors.Window))) g.FillPolygon(f, body); using (var e = new Pen(Hc(Line, SystemColors.WindowText), Math.Max(1, k)) { LineJoin = LineJoin.Round }) g.DrawLines(e, body);
        float x = side, mid = 18 * z, top = mid - 9 * z; Action<string, float, Color> put = delegate (string s, float room, Color col) { if (room <= 0) return; using (var f = new SolidBrush(Hc(col, SystemColors.WindowText))) g.DrawString(s, font, f, new RectangleF(x, top, room + 1, 20 * z), Tight); };
        using (var f = new SolidBrush(Of(m))) using (var e = new Pen(Of(m), 1.75f * z) { StartCap = LineCap.Round, EndCap = LineCap.Round }) { // each state has its own shape, not only its colour
          if (m == Mood.Working) g.FillEllipse(f, x, mid - dot / 2, dot, dot); else if (m == Mood.Asking) { e.StartCap = e.EndCap = LineCap.Flat; e.DashPattern = new[] { 1.5f, 0.95f }; g.DrawEllipse(e, x, mid - dot / 2, dot, dot); } else g.FillRectangle(f, x + 0.5f * z, mid - 3.5f * z, 7 * z, 7 * z); // the square of the stop button
        }
        x += dot + gap; put(app, a, Text); x += a + (a > 0 ? gap : 0); put(what, c, a > 0 ? Text2 : Text); x = w - side - e2 - (e1 > 0 && e2 > 0 ? 4 * z : 0) - e1; put(key, e1, Text2); x = w - side - e2; put(hint, e2, Text3);
        if (list) Row(g, job, side, w - side, 39 * z, z);
      } return b;
    }
  }
  // The question itself, beside his pointer: what he wants, why he asks, the words he would type, and the two buttons. over: the button under the
  // mouse (0 no, 1 yes), keys: where the buttons are in the picture.
  public static Bitmap Card(string title, string note, string quote, string yes, string no, int over, bool down, float k, float t, out Rectangle[] keys) {
    float z = k * t, pad = 16 * z, tall = 32 * z; using (var head = Face(14.5f * z)) using (var font = Face(13 * z)) using (var wrap = new StringFormat(StringFormat.GenericTypographic) { FormatFlags = StringFormatFlags.LineLimit, Trimming = StringTrimming.None }) {
      SizeF n, y; float w, h1, h2, h3; bool q = !string.IsNullOrEmpty(quote);
      using (var one = new Bitmap(1, 1)) using (var g = On(one)) {
        n = g.MeasureString(no, font, 4000, Tight); y = g.MeasureString(yes, font, 4000, Tight); n.Width = (float)Math.Ceiling(n.Width) + 28 * z; y.Width = (float)Math.Ceiling(y.Width) + 28 * z;
        w = Math.Max(304 * z, n.Width + y.Width + 8 * z + 2 * pad); int room = (int)(w - 2 * pad);
        h1 = (float)Math.Ceiling(g.MeasureString(title, head, room, wrap).Height); h2 = (float)Math.Ceiling(g.MeasureString(note, font, room, wrap).Height); h3 = q ? (float)Math.Ceiling(g.MeasureString(quote, font, room - (int)(20 * z), wrap).Height) + 16 * z : 0;
      }
      float a = pad + h1 + 6 * z, c = a + h2 + (q ? 12 * z : 0), e0 = c + h3 + 16 * z; var b = New(w, e0 + tall + pad); w = b.Width;
      var ky = new RectangleF(w - pad - y.Width, e0, y.Width, tall); var kn = new RectangleF(ky.X - 8 * z - n.Width, e0, n.Width, tall); keys = new[] { Rectangle.Round(kn), Rectangle.Round(ky) };
      Color ink = Hc(Text, SystemColors.WindowText), face = Hc(Bg, SystemColors.Window), edge = Hc(Line, SystemColors.WindowText), fill = Of(Mood.Asking);
      using (var g = On(b)) using (var line = new Pen(edge, Math.Max(1, k))) using (var bg = new SolidBrush(face)) using (var s1 = new SolidBrush(ink)) using (var s2 = new SolidBrush(Hc(Text2, SystemColors.WindowText))) using (var mid = new StringFormat(Tight) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center }) {
        float o = line.Width / 2; using (var p = Round(new RectangleF(o, o, w - 2 * o, b.Height - 2 * o), 12 * k)) { g.FillPath(bg, p); g.DrawPath(line, p); }
        g.DrawString(title, head, s1, new RectangleF(pad, pad, w - 2 * pad, h1 + 2), wrap); g.DrawString(note, font, s2, new RectangleF(pad, a, w - 2 * pad, h2 + 2), wrap);
        if (q) { using (var p = Round(new RectangleF(pad, c, w - 2 * pad, h3), 8 * k)) g.DrawPath(line, p); g.DrawString(quote, font, s1, new RectangleF(pad + 10 * z, c + 8 * z, w - 2 * pad - 20 * z, h3), wrap); }
        using (var p = Round(kn, 8 * k)) { if (over == 0) using (var f = new SolidBrush(SystemInformation.HighContrast ? face : down ? Color.FromArgb(28, 35, 36) : Color.FromArgb(38, 47, 49))) g.FillPath(f, p); g.DrawPath(line, p); }
        using (var p = Round(ky, 8 * k)) using (var f = new SolidBrush(over != 1 || SystemInformation.HighContrast ? fill : down ? Color.FromArgb(52, 168, 153) : Color.FromArgb(96, 212, 197))) g.FillPath(f, p);
        g.DrawString(no, font, s1, kn, mid); using (var f = new SolidBrush(SystemInformation.HighContrast ? SystemColors.HighlightText : Bg)) g.DrawString(yes, font, f, ky, mid);
      } return b;
    }
  }
  // Where his pointer stands while he asks: at the lower right of a small thing, so that its word can still be read
  public static Point Rest(Rectangle r) { return r.Width > 200 || r.Height > 120 ? new Point(r.X + r.Width / 2, r.Y + r.Height / 2) : new Point(r.Right - Math.Min(12, r.Width / 5), r.Bottom - Math.Min(9, r.Height / 3)); }
  // Where the question goes: next to the thing or, when that is large, next to the pointer; whole on the screen, over neither the thing nor the notch
  public static Point Beside(Rectangle thing, Point tip, Size c, Rectangle s, Rectangle notch, float k) {
    int gap = (int)(12 * k), arrow = (int)(26 * k); bool wide = thing.Width > 200 * k, tall = thing.Height > 120 * k;
    var r = new Rectangle(wide ? tip.X : thing.X, tall ? tip.Y : thing.Y, wide ? arrow : Math.Max(thing.Width, tip.X + arrow - thing.X), tall ? arrow : Math.Max(thing.Height, tip.Y + arrow - thing.Y));
    Func<int, int, int, int> fit = delegate (int v, int lo, int hi) { return Math.Max(lo, Math.Min(hi, v)); }; int x = fit(r.X, s.X + gap, s.Right - c.Width - gap), y = fit(r.Y - (int)(12 * k), s.Y + gap, s.Bottom - c.Height - gap);
    Point right = new Point(r.Right + gap, y), left = new Point(r.X - gap - c.Width, y), below = new Point(x, r.Bottom + gap), above = new Point(x, r.Y - gap - c.Height);
    foreach (var p in wide && !tall ? new[] { below, above, right, left } : new[] { right, left, below, above }) { var q = new Rectangle(p, c); if (s.Contains(q) && !q.IntersectsWith(notch)) return p; }
    return new Point(x, y);
  }
  // The part of a window around the thing a question is about, so that it can be read on a phone too, and no more of the window is shown than that
  public static Rectangle Near(Rectangle thing, Rectangle w) {
    int vw = Math.Min(w.Width, Math.Max(720, (int)(thing.Width * 1.6))), vh = Math.Min(w.Height, Math.Max((int)(vw * 0.5), (int)(thing.Height * 1.6)));
    return new Rectangle(Math.Max(w.X, Math.Min(w.Right - vw, thing.X + (thing.Width - vw) / 2)), Math.Max(w.Y, Math.Min(w.Bottom - vh, thing.Y + (thing.Height - vh) / 2)), vw, vh);
  }
  // The numbers of the list on a picture of the window
  public static void Marks(Bitmap b, IEnumerable<KeyValuePair<int, Rectangle>> marks) {
    using (var g = On(b)) using (var font = new Font("Segoe UI Semibold", 12, FontStyle.Regular, GraphicsUnit.Pixel)) using (var f = new SolidBrush(Bg)) using (var white = new SolidBrush(Color.White)) using (var e = new Pen(Teal, 1))
      foreach (var m in marks) { string t = m.Key.ToString(); var s = g.MeasureString(t, font); g.DrawRectangle(e, m.Value); var r = new RectangleF(Math.Max(0, m.Value.X), Math.Max(0, m.Value.Y), s.Width, 15); g.FillRectangle(f, r); g.DrawString(t, font, white, r.X, r.Y - 1); }
  }
}

// One small window with see-through edges that the mouse goes through. Small ones, not one over the whole screen: that would be drawn by the processor
// for every step of the pointer.
class Layer : Form {
  public bool Hidden_ = true; // whether Windows leaves it out of pictures
  public Layer() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true; }
  protected virtual int Through { get { return 0x20; } }
  protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ExStyle |= 0x80000 | Through | 0x80 | 0x08000000 | 0x8; return c; } }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Hidden_ = Win.SetWindowDisplayAffinity(Handle, 0x11); }
  public void Put(Bitmap b, int x, int y, byte alpha = 255) {
    IntPtr screen = Win.GetDC(IntPtr.Zero), mem = Win.CreateCompatibleDC(screen), bits = b.GetHbitmap(Color.FromArgb(0)), old = Win.SelectObject(mem, bits);
    try { var at = new Win.POINT { X = x, Y = y }; var size = new Win.SIZE { W = b.Width, H = b.Height }; var zero = new Win.POINT(); var bl = new Win.BLEND { Alpha = alpha, Format = 1 }; Win.UpdateLayeredWindow(Handle, screen, ref at, ref size, mem, ref zero, 0, ref bl, 2); }
    finally { Win.SelectObject(mem, old); Win.DeleteObject(bits); Win.DeleteDC(mem); Win.ReleaseDC(IntPtr.Zero, screen); }
    if (!Visible) Show();
    Win.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10);
  }
  public void To(int x, int y) { Win.SetWindowPos(Handle, new IntPtr(-1), x, y, 0, 0, 0x1 | 0x10); }
}

// The question beside his pointer. The one window here that takes the mouse, and it never takes the keyboard from the program under it. A yes counts
// only from a real press of the mouse: not one that a program made (his own included), and not one that was already on its way when the card appeared.
class Card : Layer {
  public Func<Rectangle, bool> Real; public Action<bool> Answer; public Func<int, bool, KeyValuePair<Bitmap, Rectangle[]>> Paint_;
  Rectangle[] keys = new Rectangle[0]; int over = -1, down = -1; readonly Stopwatch since = new Stopwatch();
  protected override int Through { get { return 0; } }
  protected override void WndProc(ref Message m) { if (m.Msg == 0x21) { m.Result = new IntPtr(3); return; } base.WndProc(ref m); } // a click does not bring it to the front
  public Size Measure() { over = down = -1; var p = Paint_(-1, false); keys = p.Value; using (p.Key) return p.Key.Size; }
  public void Ask(int x, int y) { Location = new Point(x, y); since.Reset(); since.Start(); Draw(); }
  void Draw() { var p = Paint_(over, down >= 0 && down == over); keys = p.Value; using (p.Key) Put(p.Key, Left, Top); }
  int At(Point p) { for (int i = 0; i < keys.Length; i++) if (keys[i].Contains(p)) return i; return -1; }
  protected override void OnMouseMove(MouseEventArgs e) { int n = At(e.Location); if (n != over) { over = n; Draw(); } }
  protected override void OnMouseLeave(EventArgs e) { if (over != -1) { over = -1; Draw(); } }
  protected override void OnMouseDown(MouseEventArgs e) { int n = At(e.Location); down = e.Button == MouseButtons.Left && n >= 0 && since.ElapsedMilliseconds > 500 && Real(new Rectangle(Left + keys[n].X, Top + keys[n].Y, keys[n].Width, keys[n].Height)) ? n : -1; over = n; Draw(); }
  protected override void OnMouseUp(MouseEventArgs e) { int n = At(e.Location), was = down; down = -1; if (was >= 0 && was == n) Answer(n == 1); else Draw(); }
}

partial class Overlay {
  readonly Form ui; readonly Layer[] sides = { new Layer(), new Layer(), new Layer(), new Layer() }, corners = { new Layer(), new Layer(), new Layer(), new Layer() }; readonly Layer target = new Layer(), ring = new Layer(), pointer = new Layer(), notch = new Layer(); readonly Card card = new Card();
  readonly System.Windows.Forms.Timer rest = new System.Windows.Forms.Timer { Interval = 45000 }; readonly bool eleven = Build() >= 22000;
  Point at; bool shown, foot, grey; float k = 1, text = 1; IntPtr window; Rectangle box, notchBox; string app = "", what = ""; Mood mood; bool carded;
  public event Action Gone;
  public Overlay(Form ui) { this.ui = ui; rest.Tick += delegate { Hide(); }; }
  static object Reg(string path, string name) { using (var r = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(path)) return r == null ? null : r.GetValue(name); }
  static int Build() { using (var r = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion")) { int n; return r != null && int.TryParse(Convert.ToString(r.GetValue("CurrentBuildNumber")), out n) ? n : 0; } }
  void Do(Action a) { if (ui.InvokeRequired) ui.Invoke(a); else a(); }
  public bool Shown { get { return shown; } }
  static bool Moves { get { bool m; return !Win.SystemParametersInfo(0x1042, 0, out m, 0) || m; } } // "Animation effects" in Windows: off, everything is simply there
  static void Run(int ms, Func<bool> stop, Action<double> frame) { if (!Moves) ms = 0; var c = Stopwatch.StartNew(); while (c.ElapsedMilliseconds < ms && !stop()) { frame(c.ElapsedMilliseconds / (double)ms); Thread.Sleep(12); } frame(1); }
  static bool Never() { return false; }

  // bare: no line around a window, since that window is not in sight
  public void Begin(IntPtr h, Rectangle w, string app, string what, Mood mood, bool bare = false) {
    bool first = !shown; Do(delegate { Drop(); carded = false;
      this.app = app; this.what = what; this.mood = mood; window = h; if (mood != Mood.Working) Unhang(); k = Math.Max(1, Win.GetDpiForWindow(h) / 96f); object t = Reg(@"Software\Microsoft\Accessibility", "TextScaleFactor"); text = t is int ? Math.Max(1, Math.Min(2.25f, (int)t / 100f)) : 1;
      if (first) { foot = false; at = new Point(w.X + w.Width / 2, w.Y + w.Height / 2); shown = true; }
      if (bare) { box = w; foreach (var f in sides) f.Hide(); foreach (var f in corners) f.Hide(); pointer.Hide(); target.Hide(); } else Frame(w); if (mood == Mood.Stopped) { pointer.Hide(); target.Hide(); ring.Hide(); } if (!first) Notch(0);
      rest.Stop(); rest.Interval = mood == Mood.Stopped ? 2500 : mood == Mood.Asking ? 125000 : 45000; rest.Start();
    });
    if (first) { bool m = Moves; Run(200, Never, delegate (double p) { Do(delegate { Notch(1 - Art.Arrive(p)); }); }); } // it comes out of the edge of the screen, once
  }
  void Frame(Rectangle w) {
    if (w == box && sides[0].Visible && mood == Mood.Stopped == grey) return; box = w; grey = mood == Mood.Stopped;
    int t = Math.Max(2, (int)Math.Round(2 * k)), all = t + Math.Max(1, (int)Math.Round(k)); bool square = !eleven || Win.IsZoomed(window); int rad = square ? all : (int)Math.Round(8 * k), across = Math.Max(1, w.Width - 2 * rad), down = Math.Max(1, w.Height - 2 * rad);
    using (var b = Art.Side(across, all, 0, t, mood)) sides[0].Put(b, w.X + rad, w.Y); using (var b = Art.Side(across, all, 1, t, mood)) sides[1].Put(b, w.X + rad, w.Bottom - all);
    using (var b = Art.Side(all, down, 2, t, mood)) sides[2].Put(b, w.X, w.Y + rad); using (var b = Art.Side(all, down, 3, t, mood)) sides[3].Put(b, w.Right - all, w.Y + rad);
    for (int i = 0; i < 4; i++) using (var b = Art.Corner(rad, t, all, square, i, mood)) corners[i].Put(b, i % 2 == 0 ? w.X : w.Right - rad, i < 2 ? w.Y : w.Bottom - rad);
  }
  // away: how much of it is still beyond the edge of the screen
  void Notch(double away) {
    var s = Screen.FromRectangle(box).WorkingArea; bool esc = mood == Mood.Working || carded; string key = esc ? "Esc" : "", hint = esc ? "stop" : mood == Mood.Asking ? "Answer in JARVIS" : "Write to go on";
    using (var b = Art.Notch(app, what, key, hint, mood, foot, k, text, job)) { int y = foot ? s.Bottom - b.Height + (int)(b.Height * away) : s.Y - (int)(b.Height * away); notchBox = new Rectangle(s.X + (s.Width - b.Width) / 2, y, b.Width, b.Height); notch.Put(b, notchBox.X, y); }
  }
  public void Say(string what) { Do(delegate { if (!shown || mood == Mood.Stopped) return; Drop(); carded = false; this.what = what; mood = Mood.Working; target.Hide(); aim = Rectangle.Empty; Notch(0); }); }
  void Drop() { card.Hide(); }
  // The question, next to the thing it is about; under the notch when there is no such thing in sight
  public void Question(string title, string note, string quote, string yes, string no, Rectangle thing, Func<Rectangle, bool> real, Action<bool> answer) {
    Do(delegate {
      carded = true; Unhang(); Notch(0); card.Real = real; card.Answer = delegate (bool ok) { Drop(); answer(ok); Say("Thinking"); };
      card.Paint_ = delegate (int over, bool down) { Rectangle[] keys; var b = Art.Card(title, note, quote, yes, no, over, down, k, text, out keys); return new KeyValuePair<Bitmap, Rectangle[]>(b, keys); };
      var c = card.Measure(); var s = Screen.FromRectangle(box).WorkingArea; int gap = (int)(8 * k);
      var p = thing.IsEmpty ? new Point(s.X + (s.Width - c.Width) / 2, foot ? notchBox.Y - gap - c.Height : notchBox.Bottom + gap) : Art.Beside(thing, at, c, Screen.FromRectangle(thing).WorkingArea, notchBox, k); card.Ask(p.X, p.Y);
    });
  }
  // The pointer goes to the thing. The notch stays where it is unless it would lie over that thing: then it goes to the other edge, and stays there.
  public void Go(Rectangle thing, Point to, Func<bool> stop) {
    int m = (int)(4 * k); var r = Rectangle.Inflate(thing, m, m);
    Do(delegate { Aim(r); if (r.IntersectsWith(Rectangle.Inflate(notchBox, m, m))) { Unhang(); foot = !foot; Notch(0); } using (var b = Art.Target(r.Width, r.Height, k, mood)) target.Put(b, r.X, r.Y); using (var b = Art.Pointer(k, 1)) pointer.Put(b, at.X - Tip, at.Y - Tip); });
    var from = at; double far = Math.Sqrt(Math.Pow(to.X - from.X, 2) + Math.Pow(to.Y - from.Y, 2)); if (far > 1) Run((int)Math.Min(420, 180 + far * 0.25), stop, delegate (double p) { p = Art.Move(p); int x = (int)(from.X + (to.X - from.X) * p), y = (int)(from.Y + (to.Y - from.Y) * p); Do(delegate { pointer.To(x - Tip, y - Tip); }); });
    at = to;
  }
  int Tip { get { return (int)Math.Round(4 * k); } } // where in its picture the arrow points
  public void Press(Func<bool> stop) {
    Do(delegate { using (var b = Art.Pointer(k, 0.9f)) pointer.Put(b, at.X - (int)(Tip * 0.9f), at.Y - (int)(Tip * 0.9f)); });
    int c = (int)(28 * k); if (Moves) Run(200, stop, delegate (double p) { Do(delegate { using (var b = Art.Ring(k, Art.Arrive(p))) ring.Put(b, at.X - c, at.Y - c); }); }); else Thread.Sleep(90);
    Do(delegate { ring.Hide(); using (var b = Art.Pointer(k, 1)) pointer.Put(b, at.X - Tip, at.Y - Tip); });
  }
  public void Hide() { Do(delegate { rest.Stop(); if (!shown) return; shown = false; foreach (var f in sides) f.Hide(); foreach (var f in corners) f.Hide(); pointer.Hide(); target.Hide(); ring.Hide(); notch.Hide(); Unhang(); aim = Rectangle.Empty; Drop(); if (Gone != null) Gone(); }); }
}

class Item { public AutomationElement El; public IntPtr Wnd; public Rectangle Box; public string Name, Role; public bool Password; public Rectangle? Asked; } // Asked: where in its window it stood when the person was asked about it
class Refused : Exception { public Refused(string m) : base(m) { } }

public static partial class JarvisDesktop {
  static Form ui; static Overlay show; static readonly object pipe = new object(); static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 40 };
  static Dictionary<int, Item> items = new Dictionary<int, Item>(); static IntPtr lookedAt;
  // The list of each look, kept under its number: two chats look at two windows, and a number of one must never reach a thing of the other
  static readonly Dictionary<int, Dictionary<int, Item>> looks = new Dictionary<int, Dictionary<int, Item>>(); static int lookNo;
  static volatile int lastUser, stoppedTurn = -1, turn; static IntPtr mouseHook, keyHook; static Win.HookProc onMouse, onKey; static Win.POINT lastMouse, press; static int pressAt; static bool pressReal;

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
    if (what == "end") { show.Hide(); show.Tasks(null); items.Clear(); looks.Clear(); return true; }
    if (what == "tasks") { show.Tasks(ReadJob(c)); return true; }
    if (what == "say") { show.Say(S(c, "say") ?? "Thinking"); return true; }
    if (what == "hotkey" || what == "point" || what == "take") return Pointing(what, c); // "Ask about this", PointAt.cs
    if (what == "teach") return Teach(c); // "Show JARVIS a task", Watch.cs
    if (teaching) throw new Refused("the user is showing JARVIS a task: nothing is done until they finish");
    if (pointing) throw new Refused("the user is pointing at something on the screen: wait a moment and try again");
    if (t >= 0 && t == stoppedTurn) throw new Refused(STOPPED);
    var h = new IntPtr(Convert.ToInt64(c["window"])); if (!Win.IsWindow(h)) throw new Refused("that window is closed");
    if (what == "look") return Look(h, S(c, "app"), S(c, "say"), B(c, "picture"));
    if (what == "ask") return Ask(c, h);
    if (what == "focus") return Focused(c, h);
    if (what == "at") return At(h, I(c, "x", 0), I(c, "y", 0));
    if (what == "act") return Act(c, h);
    if (what == "undo") { Undo(c, h); return true; } // Undo.cs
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
      list.Add(new Dictionary<string, object> { { "window", h.ToInt64() }, { "app", proc }, { "title", title }, { "kind", Kind(h) }, { "front", h == front }, { "minimised", Win.IsIconic(h) } }); return true;
    }, IntPtr.Zero);
    return list;
  }
  // A Store app sits in a frame that belongs to Windows: the app is the window inside it
  static string Inner(IntPtr h) { try { uint outer; Win.GetWindowThreadProcessId(h, out outer); foreach (AutomationElement e in AutomationElement.FromHandle(h).FindAll(TreeScope.Children, Condition.TrueCondition)) if (e.Current.ProcessId != outer && e.Current.ProcessId > 0) using (var p = Process.GetProcessById(e.Current.ProcessId)) return p.ProcessName; } catch (Exception) { } return null; }

  static void Front(IntPtr h) {
    if (Win.IsIconic(h)) Win.ShowWindow(h, 9);
    for (int i = 0; i < 6; i++) {
      IntPtr f = Win.GetForegroundWindow(); if (Same(f, h)) return;
      if (Over(f, h)) throw new Refused("a window of that program opened over it: look again");
      uint x, me = Win.GetCurrentThreadId(), other = Win.GetWindowThreadProcessId(f, out x); bool on = other != me && Win.AttachThreadInput(me, other, true);
      Win.BringWindowToTop(h); Win.SetForegroundWindow(h); if (on) Win.AttachThreadInput(me, other, false); Thread.Sleep(80);
    }
    if (!Same(Win.GetForegroundWindow(), h)) throw new Refused("Windows does not let that window come to the front: ask the user to click on it once");
  }
  static string Kind(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); return s.ToString(); }
  // A window to open or save a file: Windows' own, whatever the program
  static bool Files(IntPtr h) {
    if (Kind(h) != "#32770") return false; bool found = false;
    Win.EnumChildWindows(h, delegate (IntPtr c, IntPtr l) { string k = Kind(c); if (k == "DUIViewWndClassName" || k == "SHELLDLL_DefView") found = true; return !found; }, IntPtr.Zero); return found;
  }
  // f was opened by h, or by a window h opened
  static bool Over(IntPtr f, IntPtr h) { IntPtr o = f; for (int i = 0; i < 8 && o != IntPtr.Zero; i++) { o = Win.GetWindow(o, 4); if (o == h) return true; } return false; }
  // This very window, or a menu or list it dropped down (those have no title bar). Not another window of the same program: a second document, another
  // chat, a dialog that has just come up. What was judged for this one says nothing about those.
  static bool Same(IntPtr f, IntPtr h) {
    if (f == h) return true; if (f == IntPtr.Zero) return false;
    if ((Win.GetWindowLong(f, -16) & 0xC00000) == 0xC00000 && Title(f).Length > 0) return false; if (Over(f, h)) return true;
    uint a, b; Win.GetWindowThreadProcessId(f, out a); if (Win.GetWindowThreadProcessId(h, out b) == 0 || a != b || a == 0) return false;
    uint x; return !Proc(h, out x).Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase); // all Store apps share that one, so there it says nothing
  }
  // This thing is part of that window. A Store app's things belong to another process than its frame, so then the way up decides.
  static bool Belongs(AutomationElement e, IntPtr h) {
    uint pid; Win.GetWindowThreadProcessId(h, out pid); if (e.Current.ProcessId == (int)pid) return true;
    try { for (int i = 0; e != null && i < 60; i++) { if (e.Current.NativeWindowHandle == h.ToInt32()) return true; e = TreeWalker.ControlViewWalker.GetParent(e); } } catch (ElementNotAvailableException) { } return false;
  }
  static string Role(AutomationElement e) { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); }
  static string Name(AutomationElement e) { string n = Clean(e.Current.Name); return n.Length > 0 ? n : Clean(e.Current.HelpText); }

  // ---- looking
  static readonly HashSet<string> TAKES = new HashSet<string> { "Button", "CheckBox", "ComboBox", "Edit", "Hyperlink", "ListItem", "MenuItem", "RadioButton", "Slider", "Spinner", "SplitButton", "TabItem", "TreeItem", "DataItem", "Document", "HeaderItem" };
  static Dictionary<string, object> Look(IntPtr h, string app, string say, bool picture) {
    if (Win.IsIconic(h)) { Front(h); Thread.Sleep(250); }
    IntPtr top = Win.GetForegroundWindow(); if (top != h && Over(top, h) && Title(top).Length > 0) h = top; // a dialog in front of it is what counts
    var w = Box(h); Watch(); show.Begin(h, w, app ?? "", say ?? "Looking", Mood.Working);
    var lines = new List<object>(); bool cut = false;
    for (int go = 0; go < 3; go++) { lines.Clear(); items = new Dictionary<int, Item>(); cut = Walk(h, w, lines); if (items.Count > 2 || go == 2) break; Thread.Sleep(500); } // Chromium programs build the list only once somebody asks
    lookedAt = h; looks[++lookNo] = items; looks.Remove(lookNo - 20);
    var r = new Dictionary<string, object> { { "window", h.ToInt64() }, { "app", AppOf(h) }, { "title", Title(h) }, { "kind", Kind(h) }, { "files", Files(h) }, { "look", lookNo }, { "items", lines }, { "cut", cut } };
    top = Win.GetForegroundWindow(); uint a, b; Win.GetWindowThreadProcessId(top, out a); Win.GetWindowThreadProcessId(h, out b); if (top != h && a == b && !Same(top, h)) r["other"] = Title(top); // another window of the same program came to the front
    if (picture) r["picture"] = Picture(h, w, 0);
    show.Say("Thinking"); return r; // from here on it is the model's turn, so nothing says he is clicking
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
          lines.Add(new Dictionary<string, object> { { "ref", next++ }, { "role", role }, { "name", name }, { "value", value }, { "state", state }, { "password", c.IsPassword }, { "depth", depth } }); if (name.Length > 0) said.Add(name);
        } else if (name.Length > 0 && (role == "Text" || role == "Group" || role == "Window" || role == "Pane" || role == "List" || role == "Header" || role == "StatusBar") && said.Add(name)) lines.Add(new Dictionary<string, object> { { "role", role }, { "name", name }, { "depth", depth } });
      }
      if (depth < 40) { AutomationElementCollection kids; try { using (ask.Activate()) kids = e.FindAll(TreeScope.Children, Condition.TrueCondition); } catch (ElementNotAvailableException) { continue; } for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], depth + 1)); }
    }
    return cut;
  }
  static string Clean(string s, int max = 160) { if (string.IsNullOrEmpty(s)) return ""; var b = new StringBuilder(); foreach (char ch in s) { if (char.IsWhiteSpace(ch)) { if (b.Length > 0 && b[b.Length - 1] != ' ') b.Append(' '); } else if (!char.IsControl(ch) && !(ch >= '\uE000' && ch <= '\uF8FF')) b.Append(ch); if (b.Length >= max) { b.Append("..."); break; } } return b.ToString().Trim(); }

  // A picture of that window alone, never of what lies beside or over it, with the numbers of the list on it
  static string Picture(IntPtr h, Rectangle w, int only, Dictionary<int, Item> from = null, Rectangle? place = null) { // place: a spot that is no thing of the list, marked instead
    if (from == null) from = items;
    Win.RECT full; Win.GetWindowRect(h, out full); int fw = Math.Max(1, full.R - full.L), fh = Math.Max(1, full.B - full.T);
    using (var b = new Bitmap(fw, fh, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(b)) { IntPtr dc = g.GetHdc(); try { if (!Win.PrintWindow(h, dc, 2)) throw new Refused("that window cannot be pictured"); } finally { g.ReleaseHdc(dc); } }
      Item one; if (only > 0 && from.TryGetValue(only, out one)) w = Art.Near(one.Box, w); else if (place != null) w = Art.Near(place.Value, w);
      double s = Math.Min(1, 1280.0 / Math.Max(w.Width, w.Height)); int ow = Math.Max(1, (int)(w.Width * s)), oh = Math.Max(1, (int)(w.Height * s));
      using (var o = new Bitmap(ow, oh, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(o)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(b, new Rectangle(0, 0, ow, oh), new Rectangle(w.X - full.L, w.Y - full.T, w.Width, w.Height), GraphicsUnit.Pixel); }
        var marks = new List<KeyValuePair<int, Rectangle>>(); foreach (var i in from) { var r = i.Value.Box; if (i.Value.Password) using (var g = Graphics.FromImage(o)) g.FillRectangle(Brushes.Black, (float)((r.X - w.X) * s), (float)((r.Y - w.Y) * s), (float)(r.Width * s), (float)(r.Height * s)); if (only == 0 || i.Key == only) marks.Add(new KeyValuePair<int, Rectangle>(i.Key, new Rectangle((int)((r.X - w.X) * s), (int)((r.Y - w.Y) * s), (int)(r.Width * s), (int)(r.Height * s)))); }
        if (place != null) { var r = place.Value; marks.Add(new KeyValuePair<int, Rectangle>(-1, new Rectangle((int)((r.X - w.X) * s), (int)((r.Y - w.Y) * s), (int)(r.Width * s), (int)(r.Height * s)))); }
        if (only == 0) Art.Marks(o, marks); else foreach (var m in marks) using (var g = Graphics.FromImage(o)) using (var t = Art.Target(m.Value.Width + 8, m.Value.Height + 8, 1, Mood.Asking)) g.DrawImageUnscaled(t, m.Value.X - 4, m.Value.Y - 4); // for the person: the same mark as on the screen, no numbers
        using (var m = new MemoryStream()) { var q = new EncoderParameters(1); q.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 78L); ImageCodecInfo jpg = null; foreach (var x in ImageCodecInfo.GetImageEncoders()) if (x.MimeType == "image/jpeg") jpg = x; o.Save(m, jpg, q); return Convert.ToBase64String(m.ToArray()); }
      }
    }
  }
  static Point Spot(IntPtr h, int x, int y) { var w = Box(h); if (x < 0 || y < 0 || x > 1000 || y > 1000) throw new Refused("a place in the picture is given from 0 to 1000 across and down"); return new Point(w.X + (int)(w.Width * x / 1000.0), w.Y + (int)(w.Height * y / 1000.0)); }
  // What is at a place in the picture, so that rules.js can judge it like anything else
  static object At(IntPtr h, int x, int y) {
    var p = Spot(h, x, y);
    try {
      var e = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y)); if (e == null || !Belongs(e, h)) return null;
      // the words or the picture on a button: it is the button that is pressed
      bool secret = false; AutomationElement pick = null, up = e; for (int i = 0; up != null && i < 5; i++) { if (up.Current.IsPassword) secret = true; if (pick == null && Usable(up)) pick = up; up = TreeWalker.ControlViewWalker.GetParent(up); }
      if (pick == null) pick = e; string name = Name(pick); return new Dictionary<string, object> { { "name", name.Length > 0 ? name : Name(e) }, { "role", Role(pick) }, { "password", secret } };
    } catch (ElementNotAvailableException) { return null; }
  }
  // What has the keyboard in that window now, for the rules: a key and a text go there, wherever the last list says it was. With a ref the keyboard is put there first.
  static object Focused(Dictionary<string, object> c, IntPtr h) {
    Watch(); if (!Same(Win.GetForegroundWindow(), h)) Wait(); Front(h); int n = I(c, "ref", 0);
    if (n > 0) { Item it; if (!From(c).TryGetValue(n, out it) || it.Wnd != h) throw new Refused("there is no " + n + " in the list any more: look again"); if (it.El.Current.IsPassword) throw new Refused("that is a password field: the user fills it in"); Still(it); try { it.El.SetFocus(); Thread.Sleep(60); } catch (InvalidOperationException) { } if (!it.El.Current.HasKeyboardFocus) throw new Refused("the keyboard cannot be put there: click it first, then press the key"); }
    var r = new Dictionary<string, object> { { "known", false } }; var f = AutomationElement.FocusedElement; if (f == null || !Belongs(f, h)) return r;
    string role = Role(f); if (role == "Window" || (role == "Pane" && Name(f).Length == 0)) return r; // the program only says that its window has it
    bool secret = f.Current.IsPassword; r["known"] = true; r["role"] = role; r["name"] = Name(f); r["password"] = secret; if (!secret) r["value"] = Read(f); return r; // value: kept by the agent for as long as a question is open, to see that it is still the same
  }
  static bool Secret() { try { var f = AutomationElement.FocusedElement; return f != null && f.Current.IsPassword; } catch (ElementNotAvailableException) { return false; } }
  static Dictionary<int, Item> From(Dictionary<string, object> c) { int n = I(c, "look", 0); Dictionary<int, Item> d; if (n == 0) return items; if (!looks.TryGetValue(n, out d)) throw new Refused("that list is from before: look again"); return d; }
  static readonly HashSet<string> HOLDS = new HashSet<string> { "Edit", "Document", "ComboBox", "Slider", "Spinner" }; // their name may be what they hold
  static string Letters(string s) { var b = new StringBuilder(); foreach (char ch in s) if (!char.IsDigit(ch)) b.Append(ch); return b.ToString(); } // "Play 3:21" a second later
  // It is still what the list says it is. A program can use the same row or button for something else.
  static void Still(Item it) { if (Role(it.El) != it.Role || (!HOLDS.Contains(it.Role) && Letters(Name(it.El)) != Letters(it.Name))) throw new Refused("that is something else now: look again"); }
  static Rectangle Now(Item it) { var r = it.El.Current.BoundingRectangle; return r.IsEmpty ? Rectangle.Empty : Rectangle.FromLTRB((int)r.Left, (int)r.Top, (int)r.Right, (int)r.Bottom); }
  static Rectangle Inside(Item it) { var r = Now(it); var w = Box(it.Wnd); r.Offset(-w.X, -w.Y); return r; }

  // Before a step that needs the person's yes: the thing is marked on the screen, and a picture of it goes to where they answer, which may be the phone
  // With `card` the question stands on the screen as well, next to that thing, and can be answered there
  static object Ask(Dictionary<string, object> c, IntPtr h) {
    object o; var q = c.TryGetValue("card", out o) ? o as Dictionary<string, object> : null; if (B(c, "still")) return Still(c, h, q);
    lookedAt = h; Watch(); try { if (!Same(Win.GetForegroundWindow(), h)) Wait(); Front(h); } catch (Refused) { } Go(); // the mark means nothing on a window that lies behind another
    var w = Box(h); show.Begin(h, w, S(c, "app") ?? "", S(c, "say") ?? "", Mood.Asking); int n = I(c, "ref", 0); Item it = null; var from = From(c); if (n > 0) from.TryGetValue(n, out it); var thing = Rectangle.Empty; Rectangle? place = null; var r = new Dictionary<string, object>();
    if (it != null) { Still(it); it.Box = Rectangle.Intersect(Now(it), w); it.Asked = Inside(it); } // where it stands now, not where it stood when the list was read
    else if (c.ContainsKey("x")) { var p = Spot(h, I(c, "x", 0), I(c, "y", 0)); thing = new Rectangle(p.X - 14, p.Y - 14, 28, 28); place = thing; show.Go(thing, p, delegate { return Stopped; }); }
    if (it != null) { var b = Rectangle.Intersect(it.Box, w); if (b.Width > 1 && b.Height > 1) { thing = b; show.Go(b, Art.Rest(b), delegate { return Stopped; }); } }
    Go(); if (q != null) { Card(q, thing); r["shown"] = true; }
    try { r["picture"] = Picture(h, w, n > 0 ? n : -1, from, place); } catch (Refused) { } return r;
  }
  // Before he may use a program at all: nothing of it is read or brought to the front. The question hangs under the notch, since there is no button yet that it is about.
  static object Still(Dictionary<string, object> c, IntPtr h, Dictionary<string, object> q) {
    if (q == null) return new Dictionary<string, object>(); lookedAt = h; var w = Box(h); var mid = new Win.POINT { X = w.X + w.Width / 2, Y = w.Y + w.Height / 2 }; bool sight = !Win.IsIconic(h) && Win.GetAncestor(Win.WindowFromPoint(mid), 2) == h; Win.POINT m; Win.GetCursorPos(out m);
    Watch(); show.Begin(h, sight ? w : Screen.FromPoint(new Point(m.X, m.Y)).WorkingArea, S(c, "app") ?? "", S(c, "say") ?? "", Mood.Asking, !sight); Go(); Card(q, Rectangle.Empty); return new Dictionary<string, object> { { "shown", true } };
  }
  static void Card(Dictionary<string, object> q, Rectangle thing) {
    string id = S(q, "id"); show.Question(S(q, "title") ?? "", S(q, "note") ?? "", S(q, "text"), S(q, "yes") ?? "Allow", S(q, "no") ?? "Don't allow", thing, Pressed, delegate (bool yes) { Send(new Dictionary<string, object> { { "event", "answer" }, { "question", id }, { "yes", yes } }); });
  }
  // The last press of a mouse button came from the mouse itself, just now, and on this very button
  static bool Pressed(Rectangle on) { return pressReal && Environment.TickCount - pressAt < 1500 && on.Contains(press.X, press.Y); }

  // ---- acting
  static object Act(Dictionary<string, object> c, IntPtr h) {
    string kind = S(c, "kind"), text = S(c, "text"); Item it = null; int n = I(c, "ref", 0);
    if (n > 0) { if (!From(c).TryGetValue(n, out it) || it.Wnd != h) throw new Refused("there is no " + n + " in the list any more: look again"); if (it.Password || it.El.Current.IsPassword) throw new Refused("that is a password field: the user fills it in"); if (!it.El.Current.IsEnabled) throw new Refused("that is greyed out and cannot be used now"); }
    lookedAt = h; var w = Box(h); Watch(); show.Begin(h, w, S(c, "app") ?? "", S(c, "say") ?? "Working", Mood.Working);
    if (!Same(Win.GetForegroundWindow(), h)) Wait(); Front(h); // not while the person types somewhere else: their next letters would land here
    if (it != null) { Still(it); if (B(c, "approved") && it.Asked != null) { var a = it.Asked.Value; var b = Inside(it); if (Math.Abs(a.X - b.X) + Math.Abs(a.Y - b.Y) + Math.Abs(a.Width - b.Width) + Math.Abs(a.Height - b.Height) > 6) throw new Refused("it moved while the question was open, so nothing was done: look again"); } }
    var box = Rectangle.Empty; Point to = Point.Empty;
    if (it != null) {
      object sp; if (it.El.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sp) && !w.Contains(it.Box)) { try { ((ScrollItemPattern)sp).ScrollIntoView(); Thread.Sleep(120); } catch (InvalidOperationException) { } }
      var r = it.El.Current.BoundingRectangle; if (r.IsEmpty) throw new Refused("that is not on the screen now: look again"); box = Rectangle.Intersect(Rectangle.FromLTRB((int)r.Left, (int)r.Top, (int)r.Right, (int)r.Bottom), Box(it.Wnd)); if (box.Width < 1 || box.Height < 1) throw new Refused("that is outside the window now: scroll or look again");
      System.Windows.Point cp; to = it.El.TryGetClickablePoint(out cp) && box.Contains((int)cp.X, (int)cp.Y) ? new Point((int)cp.X, (int)cp.Y) : new Point(box.X + box.Width / 2, box.Y + box.Height / 2);
    } else if (c.ContainsKey("x")) { to = Spot(h, I(c, "x", 0), I(c, "y", 0)); box = new Rectangle(to.X - 14, to.Y - 14, 28, 28); }
    if (!box.IsEmpty) show.Go(box, to, delegate { return Stopped; }); Go();
    var back = B(c, "undo") && it != null && (kind == "click" || kind == "type") ? Before(it, kind) : null;
    {
      if (kind == "click") { show.Press(delegate { return Stopped; }); if (it == null || !ByList(it)) Mouse(h, to, 1, false); }
      else if (kind == "double") { show.Press(delegate { return Stopped; }); Mouse(h, to, 2, false); }
      else if (kind == "right") { show.Press(delegate { return Stopped; }); Mouse(h, to, 1, true); }
      else if (kind == "type") { show.Press(delegate { return Stopped; }); Type(h, it, to, text ?? "", B(c, "add")); }
      else if (kind == "key") { Wait(); Check(h); if (Secret() && !LEAVES.Contains((text ?? "").Replace(" ", "").ToLowerInvariant())) throw new Refused("that is a password field: the user fills it in"); Press(text ?? ""); }
      else if (kind == "scroll") Scroll(h, it, box.IsEmpty ? new Point(w.X + w.Width / 2, w.Y + w.Height / 2) : to, text ?? "down");
      else throw new Refused("unknown action");
    }
    Thread.Sleep(350);
    return After(back, text ?? "");
  }
  static readonly HashSet<string> LEAVES = new HashSet<string> { "tab", "shift+tab", "esc", "escape" }; // the keys that only go away from a password field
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
  static void Wait() { int from = Environment.TickCount; bool said = false; while (Environment.TickCount - lastUser < 1200) { if (!said) { said = true; waited = true; show.Say("Waiting for your mouse and keyboard"); } Go(); if (Environment.TickCount - from > 20000) throw new Refused("the user is using the mouse or keyboard now: ask them to say when you may go on"); Thread.Sleep(80); } Go(); }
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
    if (Secret()) throw new Refused("that is a password field: the user fills it in");
    Wait(); Check(h); if (it != null && !add) { Press("Ctrl+A"); Thread.Sleep(40); }
    for (int i = 0; i < text.Length; i++) {
      if (i % 12 == 0) { Check(h); Thread.Sleep(15); }
      char ch = text[i]; if (ch == '\r') continue;
      if (ch == '\n' || ch == '\t') { ushort vk = (ushort)(ch == '\n' ? 13 : 9); Input(new[] { K(vk, 0, 0), K(vk, 0, 2) }); if (i + 1 == text.Length) return; Thread.Sleep(ch == '\t' ? 60 : 15); Check(h); if (Secret()) throw new Refused("the next field is for a password, so nothing more was typed: the user fills it in"); } else Input(new[] { K(0, ch, 4), K(0, ch, 6) });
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
        if (code >= 0) { var m = (Win.MHOOK)Marshal.PtrToStructure(l, typeof(Win.MHOOK)); int msg = w.ToInt32(); if (msg == 0x201 || msg == 0x204) { press = m.pt; pressAt = Environment.TickCount; pressReal = (m.flags & 3) == 0; } if ((m.flags & 3) == 0) { bool moved = Math.Abs(m.pt.X - lastMouse.X) + Math.Abs(m.pt.Y - lastMouse.Y) > 3; if (w.ToInt32() != 0x200 || moved) lastUser = Environment.TickCount; lastMouse = m.pt; } }
        return Win.CallNextHookEx(mouseHook, code, w, l);
      };
      onKey = delegate (int code, IntPtr w, IntPtr l) {
        if (code >= 0) { var x = (Win.KBHOOK)Marshal.PtrToStructure(l, typeof(Win.KBHOOK)); if ((x.flags & 0x12) == 0) { lastUser = Environment.TickCount; if (x.vk == 27 && show.Shown) { if (w.ToInt32() == 0x100 && !Stopped) { stoppedTurn = turn; Send(new Dictionary<string, object> { { "event", "stopped" }, { "turn", turn } }); IntPtr h = lookedAt; ui.BeginInvoke((Action)delegate { if (Win.IsWindow(h)) show.Begin(h, Box(h), "", "Stopped", Mood.Stopped); else show.Hide(); }); } return new IntPtr(1); } } } // also while a question is open: it is a no, and the program under it does not get the key
        return Win.CallNextHookEx(keyHook, code, w, l);
      };
      Win.GetCursorPos(out lastMouse); IntPtr mod = Win.GetModuleHandle(null); mouseHook = Win.SetWindowsHookEx(14, onMouse, mod, 0); keyHook = Win.SetWindowsHookEx(13, onKey, mod, 0);
      if (keyHook == IntPtr.Zero || mouseHook == IntPtr.Zero) { Unwatch(); throw new Refused("Windows does not let JARVIS listen for Esc now, so he does nothing on the screen"); }
      var last = new Win.LASTINPUT { size = 8 }; if (Win.GetLastInputInfo(ref last)) lastUser = unchecked((int)last.time); // the person may be typing already
    });
  }
  static void Unwatch() { if (keyHook != IntPtr.Zero) Win.UnhookWindowsHookEx(keyHook); if (mouseHook != IntPtr.Zero) Win.UnhookWindowsHookEx(mouseHook); keyHook = mouseHook = IntPtr.Zero; }
}
