// The shapes of Windows' UI Automation that JarvisDesktop.cs uses, without any content, so that it can be compiled where there is no Windows
// (tests/unit/p42-computer-use.test.js). Signatures as in the .NET Framework 4 documentation.
using System; using System.Collections;
namespace System.Windows { public struct Rect { public static Rect Empty; public bool IsEmpty { get { return true; } } public double Left { get { return 0; } } public double Top { get { return 0; } } public double Right { get { return 0; } } public double Bottom { get { return 0; } } } public struct Point { public Point(double x, double y) : this() { X = x; Y = y; } public double X { get; set; } public double Y { get; set; } } }
namespace System.Windows.Automation {
  public class ElementNotAvailableException : SystemException { }
  public class AutomationIdentifier { } public class AutomationProperty : AutomationIdentifier { } public class AutomationPattern : AutomationIdentifier { }
  public class ControlType : AutomationIdentifier { public string ProgrammaticName { get { return ""; } } }
  [Flags] public enum TreeScope { Element = 1, Children = 2, Descendants = 4, Subtree = 7 }
  public enum ToggleState { Off, On, Indeterminate } public enum ExpandCollapseState { Collapsed, Expanded, PartiallyExpanded, LeafNode } public enum ScrollAmount { LargeDecrement, SmallDecrement, NoAmount, LargeIncrement, SmallIncrement }
  public abstract class Condition { public static readonly Condition TrueCondition; }
  public sealed class PropertyCondition : Condition { public PropertyCondition(AutomationProperty p, object value) { } }
  public static class Automation { public static readonly Condition ControlViewCondition; public static bool Compare(AutomationElement a, AutomationElement b) { return false; } }
  public sealed class CacheRequest { public TreeScope TreeScope { get; set; } public Condition TreeFilter { get; set; } public void Add(AutomationProperty p) { } public IDisposable Activate() { return null; } }
  public class AutomationElementCollection : ICollection { public int Count { get { return 0; } } public AutomationElement this[int i] { get { return null; } } public void CopyTo(Array a, int i) { } public object SyncRoot { get { return null; } } public bool IsSynchronized { get { return false; } } public IEnumerator GetEnumerator() { return null; } }
  public sealed class AutomationElement {
    public static readonly AutomationProperty NameProperty, ControlTypeProperty, BoundingRectangleProperty, IsOffscreenProperty, IsEnabledProperty, IsPasswordProperty, HasKeyboardFocusProperty, IsKeyboardFocusableProperty, HelpTextProperty, IsInvokePatternAvailableProperty;
    public struct AutomationElementInformation { public string Name { get { return ""; } } public string HelpText { get { return ""; } } public ControlType ControlType { get { return null; } } public System.Windows.Rect BoundingRectangle { get { return new System.Windows.Rect(); } } public bool IsOffscreen { get { return false; } } public bool IsEnabled { get { return false; } } public bool IsPassword { get { return false; } } public bool HasKeyboardFocus { get { return false; } } public int ProcessId { get { return 0; } } public int NativeWindowHandle { get { return 0; } } }
    public AutomationElementInformation Current { get { return new AutomationElementInformation(); } } public AutomationElementInformation Cached { get { return new AutomationElementInformation(); } }
    public static AutomationElement FromHandle(IntPtr h) { return null; } public static AutomationElement FromPoint(System.Windows.Point p) { return null; } public static AutomationElement FocusedElement { get { return null; } }
    public AutomationElementCollection FindAll(TreeScope s, Condition c) { return null; } public object GetCachedPropertyValue(AutomationProperty p) { return null; } public object GetCachedPropertyValue(AutomationProperty p, bool ignoreDefault) { return null; }
    public bool TryGetCurrentPattern(AutomationPattern p, out object o) { o = null; return false; } public bool TryGetClickablePoint(out System.Windows.Point p) { p = new System.Windows.Point(); return false; } public void SetFocus() { }
  }
  public sealed class TreeWalker { public static readonly TreeWalker ControlViewWalker; public AutomationElement GetParent(AutomationElement e) { return null; } }
  public class BasePattern { }
  public class InvokePattern : BasePattern { public static readonly AutomationPattern Pattern; public void Invoke() { } }
  public class ScrollItemPattern : BasePattern { public static readonly AutomationPattern Pattern; public void ScrollIntoView() { } }
  public class TogglePattern : BasePattern { public static readonly AutomationPattern Pattern; public static readonly AutomationProperty ToggleStateProperty; public void Toggle() { } public struct Info { public ToggleState ToggleState { get { return 0; } } } public Info Current { get { return new Info(); } } }
  public class SelectionItemPattern : BasePattern { public static readonly AutomationPattern Pattern; public static readonly AutomationProperty IsSelectedProperty; public void Select() { } public struct Info { public bool IsSelected { get { return false; } } } public Info Current { get { return new Info(); } } }
  public class ValuePattern : BasePattern { public static readonly AutomationPattern Pattern; public static readonly AutomationProperty ValueProperty, IsReadOnlyProperty; public void SetValue(string s) { } public struct Info { public string Value { get { return ""; } } public bool IsReadOnly { get { return false; } } } public Info Current { get { return new Info(); } } }
  public class RangeValuePattern : BasePattern { public static readonly AutomationPattern Pattern; public static readonly AutomationProperty ValueProperty; public void SetValue(double v) { } public struct Info { public double Value { get { return 0; } } public bool IsReadOnly { get { return false; } } } public Info Current { get { return new Info(); } } }
  public class ExpandCollapsePattern : BasePattern { public static readonly AutomationPattern Pattern; public static readonly AutomationProperty ExpandCollapseStateProperty; public void Expand() { } public void Collapse() { } public struct Info { public ExpandCollapseState ExpandCollapseState { get { return 0; } } } public Info Current { get { return new Info(); } } }
  public class ScrollPattern : BasePattern { public static readonly AutomationPattern Pattern; public void ScrollVertical(ScrollAmount a) { } public void ScrollHorizontal(ScrollAmount a) { } public struct Info { public bool VerticallyScrollable { get { return false; } } public bool HorizontallyScrollable { get { return false; } } } public Info Current { get { return new Info(); } } }
}
