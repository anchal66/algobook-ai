/**
 * The Java side of the visualizer (2026-11-30): `AbTrace`, compiled into the same `Main.java` as the instrumented
 * student code and the problem's driver, then run on the judge (Judge0 JDK 17, or the local JDK 17 in dev).
 *
 * Judge0's sandbox has no network — not even loopback — so a JDI debugger cannot attach. Instead `instrument.ts`
 * inserts `AbTrace.enter / line / ret / exit` calls into the student's source; this runtime keeps the call stack,
 * reads locals from those calls and the heap through reflection, and prints one JSON `Trace` (types.ts) after a
 * marker line. Same delta format and limits as the Python and JavaScript tracers.
 *
 * Kept as a Java source string (no build step); `java.test.ts` compiles and runs it with the local JDK.
 */
export const JAVA_TRACE_MARKER = "\u0001ABTRACE\u0001";

export const JAVA_RUNTIME = String.raw`
final class AbTrace {
  static final class Stop extends Error {
    final String reason;
    Stop(String reason) { super(reason, null, false, false); this.reason = reason; }
  }
  static final class Frame {
    final int id; final String fn; int line; String[] names; Object[] vals;
    String localsJson = ""; boolean returned = false;
    Frame(int id, String fn, int line, String[] names, Object[] vals) { this.id = id; this.fn = fn; this.line = line; this.names = names; this.vals = vals; }
  }

  static int MAX_STEPS = 3000, MAX_HEAP = 500, MAX_ITEMS = 50, MAX_STR = 200, MAX_STDOUT = 20000;
  static long WALL_MS = 5000;

  static final java.util.ArrayList<Frame> stack = new java.util.ArrayList<>();
  static final StringBuilder steps = new StringBuilder();
  /** The newest step is held back (head + out + tail) so output printed after it can still be attached. */
  static String lastHead = null, lastTail = null;
  static StringBuilder lastOut = null;
  static int stepCount = 0, frameSeq = 0, suppressed = 0;
  static boolean stackDirty = true, busy = false, finished = false, heapFull = false;
  static String truncated = null, entry = null, exception = null;
  static Throwable lastThrown = null;
  static long started = 0;
  static final java.util.IdentityHashMap<Object, String> ids = new java.util.IdentityHashMap<>();
  static java.util.HashMap<String, String> prevHeap = new java.util.HashMap<>();
  static final StringBuilder stdout = new StringBuilder();
  static int outMark = 0;
  static java.io.PrintStream realOut;

  // ── hooks called by instrumented code ─────────────────────────────────────
  static void enter(String fn, int line, String[] names, Object[] vals) {
    if (busy || finished) { suppressed++; return; }
    check();
    Frame f = new Frame(++frameSeq, fn, line, names, vals);
    stack.add(f);
    stackDirty = true;
    if (entry == null) {
      StringBuilder a = new StringBuilder("{");
      java.util.LinkedHashMap<String, String> scratch = new java.util.LinkedHashMap<>();
      for (int i = 0; i < names.length; i++) { if (i > 0) a.append(','); str(a, names[i]); a.append(':').append(val(vals[i], scratch, new java.util.ArrayDeque<>())); }
      entry = "{\"fn\":" + q(fn) + ",\"args\":" + a.append('}') + "}";
    }
    StringBuilder params = new StringBuilder("[");
    for (int i = 0; i < names.length; i++) { if (i > 0) params.append(','); str(params, names[i]); }
    push("call", line, ",\"params\":" + params.append(']'), null);
  }

  static void line(int line, String[] names, Object[] vals) {
    if (busy || finished || suppressed > 0) return;
    if (stack.isEmpty()) return;
    Frame top = stack.get(stack.size() - 1);
    top.line = line; top.names = names; top.vals = vals;
    push("line", line, "", null);
  }

  static <T> T ret(T v) { recordReturn(v); return v; }
  static int ret(int v) { recordReturn(v); return v; }
  static long ret(long v) { recordReturn(v); return v; }
  static double ret(double v) { recordReturn(v); return v; }
  static float ret(float v) { recordReturn(v); return v; }
  static boolean ret(boolean v) { recordReturn(v); return v; }
  static char ret(char v) { recordReturn(v); return v; }
  static short ret(short v) { recordReturn(v); return v; }
  static byte ret(byte v) { recordReturn(v); return v; }

  static void recordReturn(Object v) {
    if (busy || finished || suppressed > 0 || stack.isEmpty()) return;
    Frame top = stack.get(stack.size() - 1);
    top.returned = true;
    push("return", top.line, null, v == null ? NULL_RET : v);
  }
  static final Object NULL_RET = new Object();

  static void thrown(Throwable t) {
    if (t instanceof Stop || busy || finished || suppressed > 0) return;
    if (stack.isEmpty()) return;
    Frame top = stack.get(stack.size() - 1);
    top.returned = true; // unwinding: this frame does not "return" normally
    if (t == lastThrown) return; // already recorded in the frame that threw
    lastThrown = t;
    String type = t.getClass().getSimpleName(), msg = t.getMessage() == null ? "" : clip(t.getMessage());
    try {
      push("exception", top.line, ",\"exc\":{\"type\":" + q(type) + ",\"message\":" + q(msg) + "}", null);
      if (exception == null) exception = "{\"step\":" + (stepCount - 1) + ",\"type\":" + q(type) + ",\"message\":" + q(msg) + "}";
    } catch (Stop s) { /* limit reached while recording */ }
  }

  static void exit() {
    if (suppressed > 0) { suppressed--; return; }
    if (busy || finished || stack.isEmpty()) return;
    Frame top = stack.get(stack.size() - 1);
    if (!top.returned) { try { push("return", top.line, null, VOID); } catch (Stop s) { /* keep unwinding */ } }
    stack.remove(stack.size() - 1);
    stackDirty = true;
  }
  static final Object VOID = new Object();

  // ── steps ─────────────────────────────────────────────────────────────────
  static void check() {
    if (truncated != null) throw new Stop(truncated);
    if (stepCount >= MAX_STEPS) { truncated = "steps"; throw new Stop("steps"); }
    if (System.currentTimeMillis() - started > WALL_MS) { truncated = "time"; throw new Stop("time"); }
  }

  /** extra: raw JSON fields (",\"params\":[..]"); retVal: NULL_RET / VOID / value for return steps. */
  static void push(String ev, int line, String extra, Object retVal) {
    check();
    busy = true;
    try {
      java.util.LinkedHashMap<String, String> heap = new java.util.LinkedHashMap<>();
      java.util.ArrayDeque<Object> pending = new java.util.ArrayDeque<>();
      StringBuilder changed = new StringBuilder();
      StringBuilder locals = new StringBuilder();
      for (Frame f : stack) {
        StringBuilder lj = new StringBuilder("{");
        for (int i = 0; i < f.names.length; i++) {
          if (i > 0) lj.append(',');
          str(lj, f.names[i]); lj.append(':').append(val(f.vals[i], heap, pending));
        }
        String json = lj.append('}').toString();
        if (!json.equals(f.localsJson) || stepCount == 0) {
          f.localsJson = json;
          if (locals.length() > 0) locals.append(',');
          locals.append('"').append(f.id).append("\":").append(json);
          for (String n : f.names) { if (changed.length() > 0) changed.append(','); str(changed, f.id + ":" + n); }
        }
      }
      String ret = null;
      if (retVal != null && retVal != VOID) ret = retVal == NULL_RET ? "null" : val(retVal, heap, pending);
      while (!pending.isEmpty()) { Object o = pending.pop(); heap.put(ids.get(o), describe(o, heap, pending)); }

      StringBuilder hd = new StringBuilder();
      java.util.HashMap<String, String> next = new java.util.HashMap<>();
      for (java.util.Map.Entry<String, String> e : heap.entrySet()) {
        next.put(e.getKey(), e.getValue());
        if (!e.getValue().equals(prevHeap.get(e.getKey()))) {
          if (hd.length() > 0) hd.append(',');
          str(hd, e.getKey()); hd.append(':').append(e.getValue());
          if (changed.length() > 0) changed.append(',');
          str(changed, e.getKey());
        }
      }
      for (String id : prevHeap.keySet()) if (!next.containsKey(id)) { if (hd.length() > 0) hd.append(','); str(hd, id); hd.append(":null"); }
      prevHeap = next;

      StringBuilder s = new StringBuilder();
      s.append("{\"i\":").append(stepCount).append(",\"line\":").append(line).append(",\"ev\":\"").append(ev).append('"');
      if (stackDirty || stepCount == 0) {
        s.append(",\"stack\":[");
        for (int i = 0; i < stack.size(); i++) { Frame f = stack.get(i); if (i > 0) s.append(','); s.append("{\"id\":").append(f.id).append(",\"fn\":").append(q(f.fn)).append(",\"line\":").append(f.line).append('}'); }
        s.append(']');
        stackDirty = false;
      }
      if (locals.length() > 0) s.append(",\"locals\":{").append(locals).append('}');
      if (hd.length() > 0) s.append(",\"heap\":{").append(hd).append('}');
      if (ret != null) s.append(",\"ret\":").append(ret);
      flushLast();
      lastHead = s.toString();
      lastOut = stdout.length() > outMark ? new StringBuilder(stdout.substring(outMark)) : null;
      outMark = stdout.length();
      lastTail = (extra != null ? extra : "") + ",\"changed\":[" + changed + "]}";
      stepCount++;
    } finally { busy = false; }
  }

  static void flushLast() {
    if (lastHead == null) return;
    if (steps.length() > 0) steps.append(',');
    steps.append(lastHead);
    if (lastOut != null) steps.append(",\"out\":").append(q(lastOut.toString()));
    steps.append(lastTail);
    lastHead = null; lastOut = null; lastTail = null;
  }

  // ── values & heap ─────────────────────────────────────────────────────────
  static boolean inline(Object v) {
    return v == null || v instanceof Number || v instanceof Boolean || v instanceof Character || v instanceof CharSequence && !(v instanceof StringBuilder) && !(v instanceof StringBuffer) || v instanceof Enum;
  }

  static String val(Object v, java.util.Map<String, String> heap, java.util.ArrayDeque<Object> pending) {
    if (v == null) return "null";
    if (v instanceof Integer || v instanceof Short || v instanceof Byte) return v.toString();
    if (v instanceof Long) { long x = (Long) v; return Math.abs(x) > 9007199254740991L ? "{\"sp\":\"bigint\",\"v\":\"" + x + "\"}" : Long.toString(x); }
    if (v instanceof Double || v instanceof Float) {
      double d = ((Number) v).doubleValue();
      if (Double.isNaN(d)) return "{\"sp\":\"nan\"}";
      if (Double.isInfinite(d)) return d > 0 ? "{\"sp\":\"inf\"}" : "{\"sp\":\"-inf\"}";
      return d == Math.rint(d) && Math.abs(d) < 1e15 ? Long.toString((long) d) + ".0" : Double.toString(d);
    }
    if (v instanceof Number) return q(clip(v.toString()));
    if (v instanceof Boolean) return v.toString();
    if (v instanceof Character) return q(v.toString());
    if (v instanceof Enum) return q(((Enum<?>) v).name());
    if (v instanceof CharSequence && !(v instanceof StringBuilder) && !(v instanceof StringBuffer)) return q(clip(v.toString()));
    String id = ids.get(v);
    if (id == null) {
      if (ids.size() >= MAX_HEAP) { heapFull = true; return "{\"sp\":\"repr\",\"v\":" + q(v.getClass().getSimpleName()) + "}"; }
      id = "@" + (ids.size() + 1);
      ids.put(v, id);
    }
    if (!heap.containsKey(id)) { heap.put(id, "{\"t\":\"other\",\"cls\":\"?\",\"repr\":\"\"}"); pending.push(v); }
    return "{\"ref\":\"" + id + "\"}";
  }

  static String items(Iterable<?> it, int n, java.util.Map<String, String> heap, java.util.ArrayDeque<Object> pending) {
    StringBuilder b = new StringBuilder("[");
    int k = 0;
    for (Object x : it) { if (k >= MAX_ITEMS) break; if (k++ > 0) b.append(','); b.append(val(x, heap, pending)); }
    return b.append(']').toString();
  }

  static String describe(Object o, java.util.Map<String, String> heap, java.util.ArrayDeque<Object> pending) {
    Class<?> c = o.getClass();
    if (c.isArray()) {
      int n = java.lang.reflect.Array.getLength(o);
      StringBuilder b = new StringBuilder("{\"t\":\"list\",\"items\":[");
      for (int i = 0; i < Math.min(n, MAX_ITEMS); i++) { if (i > 0) b.append(','); b.append(val(java.lang.reflect.Array.get(o, i), heap, pending)); }
      return b.append("],\"n\":").append(n).append('}').toString();
    }
    if (o instanceof java.util.PriorityQueue) {
      Object[] arr = ((java.util.PriorityQueue<?>) o).toArray(); // internal heap order
      return "{\"t\":\"list\",\"items\":" + items(java.util.Arrays.asList(arr), arr.length, heap, pending) + ",\"n\":" + arr.length + ",\"cls\":\"PriorityQueue\"}";
    }
    if (o instanceof java.util.Stack) {
      java.util.Stack<?> s = (java.util.Stack<?>) o;
      return "{\"t\":\"list\",\"items\":" + items(s, s.size(), heap, pending) + ",\"n\":" + s.size() + ",\"cls\":\"Stack\"}";
    }
    if (o instanceof java.util.Deque) {
      java.util.Deque<?> d = (java.util.Deque<?>) o;
      return "{\"t\":\"list\",\"items\":" + items(d, d.size(), heap, pending) + ",\"n\":" + d.size() + ",\"cls\":\"deque\"}";
    }
    if (o instanceof java.util.List || o instanceof java.util.Queue) {
      java.util.Collection<?> l = (java.util.Collection<?>) o;
      return "{\"t\":\"list\",\"items\":" + items(l, l.size(), heap, pending) + ",\"n\":" + l.size() + "}";
    }
    if (o instanceof java.util.Set) {
      java.util.Set<?> s = (java.util.Set<?>) o;
      return "{\"t\":\"set\",\"items\":" + items(s, s.size(), heap, pending) + ",\"n\":" + s.size() + "}";
    }
    if (o instanceof java.util.Map) {
      java.util.Map<?, ?> m = (java.util.Map<?, ?>) o;
      StringBuilder b = new StringBuilder("{\"t\":\"dict\",\"entries\":[");
      int k = 0;
      for (java.util.Map.Entry<?, ?> e : m.entrySet()) { if (k >= MAX_ITEMS) break; if (k++ > 0) b.append(','); b.append('[').append(val(e.getKey(), heap, pending)).append(',').append(val(e.getValue(), heap, pending)).append(']'); }
      return b.append("],\"n\":").append(m.size()).append('}').toString();
    }
    if (o instanceof java.util.Map.Entry) {
      java.util.Map.Entry<?, ?> e = (java.util.Map.Entry<?, ?>) o;
      return "{\"t\":\"tuple\",\"items\":[" + val(e.getKey(), heap, pending) + "," + val(e.getValue(), heap, pending) + "],\"n\":2}";
    }
    if (o instanceof StringBuilder || o instanceof StringBuffer) return "{\"t\":\"other\",\"cls\":" + q(c.getSimpleName()) + ",\"repr\":" + q(clip(o.toString())) + "}";
    String cn = c.getName();
    if (cn.contains("$$Lambda") || cn.contains("$Lambda$")) return "{\"t\":\"func\",\"name\":\"lambda\"}";
    boolean jdk = c.getClassLoader() == null || cn.startsWith("java.") || cn.startsWith("javax.") || cn.startsWith("jdk.") || cn.startsWith("sun.");
    if (jdk) {
      String repr;
      try { repr = clip(String.valueOf(o)); } catch (Throwable t) { repr = cn; }
      return "{\"t\":\"other\",\"cls\":" + q(c.getSimpleName()) + ",\"repr\":" + q(repr) + "}";
    }
    // the student's / driver's own classes (ListNode, TreeNode, Pair…): every instance field, superclasses included
    StringBuilder b = new StringBuilder("{\"t\":\"node\",\"cls\":").append(q(c.getSimpleName().isEmpty() ? cn : c.getSimpleName())).append(",\"fields\":{");
    int k = 0;
    for (Class<?> x = c; x != null && x != Object.class; x = x.getSuperclass()) {
      for (java.lang.reflect.Field fl : x.getDeclaredFields()) {
        if (java.lang.reflect.Modifier.isStatic(fl.getModifiers()) || fl.isSynthetic()) continue;
        if (k >= MAX_ITEMS) break;
        Object fv;
        try { fl.setAccessible(true); fv = fl.get(o); } catch (Throwable t) { continue; }
        if (k++ > 0) b.append(',');
        str(b, fl.getName()); b.append(':').append(val(fv, heap, pending));
      }
    }
    return b.append("}}").toString();
  }

  // ── JSON ──────────────────────────────────────────────────────────────────
  static String clip(String s) { return s.length() > MAX_STR ? s.substring(0, MAX_STR) + "…" : s; }
  static String q(String s) { StringBuilder b = new StringBuilder(); str(b, s); return b.toString(); }
  static void str(StringBuilder b, String s) {
    b.append('"');
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      switch (ch) {
        case '"': b.append("\\\""); break;
        case '\\': b.append("\\\\"); break;
        case '\n': b.append("\\n"); break;
        case '\r': b.append("\\r"); break;
        case '\t': b.append("\\t"); break;
        default:
          if (ch < 0x20 || ch == 0x2028 || ch == 0x2029) b.append(String.format("\\u%04x", (int) ch));
          else b.append(ch);
      }
    }
    b.append('"');
  }

  // ── run the driver and print the trace ───────────────────────────────────
  interface Body { void run() throws Throwable; }

  static void run(Body driver) {
    realOut = System.out;
    started = System.currentTimeMillis();
    System.setOut(new java.io.PrintStream(new java.io.OutputStream() {
      public void write(int b) { if (stdout.length() < MAX_STDOUT) stdout.append((char) b); }
      public void write(byte[] b, int off, int len) { if (stdout.length() < MAX_STDOUT) stdout.append(new String(b, off, len, java.nio.charset.StandardCharsets.UTF_8)); }
    }, true));
    Runtime.getRuntime().addShutdownHook(new Thread(AbTrace::finish)); // the driver may call System.exit
    try { driver.run(); }
    catch (Stop s) { /* truncated */ }
    catch (Throwable t) {
      Throwable root = t instanceof java.lang.reflect.InvocationTargetException && t.getCause() != null ? t.getCause() : t;
      if (!(root instanceof Stop) && exception == null) exception = "{\"step\":" + Math.max(0, stepCount - 1) + ",\"type\":" + q(root.getClass().getSimpleName()) + ",\"message\":" + q(root.getMessage() == null ? "" : clip(root.getMessage())) + "}";
    }
    finish();
  }

  static synchronized void finish() {
    if (finished) return;
    System.out.flush();
    finished = true;
    if (heapFull && truncated == null) truncated = "heap";
    if (stdout.length() > outMark && lastHead != null) {
      // trailing output (e.g. the driver's final print) belongs to the last step
      if (lastOut == null) lastOut = new StringBuilder();
      lastOut.append(stdout.substring(outMark));
      outMark = stdout.length();
    }
    flushLast();
    StringBuilder t = new StringBuilder();
    t.append("{\"lang\":\"java\",\"entry\":").append(entry == null ? "null" : entry);
    t.append(",\"steps\":[").append(steps).append("],\"stdout\":").append(q(stdout.toString()));
    t.append(",\"exception\":").append(exception == null ? "null" : exception);
    t.append(",\"truncated\":").append(truncated == null ? "false" : q(truncated));
    t.append(",\"ms\":").append(System.currentTimeMillis() - started).append('}');
    realOut.print("\u0001ABTRACE\u0001");
    realOut.println(t);
    realOut.flush();
  }
}
`;
