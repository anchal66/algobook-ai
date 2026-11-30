"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import type { Language } from "@/types";

const MonacoEditor = dynamic(() => import("@/components/workspace/Code/MonacoEditor").then((m) => m.MonacoEditor), { ssr: false, loading: () => <div className="p-4 text-sm text-muted-foreground">Loading editor…</div> });

const FIXTURES: Record<string, { language: Language; code: string }> = {
  "Two Sum (Java)": {
    language: "java",
    code: `import java.util.*;

class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            
        }
        return new int[0];
    }
}
`,
  },
  "Reverse Linked List (Java)": {
    language: "java",
    code: `/**
 * Definition for singly-linked list.
 * public class ListNode {
 *     int val;
 *     ListNode next;
 *     ListNode(int val) { this.val = val; }
 * }
 */
class Solution {
    public ListNode reverseList(ListNode head) {
        ListNode prev = null, cur = head;
        
        return prev;
    }
}
`,
  },
  "Group Anagrams (Java)": {
    language: "java",
    code: `import java.util.*;

class Solution {
    public List<List<String>> groupAnagrams(String[] strs) {
        Map<String, List<String>> groups = new HashMap<>();
        for (String s : strs) {
            char[] chars = s.toCharArray();
            Arrays.sort(chars);
            String key = new String(chars);
            
        }
        return new ArrayList<>(groups.values());
    }
}
`,
  },
};

export function EditorLab() {
  const [name, setName] = useState(Object.keys(FIXTURES)[0]);
  const [codes, setCodes] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(FIXTURES).map(([k, v]) => [k, v.code])));
  const fx = FIXTURES[name];
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex items-center gap-2 border-b px-3 py-2 text-sm">
        <span className="font-medium">Editor lab</span>
        {Object.keys(FIXTURES).map((k) => (
          <button key={k} type="button" onClick={() => setName(k)} className={`rounded px-2 py-1 ${k === name ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{k}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        <MonacoEditor key={name} value={codes[name]} language={fx.language} onChange={(c) => setCodes((s) => ({ ...s, [name]: c }))} vimStatusEl={null} />
      </div>
    </div>
  );
}
