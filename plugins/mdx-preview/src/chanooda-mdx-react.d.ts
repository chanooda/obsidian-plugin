// @chanooda/mdx@0.1.0의 /react 서브패스는 타입 선언(.d.ts)을 배포하지 않는다
// (exports는 dist/react/index.d.ts를 가리키지만 dist/react에는 .js만 존재 → tsc TS7016).
// 런타임(esbuild)은 .js를 정상 해석하므로, 우리가 실제로 쓰는 컴포넌트만 최소 타입으로
// 선언해 타입체크를 통과시킨다. 업스트림에서 /react용 dts가 배포되면 이 파일을 삭제한다.
declare module "@chanooda/mdx/react" {
	import type { ComponentType } from "react";
	export const GitHubRepo: ComponentType<{ repo: string }>;
	export const XPost: ComponentType<{ id: string }>;
}
