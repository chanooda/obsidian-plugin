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
