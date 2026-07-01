import { describe, expect, it } from "vitest";
import { mdxThemeVars } from "./theme";

describe("mdxThemeVars", () => {
	it("Obsidian 변수를 --mdx-* 변수로 매핑한다", () => {
		const fake: Record<string, string> = {
			"--background-primary": "#1e1e1e",
			"--text-normal": "#dcddde",
			"--interactive-accent": "#7f6df2",
			"--background-modifier-border": "#333",
			"--radius-m": "8px",
		};
		const vars = mdxThemeVars((name) => fake[name] ?? "");

		expect(vars["--mdx-background"]).toBe("#1e1e1e");
		expect(vars["--mdx-text-primary"]).toBe("#dcddde");
		expect(vars["--mdx-accent"]).toBe("#7f6df2");
		expect(vars["--mdx-border"]).toBe("#333");
		expect(vars["--mdx-radius"]).toBe("8px");
	});

	it("빈 값은 결과에서 생략한다", () => {
		const vars = mdxThemeVars(() => "");
		expect(Object.keys(vars)).toHaveLength(0);
	});
});
