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
