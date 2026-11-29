// @vitest-environment jsdom
/** The public problem page renders the statement, examples, constraints and a sign-in CTA (SEO content). */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
// the statement renderer (react-markdown + KaTeX CSS) is covered by the workspace; render text here
vi.mock("@/components/workspace/Description/StatementMarkdown", () => ({
  StatementMarkdown: ({ markdown }: { markdown: string }) => <div>{markdown}</div>,
  SupText: ({ text }: { text: string }) => <>{text}</>,
}));
import { ProblemPreview, type ProblemPreviewData } from "@/components/seo/ProblemPreview";

const problem: ProblemPreviewData = {
  slug: "two-sum", number: 1, title: "Two Sum", difficulty: "Easy", tags: ["Array", "Hash Table"],
  statementMd: "Given an array of integers `nums` and an integer `target`, return indices of the two numbers that add up to target.",
  examples: [{ input: "4\n2 7 11 15\n9", output: "[0,1]", explanation: "nums[0] + nums[1] == 9" }],
  constraints: ["2 <= nums.length <= 10^4"], followUp: null,
  params: [{ name: "nums", type: "int[]" }, { name: "target", type: "int" }], languages: ["python"],
};

describe("ProblemPreview", () => {
  it("renders the public content and a sign-in link back to the problem", () => {
    render(<ProblemPreview problem={problem} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("1. Two Sum");
    expect(screen.getByText(/return indices of the two numbers/)).toBeTruthy();
    expect(screen.getByText("Example 1:")).toBeTruthy();
    expect(screen.getByText("Constraints")).toBeTruthy();
    const cta = screen.getByRole("link", { name: /sign in to solve/i });
    expect(cta.getAttribute("href")).toBe("/login?next=%2Fproblems%2Ftwo-sum");
  });
});
