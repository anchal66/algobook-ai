/**
 * Curated JDK 17 API table for DSA practice: the classes and members LeetCode-style solutions actually use, with
 * signatures and one-line docs. Each member is a compact signature string parsed once at load:
 *   "static <T> void sort(T[] a, Comparator<? super T> c) | Sorts the array with the comparator."
 *   "static int MAX_VALUE | 2^31 - 1"            (a field: no parentheses)
 *   "new(int initialCapacity) | ..."             (a constructor)
 */
import { tokenize } from "./lexer";
import { parseType, parseTypeAt, type JType } from "./types";

export interface ParamDef { name: string; type: JType }
export interface MethodDef {
  name: string;
  ret: JType;
  params: ParamDef[];
  varargs: boolean;
  isStatic: boolean;
  typeParams: string[];
  doc?: string;
  /** declaring class (filled in by the table / user-class builder) */
  owner: string;
}
export interface FieldDef { name: string; type: JType; isStatic: boolean; doc?: string; owner: string }
export interface ClassDef {
  name: string;
  typeParams: string[];
  /** direct supertypes, in terms of this class's type params */
  supers: JType[];
  methods: MethodDef[];
  fields: FieldDef[];
  ctors: MethodDef[];
  doc?: string;
  isInterface?: boolean;
  /** single abstract method — for lambda parameter types */
  sam?: { params: JType[]; ret: JType };
  /** nested type names reachable as `Outer.Inner` */
  nested?: string[];
  /** true for classes declared in the student's file */
  user?: boolean;
}

export function parseMember(src: string, owner: string): { kind: "method" | "field" | "ctor"; m?: MethodDef; f?: FieldDef } {
  const [sig, ...docParts] = src.split(" | ");
  const doc = docParts.join(" | ").trim() || undefined;
  const toks = tokenize(sig).tokens;
  let i = 0;
  let isStatic = false;
  if (toks[i]?.text === "static") { isStatic = true; i++; }
  const typeParams: string[] = [];
  if (toks[i]?.text === "<") {
    i++;
    while (toks[i] && toks[i].text !== ">") { if (toks[i].kind === "ident") typeParams.push(toks[i].text); i++; }
    i++;
  }
  if (toks[i]?.text === "new") {
    const params = parseParams(toks, i + 1);
    return { kind: "ctor", m: { name: owner, ret: parseType(owner), params: params.params, varargs: params.varargs, isStatic: false, typeParams, doc, owner } };
  }
  const r = parseTypeAt(toks, i, { allowVarargs: false });
  if (!r) throw new Error(`bad member: ${src}`);
  const name = toks[r.next]?.text;
  if (!name) throw new Error(`bad member: ${src}`);
  if (toks[r.next + 1]?.text !== "(") return { kind: "field", f: { name, type: r.type, isStatic, doc, owner } };
  const params = parseParams(toks, r.next + 1);
  return { kind: "method", m: { name, ret: r.type, params: params.params, varargs: params.varargs, isStatic, typeParams, doc, owner } };
}

function parseParams(toks: ReturnType<typeof tokenize>["tokens"], open: number): { params: ParamDef[]; varargs: boolean } {
  const params: ParamDef[] = [];
  let varargs = false;
  let j = open + 1;
  while (toks[j] && toks[j].text !== ")") {
    const r = parseTypeAt(toks, j, { allowVarargs: true });
    if (!r) throw new Error(`bad params at ${toks[j].text}`);
    if (toks[r.next - 1]?.text === "...") varargs = true;
    params.push({ name: toks[r.next].text, type: r.type });
    j = r.next + 1;
    if (toks[j]?.text === ",") j++;
  }
  return { params, varargs };
}

interface Spec {
  tp?: string[];
  supers?: string[];
  doc?: string;
  iface?: boolean;
  sam?: string; // "int (T, T)"
  nested?: string[];
  members: string[];
}

const SPECS: Record<string, Spec> = {
  Object: {
    members: [
      "boolean equals(Object o) | Indicates whether some other object is \"equal to\" this one.",
      "int hashCode() | Returns a hash code value for the object.",
      "String toString() | Returns a string representation of the object.",
    ],
  },
  Iterable: {
    tp: ["T"], iface: true, doc: "Something an enhanced for loop can walk.",
    members: [
      "Iterator<T> iterator() | Returns an iterator over the elements.",
      "void forEach(Consumer<? super T> action) | Performs the action for each element.",
    ],
  },
  Iterator: {
    tp: ["E"], iface: true,
    members: [
      "boolean hasNext() | Returns true if the iteration has more elements.",
      "E next() | Returns the next element in the iteration.",
      "void remove() | Removes the last element returned by next().",
    ],
  },
  Collection: {
    tp: ["E"], supers: ["Iterable<E>"], iface: true,
    members: [
      "int size() | Returns the number of elements.",
      "boolean isEmpty() | Returns true if there are no elements.",
      "boolean contains(Object o) | Returns true if the collection contains the element.",
      "boolean add(E e) | Adds the element.",
      "boolean remove(Object o) | Removes one instance of the element, if present.",
      "boolean addAll(Collection<? extends E> c) | Adds all elements of c.",
      "boolean removeAll(Collection<?> c) | Removes all elements also contained in c.",
      "boolean retainAll(Collection<?> c) | Keeps only the elements also contained in c.",
      "boolean containsAll(Collection<?> c) | Returns true if all elements of c are contained.",
      "boolean removeIf(Predicate<? super E> filter) | Removes the elements matching the predicate.",
      "void clear() | Removes all elements.",
      "Object[] toArray() | Returns an array of all elements.",
      "<T> T[] toArray(T[] a) | Returns an array of all elements, typed like a.",
      "Stream<E> stream() | Returns a sequential Stream over the elements.",
    ],
  },
  List: {
    tp: ["E"], supers: ["Collection<E>"], iface: true, doc: "An ordered collection (sequence) with positional access.",
    members: [
      "E get(int index) | Returns the element at the position.",
      "E set(int index, E element) | Replaces the element at the position; returns the old one.",
      "void add(int index, E element) | Inserts the element at the position.",
      "E remove(int index) | Removes the element at the position and returns it.",
      "int indexOf(Object o) | Index of the first occurrence, or -1.",
      "int lastIndexOf(Object o) | Index of the last occurrence, or -1.",
      "List<E> subList(int fromIndex, int toIndex) | View of the range [fromIndex, toIndex).",
      "void sort(Comparator<? super E> c) | Sorts the list (null = natural order).",
      "boolean addAll(int index, Collection<? extends E> c) | Inserts all elements of c at the position.",
      "void replaceAll(UnaryOperator<E> operator) | Replaces each element with the operator's result.",
      "ListIterator<E> listIterator() | Returns a list iterator.",
      "static <T> List<T> of(T... elements) | Unmodifiable list of the elements.",
      "static <T> List<T> copyOf(Collection<? extends T> coll) | Unmodifiable copy of the collection.",
    ],
  },
  ListIterator: { tp: ["E"], supers: ["Iterator<E>"], iface: true, members: ["boolean hasPrevious() | ", "E previous() | ", "void set(E e) | ", "void add(E e) | "] },
  ArrayList: {
    tp: ["E"], supers: ["List<E>"], doc: "Resizable-array List; O(1) get/set, amortised O(1) add at the end.",
    members: [
      "new() | Empty list.", "new(int initialCapacity) | Empty list with the capacity.", "new(Collection<? extends E> c) | Copy of c.",
      "void ensureCapacity(int minCapacity) | ", "void trimToSize() | ",
    ],
  },
  LinkedList: {
    tp: ["E"], supers: ["List<E>", "Deque<E>"], doc: "Doubly-linked List and Deque.",
    members: ["new() | Empty list.", "new(Collection<? extends E> c) | Copy of c."],
  },
  Queue: {
    tp: ["E"], supers: ["Collection<E>"], iface: true, doc: "FIFO queue (offer at the tail, poll from the head).",
    members: [
      "boolean offer(E e) | Inserts at the tail.",
      "E poll() | Removes and returns the head, or null if empty.",
      "E peek() | Returns the head without removing it, or null if empty.",
      "E element() | Returns the head; throws if empty.",
      "E remove() | Removes and returns the head; throws if empty.",
    ],
  },
  Deque: {
    tp: ["E"], supers: ["Queue<E>"], iface: true, doc: "Double-ended queue — use as a stack (push/pop/peek) or a queue.",
    members: [
      "void push(E e) | Pushes onto the front (stack top).",
      "E pop() | Removes and returns the front (stack top); throws if empty.",
      "void addFirst(E e) | Inserts at the front.", "void addLast(E e) | Inserts at the end.",
      "boolean offerFirst(E e) | Inserts at the front.", "boolean offerLast(E e) | Inserts at the end.",
      "E pollFirst() | Removes the first element, or null.", "E pollLast() | Removes the last element, or null.",
      "E peekFirst() | First element, or null.", "E peekLast() | Last element, or null.",
      "E removeFirst() | Removes the first element; throws if empty.", "E removeLast() | Removes the last element; throws if empty.",
      "E getFirst() | First element; throws if empty.", "E getLast() | Last element; throws if empty.",
      "Iterator<E> descendingIterator() | Iterates from last to first.",
    ],
  },
  ArrayDeque: {
    tp: ["E"], supers: ["Deque<E>"], doc: "Array-backed Deque — the fastest stack/queue (no nulls).",
    members: ["new() | Empty deque.", "new(int numElements) | Empty deque with the capacity.", "new(Collection<? extends E> c) | Copy of c."],
  },
  Stack: {
    tp: ["E"], supers: ["List<E>"], doc: "Legacy LIFO stack (prefer ArrayDeque).",
    members: [
      "new() | Empty stack.",
      "E push(E item) | Pushes onto the top.", "E pop() | Removes and returns the top; throws if empty.",
      "E peek() | Returns the top; throws if empty.", "boolean empty() | True if the stack is empty.",
      "int search(Object o) | 1-based distance from the top, or -1.",
    ],
  },
  PriorityQueue: {
    tp: ["E"], supers: ["Queue<E>"], doc: "Binary heap; poll() returns the smallest by the comparator (min-heap by default). O(log n) offer/poll.",
    members: [
      "new() | Min-heap by natural order.",
      "new(Comparator<? super E> comparator) | Heap ordered by the comparator, e.g. (a, b) -> b - a for a max-heap.",
      "new(int initialCapacity, Comparator<? super E> comparator) | ",
      "new(Collection<? extends E> c) | Heap of the elements of c.",
      "Comparator<? super E> comparator() | The comparator, or null for natural order.",
    ],
  },
  Set: {
    tp: ["E"], supers: ["Collection<E>"], iface: true, doc: "A collection without duplicates.",
    members: ["static <T> Set<T> of(T... elements) | Unmodifiable set of the elements.", "static <T> Set<T> copyOf(Collection<? extends T> coll) | "],
  },
  HashSet: { tp: ["E"], supers: ["Set<E>"], doc: "Hash table Set; O(1) add/contains/remove.", members: ["new() | Empty set.", "new(int initialCapacity) | ", "new(Collection<? extends E> c) | Set of the elements of c."] },
  LinkedHashSet: { tp: ["E"], supers: ["Set<E>"], doc: "HashSet that remembers insertion order.", members: ["new() | ", "new(Collection<? extends E> c) | "] },
  TreeSet: {
    tp: ["E"], supers: ["Set<E>"], doc: "Sorted set (red-black tree); O(log n) operations plus floor/ceiling queries.",
    members: [
      "new() | Natural order.", "new(Comparator<? super E> comparator) | Ordered by the comparator.", "new(Collection<? extends E> c) | ",
      "E first() | Lowest element; throws if empty.", "E last() | Highest element; throws if empty.",
      "E floor(E e) | Greatest element <= e, or null.", "E ceiling(E e) | Least element >= e, or null.",
      "E lower(E e) | Greatest element < e, or null.", "E higher(E e) | Least element > e, or null.",
      "E pollFirst() | Removes the lowest, or null.", "E pollLast() | Removes the highest, or null.",
      "TreeSet<E> headSet(E toElement) | Elements < toElement.", "TreeSet<E> tailSet(E fromElement) | Elements >= fromElement.",
      "TreeSet<E> subSet(E fromElement, E toElement) | Elements in [from, to).",
      "TreeSet<E> descendingSet() | Reverse-order view.", "Iterator<E> descendingIterator() | ",
    ],
  },
  Map: {
    tp: ["K", "V"], iface: true, nested: ["Entry"], doc: "Key → value mapping.",
    members: [
      "V get(Object key) | Value for the key, or null.",
      "V put(K key, V value) | Associates the value with the key; returns the previous value.",
      "V getOrDefault(Object key, V defaultValue) | Value for the key, or defaultValue if absent.",
      "boolean containsKey(Object key) | True if the key is present.",
      "boolean containsValue(Object value) | True if some key maps to the value.",
      "V remove(Object key) | Removes the key; returns its value or null.",
      "int size() | Number of entries.", "boolean isEmpty() | True if there are no entries.", "void clear() | Removes all entries.",
      "Set<K> keySet() | Set view of the keys.", "Collection<V> values() | Collection view of the values.",
      "Set<Map.Entry<K, V>> entrySet() | Set view of the entries — iterate with for (Map.Entry<K, V> e : map.entrySet()).",
      "V putIfAbsent(K key, V value) | Puts only if the key is absent; returns the current value.",
      "V computeIfAbsent(K key, Function<? super K, ? extends V> mappingFunction) | Value for the key, creating it first if absent — e.g. map.computeIfAbsent(k, x -> new ArrayList<>()).add(v).",
      "V computeIfPresent(K key, BiFunction<? super K, ? super V, ? extends V> remappingFunction) | ",
      "V compute(K key, BiFunction<? super K, ? super V, ? extends V> remappingFunction) | ",
      "V merge(K key, V value, BiFunction<? super V, ? super V, ? extends V> remappingFunction) | Combines with the existing value — e.g. map.merge(k, 1, Integer::sum) counts.",
      "void putAll(Map<? extends K, ? extends V> m) | Copies all entries of m.",
      "void forEach(BiConsumer<? super K, ? super V> action) | Runs the action for each entry.",
      "V replace(K key, V value) | Replaces the value only if the key is present.",
      "static <K, V> Map<K, V> of() | Unmodifiable map (up to 10 key/value pairs: Map.of(k1, v1, k2, v2)).",
      "static <K, V> Map.Entry<K, V> entry(K k, V v) | An unmodifiable entry.",
    ],
  },
  "Map.Entry": {
    tp: ["K", "V"], iface: true, doc: "A key/value pair of a Map.",
    members: [
      "K getKey() | The key.", "V getValue() | The value.", "V setValue(V value) | Replaces the value (writes through to the map).",
      "static <K, V> Comparator<Map.Entry<K, V>> comparingByKey() | ", "static <K, V> Comparator<Map.Entry<K, V>> comparingByValue() | ",
    ],
  },
  HashMap: { tp: ["K", "V"], supers: ["Map<K, V>"], doc: "Hash table Map; O(1) get/put.", members: ["new() | Empty map.", "new(int initialCapacity) | ", "new(Map<? extends K, ? extends V> m) | Copy of m."] },
  LinkedHashMap: { tp: ["K", "V"], supers: ["Map<K, V>"], doc: "HashMap that remembers insertion (or access) order — handy for LRU caches.", members: ["new() | ", "new(int initialCapacity, float loadFactor, boolean accessOrder) | accessOrder = true gives LRU order."] },
  TreeMap: {
    tp: ["K", "V"], supers: ["Map<K, V>"], doc: "Sorted map (red-black tree); O(log n) operations plus floor/ceiling queries.",
    members: [
      "new() | Natural key order.", "new(Comparator<? super K> comparator) | Keys ordered by the comparator.",
      "K firstKey() | Lowest key; throws if empty.", "K lastKey() | Highest key; throws if empty.",
      "K floorKey(K key) | Greatest key <= key, or null.", "K ceilingKey(K key) | Least key >= key, or null.",
      "K lowerKey(K key) | Greatest key < key, or null.", "K higherKey(K key) | Least key > key, or null.",
      "Map.Entry<K, V> firstEntry() | ", "Map.Entry<K, V> lastEntry() | ",
      "Map.Entry<K, V> floorEntry(K key) | ", "Map.Entry<K, V> ceilingEntry(K key) | ",
      "Map.Entry<K, V> lowerEntry(K key) | ", "Map.Entry<K, V> higherEntry(K key) | ",
      "Map.Entry<K, V> pollFirstEntry() | Removes and returns the lowest entry.", "Map.Entry<K, V> pollLastEntry() | Removes and returns the highest entry.",
      "TreeMap<K, V> headMap(K toKey) | Entries with keys < toKey.", "TreeMap<K, V> tailMap(K fromKey) | Entries with keys >= fromKey.",
      "TreeMap<K, V> subMap(K fromKey, K toKey) | Entries with keys in [from, to).", "TreeMap<K, V> descendingMap() | Reverse-order view.",
      "TreeSet<K> navigableKeySet() | ", "TreeSet<K> descendingKeySet() | ",
    ],
  },
  String: {
    supers: ["CharSequence"], doc: "Immutable sequence of chars.",
    members: [
      "new(char[] value) | String from the chars.", "new(char[] value, int offset, int count) | ", "new(String original) | ",
      "int length() | Number of chars.",
      "char charAt(int index) | The char at the index.",
      "String substring(int beginIndex) | Suffix from beginIndex.",
      "String substring(int beginIndex, int endIndex) | Chars in [beginIndex, endIndex).",
      "int indexOf(String str) | Index of the first occurrence, or -1.", "int indexOf(int ch) | ", "int indexOf(String str, int fromIndex) | ", "int indexOf(int ch, int fromIndex) | ",
      "int lastIndexOf(String str) | ", "int lastIndexOf(int ch) | ",
      "boolean contains(CharSequence s) | True if s occurs in this string.",
      "boolean startsWith(String prefix) | ", "boolean startsWith(String prefix, int toffset) | ", "boolean endsWith(String suffix) | ",
      "boolean equals(Object anObject) | Content equality (never use == for strings).",
      "boolean equalsIgnoreCase(String anotherString) | ",
      "int compareTo(String anotherString) | Lexicographic comparison (<0, 0, >0).",
      "boolean isEmpty() | True if length() == 0.", "boolean isBlank() | True if empty or only whitespace.",
      "char[] toCharArray() | A new char array with the contents.",
      "String toLowerCase() | ", "String toUpperCase() | ", "String trim() | Strips leading/trailing whitespace (<= ' ').", "String strip() | Strips leading/trailing Unicode whitespace.",
      "String[] split(String regex) | Splits around matches of the regex, e.g. s.split(\"\\\\s+\").",
      "String[] split(String regex, int limit) | ",
      "String replace(char oldChar, char newChar) | ", "String replace(CharSequence target, CharSequence replacement) | ",
      "String replaceAll(String regex, String replacement) | ",
      "IntStream chars() | Stream of the char values.",
      "String repeat(int count) | This string repeated count times.",
      "String concat(String str) | ", "boolean matches(String regex) | ", "int hashCode() | ",
      "static String valueOf(int i) | ", "static String valueOf(char c) | ", "static String valueOf(char[] data) | ", "static String valueOf(long l) | ", "static String valueOf(double d) | ", "static String valueOf(Object obj) | ",
      "static String join(CharSequence delimiter, CharSequence... elements) | Joins with the delimiter.",
      "static String join(CharSequence delimiter, Iterable<? extends CharSequence> elements) | Joins with the delimiter, e.g. String.join(\",\", list).",
      "static String format(String format, Object... args) | printf-style formatting.",
    ],
  },
  CharSequence: { iface: true, members: ["int length() | ", "char charAt(int index) | "] },
  StringBuilder: {
    supers: ["CharSequence"], doc: "Mutable string — build strings in loops with append, then toString().",
    members: [
      "new() | Empty builder.", "new(String str) | Builder with the contents.", "new(int capacity) | ",
      "StringBuilder append(Object obj) | Appends (any type: char, int, String, …); returns this for chaining.",
      "StringBuilder insert(int offset, Object obj) | Inserts at the offset.",
      "int length() | ", "char charAt(int index) | ",
      "void setCharAt(int index, char ch) | ", "StringBuilder deleteCharAt(int index) | Removes the char at the index — e.g. backtracking sb.deleteCharAt(sb.length() - 1).",
      "StringBuilder delete(int start, int end) | Removes chars in [start, end).",
      "StringBuilder reverse() | Reverses in place; returns this.",
      "String toString() | The contents as a String.",
      "int indexOf(String str) | ", "void setLength(int newLength) | Truncates (or pads with '\\0').",
      "String substring(int start) | ", "String substring(int start, int end) | ",
      "StringBuilder replace(int start, int end, String str) | ", "boolean isEmpty() | ",
    ],
  },
  Integer: {
    supers: ["Number", "Comparable<Integer>"], doc: "Boxed int.",
    members: [
      "static int MAX_VALUE | 2147483647 (2^31 - 1)", "static int MIN_VALUE | -2147483648 (-2^31)",
      "static int parseInt(String s) | Parses a decimal int.", "static int parseInt(String s, int radix) | ",
      "static Integer valueOf(int i) | ", "static Integer valueOf(String s) | ",
      "static String toString(int i) | ", "static String toBinaryString(int i) | ", "static String toHexString(int i) | ",
      "static int bitCount(int i) | Number of one-bits.",
      "static int compare(int x, int y) | Overflow-safe comparison — use in comparators instead of x - y.",
      "static int max(int a, int b) | ", "static int min(int a, int b) | ", "static int sum(int a, int b) | ",
      "static int highestOneBit(int i) | ", "static int lowestOneBit(int i) | ",
      "static int numberOfLeadingZeros(int i) | ", "static int numberOfTrailingZeros(int i) | ",
      "static int reverse(int i) | Reverses the bit order.", "static int signum(int i) | ",
      "int intValue() | ", "long longValue() | ", "double doubleValue() | ", "int compareTo(Integer anotherInteger) | ",
    ],
  },
  Long: {
    supers: ["Number", "Comparable<Long>"], doc: "Boxed long.",
    members: [
      "static long MAX_VALUE | 2^63 - 1", "static long MIN_VALUE | -2^63",
      "static long parseLong(String s) | ", "static Long valueOf(long l) | ", "static String toString(long i) | ", "static String toBinaryString(long i) | ",
      "static int bitCount(long i) | ", "static int compare(long x, long y) | ", "static long max(long a, long b) | ", "static long min(long a, long b) | ", "static long sum(long a, long b) | ",
      "static int numberOfTrailingZeros(long i) | ",
      "long longValue() | ", "int intValue() | ", "int compareTo(Long anotherLong) | ",
    ],
  },
  Double: {
    supers: ["Number", "Comparable<Double>"],
    members: [
      "static double MAX_VALUE | ", "static double MIN_VALUE | Smallest positive double (not the most negative!).",
      "static double POSITIVE_INFINITY | ", "static double NEGATIVE_INFINITY | ",
      "static double parseDouble(String s) | ", "static int compare(double d1, double d2) | ", "static boolean isNaN(double v) | ", "static Double valueOf(double d) | ",
      "double doubleValue() | ", "int intValue() | ",
    ],
  },
  Boolean: { members: ["static boolean TRUE | ", "static boolean FALSE | ", "static boolean parseBoolean(String s) | ", "boolean booleanValue() | "] },
  Number: { members: ["int intValue() | ", "long longValue() | ", "double doubleValue() | "] },
  Comparable: { tp: ["T"], iface: true, sam: "int (T)", members: ["int compareTo(T o) | Negative, zero or positive as this is less than, equal to or greater than o."] },
  Character: {
    supers: ["Comparable<Character>"], doc: "Boxed char plus char classification helpers.",
    members: [
      "static boolean isDigit(char ch) | '0'..'9' (and other Unicode digits).",
      "static boolean isLetter(char ch) | ", "static boolean isLetterOrDigit(char ch) | Alphanumeric check, e.g. for palindrome problems.",
      "static boolean isAlphabetic(int codePoint) | ",
      "static boolean isUpperCase(char ch) | ", "static boolean isLowerCase(char ch) | ", "static boolean isWhitespace(char ch) | ",
      "static char toUpperCase(char ch) | ", "static char toLowerCase(char ch) | ",
      "static int getNumericValue(char ch) | '7' → 7.",
      "static String toString(char c) | ", "static Character valueOf(char c) | ", "static int compare(char x, char y) | ",
      "static char MAX_VALUE | ", "static char MIN_VALUE | ",
      "char charValue() | ", "int compareTo(Character anotherCharacter) | ",
    ],
  },
  Math: {
    doc: "Static math helpers.",
    members: [
      "static double PI | ", "static double E | ",
      "static int abs(int a) | ", "static long abs(long a) | ", "static double abs(double a) | ",
      "static int max(int a, int b) | ", "static long max(long a, long b) | ", "static double max(double a, double b) | ",
      "static int min(int a, int b) | ", "static long min(long a, long b) | ", "static double min(double a, double b) | ",
      "static double pow(double a, double b) | a raised to b (returns double — cast for ints).",
      "static double sqrt(double a) | ", "static double cbrt(double a) | ",
      "static double floor(double a) | ", "static double ceil(double a) | ", "static long round(double a) | ",
      "static double log(double a) | Natural logarithm.", "static double log10(double a) | ", "static double exp(double a) | ",
      "static double random() | Uniform in [0, 1).",
      "static int floorDiv(int x, int y) | ", "static int floorMod(int x, int y) | Modulo that is never negative for y > 0.",
      "static double hypot(double x, double y) | ", "static double signum(double d) | ",
      "static int addExact(int x, int y) | Throws on overflow.", "static int multiplyExact(int x, int y) | Throws on overflow.",
    ],
  },
  Arrays: {
    doc: "Static helpers for arrays.",
    members: [
      "static void sort(int[] a) | Sorts ascending (dual-pivot quicksort).",
      "static void sort(int[] a, int fromIndex, int toIndex) | Sorts the range [fromIndex, toIndex).",
      "static <T> void sort(T[] a, Comparator<? super T> c) | Sorts objects with the comparator, e.g. Arrays.sort(intervals, (a, b) -> a[0] - b[0]).",
      "static void fill(int[] a, int val) | Sets every element to val.",
      "static void fill(int[] a, int fromIndex, int toIndex, int val) | ",
      "static <T> List<T> asList(T... a) | Fixed-size List backed by the array.",
      "static String toString(int[] a) | \"[1, 2, 3]\" — handy for debugging.",
      "static String deepToString(Object[] a) | For 2-D arrays.",
      "static int[] copyOf(int[] original, int newLength) | ",
      "static int[] copyOfRange(int[] original, int from, int to) | Copy of [from, to).",
      "static boolean equals(int[] a, int[] a2) | Element-wise equality.",
      "static IntStream stream(int[] array) | IntStream over the array, e.g. Arrays.stream(nums).sum().",
      "static int binarySearch(int[] a, int key) | Index of key in a sorted array, or (-(insertion point) - 1).",
      "static int hashCode(int[] a) | ",
    ],
  },
  Collections: {
    doc: "Static helpers for collections.",
    members: [
      "static <T> void sort(List<T> list) | Sorts ascending.",
      "static <T> void sort(List<T> list, Comparator<? super T> c) | ",
      "static void reverse(List<?> list) | Reverses in place.",
      "static void swap(List<?> list, int i, int j) | ",
      "static <T> T max(Collection<? extends T> coll) | ", "static <T> T min(Collection<? extends T> coll) | ",
      "static int frequency(Collection<?> c, Object o) | Number of elements equal to o.",
      "static <T> Comparator<T> reverseOrder() | Comparator for descending order, e.g. new PriorityQueue<>(Collections.reverseOrder()).",
      "static <T> List<T> emptyList() | ", "static <T> List<T> nCopies(int n, T o) | ", "static <T> List<T> singletonList(T o) | ",
      "static <T> List<T> unmodifiableList(List<? extends T> list) | ",
      "static void shuffle(List<?> list) | ", "static <T> boolean addAll(Collection<? super T> c, T... elements) | ",
    ],
  },
  System: {
    members: [
      "static PrintStream out | Standard output (System.out.println).", "static PrintStream err | Standard error.",
      "static long currentTimeMillis() | ", "static long nanoTime() | ",
      "static void arraycopy(Object src, int srcPos, Object dest, int destPos, int length) | ",
    ],
  },
  PrintStream: {
    members: [
      "void println(Object x) | Prints x and a newline.", "void println() | ", "void print(Object x) | ",
      "PrintStream printf(String format, Object... args) | ",
    ],
  },
  Comparator: {
    tp: ["T"], iface: true, sam: "int (T, T)", doc: "Ordering function: compare(a, b) < 0 puts a first.",
    members: [
      "int compare(T o1, T o2) | ",
      "Comparator<T> reversed() | The reverse ordering.",
      "Comparator<T> thenComparing(Comparator<? super T> other) | Tie-breaker.",
      "static <T> Comparator<T> comparingInt(ToIntFunction<? super T> keyExtractor) | e.g. Comparator.comparingInt(a -> a[0]).",
      "static <T, U> Comparator<T> comparing(Function<? super T, ? extends U> keyExtractor) | ",
      "static <T> Comparator<T> naturalOrder() | ", "static <T> Comparator<T> reverseOrder() | ",
    ],
  },
  Stream: {
    tp: ["T"], iface: true,
    members: [
      "<R> Stream<R> map(Function<? super T, ? extends R> mapper) | ", "Stream<T> filter(Predicate<? super T> predicate) | ",
      "IntStream mapToInt(ToIntFunction<? super T> mapper) | ", "Stream<T> sorted() | ", "Stream<T> sorted(Comparator<? super T> comparator) | ",
      "Stream<T> distinct() | ", "Stream<T> limit(long maxSize) | ", "long count() | ", "void forEach(Consumer<? super T> action) | ",
      "List<T> toList() | Unmodifiable list of the elements (Java 16+).", "<R> R collect(Collector<? super T, ?, R> collector) | e.g. .collect(Collectors.toList()).",
      "boolean anyMatch(Predicate<? super T> predicate) | ", "boolean allMatch(Predicate<? super T> predicate) | ",
    ],
  },
  IntStream: {
    iface: true,
    members: [
      "int sum() | ", "OptionalInt max() | ", "OptionalInt min() | ", "OptionalDouble average() | ", "long count() | ",
      "Stream<Integer> boxed() | Stream of Integer (to collect into a List).", "int[] toArray() | ",
      "IntStream filter(IntPredicate predicate) | ", "IntStream map(IntUnaryOperator mapper) | ", "IntStream sorted() | ", "IntStream distinct() | ",
      "static IntStream range(int startInclusive, int endExclusive) | ", "static IntStream rangeClosed(int startInclusive, int endInclusive) | ",
      "static IntStream of(int... values) | ",
    ],
  },
  OptionalInt: { members: ["int getAsInt() | ", "boolean isPresent() | ", "int orElse(int other) | "] },
  OptionalDouble: { members: ["double getAsDouble() | ", "double orElse(double other) | "] },
  Collectors: {
    members: [
      "static <T> Collector<T, ?, List<T>> toList() | ", "static <T> Collector<T, ?, Set<T>> toSet() | ",
      "static Collector<CharSequence, ?, String> joining(CharSequence delimiter) | ",
      "static <T, K> Collector<T, ?, Map<K, List<T>>> groupingBy(Function<? super T, ? extends K> classifier) | ",
      "static <T> Collector<T, ?, Long> counting() | ",
    ],
  },
  Collector: { tp: ["T", "A", "R"], iface: true, members: [] },
  Random: { members: ["new() | ", "new(long seed) | ", "int nextInt(int bound) | Uniform in [0, bound).", "int nextInt() | ", "double nextDouble() | ", "boolean nextBoolean() | "] },
  Function: { tp: ["T", "R"], iface: true, sam: "R (T)", members: ["R apply(T t) | "] },
  BiFunction: { tp: ["T", "U", "R"], iface: true, sam: "R (T, U)", members: ["R apply(T t, U u) | "] },
  UnaryOperator: { tp: ["T"], iface: true, sam: "T (T)", members: ["T apply(T t) | "] },
  BinaryOperator: { tp: ["T"], iface: true, sam: "T (T, T)", members: ["T apply(T t, T u) | "] },
  Consumer: { tp: ["T"], iface: true, sam: "void (T)", members: ["void accept(T t) | "] },
  BiConsumer: { tp: ["T", "U"], iface: true, sam: "void (T, U)", members: ["void accept(T t, U u) | "] },
  Predicate: { tp: ["T"], iface: true, sam: "boolean (T)", members: ["boolean test(T t) | "] },
  BiPredicate: { tp: ["T", "U"], iface: true, sam: "boolean (T, U)", members: ["boolean test(T t, U u) | "] },
  Supplier: { tp: ["T"], iface: true, sam: "T ()", members: ["T get() | "] },
  ToIntFunction: { tp: ["T"], iface: true, sam: "int (T)", members: ["int applyAsInt(T value) | "] },
  IntFunction: { tp: ["R"], iface: true, sam: "R (int)", members: [] },
  IntUnaryOperator: { iface: true, sam: "int (int)", members: [] },
  IntBinaryOperator: { iface: true, sam: "int (int, int)", members: [] },
  IntPredicate: { iface: true, sam: "boolean (int)", members: [] },
  IntConsumer: { iface: true, sam: "void (int)", members: [] },
  Runnable: { iface: true, sam: "void ()", members: ["void run() | "] },
  // LeetCode helper classes (the starter only shows them in a comment; the judge's driver defines them)
  ListNode: {
    doc: "Singly-linked list node (LeetCode definition).",
    members: ["int val | The node's value.", "ListNode next | The next node, or null at the tail.", "new() | ", "new(int val) | ", "new(int val, ListNode next) | "],
  },
  TreeNode: {
    doc: "Binary tree node (LeetCode definition).",
    members: [
      "int val | The node's value.", "TreeNode left | Left child, or null.", "TreeNode right | Right child, or null.",
      "new() | ", "new(int val) | ", "new(int val, TreeNode left, TreeNode right) | ",
    ],
  },
};

function build(): Map<string, ClassDef> {
  const out = new Map<string, ClassDef>();
  for (const [name, spec] of Object.entries(SPECS)) {
    const def: ClassDef = {
      name, typeParams: spec.tp ?? [], supers: (spec.supers ?? []).map(parseType), methods: [], fields: [], ctors: [],
      doc: spec.doc, isInterface: spec.iface, nested: spec.nested,
    };
    if (spec.sam) {
      const m = /^(.+?) \((.*)\)$/.exec(spec.sam);
      if (!m) throw new Error(`bad sam ${name}`);
      def.sam = { ret: parseType(m[1]), params: m[2] ? m[2].split(", ").map(parseType) : [] };
    }
    for (const src of spec.members) {
      const r = parseMember(src, name);
      if (r.kind === "field") def.fields.push(r.f!);
      else if (r.kind === "ctor") def.ctors.push(r.m!);
      else def.methods.push(r.m!);
    }
    out.set(name, def);
  }
  return out;
}

export const JDK: Map<string, ClassDef> = build();

/** Type names offered in type position (keyword-ish completion), most useful first. */
export const COMMON_TYPES = [
  "String", "Integer", "Long", "Character", "Boolean", "Double", "StringBuilder",
  "List", "ArrayList", "LinkedList", "Map", "HashMap", "TreeMap", "LinkedHashMap", "Set", "HashSet", "TreeSet", "LinkedHashSet",
  "Queue", "Deque", "ArrayDeque", "Stack", "PriorityQueue", "Iterator", "Arrays", "Collections", "Math", "Comparator", "Map.Entry",
  "ListNode", "TreeNode", "Object", "System", "Random", "IntStream", "Collectors",
];
