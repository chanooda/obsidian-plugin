import { describe, expect, it } from "vitest";
import { isMdxFile } from "./is-mdx-file";

// isMdxFile은 { extension } 구조만 읽으므로, 빌드 tsc가 실제 obsidian 타입으로
// 검사하는 TFile을 생성하지 않고 구조적 객체로 테스트한다(daily-calendar 선례).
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
