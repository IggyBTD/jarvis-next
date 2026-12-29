// The task list of a long job (set_tasks) by the notch: a second quiet row under its line, and the whole list hanging from it for a few seconds
// when a new one arrives. The server sends it (do: tasks) while he uses a program; it is forgotten at `end`. Drawings are in Art, so they can be
// looked at without Windows (tests/desktop/preview.cs). Written in C# 5, as JarvisDesktop.cs.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Text;
using System.Windows.Forms;

public class Job {
  public const int TODO = 0, DOING = 1, DONE = 2;
  public readonly string[] Texts; public readonly int[] States;
  public Job(string[] texts, int[] states) { Texts = texts; States = states; }
  public int Count { get { return Texts.Length; } }
  public bool Open { get { foreach (int s in States) if (s != DONE) return true; return false; } } // all done: there is nothing left to show
  // the one being done or, between two of them, the next
  public int Current { get { int i = Array.IndexOf(States, DOING); if (i >= 0) return i; for (i = 0; i < Count; i++) if (States[i] != DONE) return i; return Count - 1; } }
  public string Names { get { return string.Join("\n", Texts); } } // the same names: the same list, only ticked
}

public static partial class Art {
  const int SEGMENTS = 12, ROWS = 6;
  // Told apart by shape and not only colour: done is a full bar, the current one an outline, an open one a thin line
  static void Mark(Graphics g, float x, float mid, int state, bool current, float z) {
    Color teal = Of(Mood.Working);
    if (current) using (var e = new Pen(teal, 1.25f * z)) g.DrawRectangle(e, x + 0.625f * z, mid - 2.5f * z, 8.75f * z, 5 * z);
    else if (state == Job.DONE) using (var f = new SolidBrush(teal)) g.FillRectangle(f, x, mid - 3 * z, 10 * z, 6 * z);
    else using (var f = new SolidBrush(Hc(Line, SystemColors.WindowText))) g.FillRectangle(f, x, mid - z, 10 * z, 2 * z);
  }
  static float Wide(string x, Font font, float max) { using (var one = new Bitmap(1, 1)) using (var g = On(one)) return Math.Min(max, (float)Math.Ceiling(g.MeasureString(x, font, new SizeF(8000, 100), Tight).Width) + 1); }
  // The text, cut with an ellipsis where it does not fit: done here, so it is the same wherever it is drawn
  public static string Fit(string s, Font font, float room) {
    if (Wide(s, font, 8000) <= room + 1) return s;
    int lo = 0, hi = s.Length - 1; while (lo < hi) { int n = (lo + hi + 1) / 2; if (Wide(s.Substring(0, n) + "\u2026", font, 8000) <= room + 1) lo = n; else hi = n - 1; }
    if (lo > 0 && char.IsHighSurrogate(s[lo - 1])) lo--; return s.Substring(0, lo).TrimEnd() + "\u2026";
  }
  static string Count(Job j) { return (j.Current + 1) + " of " + j.Count; }
  static float Bars(Job j, float z) { return j.Count > SEGMENTS ? 0 : j.Count * 13 * z - 3 * z + 10 * z; }
  static float RowWidth(Job j, float z) { using (var font = Face(12 * z)) return Bars(j, z) + Wide(Count(j), font, 100 * z) + 8 * z + Wide(j.Texts[j.Current], font, 240 * z); }
  // The row in the notch: a segment for each task, how far it is, and what is being done. right: where the name is cut.
  static void Row(Graphics g, Job j, float x, float right, float mid, float z) {
    using (var font = Face(12 * z)) using (var quiet = new SolidBrush(Hc(Text3, SystemColors.WindowText))) using (var ink = new SolidBrush(Hc(Text2, SystemColors.WindowText))) {
      if (j.Count <= SEGMENTS) { for (int i = 0; i < j.Count; i++) Mark(g, x + i * 13 * z, mid, j.States[i], i == j.Current, z); x += Bars(j, z); }
      float n = Wide(Count(j), font, 100 * z); g.DrawString(Count(j), font, quiet, new RectangleF(x, mid - 8.5f * z, n + 1, 18 * z), Tight); x += n + 8 * z;
      g.DrawString(Fit(j.Texts[j.Current], font, right - x), font, ink, new PointF(x, mid - 8.5f * z), Tight);
    }
  }
  // Which rows of a long list are shown: six around the current task
  public static int[] Rows(Job j) { int n = Math.Min(ROWS, j.Count), from = Math.Max(0, Math.Min(j.Count - n, j.Current - 2)); var r = new int[n]; for (int i = 0; i < n; i++) r[i] = from + i; return r; }
  // The whole list, as it hangs from the notch: at least as wide as the notch. wide: the notch's width
  public static Bitmap Hanging(Job j, int wide, float k, float t) {
    float z = k * t, pad = 12 * z, row = 22 * z; var shown = Rows(j); int more = j.Count - shown.Length;
    using (var font = Face(12 * z)) {
      float w = Math.Max(Math.Min(wide, 360 * z), 240 * z); foreach (int i in shown) w = Math.Max(w, Math.Min(360 * z, Wide(j.Texts[i], font, 360 * z) + 2 * pad + 18 * z));
      var b = New(w, 2 * 8 * z + row * (shown.Length + (more > 0 ? 1 : 0))); w = b.Width;
      using (var g = On(b)) using (var line = new Pen(Hc(Line, SystemColors.WindowText), Math.Max(1, k))) using (var bg = new SolidBrush(Hc(Bg, SystemColors.Window))) {
        float o = line.Width / 2; using (var p = Round(new RectangleF(o, o, w - 2 * o, b.Height - 2 * o), 12 * k)) { g.FillPath(bg, p); g.DrawPath(line, p); }
        float y = 8 * z; Action<string, Color, float> put = delegate (string s, Color c, float x) { using (var f = new SolidBrush(Hc(c, SystemColors.WindowText))) g.DrawString(Fit(s, font, w - x - pad), font, f, new PointF(x, y + 2.5f * z), Tight); };
        foreach (int i in shown) { bool now = i == j.Current; Mark(g, pad, y + row / 2, j.States[i], now, z); put(j.Texts[i], now ? Text : j.States[i] == Job.DONE ? Text3 : Text2, pad + 18 * z); y += row; }
        if (more > 0) put("and " + more + " more", Text3, pad + 18 * z);
      }
      return b;
    }
  }
  // Where it hangs: under the notch, over it when the notch is at the foot. Empty when it would lie over what he is about to use or not fit the screen.
  public static Rectangle Hang(Size c, Rectangle notch, Rectangle screen, bool foot, Rectangle aim, float k) {
    int gap = (int)(6 * k); var r = new Rectangle(notch.X + (notch.Width - c.Width) / 2, foot ? notch.Y - gap - c.Height : notch.Bottom + gap, c.Width, c.Height);
    return !screen.Contains(r) || (!aim.IsEmpty && r.IntersectsWith(aim)) ? Rectangle.Empty : r;
  }
}

partial class Overlay {
  readonly Layer hung = new Layer(); System.Windows.Forms.Timer unhang; Job job; Rectangle aim, hungBox; // aim: the thing marked now
  // A new list, or the same one ticked. Only a new one hangs down, and never while there is a question or he has stopped.
  public void Tasks(Job next) {
    Do(delegate {
      bool fresh = next != null && next.Open && (job == null || job.Names != next.Names); job = next;
      if (fresh || next == null || !next.Open) Unhang();
      if (!shown || card.Visible) return; // drawn when the notch next is
      Notch(0); if (!aim.IsEmpty && aim.IntersectsWith(notchBox)) { foot = !foot; Notch(0); } // it has grown
      if (hung.Visible && job != null) HangDown(); else if (fresh && mood == Mood.Working && !carded) HangDown();
    });
  }
  void HangDown() {
    using (var b = Art.Hanging(job, notchBox.Width, k, text)) {
      var r = Art.Hang(b.Size, notchBox, Screen.FromRectangle(box).WorkingArea, foot, aim, k); if (r.IsEmpty) { Unhang(); return; }
      bool was = hung.Visible; hungBox = r; hung.Put(b, r.X, r.Y); if (was) return; // ticked while it hangs: its four seconds go on
    }
    if (unhang == null) { unhang = new System.Windows.Forms.Timer { Interval = 4000 }; unhang.Tick += delegate { Unhang(); }; }
    unhang.Start();
  }
  void Unhang() { if (unhang != null) unhang.Stop(); hung.Hide(); }
  // He is about to use this: the list is not to lie over it
  void Aim(Rectangle r) { aim = r; if (hung.Visible && hungBox.IntersectsWith(r)) Unhang(); }
}

public static partial class JarvisDesktop {
  // What came from the server, made safe to draw: one line each, no signs that turn the text around, at most thirty
  static Job ReadJob(Dictionary<string, object> c) {
    object o; var list = c.TryGetValue("tasks", out o) ? o as IEnumerable : null; if (list == null) return null;
    var texts = new List<string>(); var states = new List<int>();
    foreach (var item in list) {
      var d = item as Dictionary<string, object>; if (d == null || texts.Count >= 30) continue;
      var s = new StringBuilder(); foreach (char ch in Clean(S(d, "text"))) if (char.GetUnicodeCategory(ch) != UnicodeCategory.Format) s.Append(ch); if (s.Length == 0) continue;
      string state = S(d, "status"); texts.Add(s.ToString()); states.Add(state == "done" ? Job.DONE : state == "doing" ? Job.DOING : Job.TODO);
    }
    return texts.Count == 0 ? null : new Job(texts.ToArray(), states.ToArray());
  }
}
