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
