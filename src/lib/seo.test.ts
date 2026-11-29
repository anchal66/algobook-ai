import { describe, expect, it } from "vitest";
import { jsonLdScript, plainText, problemDescription, problemJsonLd, problemTitle } from "@/lib/seo";

const p = { slug: "two-sum", title: "Two Sum", difficulty: "Easy", tags: ["Array", "Hash Table"], number: 1, statementMd: "Given an array of integers `nums` and an integer $target$, return **indices** of the two numbers such that they add up to `target`.\n\n```\nnot this\n```\nYou may assume $1 \\le n \\le 10^4$." };

describe("seo", () => {
  it("turns markdown + KaTeX into one clean line within the limit", () => {
    const t = plainText(p.statementMd, 300);
    expect(t).toBe("Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target. You may assume 1 ≤ n ≤ 10^4.");
    const short = plainText(p.statementMd, 60);
    expect(short.length).toBeLessThanOrEqual(60);
    expect(short.endsWith("…")).toBe(true);
  });
  it("drops emphasis markers without leaving a space before punctuation", () => {
    expect(plainText("Return **indices** that add up to **target**. Keep snake_case_names and *one* _two_.")).toBe("Return indices that add up to target. Keep snake_case_names and one two.");
  });
  it("builds a title and a description under ~160 characters", () => {
    expect(problemTitle(p)).toBe("Two Sum — Easy coding problem");
    const d = problemDescription(p);
    expect(d.startsWith("Easy · Array, Hash Table. Given an array")).toBe(true);
    expect(d.length).toBeLessThanOrEqual(160);
  });
  it("emits LearningResource + BreadcrumbList JSON-LD that is safe inside a script tag", () => {
    const ld = problemJsonLd({ ...p, title: "</script><b>x" });
    expect((ld[0] as { "@type": string })["@type"]).toBe("LearningResource");
    expect((ld[1] as { "@type": string })["@type"]).toBe("BreadcrumbList");
    expect(jsonLdScript(ld)).not.toContain("</script>");
  });
});
