// Obsidian 테마 변수 → @chanooda/mdx의 --mdx-* 변수. 미리보기가 vault 테마(라이트/다크)를
// 따라가게 한다. 값이 비면(테마에 없으면) 패키지 기본값이 남도록 생략한다.
const MAP: Record<string, string> = {
	"--mdx-background": "--background-primary",
	"--mdx-text-primary": "--text-normal",
	"--mdx-accent": "--interactive-accent",
	"--mdx-border": "--background-modifier-border",
	"--mdx-radius": "--radius-m",
};

export function mdxThemeVars(
	read: (cssVar: string) => string,
): Record<string, string> {
	const vars: Record<string, string> = {};
	for (const [mdxVar, obsidianVar] of Object.entries(MAP)) {
		const value = read(obsidianVar).trim();
		if (value) vars[mdxVar] = value;
	}
	return vars;
}

export function applyThemeVars(
	el: HTMLElement,
	vars: Record<string, string>,
): void {
	for (const [name, value] of Object.entries(vars)) {
		el.style.setProperty(name, value);
	}
}
