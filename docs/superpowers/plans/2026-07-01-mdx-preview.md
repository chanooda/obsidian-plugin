# mdx-preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `.mdx` 파일을 편집하면 오른쪽 사이드 패널에서 `@chanooda/mdx` 파이프라인으로 런타임 렌더되는 Obsidian 플러그인을 만든다.

**Architecture:** `plugins/mdx-preview/`에 새 플러그인. `main.ts`는 확장자/뷰/커맨드 등록과 `vault "modify"` 디바운스만 담당(I/O). `MdxPreviewView`(ItemView)가 React root를 마운트하고, `MdxApp`이 `@mdx-js/mdx` `evaluate` + `@chanooda/mdx`의 `/config`·`/components`·`/react`로 소스를 컴파일해 렌더하며 에러 배너로 실패를 표면화한다. 빌드 설정은 `@repo/config`를 최소 확장(CSS→styles.css)한다.

**Tech Stack:** TypeScript, React 18, `@chanooda/mdx`(GitHub Packages), `@mdx-js/mdx`, esbuild(cjs/es2018), vitest.

## Global Constraints

- 들여쓰기는 **탭**, 세미콜론, 큰따옴표. 주석/사용자 문구(Notice·라벨)는 **한국어**, 주석은 *왜*.
- 빌드 포맷 `cjs`, 타깃 `es2018`. Obsidian 제공 모듈(`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`, Node builtins)은 external — 그 외(React, @chanooda/mdx, @mdx-js/mdx, shiki 등)는 번들.
- 빌드 설정은 플러그인에서 복제·분기 금지. 공통 변경은 `packages/config/esbuild.base.mjs`에.
- 새 정적 에셋 종류 추가 시 `STATIC_ASSETS`에 등록.
- `dist/`는 커밋하지 않는다.
- manifest `id`는 디렉터리명과 일치(`mdx-preview`). `isDesktopOnly: true`.
- `@chanooda/mdx`는 GitHub Packages 게시 → 루트 `.npmrc` + `GITHUB_TOKEN`(env 참조, 커밋 안전) 필요.
- 순수 로직과 I/O 분리. 완료 주장 전 해당 플러그인의 `test`·`build`를 실제로 실행.
- Conventional Commits + 한국어 본문, 스코프 `mdx-preview`(또는 `config`).

---

### Task 1: 플러그인 스캐폴드 + GitHub Packages 인증 + 의존성 설치

리스크가 가장 큰 인증/설치를 먼저 격리한다. 이 태스크는 **React 없이** 최소 플러그인만 만들어 `.npmrc` 인증과 모노레포 설치가 되는지 확인한다.

**Files:**
- Create: `/.npmrc`
- Create: `plugins/mdx-preview/manifest.json`
- Create: `plugins/mdx-preview/package.json`
- Create: `plugins/mdx-preview/tsconfig.json`
- Create: `plugins/mdx-preview/esbuild.config.mjs`
- Create: `plugins/mdx-preview/vitest.config.ts`
- Create: `plugins/mdx-preview/src/main.ts`
- Create: `plugins/mdx-preview/src/__mocks__/obsidian.ts`

**Interfaces:**
- Produces: 빌드 가능한 플러그인 `id: "mdx-preview"`, 진입점 `src/main.ts`(default export가 `Plugin` 서브클래스).

- [x] **Step 1: 루트 `.npmrc`에 `@chanooda` 레지스트리 매핑 추가 (완료)**

이 저장소엔 이미 `.npmrc`가 있고 `${GITHUB_AUTH_TOKEN}` env 참조로 GitHub Packages 인증을
한다(리터럴 토큰 아님 → 커밋 안전). `@chanooda` 매핑 줄만 추가했다. 인증 토큰은 사용자
셸 프로필의 `GITHUB_AUTH_TOKEN`(read:packages 보유, `@chanooda/mdx` 접근 200 확인)이 담당.

현재 `/.npmrc`:
```ini
@smiledragon-corp:registry=https://npm.pkg.github.com
@chanooda:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_AUTH_TOKEN}
```

- [ ] **Step 2: `manifest.json` 작성**

`plugins/mdx-preview/manifest.json`:
```json
{
	"id": "mdx-preview",
	"name": "MDX Preview",
	"version": "1.0.0",
	"minAppVersion": "1.5.0",
	"description": ".mdx 파일을 사이드 패널에서 MDX로 렌더해 미리봅니다.",
	"author": "smiledragon-fe",
	"authorUrl": "",
	"fundingUrl": "",
	"isDesktopOnly": true
}
```

- [ ] **Step 3: `package.json` 작성**

번들되는 런타임 라이브러리는 `dependencies`, 빌드/타입 도구는 `devDependencies`.

`plugins/mdx-preview/package.json`:
```json
{
	"name": "mdx-preview",
	"version": "1.0.0",
	"private": true,
	"description": "Preview .mdx files rendered with @chanooda/mdx.",
	"author": "smiledragon-fe",
	"license": "MIT",
	"scripts": {
		"build": "tsc -noEmit -skipLibCheck && node esbuild.config.mjs production",
		"dev": "node esbuild.config.mjs",
		"test": "vitest run",
		"clean": "rm -rf dist"
	},
	"dependencies": {
		"@chanooda/mdx": "^0.1.0",
		"@mdx-js/mdx": "^3.0.0",
		"react": "^18.3.0",
		"react-dom": "^18.3.0"
	},
	"devDependencies": {
		"@repo/config": "workspace:*",
		"@types/react": "^18.3.0",
		"@types/react-dom": "^18.3.0",
		"obsidian": "latest",
		"tslib": "^2.6.2",
		"typescript": "^5.4.0",
		"vitest": "^2.1.0"
	}
}
```

> 참고: `@chanooda/mdx`의 최신 게시 버전을 `npm view @chanooda/mdx version`(인증된 셸)으로 확인해 `^`범위를 맞춘다. `react`/`react-dom` 실제 major는 패키지 peer(`>=18`)에 맞춘다.

- [ ] **Step 4: `tsconfig.json` 작성 (JSX + tsx 포함)**

`plugins/mdx-preview/tsconfig.json`:
```json
{
	"extends": "@repo/config/tsconfig.json",
	"compilerOptions": {
		"jsx": "react-jsx"
	},
	"include": ["src/**/*.ts", "src/**/*.tsx"]
}
```

- [ ] **Step 5: `esbuild.config.mjs` 작성 (기존 플러그인과 동일)**

`plugins/mdx-preview/esbuild.config.mjs`:
```js
import { fileURLToPath } from "url";
import { dirname } from "path";
import { createPluginBuild } from "@repo/config/esbuild";

const pluginDir = dirname(fileURLToPath(import.meta.url));
const production = process.argv[2] === "production";

await createPluginBuild({ pluginDir, production });
```

- [ ] **Step 6: `vitest.config.ts` 작성**

`plugins/mdx-preview/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
	resolve: {
		alias: {
			obsidian: resolve(__dirname, "src/__mocks__/obsidian.ts"),
		},
	},
	test: {
		environment: "node",
	},
});
```

- [ ] **Step 7: obsidian mock 작성**

`plugins/mdx-preview/src/__mocks__/obsidian.ts`:
```ts
/** 단위 테스트용 obsidian 패키지 최소 스텁. */

export class Notice {
	constructor(public message: string) {}
}

export class TFile {
	constructor(
		public path: string,
		public extension = "md",
		public basename = "",
	) {}
}
```

- [ ] **Step 8: 최소 `main.ts` 작성 (React 없음)**

`plugins/mdx-preview/src/main.ts`:
```ts
import { Notice, Plugin } from "obsidian";

export default class MdxPreviewPlugin extends Plugin {
	async onload() {
		this.addRibbonIcon("file-code", "MDX 미리보기", () => {
			new Notice("MDX 미리보기 (준비 중)");
		});
	}

	onunload() {}
}
```

- [ ] **Step 9: 설치**

`GITHUB_AUTH_TOKEN`은 사용자 셸 프로필에서 자동 로드되므로 그대로 설치한다.
Run: `pnpm install`
Expected: 성공, `@chanooda/mdx`가 `node_modules`에 설치됨. (401이면 `GITHUB_AUTH_TOKEN`
환경변수가 셸에 있는지 확인.)

- [ ] **Step 10: 빌드 검증**

Run: `pnpm --filter mdx-preview build`
Expected: PASS. `plugins/mdx-preview/dist/main.js`, `dist/manifest.json` 생성.

- [ ] **Step 11: 커밋**

```bash
git add .npmrc plugins/mdx-preview pnpm-lock.yaml
git commit -m "feat(mdx-preview): 플러그인 스캐폴드 + GitHub Packages 인증 설정"
```

---

### Task 2: esbuild base — CSS 출력을 styles.css로 + 패키지 스타일 import

`@chanooda/mdx/styles.css`를 번들에 포함하고 Obsidian이 자동 로드하도록 `dist/styles.css`로 낸다.

**Files:**
- Modify: `packages/config/esbuild.base.mjs`
- Modify: `plugins/mdx-preview/src/main.ts`

**Interfaces:**
- Consumes: Task 1의 `createPluginBuild`, 설치된 `@chanooda/mdx`.
- Produces: CSS를 import하는 플러그인은 빌드 시 `dist/styles.css`가 생성됨.

- [ ] **Step 1: base에 CSS→styles.css 복사 로직 추가**

`packages/config/esbuild.base.mjs`의 `copyAssets` 아래에 헬퍼를 추가한다. esbuild는 `main.js`에서 CSS를 import하면 `dist/main.css`를 낸다 — 이를 Obsidian 규약 파일명 `styles.css`로 복사한다.

```js
// esbuild가 JS 엔트리에서 import한 CSS를 <name>.css로 내보낸다(main.js → main.css).
// Obsidian은 styles.css만 자동 로드하므로 빌드 후 이름을 맞춰 복사한다.
function copyBundledCss(outDir) {
	const bundled = join(outDir, "main.css");
	if (existsSync(bundled)) copyFileSync(bundled, join(outDir, "styles.css"));
}
```

`copyAssetsPlugin`의 `onEnd`를 두 복사를 모두 호출하도록 수정:
```js
	const copyAssetsPlugin = {
		name: "copy-obsidian-assets",
		setup(build) {
			build.onEnd(() => {
				copyAssets(pluginDir, outDir);
				copyBundledCss(outDir);
			});
		},
	};
```

> CSS import이 없는 기존 플러그인은 `main.css`가 없으므로 no-op. 정적 `styles.css`(pluginDir에 직접 둔 파일)를 쓰는 플러그인이 생기면 충돌하므로, 이 저장소는 "패키지 CSS 번들" 방식만 쓴다(주석으로 남길 것).

- [ ] **Step 2: `main.ts`에 패키지 스타일 import 추가**

`plugins/mdx-preview/src/main.ts` 최상단:
```ts
import "@chanooda/mdx/styles.css";
import { Notice, Plugin } from "obsidian";
```

- [ ] **Step 3: 빌드 후 styles.css 생성 확인**

Run: `pnpm --filter mdx-preview build && ls plugins/mdx-preview/dist`
Expected: `main.js`, `manifest.json`, **`styles.css`** 존재.

- [ ] **Step 4: 커밋**

```bash
git add packages/config/esbuild.base.mjs plugins/mdx-preview/src/main.ts
git commit -m "feat(config): 번들 CSS를 styles.css로 출력 (mdx-preview 스타일)"
```

---

### Task 3: `theme.ts` — Obsidian 테마 → `--mdx-*` 변수 매핑 (순수 함수, TDD)

미리보기가 vault의 라이트/다크 테마를 따라가게 한다. 순수 매핑 함수를 단위 테스트한다.

**Files:**
- Create: `plugins/mdx-preview/src/theme.ts`
- Create: `plugins/mdx-preview/src/theme.test.ts`

**Interfaces:**
- Produces:
  - `mdxThemeVars(read: (cssVar: string) => string): Record<string, string>` — Obsidian CSS 변수 리더를 받아 `--mdx-*` 변수 맵을 반환.
  - `applyThemeVars(el: HTMLElement, vars: Record<string, string>): void` — 요소에 인라인 스타일로 변수 세팅(I/O 얇은 래퍼).

- [ ] **Step 1: 실패하는 테스트 작성**

`plugins/mdx-preview/src/theme.test.ts`:
```ts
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
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `pnpm --filter mdx-preview test`
Expected: FAIL — `mdxThemeVars`가 정의되지 않음.

- [ ] **Step 3: `theme.ts` 구현**

`plugins/mdx-preview/src/theme.ts`:
```ts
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
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `pnpm --filter mdx-preview test`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add plugins/mdx-preview/src/theme.ts plugins/mdx-preview/src/theme.test.ts
git commit -m "feat(mdx-preview): Obsidian 테마 → --mdx-* 변수 매핑"
```

---

### Task 4: `MdxApp` — 자체 컴파일 + 에러 배너 (React)

`@mdx-js/mdx` `evaluate`로 소스를 컴파일하고 패키지 컴포넌트로 렌더한다. 컴파일 실패 시 에러 배너를 띄우되 마지막 정상 렌더는 유지한다. 컴파일 에러 문구 포맷만 순수 함수로 분리해 단위 테스트하고, 렌더 자체는 Obsidian에서 수동 검증(스펙: React 렌더는 I/O 경계).

**Files:**
- Create: `plugins/mdx-preview/src/MdxApp.tsx`
- Create: `plugins/mdx-preview/src/format-error.ts`
- Create: `plugins/mdx-preview/src/format-error.test.ts`
- Modify: `plugins/mdx-preview/package.json` — `rehype-pretty-code` 직접 의존 추가
- Modify: `plugins/mdx-preview/tsconfig.json` — `moduleResolution: "bundler"` 추가
- Create: `plugins/mdx-preview/src/chanooda-mdx-react.d.ts` — `/react` 타입 shim (업스트림 dts 누락 보완)

**설치/설정 보강 (구현 중 발견):**
- 자체 컴파일 파이프라인이 `rehype-pretty-code`를 직접 import하므로 `dependencies`에 추가해야
  한다(pnpm strict 레이아웃에선 `@chanooda/mdx`의 전이 의존을 못 씀). `@chanooda/mdx`가 쓰는
  `^0.14.3`에 맞춘다. 추가 후 `pnpm install`.
- `@chanooda/mdx`의 subpath `exports`(`/config`·`/components`·`/react`)를 tsc가 해석하려면
  `moduleResolution: "node"`(공유 base)로는 안 되고 `"bundler"`가 필요하다. **공유 base를
  건드리지 않고** 플러그인 `tsconfig.json`의 `compilerOptions`에 `"moduleResolution": "bundler"`를
  더한다(이미 `jsx` override가 있는 파일 — 다른 플러그인에 영향 없음). esbuild 빌드는 자체 해석이라
  이 변경과 무관하며, 이 설정은 tsc 타입체크 전용이다.
- **업스트림 dts 누락 보완:** `@chanooda/mdx@0.1.0`은 `/react` 서브패스의 `.d.ts`를 배포하지
  않는다(`dist/react`에 `.js`만 존재 → tsc TS7016). 런타임은 esbuild가 `.js`를 정상 해석하므로,
  우리가 쓰는 `GitHubRepo`·`XPost`만 최소 타입으로 선언하는 앰비언트 shim
  (`src/chanooda-mdx-react.d.ts`)을 둔다. **후속 권장:** `@chanooda/mdx`에서 `/react` dts
  생성을 고쳐 재배포하면(tsup dts + `"use client"` 처리) 이 shim을 삭제한다.

**Interfaces:**
- Consumes: `@mdx-js/mdx`(`evaluate`), `react/jsx-runtime`, `@chanooda/mdx/config`(`remarkPlugins`, `rehypePrettyCodeOptions`), `@chanooda/mdx/components`(`presentationalComponents`), `@chanooda/mdx/react`(`GitHubRepo`, `XPost`), `rehype-pretty-code`.
- Produces:
  - `formatCompileError(err: unknown): string` — 에러를 한국어 배너 문구로 변환.
  - `MdxApp({ source }: { source: string }): JSX.Element` — 렌더 컴포넌트(default export).

- [ ] **Step 1: 에러 포맷 실패 테스트 작성**

`plugins/mdx-preview/src/format-error.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { formatCompileError } from "./format-error";

describe("formatCompileError", () => {
	it("Error 메시지를 한국어 안내와 함께 반환한다", () => {
		const msg = formatCompileError(new Error("Unexpected end of file"));
		expect(msg).toContain("MDX 컴파일 오류");
		expect(msg).toContain("Unexpected end of file");
	});

	it("문자열/미상 에러도 안전하게 문자열화한다", () => {
		expect(formatCompileError("boom")).toContain("boom");
		expect(formatCompileError(undefined)).toContain("MDX 컴파일 오류");
	});
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `pnpm --filter mdx-preview test format-error`
Expected: FAIL — `formatCompileError` 미정의.

- [ ] **Step 3: `format-error.ts` 구현**

`plugins/mdx-preview/src/format-error.ts`:
```ts
// 컴파일 에러를 사용자에게 보일 한국어 배너 문구로 변환. 원본 메시지를 함께 노출해
// 어느 줄이 문제인지 알 수 있게 한다.
export function formatCompileError(err: unknown): string {
	const detail =
		err instanceof Error ? err.message : typeof err === "string" ? err : "";
	return detail ? `MDX 컴파일 오류: ${detail}` : "MDX 컴파일 오류";
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `pnpm --filter mdx-preview test format-error`
Expected: PASS.

- [ ] **Step 5: `MdxApp.tsx` 구현**

`plugins/mdx-preview/src/MdxApp.tsx`:
```tsx
import { type ComponentType, useEffect, useState } from "react";
import * as runtime from "react/jsx-runtime";
import { evaluate } from "@mdx-js/mdx";
import rehypePrettyCode from "rehype-pretty-code";
import { remarkPlugins, rehypePrettyCodeOptions } from "@chanooda/mdx/config";
import { presentationalComponents } from "@chanooda/mdx/components";
import { GitHubRepo, XPost } from "@chanooda/mdx/react";
import { formatCompileError } from "./format-error";

// @chanooda/mdx의 /react MdxContent와 동일한 컴포넌트 맵.
const components = { ...presentationalComponents, GitHubRepo, XPost };

type MdxComponent = ComponentType<{ components: typeof components }>;

export default function MdxApp({ source }: { source: string }) {
	// 마지막 정상 렌더를 유지하기 위해 Content와 error를 분리해 둔다.
	const [Content, setContent] = useState<MdxComponent | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		(async () => {
			try {
				const { default: Compiled } = await evaluate(source, {
					...runtime,
					remarkPlugins,
					rehypePlugins: [
						[rehypePrettyCode as never, rehypePrettyCodeOptions()],
					],
				});
				if (!active) return;
				setContent(() => Compiled as MdxComponent);
				setError(null);
			} catch (err) {
				if (!active) return;
				// 에러 시 Content는 그대로 두어 마지막 정상 렌더를 유지한다.
				setError(formatCompileError(err));
			}
		})();
		return () => {
			active = false;
		};
	}, [source]);

	return (
		<div className="mdx-preview-root">
			{error && <div className="mdx-preview-error">{error}</div>}
			{Content ? (
				<Content components={components} />
			) : (
				!error && <div className="mdx-preview-empty">렌더 중…</div>
			)}
		</div>
	);
}
```

> `evaluate`가 async라 render-phase 밖에서 throw되므로 ErrorBoundary로는 못 잡는다 → try/catch로 직접 처리(스펙 근거). 임베드 등 **렌더 단계** 에러 대비 ErrorBoundary는 Task 5의 View에서 감싼다.

- [ ] **Step 6: 타입체크 통과 확인**

Run: `pnpm --filter mdx-preview exec tsc -noEmit -skipLibCheck`
Expected: PASS(타입 오류 없음).

- [ ] **Step 7: 커밋**

```bash
git add plugins/mdx-preview/src/MdxApp.tsx plugins/mdx-preview/src/format-error.ts plugins/mdx-preview/src/format-error.test.ts
git commit -m "feat(mdx-preview): MDX 런타임 컴파일 렌더 + 컴파일 에러 배너"
```

---

### Task 5: `MdxPreviewView` — ItemView에 React root 마운트

Obsidian ↔ React 경계. 뷰가 열리면 root를 만들고, `setSource`로 재렌더, 테마 변수 적용, 닫히면 unmount.

**Files:**
- Create: `plugins/mdx-preview/src/MdxPreviewView.tsx`
- Create: `plugins/mdx-preview/src/ErrorBoundary.tsx`

**Interfaces:**
- Consumes: `MdxApp`(default), `mdxThemeVars`/`applyThemeVars`(Task 3), React `createRoot`.
- Produces:
  - `export const VIEW_TYPE_MDX_PREVIEW = "mdx-preview-view";`
  - `class MdxPreviewView extends ItemView` with:
    - `setSource(source: string): void`
    - `showPlaceholder(message: string): void`
    - `refreshTheme(): void`

- [ ] **Step 1: `ErrorBoundary.tsx` 작성**

`plugins/mdx-preview/src/ErrorBoundary.tsx`:
```tsx
import { Component, type ErrorInfo, type ReactNode } from "react";

// 임베드/컴포넌트의 렌더 단계 에러가 패널 전체를 깨뜨리지 않도록 격리한다.
export class ErrorBoundary extends Component<
	{ children: ReactNode },
	{ message: string | null }
> {
	state = { message: null as string | null };

	static getDerivedStateFromError(err: unknown) {
		return { message: err instanceof Error ? err.message : String(err) };
	}

	componentDidCatch(err: Error, info: ErrorInfo) {
		console.error("[mdx-preview] 렌더 에러", err, info);
	}

	render() {
		if (this.state.message) {
			return <div className="mdx-preview-error">렌더 오류: {this.state.message}</div>;
		}
		return this.props.children;
	}
}
```

- [ ] **Step 2: `MdxPreviewView.tsx` 작성**

`plugins/mdx-preview/src/MdxPreviewView.tsx`:
```tsx
import { ItemView, type WorkspaceLeaf } from "obsidian";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import MdxApp from "./MdxApp";
import { ErrorBoundary } from "./ErrorBoundary";
import { applyThemeVars, mdxThemeVars } from "./theme";

export const VIEW_TYPE_MDX_PREVIEW = "mdx-preview-view";

export class MdxPreviewView extends ItemView {
	private root: Root | null = null;
	private host!: HTMLElement;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType() {
		return VIEW_TYPE_MDX_PREVIEW;
	}

	getDisplayText() {
		return "MDX 미리보기";
	}

	getIcon() {
		return "file-code";
	}

	async onOpen() {
		this.host = this.contentEl.createDiv({ cls: "mdx-preview-host" });
		this.refreshTheme();
		this.root = createRoot(this.host);
		this.showPlaceholder("미리보기할 .mdx 파일을 여세요.");
	}

	async onClose() {
		this.root?.unmount();
		this.root = null;
	}

	// vault 테마 변수를 --mdx-*로 미러링. css-change 시 다시 호출된다.
	refreshTheme() {
		const read = (name: string) =>
			getComputedStyle(document.body).getPropertyValue(name);
		applyThemeVars(this.host, mdxThemeVars(read));
	}

	setSource(source: string) {
		this.root?.render(
			<StrictMode>
				<ErrorBoundary>
					<MdxApp source={source} />
				</ErrorBoundary>
			</StrictMode>,
		);
	}

	showPlaceholder(message: string) {
		this.root?.render(
			<div className="mdx-preview-placeholder">{message}</div>,
		);
	}
}
```

- [ ] **Step 3: 타입체크 통과 확인**

Run: `pnpm --filter mdx-preview exec tsc -noEmit -skipLibCheck`
Expected: PASS.

- [ ] **Step 4: 커밋**

```bash
git add plugins/mdx-preview/src/MdxPreviewView.tsx plugins/mdx-preview/src/ErrorBoundary.tsx
git commit -m "feat(mdx-preview): 사이드 패널 뷰 + React root 마운트"
```

---

### Task 6: `main.ts` 배선 — 확장자/뷰/커맨드 + modify 디바운스

플러그인 수명주기와 이벤트를 연결한다. `.mdx` 판별은 순수 함수로 분리해 테스트한다.

**Files:**
- Modify: `plugins/mdx-preview/src/main.ts`
- Create: `plugins/mdx-preview/src/is-mdx-file.ts`
- Create: `plugins/mdx-preview/src/is-mdx-file.test.ts`

**Interfaces:**
- Consumes: `VIEW_TYPE_MDX_PREVIEW`, `MdxPreviewView`(Task 5).
- Produces: `isMdxFile(file: { extension: string } | null): boolean`.

- [ ] **Step 1: `.mdx` 판별 실패 테스트 작성**

`plugins/mdx-preview/src/is-mdx-file.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { isMdxFile } from "./is-mdx-file";

// isMdxFile은 { extension } 구조만 읽으므로, 빌드 tsc가 실제 obsidian 타입으로
// 검사하는 TFile을 생성하지 않고 구조적 객체로 테스트한다(daily-calendar 선례).
// (obsidian TFile 생성자는 실제 타입상 0-arg라 vitest mock과 달라 빌드 tsc에서 TS2554)
describe("isMdxFile", () => {
	it("확장자가 mdx면 true", () => {
		expect(isMdxFile({ extension: "mdx" })).toBe(true);
	});
	it("md/기타/널은 false", () => {
		expect(isMdxFile({ extension: "md" })).toBe(false);
		expect(isMdxFile({ extension: "txt" })).toBe(false);
		expect(isMdxFile(null)).toBe(false);
	});
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `pnpm --filter mdx-preview test is-mdx-file`
Expected: FAIL — `isMdxFile` 미정의.

- [ ] **Step 3: `is-mdx-file.ts` 구현**

`plugins/mdx-preview/src/is-mdx-file.ts`:
```ts
// 미리보기 대상은 .mdx 확장자 파일 전용.
export function isMdxFile(file: { extension: string } | null): boolean {
	return file?.extension === "mdx";
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `pnpm --filter mdx-preview test is-mdx-file`
Expected: PASS.

- [ ] **Step 5: `main.ts` 전체 배선 작성**

`plugins/mdx-preview/src/main.ts`:
```ts
import "@chanooda/mdx/styles.css";
import { Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import {
	MdxPreviewView,
	VIEW_TYPE_MDX_PREVIEW,
} from "./MdxPreviewView";
import { isMdxFile } from "./is-mdx-file";

const REFRESH_DEBOUNCE_MS = 300;

export default class MdxPreviewPlugin extends Plugin {
	private refreshTimer: number | null = null;

	async onload() {
		// .mdx를 마크다운 에디터로 열 수 있게 등록(이미 등록돼 있으면 무시).
		try {
			this.registerExtensions(["mdx"], "markdown");
		} catch (err) {
			console.warn("[mdx-preview] .mdx 확장자 등록 실패", err);
		}

		this.registerView(
			VIEW_TYPE_MDX_PREVIEW,
			(leaf) => new MdxPreviewView(leaf),
		);

		this.addRibbonIcon("file-code", "MDX 미리보기 열기", () => {
			void this.activateView();
		});
		this.addCommand({
			id: "open-mdx-preview",
			name: "MDX 미리보기 열기",
			callback: () => void this.activateView(),
		});

		// 활성 파일 전환 시 즉시 반영.
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () =>
				this.syncActiveFile(),
			),
		);
		// 자동 저장(디스크 기록) 시 갱신 — 300ms 디바운스.
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				const active = this.app.workspace.getActiveFile();
				if (file instanceof TFile && active?.path === file.path) {
					this.scheduleRefresh();
				}
			}),
		);
		// 테마 변경 시 --mdx-* 재적용.
		this.registerEvent(
			this.app.workspace.on("css-change", () => {
				for (const leaf of this.app.workspace.getLeavesOfType(
					VIEW_TYPE_MDX_PREVIEW,
				)) {
					const view = leaf.view;
					if (view instanceof MdxPreviewView) view.refreshTheme();
				}
			}),
		);
	}

	onunload() {
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
	}

	private async activateView() {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE_MDX_PREVIEW)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) {
				new Notice("사이드 패널을 열 수 없습니다.");
				return;
			}
			leaf = right;
			await leaf.setViewState({
				type: VIEW_TYPE_MDX_PREVIEW,
				active: true,
			});
		}
		workspace.revealLeaf(leaf);
		this.syncActiveFile();
	}

	private scheduleRefresh() {
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			this.syncActiveFile();
		}, REFRESH_DEBOUNCE_MS);
	}

	// 현재 활성 파일을 열려 있는 모든 미리보기 뷰에 반영.
	private async syncActiveFile() {
		const views = this.app.workspace
			.getLeavesOfType(VIEW_TYPE_MDX_PREVIEW)
			.map((leaf: WorkspaceLeaf) => leaf.view)
			.filter((v): v is MdxPreviewView => v instanceof MdxPreviewView);
		if (views.length === 0) return;

		const file = this.app.workspace.getActiveFile();
		if (!isMdxFile(file)) {
			for (const view of views)
				view.showPlaceholder("미리보기할 .mdx 파일을 여세요.");
			return;
		}
		const source = await this.app.vault.cachedRead(file as TFile);
		for (const view of views) view.setSource(source);
	}
}
```

- [ ] **Step 6: 전체 테스트 + 빌드 확인**

Run: `pnpm --filter mdx-preview test && pnpm --filter mdx-preview build`
Expected: 테스트 PASS, 빌드 PASS(`dist/main.js`, `dist/styles.css` 생성).

- [ ] **Step 7: 커밋**

```bash
git add plugins/mdx-preview/src/main.ts plugins/mdx-preview/src/is-mdx-file.ts plugins/mdx-preview/src/is-mdx-file.test.ts
git commit -m "feat(mdx-preview): 확장자/뷰/커맨드 등록 + modify 디바운스 배선"
```

---

### Task 7: Obsidian에서 수동 검증 (스파이크 검증 포함)

리스크 1(런타임 eval)·2(번들)·CSS·React 마운트를 실제 Obsidian에서 확인한다. **여기서 eval이 막히면 이후 설계 재검토** — 리뷰어에게 결과를 보고한다.

**Files:** 없음(검증 태스크). 필요 시 테스트 vault에 샘플 `.mdx` 생성.

- [ ] **Step 1: 테스트 vault에 심링크 + dev 빌드**

```bash
OBSIDIAN_VAULT=<테스트-vault> pnpm deploy:vault
pnpm --filter mdx-preview dev
```

- [ ] **Step 2: 샘플 `.mdx` 작성 후 검증**

테스트 vault에 `sample.mdx` 생성:
```mdx
# 제목

<Callout type="info">런타임 렌더 확인</Callout>

```ts
const x = 1;
```
```
Obsidian에서 플러그인 활성화 → `sample.mdx` 열기 → 리본/커맨드로 미리보기 열기.
- [ ] Callout·헤딩·코드 하이라이팅이 렌더된다(리스크 1·2 통과).
- [ ] `--mdx-*` 테마가 적용돼 vault 테마와 어울린다.
- [ ] 파일을 편집/저장하면 ~수 초 내 패널이 갱신된다.
- [ ] MDX를 일부러 깨뜨리면(`<Callout` 만 입력) 에러 배너가 뜨고 마지막 정상 렌더가 남는다.
- [ ] `.md` 파일로 전환하면 placeholder가 뜬다.

- [ ] **Step 3: 결과 보고**

리뷰어에게 각 체크 결과를 보고한다. eval/번들 문제가 있으면 여기서 멈추고 대안(사전 컴파일 등)을 논의.

---

### Task 8: CI — deploy-vault에 GitHub Packages 읽기 권한

main 머지 시 CI가 `@chanooda/mdx`를 설치할 수 있어야 한다.

**Files:**
- Modify: `.github/workflows/deploy-vault.yml`

**Interfaces:**
- Consumes: 루트 `.npmrc`(Task 1).

- [ ] **Step 1: 워크플로우 확인**

Run: `cat .github/workflows/deploy-vault.yml`
현재 `permissions`와 install 스텝을 확인한다.

- [ ] **Step 2: 권한 + 인증 주입 추가**

레포 `.npmrc`의 authToken 줄이 `${GITHUB_AUTH_TOKEN}`을 참조하므로, CI에서 그 env 변수를
설정하면 된다. install 잡에 다음을 반영(정확한 위치는 기존 파일 구조에 맞춘다):
```yaml
permissions:
  contents: read
  packages: read
```
`pnpm install` 스텝에 env 추가:
```yaml
      - name: Install dependencies
        run: pnpm install --frozen-lockfile
        env:
          GITHUB_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```
> 동일 소유자(`chanooda`) 패키지이므로 Actions 기본 `GITHUB_TOKEN`의 `packages: read`로 읽혀야 한다. 안 되면 `read:packages` PAT를 별도 secret으로 추가하고 `GITHUB_AUTH_TOKEN`에 매핑한다.

- [ ] **Step 3: 커밋**

```bash
git add .github/workflows/deploy-vault.yml
git commit -m "ci: deploy-vault에 GitHub Packages 읽기 권한 추가"
```

---

### Task 9: 문서 — 플러그인 CLAUDE.md + 루트 문서 갱신

**Files:**
- Create: `plugins/mdx-preview/CLAUDE.md`
- Modify: `README.md`(루트)
- Modify: `CLAUDE.md`(루트, 저장소 구조 + `.npmrc` 안내)

- [ ] **Step 1: 플러그인 `CLAUDE.md` 작성**

`plugins/mdx-preview/CLAUDE.md` — 목적, `.mdx` 전용/데스크톱 전용, `@chanooda/mdx` `/config`+`/components`+`/react`로 자체 컴파일하는 이유(async 에러 표면화), 빌드가 CSS를 `styles.css`로 내는 점, GitHub Packages 인증 필요를 기록.

- [ ] **Step 2: 루트 `CLAUDE.md`/`README.md` 갱신**

- 저장소 구조에 `plugins/mdx-preview/` 추가.
- "명령어"/설치 섹션에 GitHub Packages `.npmrc` + `GITHUB_TOKEN` 필요를 명시.

- [ ] **Step 3: 커밋**

```bash
git add plugins/mdx-preview/CLAUDE.md README.md CLAUDE.md
git commit -m "docs(mdx-preview): 플러그인 가이드 + GitHub Packages 설치 안내"
```

---

## Self-Review

**Spec coverage:**
- 사이드 패널 뷰 → Task 5. modify 디바운스 → Task 6. `.mdx` 전용/확장자 등록 → Task 6. 데스크톱 전용 → Task 1(manifest). 자체 컴파일+에러 배너 → Task 4. 테마 매핑 → Task 3. CSS→styles.css 빌드 → Task 2. `.npmrc` 인증 → Task 1. CI 권한 → Task 8. 런타임 eval 스파이크 → Task 7. 테스트(순수 로직) → Task 3/4/6. 문서 → Task 9. 범위 밖 항목은 태스크 없음(의도적). 모든 스펙 항목이 태스크에 매핑됨.

**Placeholder scan:** 코드 스텝은 실제 코드 포함. Task 8·9는 기존 파일 구조/문구에 맞춰야 해 완전한 최종본 대신 반영할 내용을 구체 지시로 기술(파일 구조 의존이라 의도적). 그 외 "TBD/적절히 처리" 없음.

**Type consistency:** `setSource`/`showPlaceholder`/`refreshTheme`(Task 5)는 Task 6에서 동일 시그니처로 호출. `isMdxFile(file)`는 `{extension:string}|null` 일관. `mdxThemeVars(read)`/`applyThemeVars(el,vars)`(Task 3)는 Task 5에서 일치. `MdxApp`는 default export이며 Task 5에서 default import. `VIEW_TYPE_MDX_PREVIEW` 상수명 일관. `formatCompileError`는 Task 4 내부에서만 사용.
