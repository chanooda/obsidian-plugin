// 컴파일 에러를 사용자에게 보일 한국어 배너 문구로 변환. 원본 메시지를 함께 노출해
// 어느 줄이 문제인지 알 수 있게 한다.
export function formatCompileError(err: unknown): string {
	const detail =
		err instanceof Error ? err.message : typeof err === "string" ? err : "";
	return detail ? `MDX 컴파일 오류: ${detail}` : "MDX 컴파일 오류";
}
