// Draws what a person sees while JARVIS uses a program, with the real drawing code (Art in agent/desktop/JarvisDesktop.cs), over made-up windows.
//   mono preview.exe board.png       the states side by side, and board-tasks.png: the task list by the notch
//   mono preview.exe frames/ film    one step as frames at 30 a second
using System; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging; using System.IO;
public static class Preview {
  static void Window(Graphics g, Rectangle w, bool dark) {
    Color bg = dark ? Color.FromArgb(24, 24, 27) : Color.FromArgb(250, 250, 251), side = dark ? Color.FromArgb(32, 32, 36) : Color.FromArgb(240, 241, 244), row = dark ? Color.FromArgb(38, 38, 43) : Color.FromArgb(236, 238, 242), ink = dark ? Color.FromArgb(200, 200, 206) : Color.FromArgb(74, 78, 88);
    using (var p = Art.Round(w, 8)) { g.SetClip(p); g.Clear(bg); using (var b = new SolidBrush(side)) { g.FillRectangle(b, w.X, w.Y, 170, w.Height); g.FillRectangle(b, w.X, w.Bottom - 68, w.Width, 68); } using (var f = new Font("Inter", 13, FontStyle.Regular, GraphicsUnit.Pixel)) using (var t = new SolidBrush(ink)) using (var r = new SolidBrush(row)) {
      g.DrawString("Example player", f, t, w.X + 18, w.Y + 18); for (int i = 0; i < 4; i++) g.DrawString("Playlist " + (i + 1), f, t, w.X + 18, w.Y + 62 + i * 30);
      for (int i = 0; i < 6; i++) { using (var q = Art.Round(new RectangleF(w.X + 192, w.Y + 62 + i * 46, w.Width - 214, 38), 6)) g.FillPath(r, q); g.DrawString("Track " + (i + 1), f, t, w.X + 206, w.Y + 73 + i * 46); }
      g.SmoothingMode = SmoothingMode.AntiAlias; var c = Play(w); using (var b = new SolidBrush(ink)) { g.FillEllipse(b, c.X, c.Y, c.Width, c.Height); g.FillPolygon(new SolidBrush(bg), new[] { new Point(c.X + 14, c.Y + 10), new Point(c.X + 14, c.Y + 26), new Point(c.X + 27, c.Y + 18) }); g.FillPolygon(b, new[] { new Point(c.X - 38, c.Y + 18), new Point(c.X - 26, c.Y + 11), new Point(c.X - 26, c.Y + 25) }); g.FillPolygon(b, new[] { new Point(c.X + 74, c.Y + 18), new Point(c.X + 62, c.Y + 11), new Point(c.X + 62, c.Y + 25) }); }
    } g.ResetClip(); }
  }
  static Rectangle Play(Rectangle w) { return new Rectangle(w.X + w.Width / 2 + 60, w.Bottom - 52, 36, 36); }
  static void Put(Graphics g, Bitmap b, int x, int y) { g.DrawImage(b, new Rectangle(x, y, b.Width, b.Height)); b.Dispose(); }
  static void Frame(Graphics g, Rectangle w, Mood m) {
    int t = 2, all = 3, r = 8, x = w.Width - 2 * r, y = w.Height - 2 * r; Put(g, Art.Side(x, all, 0, t, m), w.X + r, w.Y); Put(g, Art.Side(x, all, 1, t, m), w.X + r, w.Bottom - all); Put(g, Art.Side(all, y, 2, t, m), w.X, w.Y + r); Put(g, Art.Side(all, y, 3, t, m), w.Right - all, w.Y + r);
    for (int i = 0; i < 4; i++) Put(g, Art.Corner(r, t, all, false, i, m), i % 2 == 0 ? w.X : w.Right - r, i < 2 ? w.Y : w.Bottom - r);
  }
  static void Notch(Graphics g, int width, double away, string app, string what, Mood m, float text) { var b = Art.Notch(app, what, m != Mood.Stopped ? "Esc" : "", m != Mood.Stopped ? "stop" : "Write to go on", m, false, 1, text); Put(g, b, (width - b.Width) / 2, -(int)(b.Height * away)); }
  static void Scene(Graphics g, int W, int H, bool dark) { using (var b = new SolidBrush(dark ? Color.FromArgb(44, 50, 62) : Color.FromArgb(176, 190, 206))) g.FillRectangle(b, 0, 0, W, H); Window(g, Win(W, H), dark); }
  static Rectangle Win(int W, int H) { return new Rectangle(60, 62, W - 120, H - 92); }
  static void Target(Graphics g, Rectangle p, Mood m) { Put(g, Art.Target(p.Width + 8, p.Height + 8, 1, m), p.X - 4, p.Y - 4); }
  // The task list by the notch (agent/desktop/Tasks.cs): the row, the list hanging when it is new, at text 1.4, at the foot, a long one
  static void Tasks(string file) {
    const int W = 900, H = 500; var five = new Job(new[] { "Find the playlist", "Add the three new tracks to the set for Saturday night at the club", "Put them in order by key", "Export the set", "Tell Ana it is ready" }, new[] { 2, 1, 0, 0, 0 });
    var names = new string[15]; var states = new int[15]; for (int i = 0; i < 15; i++) { names[i] = "Rename photo folder " + (i + 1); states[i] = i < 7 ? 2 : i == 7 ? 1 : 0; } var many = new Job(names, states);
    using (var board = new Bitmap(W * 2 + 20, H * 3 + 40)) { using (var all = Graphics.FromImage(board)) { all.Clear(Color.White); for (int n = 0; n < 6; n++) using (var one = new Bitmap(W, H)) { using (var g = Graphics.FromImage(one)) {
      bool dark = n != 0 && n != 3, foot = n == 3; float t = n == 2 ? 1.4f : 1; var job = n == 4 || n == 5 ? many : five; Scene(g, W, H, dark); var w = Win(W, H); Frame(g, w, Mood.Working);
      var b = Art.Notch("Spotify", n == 5 ? "Reading the window" : "Clicking Play", "Esc", "stop", Mood.Working, foot, 1, t, job); var at = new Rectangle((W - b.Width) / 2, foot ? H - b.Height : 0, b.Width, b.Height);
      if (n != 0 && n != 5) { var c = Art.Hanging(job, at.Width, 1, t); var r = Art.Hang(c.Size, at, new Rectangle(0, 0, W, H), foot, Rectangle.Empty, 1); Put(g, c, r.X, r.Y); } Put(g, b, at.X, at.Y);
    } all.DrawImageUnscaled(one, n % 2 * (W + 20), n / 2 * (H + 20)); } } board.Save(file, ImageFormat.Png); }
  }
  // "Show JARVIS a task" (agent/desktop/Watch.cs): watching, after some steps, and in a program it does not watch
  static void Teach(string file) {
    const int W = 900, H = 500;
    using (var board = new Bitmap(W * 2 + 20, H * 2 + 20)) { using (var all = Graphics.FromImage(board)) { all.Clear(Color.White); for (int n = 0; n < 4; n++) using (var one = new Bitmap(W, H)) { using (var g = Graphics.FromImage(one)) {
      Scene(g, W, H, n != 1); var b = Art.Watching(n == 0 ? 0 : n == 1 ? 1 : 7, n == 2 ? "Chrome" : null, 1, n == 3 ? 1.6f : 1); Put(g, b, (W - b.Width) / 2, 0);
    } all.DrawImageUnscaled(one, n % 2 * (W + 20), n / 2 * (H + 20)); } } board.Save(file, ImageFormat.Png); }
  }
  public static void Main(string[] a) {
    const int W = 900, H = 500; if (a.Length > 1) { Film(a[0]); return; }
    Teach(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(a[0])), Path.GetFileNameWithoutExtension(a[0]) + "-teach.png"));
    Tasks(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(a[0])), Path.GetFileNameWithoutExtension(a[0]) + "-tasks.png"));
    using (var board = new Bitmap(W * 2 + 20, H * 3 + 40)) { using (var all = Graphics.FromImage(board)) { all.Clear(Color.White);
      // "Ask about this": pointing (dark), and a program that is not looked into (light)
      for (int n = 0; n < 2; n++) using (var one = new Bitmap(W, H)) { using (var g = Graphics.FromImage(one)) { Scene(g, W, H, n == 0); var w = Win(W, H); if (n == 0) Target(g, new Rectangle(w.X + 192, w.Y + 108, w.Width - 214, 38), Mood.Working); var b = Art.Pointing(n == 0 ? null : "JARVIS does not look into 1Password", 1, 1); Put(g, b, (W - b.Width) / 2, 0); } all.DrawImageUnscaled(one, n * (W + 20), 2 * (H + 20)); }
      for (int n = 0; n < 4; n++) using (var one = new Bitmap(W, H)) { using (var g = Graphics.FromImage(one)) {
      bool dark = n == 0 || n == 3; Scene(g, W, H, dark); var w = Win(W, H); var p = Play(w); var m = n == 2 ? Mood.Asking : n == 3 ? Mood.Stopped : Mood.Working; Frame(g, w, m);
      if (n == 2) { p = new Rectangle(w.Right - 112, w.Y + 62 + 46 + 4, 82, 30); using (var q = Art.Round(p, 6)) using (var f = new SolidBrush(Color.FromArgb(214, 218, 226))) { g.SmoothingMode = SmoothingMode.AntiAlias; g.FillPath(f, q); } using (var f = new Font("Inter", 13, FontStyle.Regular, GraphicsUnit.Pixel)) g.DrawString("Remove", f, Brushes.DimGray, p.X + 15, p.Y + 7); } if (n < 3) { Target(g, p, m); var to = n < 2 ? new Point(p.X + p.Width / 2, p.Y + p.Height / 2) : Art.Rest(p); Put(g, Art.Pointer(1, 1), to.X - 4, to.Y - 4); if (n == 2) { Rectangle[] keys; var c = Art.Card("Let JARVIS click Remove?", "He asks because it may reach other people, cost money or not be undone.", null, "Allow once", "Don't allow", 1, false, 1, 1, out keys); var q = Art.Beside(p, to, c.Size, new Rectangle(0, 0, W, H), new Rectangle(W / 2 - 160, 0, 320, 36), 1); Put(g, c, q.X, q.Y); } }
      Notch(g, W, 0, n == 3 ? "" : "Spotify", n == 0 || n == 1 ? "Clicking Play" : n == 2 ? "Wants to click Remove" : "Stopped", m, n == 1 ? 1.4f : 1); } all.DrawImageUnscaled(one, n % 2 * (W + 20), n / 2 * (H + 20)); } } board.Save(a[0], ImageFormat.Png); }
  }
  static void Film(string dir) {
    const int W = 900, H = 500; Directory.CreateDirectory(dir); int f = 0; var w = Win(W, H); var p = Play(w); var from = new Point(w.X + w.Width / 2, w.Y + w.Height / 2); var to = new Point(p.X + 18, p.Y + 18);
    for (double t = 0; t < 4600; t += 1000 / 30.0) using (var b = new Bitmap(W, H, PixelFormat.Format24bppRgb)) { using (var g = Graphics.FromImage(b)) {
      Scene(g, W, H, true); if (t > 400 && t < 4200) {
        Frame(g, w, Mood.Working); double go = Math.Max(0, Math.Min(1, (t - 1500) / 260)), press = (t - 1800) / 200; bool target = t > 1500 && t < 2500; if (target) Target(g, p, Mood.Working); double q = Art.Move(go); var at = new Point((int)(from.X + (to.X - from.X) * q), (int)(from.Y + (to.Y - from.Y) * q));
        if (press > 0 && press < 1) Put(g, Art.Ring(1, Art.Arrive(press)), to.X - 28, to.Y - 28); if (t > 1500) Put(g, Art.Pointer(1, press > 0 && press < 1 ? 0.9f : 1), at.X - 4, at.Y - 4);
        Notch(g, W, 1 - Art.Arrive(Math.Min(1, (t - 400) / 200)), "Spotify", t < 1100 ? "Reading the window" : t < 1500 || t > 2500 ? "Thinking" : "Clicking Play", Mood.Working, 1); }
    } b.Save(Path.Combine(dir, (f++).ToString("0000") + ".png"), ImageFormat.Png); }
  }
}
