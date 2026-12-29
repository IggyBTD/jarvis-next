// Taking back the latest step: a field's old value, a switch, the choice that was selected before, a slider. Only where that is certain: what a
// thing was is read before the step, what he left is read after it, and nothing is touched when it no longer holds that. Never with keys and
// never a password field. The old value goes to the agent (manager.js) and nowhere else; here only the thing itself is kept.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Threading;
using System.Windows.Automation;

public static partial class JarvisDesktop {
  class Back { public Item It; public string How, Was, Left, Name, OtherName; public AutomationElement Other; }
  static readonly Dictionary<string, Back> backs = new Dictionary<string, Back>(); static readonly Queue<string> backOrder = new Queue<string>();
  static bool waited; // set by Wait(): the person was busy just then, so what was read before the step may be old

  static string Value(AutomationElement e, string how) {
    object p; if (how == "value") return e.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly ? ((ValuePattern)p).Current.Value : null;
    if (how == "range") return e.TryGetCurrentPattern(RangeValuePattern.Pattern, out p) && !((RangeValuePattern)p).Current.IsReadOnly ? ((RangeValuePattern)p).Current.Value.ToString("R", CultureInfo.InvariantCulture) : null;
    if (how == "toggle") return e.TryGetCurrentPattern(TogglePattern.Pattern, out p) ? ((TogglePattern)p).Current.ToggleState.ToString() : null;
    return e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p) ? (((SelectionItemPattern)p).Current.IsSelected ? "yes" : "no") : null;
  }
  // The one other thing of its kind beside it that is selected; none or several: nothing certain to go back to
  static AutomationElement Chosen(AutomationElement e) {
    var parent = TreeWalker.ControlViewWalker.GetParent(e); if (parent == null) return null; AutomationElement one = null; var kind = e.Current.ControlType;
    foreach (AutomationElement x in parent.FindAll(TreeScope.Children, Condition.TrueCondition)) if (x.Current.ControlType == kind && Value(x, "select") == "yes") { if (one != null) return null; one = x; }
    return one;
  }
  static Back Before(Item it, string kind) {
    waited = false;
    try {
      if (it.Password || it.El.Current.IsPassword) return null;
      var b = new Back { It = it }; object p;
      if (it.El.TryGetCurrentPattern(RangeValuePattern.Pattern, out p)) b.How = "range";
      else if (kind == "type") { if (it.Role != "Edit" && it.Role != "ComboBox" && it.Role != "Spinner") return null; b.How = "value"; }
      else if (it.El.TryGetCurrentPattern(TogglePattern.Pattern, out p)) b.How = "toggle";
      else if (it.Role == "RadioButton" || it.Role == "TabItem" || it.Role == "ListItem" || it.Role == "DataItem") b.How = "select";
      else return null;
      b.Was = Value(it.El, b.How); if (b.Was == null || b.Was.Length > 100000 || b.Was == "Indeterminate") return null;
      if (b.How == "select") { if (b.Was != "no") return null; b.Other = Chosen(it.El); if (b.Other == null) return null; b.OtherName = Clean(b.Other.Current.Name); b.Was = null; }
      return b;
    } catch (ElementNotAvailableException) { return null; } catch (InvalidOperationException) { return null; }
  }
  // true, or what it takes to go back
  static object After(Back b, string text) {
    if (b == null || waited) return true;
    try {
      b.Left = Value(b.It.El, b.How); b.Name = Clean(b.It.El.Current.Name);
      if (b.Left == null || b.Left == b.Was || b.Left == "Indeterminate" || (b.How == "value" && b.Left != text)) return true;
      if (b.How == "select" && (b.Left != "yes" || Value(b.Other, "select") != "no")) return true; // the other one stayed: they are not of one group
    } catch (ElementNotAvailableException) { return true; } catch (InvalidOperationException) { return true; }
    string key = Guid.NewGuid().ToString("N"); backs[key] = b; backOrder.Enqueue(key); while (backOrder.Count > 20) backs.Remove(backOrder.Dequeue());
    return new Dictionary<string, object> { { "undo", new Dictionary<string, object> { { "key", key }, { "how", b.How }, { "was", b.Was }, { "name", b.Name } } } };
  }
  // still there, and still as he left it
  static void Unchanged(Back b) {
    var now = b.It.El.Current;
    if (now.IsPassword) throw new Refused("that is a password field: the user fills it in");
    if (!now.IsEnabled) throw new Refused("that is greyed out now, so nothing was touched");
    if (Clean(now.Name) != b.Name) throw new Refused("that is no longer there, so nothing was touched");
    if (Value(b.It.El, b.How) != b.Left || (b.How == "select" && (Value(b.Other, "select") != "no" || Clean(b.Other.Current.Name) != b.OtherName))) throw new Refused("it was changed since, so nothing was touched");
  }
  static void Undo(Dictionary<string, object> c, IntPtr h) {
    Back b; string key = S(c, "key") ?? "", was = S(c, "was");
    if (!backs.TryGetValue(key, out b)) throw new Refused("it cannot be taken back any more");
    backs.Remove(key);
    if (!Win.IsWindow(b.It.Wnd) || !Same(b.It.Wnd, h)) throw new Refused("that window is closed, so nothing was touched");
    Unchanged(b);
    var w = Box(h); Watch(); show.Begin(h, w, S(c, "app") ?? "", S(c, "say") ?? "Undoing", Mood.Working);
    try { Front(h); } catch (Refused) { } // it goes through the list, which needs no window in front
    var r = b.It.El.Current.BoundingRectangle; var box = r.IsEmpty ? Rectangle.Empty : Rectangle.Intersect(Rectangle.FromLTRB((int)r.Left, (int)r.Top, (int)r.Right, (int)r.Bottom), Box(b.It.Wnd));
    if (box.Width > 1 && box.Height > 1) { show.Go(box, Art.Rest(box), delegate { return Stopped; }); Go(); show.Press(delegate { return Stopped; }); }
    Go(); Unchanged(b); // the person may have changed it while the pointer was on its way
    Exception bad = null; var t = new Thread(delegate () { try { Put(b, was); } catch (Exception e) { bad = e; } }) { IsBackground = true }; t.Start();
    bool done = t.Join(2500); // not done: it opened a dialog and answers only when that is closed
    if (done && bad != null) throw new Refused("the program did not take it back: look at it"); // its own words could hold the value
    Thread.Sleep(350);
    if (done) { bool back = false; try { back = b.How == "select" ? Value(b.Other, "select") == "yes" : Value(b.It.El, b.How) == was; } catch (ElementNotAvailableException) { } if (!back) throw new Refused("it did not go back: look at it"); }
    show.Say("Thinking");
  }
  static void Put(Back b, string was) {
    object p;
    if (b.How == "value") { if (b.It.El.TryGetCurrentPattern(ValuePattern.Pattern, out p)) ((ValuePattern)p).SetValue(was); }
    else if (b.How == "range") { if (b.It.El.TryGetCurrentPattern(RangeValuePattern.Pattern, out p)) ((RangeValuePattern)p).SetValue(double.Parse(was, CultureInfo.InvariantCulture)); }
    else if (b.How == "toggle") { if (b.It.El.TryGetCurrentPattern(TogglePattern.Pattern, out p)) for (int i = 0; i < 2 && Value(b.It.El, "toggle") != was; i++) { ((TogglePattern)p).Toggle(); Thread.Sleep(80); } } // a box with three states needs two
    else if (b.Other.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) ((SelectionItemPattern)p).Select();
  }
}
