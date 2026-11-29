/**
 * Python tracer source (Module 07 §3.2). Runs inside Pyodide (or CPython for the tests) and returns a JSON
 * `Trace` (types.ts) with per-step deltas. Kept as a TypeScript string so the worker can ship it without a
 * loader rule. `run_trace(prelude, user, driver, stdin, max_steps, max_heap, wall_ms)` → JSON string.
 *
 * Only frames of the `<user>` file are traced; the prelude and the driver run untraced (so the trace
 * starts at the harness call into the student's function). The tracer aborts the program with a
 * BaseException subclass when a limit is hit — `except Exception` in user code cannot swallow it.
 */
export const PYTHON_TRACER = String.raw`
import sys, io, json, time, math, types, collections, ast, operator

class _TraceLimit(BaseException):
    def __init__(self, reason):
        BaseException.__init__(self, reason)
        self.reason = reason

_MAX_ITEMS = 50
_MAX_STR = 200
_MAX_STDOUT = 20000
_LIVE_FRAMES = 40
_MAX_READS = 24
_MAX_CMPS = 8

_CMP_OPS = {
    ast.Eq: ("==", operator.eq), ast.NotEq: ("!=", operator.ne), ast.Lt: ("<", operator.lt), ast.LtE: ("<=", operator.le),
    ast.Gt: (">", operator.gt), ast.GtE: (">=", operator.ge), ast.Is: ("is", operator.is_), ast.IsNot: ("is not", operator.is_not),
    ast.In: ("in", lambda a, b: a in b), ast.NotIn: ("not in", lambda a, b: a not in b),
}
_CMP_FN = {name: fn for name, fn in _CMP_OPS.values()}
_PRIM = (int, float, str, bool, type(None))


class _Rewriter(ast.NodeTransformer):
    """Visualizer v2: route reads and single comparisons in the student's code through recording helpers.

    a[i] -> _ab_rd(a, i)   node.next -> _ab_ra(node, "next")   d.get(k) -> _ab_get(d, k)   a < b -> _ab_cmp(a, "<", b)
    Store/Del targets, slices, chained comparisons and method callees stay untouched; locations are copied so
    sys.settrace line numbers do not move. Helper names avoid a double underscore (class-body name mangling).
    """
    def _call(self, name, args, like):
        return ast.copy_location(ast.Call(func=ast.Name(id=name, ctx=ast.Load()), args=args, keywords=[]), like)

    def visit_Subscript(self, node):
        self.generic_visit(node)
        if not isinstance(node.ctx, ast.Load):
            return node
        sl = node.slice
        if isinstance(sl, ast.Slice) or (isinstance(sl, ast.Tuple) and any(isinstance(e, ast.Slice) for e in sl.elts)):
            return node
        return self._call("_ab_rd", [node.value, sl], node)

    def visit_Attribute(self, node):
        self.generic_visit(node)
        if not isinstance(node.ctx, ast.Load) or node.attr.startswith("__"):
            return node
        return self._call("_ab_ra", [node.value, ast.Constant(node.attr)], node)

    def visit_Call(self, node):
        f = node.func
        if isinstance(f, ast.Attribute):
            # keep the bound-method call shape (self / super() keep working); only rewrite the receiver and args
            f.value = self.visit(f.value)
            node.args = [self.visit(a) for a in node.args]
            node.keywords = [self.visit(k) for k in node.keywords]
            if f.attr == "get" and len(node.args) >= 1 and not node.keywords and isinstance(f.ctx, ast.Load) and not any(isinstance(a, ast.Starred) for a in node.args):
                return self._call("_ab_get", [f.value] + node.args, node)
            return node
        return self.generic_visit(node)

    def visit_Compare(self, node):
        self.generic_visit(node)
        if len(node.ops) != 1:
            return node
        op = _CMP_OPS.get(type(node.ops[0]))
        if op is None:
            return node
        return self._call("_ab_cmp", [node.left, ast.Constant(op[0]), node.comparators[0]], node)


def _compile_user(user):
    """Compile the student's code with the v2 read/compare rewrite; fall back to the plain source."""
    try:
        tree = ast.parse(user, "<user>")
    except SyntaxError:
        raise
    try:
        tree = ast.fix_missing_locations(_Rewriter().visit(tree))
        return compile(tree, "<user>", "exec")
    except Exception:
        return compile(user, "<user>", "exec")

_SKIP_NAMES = {"__builtins__", "__name__", "__doc__", "__package__", "__loader__", "__spec__", "__file__", "__cached__"}

class _Tracer:
    def __init__(self, max_steps, max_heap, wall_ms):
        self.max_steps = max_steps
        self.max_heap = max_heap
        self.wall_ms = wall_ms
        self.started = time.time()
        self.steps = []
        self.stack = []          # list of dict(id, fn, line, frame, locals, locals_json)
        self.frame_ids = {}      # id(frame) -> seq
        self.frame_seq = 0
        self.ids = {}            # id(obj) -> "@n"
        self.keep = {}           # "@n" -> obj (strong refs keep ids stable)
        self.heap_full = False
        self.prev_heap_json = {}
        self.stack_dirty = True
        self.out = io.StringIO()
        self.out_mark = 0
        self.entry = None
        self.exception = None
        self.truncated = False
        self.limit = None
        self.last_exc = None
        self.reads = []          # (container, key) since the last step (v2)
        self.cmps = []           # (left, op, right, result) since the last step (v2)

    # ── v2 recording helpers (called from the rewritten user code) ──────────
    def rd(self, obj, key):
        v = obj[key]
        if len(self.reads) < _MAX_READS and isinstance(key, _PRIM) and not isinstance(obj, (str, bytes)):
            self.reads.append((obj, key))
        return v

    def ra(self, obj, name):
        v = getattr(obj, name)
        if len(self.reads) < _MAX_READS:
            d = getattr(obj, "__dict__", None)
            if isinstance(d, dict) and name in d and not isinstance(obj, (type, types.ModuleType)):
                self.reads.append((obj, name))
        return v

    def get(self, obj, *args):
        v = obj.get(*args)
        if isinstance(obj, dict) and len(self.reads) < _MAX_READS and isinstance(args[0], _PRIM):
            self.reads.append((obj, args[0]))
        return v

    def cmp(self, a, op, b):
        r = _CMP_FN[op](a, b)
        if len(self.cmps) < _MAX_CMPS:
            try:
                self.cmps.append((a, op, b, bool(r)))
            except Exception:
                pass
        return r

    def _light(self, v):
        """Operand value without growing the heap and in O(1): primitives inline, known objects by ref, other
        containers as "list(len=...)", other objects by type name. Never calls user code (__repr__ / __len__ of a
        user class) and never walks a large container."""
        if v is None or v is True or v is False or type(v) in (int, float, str):
            return self._val(v, {}, [])
        i = self.ids.get(id(v))
        if i is not None:
            return {"ref": i}
        t = type(v)
        if t in (list, tuple, set, frozenset, dict, collections.deque, bytes, bytearray, range):
            try:
                return {"sp": "repr", "v": "%s(len=%d)" % (t.__name__, len(v))}
            except Exception:
                pass
        return {"sp": "repr", "v": "%s object" % getattr(t, "__name__", "?")}

    # ── limits ──────────────────────────────────────────────
    def _check(self):
        if self.limit is not None:
            raise self.limit
        if len(self.steps) >= self.max_steps:
            self.truncated = "steps"; self.limit = _TraceLimit("steps"); raise self.limit
        if (time.time() - self.started) * 1000 > self.wall_ms:
            self.truncated = "time"; self.limit = _TraceLimit("time"); raise self.limit

    # ── serialisation ───────────────────────────────────────
    def _id(self, o):
        k = id(o)
        i = self.ids.get(k)
        if i is None:
            if len(self.ids) >= self.max_heap:
                self.heap_full = True
                return None
            i = "@%d" % (len(self.ids) + 1)
            self.ids[k] = i
            self.keep[i] = o
        return i

    def _val(self, v, heap, pending):
        if v is None or v is True or v is False:
            return v
        t = type(v)
        if t is int:
            if -9007199254740991 <= v <= 9007199254740991:
                return v
            # str() of a huge int is quadratic and raises past 4300 digits (Python 3.11+): describe instead
            if v.bit_length() > 3000:
                return {"sp": "bigint", "v": "<%d-bit integer>" % v.bit_length()}
            return {"sp": "bigint", "v": str(v)}
        if t is float:
            if math.isnan(v): return {"sp": "nan"}
            if math.isinf(v): return {"sp": "inf" if v > 0 else "-inf"}
            return v
        if t is str:
            return v if len(v) <= _MAX_STR else v[:_MAX_STR] + "…"
        if t is bytes or t is bytearray:
            return repr(v)[:_MAX_STR]
        i = self._id(v)
        if i is None:
            return {"sp": "undefined"}
        if i not in heap:
            heap[i] = None
            pending.append(v)
        return {"ref": i}

    def _describe(self, o, heap, pending):
        s = lambda x: self._val(x, heap, pending)
        t = type(o)
        if t is list:
            return {"t": "list", "items": [s(x) for x in o[:_MAX_ITEMS]], "n": len(o)}
        if t is tuple:
            return {"t": "tuple", "items": [s(x) for x in o[:_MAX_ITEMS]], "n": len(o)}
        if t is set or t is frozenset:
            items = list(o)
            try:
                items = sorted(items)
            except Exception:
                pass
            return {"t": "set", "items": [s(x) for x in items[:_MAX_ITEMS]], "n": len(o)}
        if isinstance(o, dict):
            items = list(o.items())
            return {"t": "dict", "entries": [[s(k), s(v)] for k, v in items[:_MAX_ITEMS]], "n": len(o)}
        if isinstance(o, collections.deque):
            items = list(o)
            return {"t": "list", "items": [s(x) for x in items[:_MAX_ITEMS]], "n": len(o), "cls": "deque"}
        if isinstance(o, (types.FunctionType, types.BuiltinFunctionType, types.MethodType, type, types.ModuleType)):
            return {"t": "func", "name": getattr(o, "__name__", "?")}
        if isinstance(o, (list, tuple)):
            return {"t": "list", "items": [s(x) for x in list(o)[:_MAX_ITEMS]], "n": len(o)}
        d = getattr(o, "__dict__", None)
        if d is not None:
            fields = {}
            n = 0
            for k, v in d.items():
                if n >= _MAX_ITEMS: break
                if k.startswith("__"): continue
                fields[k] = s(v); n += 1
            return {"t": "node", "cls": t.__name__, "fields": fields}
        slots = getattr(t, "__slots__", None)
        if slots:
            fields = {}
            for k in slots:
                if hasattr(o, k): fields[k] = s(getattr(o, k))
            return {"t": "node", "cls": t.__name__, "fields": fields}
        try:
            r = repr(o)
        except Exception:
            r = "?"
        return {"t": "other", "cls": t.__name__, "repr": r[:80]}

    def _complete(self, heap, pending):
        while pending:
            o = pending.pop()
            heap[self.ids[id(o)]] = self._describe(o, heap, pending)

    def _locals(self, frame, heap, pending):
        out = {}
        try:
            items = list(frame.f_locals.items())
        except Exception:
            return out
        for k, v in items:
            if k in _SKIP_NAMES or k.startswith("__"): continue
            if k == "self" and not getattr(v, "__dict__", None): continue
            if isinstance(v, types.ModuleType): continue
            out[k] = self._val(v, heap, pending)
        return out

    # ── steps ───────────────────────────────────────────────
    def _push(self, ev, line, extra=None):
        self._check()
        changed = []
        step = {"i": len(self.steps), "line": line, "ev": ev, "changed": changed}
        if extra: step.update(extra)
        heap = {}
        pending = []
        locals_delta = {}
        first = max(0, len(self.stack) - _LIVE_FRAMES)
        for k, f in enumerate(self.stack):
            if k >= first:
                loc = self._locals(f["frame"], heap, pending)
                j = json.dumps(loc, sort_keys=True)
                if j != f["locals_json"] or not self.steps:
                    f["locals_json"] = j
                    f["locals"] = loc
                    locals_delta[str(f["id"])] = loc
                    for name in loc: changed.append("%d:%s" % (f["id"], name))
            else:
                for v in f["locals"].values():
                    if isinstance(v, dict) and "ref" in v and v["ref"] not in heap:
                        o = self.keep.get(v["ref"])
                        if o is not None:
                            heap[v["ref"]] = None; pending.append(o)
        if extra and "ret" in extra:
            r = extra["ret"]
            if isinstance(r, dict) and "ref" in r and r["ref"] not in heap:
                o = self.keep.get(r["ref"])
                if o is not None:
                    heap[r["ref"]] = None; pending.append(o)
        self._complete(heap, pending)
        heap_json = {}
        delta = {}
        for i, obj in heap.items():
            j = json.dumps(obj, sort_keys=True)
            heap_json[i] = j
            if self.prev_heap_json.get(i) != j:
                delta[i] = obj; changed.append(i)
        for i in self.prev_heap_json:
            if i not in heap: delta[i] = None
        self.prev_heap_json = heap_json
        if self.reads:
            reads = []
            for obj, key in self.reads:
                i = self.ids.get(id(obj))
                if i is not None and i in heap:
                    reads.append({"id": i, "k": self._val(key, {}, [])})
            if reads: step["reads"] = reads
            self.reads = []
        if self.cmps:
            step["cmp"] = [{"l": self._light(a), "op": op, "r": self._light(b), "res": r} for a, op, b, r in self.cmps]
            self.cmps = []
        if locals_delta: step["locals"] = locals_delta
        if delta: step["heap"] = delta
        if self.stack_dirty or not self.steps:
            step["stack"] = [{"id": f["id"], "fn": f["fn"], "line": f["line"]} for f in self.stack]
            self.stack_dirty = False
        text = self.out.getvalue()
        if len(text) > self.out_mark:
            step["out"] = text[self.out_mark:]
            self.out_mark = len(text)
        self.steps.append(step)

    # ── sys.settrace hooks ──────────────────────────────────
    def global_trace(self, frame, event, arg):
        if frame.f_code.co_filename != "<user>":
            return None
        if frame.f_code.co_name == "<module>":
            return None
        if event == "call":
            self.frame_seq += 1
            fid = self.frame_seq
            self.frame_ids[id(frame)] = fid
            fn = frame.f_code.co_name
            self.stack.append({"id": fid, "fn": fn, "line": frame.f_lineno, "frame": frame, "locals": {}, "locals_json": ""})
            self.stack_dirty = True
            if self.entry is None:
                heap = {}; pending = []
                args = self._locals(frame, heap, pending)
                self._complete(heap, pending)
                self.entry = {"fn": fn, "args": args}
            co = frame.f_code
            n = co.co_argcount + co.co_kwonlyargcount + (1 if co.co_flags & 0x04 else 0) + (1 if co.co_flags & 0x08 else 0)
            self._push("call", frame.f_lineno, {"params": [p for p in co.co_varnames[:n] if p != "self"]})
            return self.local_trace
        return None

    def local_trace(self, frame, event, arg):
        if self.limit is not None:
            raise self.limit
        top = self.stack[-1] if self.stack else None
        if top is None or top["frame"] is not frame:
            # frames we did not see enter (should not happen) — ignore
            return self.local_trace
        if event == "line":
            top["line"] = frame.f_lineno
            self._push("line", frame.f_lineno)
        elif event == "return":
            heap = {}; pending = []
            v = self._val(arg, heap, pending)
            self._push("return", top["line"], {"ret": v})
            self.stack.pop()
            self.stack_dirty = True
        elif event == "exception":
            etype, evalue, tb = arg
            if etype is not _TraceLimit and evalue is not self.last_exc and not (isinstance(evalue, (StopIteration, GeneratorExit))):
                self.last_exc = evalue
                msg = str(evalue)
                if len(msg) > _MAX_STR: msg = msg[:_MAX_STR] + "…"
                try:
                    self._push("exception", frame.f_lineno, {"exc": {"type": etype.__name__, "message": msg}})
                    if self.exception is None:
                        self.exception = {"step": len(self.steps) - 1, "type": etype.__name__, "message": msg}
                except _TraceLimit:
                    pass
        return self.local_trace

    def finish(self, fatal=None):
        if self.heap_full and not self.truncated:
            self.truncated = "heap"
        if fatal is not None and not isinstance(fatal, _TraceLimit) and self.exception is None:
            msg = str(fatal)
            if len(msg) > _MAX_STR: msg = msg[:_MAX_STR] + "…"
            self.exception = {"step": max(0, len(self.steps) - 1), "type": type(fatal).__name__, "message": msg}
        text = self.out.getvalue()
        if len(text) > _MAX_STDOUT: text = text[:_MAX_STDOUT]
        if len(text) > self.out_mark and self.steps:
            last = self.steps[-1]
            last["out"] = last.get("out", "") + text[self.out_mark:]
            self.out_mark = len(text)
        return {
            "lang": "python", "entry": self.entry, "steps": self.steps, "stdout": text,
            "exception": self.exception, "truncated": self.truncated,
            "ms": int((time.time() - self.started) * 1000),
        }


def run_trace(prelude, user, driver, stdin, max_steps=3000, max_heap=500, wall_ms=5000):
    tracer = _Tracer(max_steps, max_heap, wall_ms)
    g = {"__name__": "__main__", "_ab_rd": tracer.rd, "_ab_ra": tracer.ra, "_ab_get": tracer.get, "_ab_cmp": tracer.cmp}
    old_stdin, old_stdout = sys.stdin, sys.stdout
    sys.stdin = io.StringIO(stdin)
    sys.stdout = tracer.out
    fatal = None
    try:
        exec(compile(prelude, "<prelude>", "exec"), g)
        exec(_compile_user(user), g)
        sys.settrace(tracer.global_trace)
        try:
            exec(compile(driver, "<driver>", "exec"), g)
        finally:
            sys.settrace(None)
    except _TraceLimit as e:
        fatal = e
    except SyntaxError as e:
        fatal = e
        if tracer.exception is None:
            tracer.exception = {"step": 0, "type": "SyntaxError", "message": "%s (line %s)" % (e.msg, e.lineno)}
    except BaseException as e:
        fatal = e
    finally:
        sys.settrace(None)
        sys.stdin, sys.stdout = old_stdin, old_stdout
    return json.dumps(tracer.finish(fatal))
`;
