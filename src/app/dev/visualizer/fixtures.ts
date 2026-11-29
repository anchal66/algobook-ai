/**
 * `/dev/visualizer` fixtures (Visualizer v2 QA): one classic solution per stage view, each with a tiny
 * self-contained driver (no Firestore, no judge) so the visualizer can be exercised end-to-end in a browser.
 */
export interface LabFixture {
  id: string;
  title: string;
  topic: string;
  lang: "python" | "javascript";
  code: string;
  driver: string;
  expected?: string;
}

const PY_LIST = `
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next
def build(vals):
    head = None
    for v in reversed(vals):
        head = ListNode(v, head)
    return head
def dump(node):
    out = []
    while node:
        out.append(node.val); node = node.next
    return out
`;

const PY_TREE = `
class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right
`;

export const FIXTURES: LabFixture[] = [
  {
    id: "py-two-sum", title: "Two Sum", topic: "Hash map", lang: "python",
    code: `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            need = target - x
            if need in seen:
                return [seen[need], i]
            seen[x] = i
        return []
`,
    driver: `print(Solution().twoSum([2, 7, 11, 15], 9))`, expected: "[0, 1]",
  },
  {
    id: "py-reverse-list", title: "Reverse Linked List", topic: "Linked list", lang: "python",
    code: `class Solution:
    def reverseList(self, head):
        prev = None
        curr = head
        while curr:
            nxt = curr.next
            curr.next = prev
            prev = curr
            curr = nxt
        return prev
`,
    driver: `${PY_LIST}\nprint(dump(Solution().reverseList(build([1, 2, 3, 4]))))`, expected: "[4, 3, 2, 1]",
  },
  {
    id: "py-fib", title: "Fibonacci (plain recursion)", topic: "Recursion", lang: "python",
    code: `class Solution:
    def fib(self, n: int) -> int:
        if n < 2:
            return n
        return self.fib(n - 1) + self.fib(n - 2)
`,
    driver: `print(Solution().fib(5))`, expected: "5",
  },
  {
    id: "py-fib-memo", title: "Fibonacci (memoised)", topic: "Recursion + DP", lang: "python",
    code: `class Solution:
    def fib(self, n: int) -> int:
        memo = {}
        def go(k):
            if k in memo:
                return memo[k]
            if k < 2:
                return k
            memo[k] = go(k - 1) + go(k - 2)
            return memo[k]
        return go(n)
`,
    driver: `print(Solution().fib(6))`, expected: "8",
  },
  {
    id: "py-subsets", title: "Subsets (backtracking)", topic: "Backtracking", lang: "python",
    code: `class Solution:
    def subsets(self, nums: List[int]) -> List[List[int]]:
        res, path = [], []
        def dfs(i):
            if i == len(nums):
                res.append(path[:])
                return
            path.append(nums[i])
            dfs(i + 1)
            path.pop()
            dfs(i + 1)
        dfs(0)
        return res
`,
    driver: `print(Solution().subsets([1, 2, 3]))`, expected: "[[1, 2, 3], [1, 2], [1, 3], [1], [2, 3], [2], [3], []]",
  },
  {
    id: "py-max-depth", title: "Maximum Depth of Binary Tree", topic: "Tree DFS", lang: "python",
    code: `class Solution:
    def maxDepth(self, root) -> int:
        if root is None:
            return 0
        left = self.maxDepth(root.left)
        right = self.maxDepth(root.right)
        return 1 + max(left, right)
`,
    driver: `${PY_TREE}\nroot = TreeNode(3, TreeNode(9), TreeNode(20, TreeNode(15), TreeNode(7)))\nprint(Solution().maxDepth(root))`, expected: "3",
  },
  {
    id: "py-unique-paths", title: "Unique Paths", topic: "2-D DP", lang: "python",
    code: `class Solution:
    def uniquePaths(self, m: int, n: int) -> int:
        dp = [[1] * n for _ in range(m)]
        for i in range(1, m):
            for j in range(1, n):
                dp[i][j] = dp[i - 1][j] + dp[i][j - 1]
        return dp[m - 1][n - 1]
`,
    driver: `print(Solution().uniquePaths(3, 4))`, expected: "10",
  },
  {
    id: "js-climb", title: "Climbing Stairs", topic: "1-D DP", lang: "javascript",
    code: `var climbStairs = function(n) {
  const dp = new Array(n + 1).fill(0);
  dp[0] = 1;
  dp[1] = 1;
  for (let i = 2; i <= n; i++) {
    dp[i] = dp[i - 1] + dp[i - 2];
  }
  return dp[n];
};`,
    driver: `console.log(climbStairs(6));`, expected: "13",
  },
  {
    id: "py-islands", title: "Number of Islands", topic: "Grid DFS", lang: "python",
    code: `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        rows, cols = len(grid), len(grid[0])
        def sink(r, c):
            if r < 0 or c < 0 or r >= rows or c >= cols or grid[r][c] != "1":
                return
            grid[r][c] = "0"
            sink(r + 1, c)
            sink(r - 1, c)
            sink(r, c + 1)
            sink(r, c - 1)
        count = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == "1":
                    count += 1
                    sink(r, c)
        return count
`,
    driver: `g = [list("1100"), list("1001"), list("0011")]\nprint(Solution().numIslands(g))`, expected: "2",
  },
  {
    id: "py-bfs", title: "Shortest path (BFS)", topic: "Graph BFS", lang: "python",
    code: `class Solution:
    def shortest(self, graph: Dict[int, List[int]], start: int) -> Dict[int, int]:
        dist = {start: 0}
        q = deque([start])
        while q:
            node = q.popleft()
            for nei in graph[node]:
                if nei not in dist:
                    dist[nei] = dist[node] + 1
                    q.append(nei)
        return dist
`,
    driver: `graph = {0: [1, 2], 1: [0, 3], 2: [0, 3, 4], 3: [1, 2, 5], 4: [2, 5], 5: [3, 4]}\nprint(Solution().shortest(graph, 0))`, expected: "{0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3}",
  },
  {
    id: "js-binary-search", title: "Binary Search", topic: "Binary search", lang: "javascript",
    code: `var search = function(nums, target) {
  let lo = 0, hi = nums.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (nums[mid] === target) return mid;
    if (nums[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
};`,
    driver: `console.log(search([1, 3, 5, 7, 9, 11, 13, 15], 11));`, expected: "5",
  },
  {
    id: "js-bubble", title: "Bubble Sort", topic: "Sorting", lang: "javascript",
    code: `var sortArray = function(nums) {
  for (let i = 0; i < nums.length; i++) {
    for (let j = 0; j + 1 < nums.length - i; j++) {
      if (nums[j] > nums[j + 1]) {
        [nums[j], nums[j + 1]] = [nums[j + 1], nums[j]];
      }
    }
  }
  return nums;
};`,
    driver: `console.log(JSON.stringify(sortArray([5, 2, 4, 1, 3])));`, expected: "[1,2,3,4,5]",
  },
  {
    id: "js-parens", title: "Valid Parentheses", topic: "Stack", lang: "javascript",
    code: `var isValid = function(s) {
  const stack = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  for (const ch of s) {
    if (ch in pairs) {
      if (stack.pop() !== pairs[ch]) return false;
    } else {
      stack.push(ch);
    }
  }
  return stack.length === 0;
};`,
    driver: `console.log(isValid("([]{()})"));`, expected: "true",
  },
  {
    id: "py-kth", title: "Kth Largest (min-heap)", topic: "Heap", lang: "python",
    code: `class Solution:
    def findKthLargest(self, nums: List[int], k: int) -> int:
        heap = []
        for x in nums:
            heapq.heappush(heap, x)
            if len(heap) > k:
                heapq.heappop(heap)
        return heap[0]
`,
    driver: `print(Solution().findKthLargest([3, 2, 1, 5, 6, 4], 2))`, expected: "5",
  },
  {
    id: "py-long-names", title: "Long names & values (layout stress)", topic: "QA", lang: "python",
    code: `class Solution:
    def countCharacterFrequenciesRecursively(self, sentence_to_analyse: str, current_position_index: int = 0) -> int:
        frequency_table_by_character = {}
        very_long_running_total_of_characters = 0
        for character_being_counted in sentence_to_analyse:
            frequency_table_by_character[character_being_counted * 6] = frequency_table_by_character.get(character_being_counted * 6, 0) + 1234567
            very_long_running_total_of_characters += 1000000007
        if current_position_index < 2:
            return self.countCharacterFrequenciesRecursively(sentence_to_analyse, current_position_index + 1) + very_long_running_total_of_characters
        return very_long_running_total_of_characters
`,
    driver: `print(Solution().countCharacterFrequenciesRecursively("algorithms are fun"))`, expected: "54000000378",
  },
  {
    id: "js-two-sum-bug", title: "Two Sum (buggy)", topic: "Failure divergence", lang: "javascript",
    code: `var twoSum = function(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [i, seen.get(need)];
    seen.set(nums[i], i);
  }
  return [];
};`,
    driver: `console.log(JSON.stringify(twoSum([2, 7, 11, 15], 9)));`, expected: "[0,1]",
  },
];
