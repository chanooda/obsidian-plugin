import { describe, it, expect } from "vitest";
import { LOCAL_UID_SUFFIX, isLocalOrigin } from "./uid";

describe("isLocalOrigin", () => {
	it("로컬 생성 uid(접미사 있음)는 true", () => {
		expect(isLocalOrigin(`abc123${LOCAL_UID_SUFFIX}`)).toBe(true);
	});

	it("외부(iCloud) uid는 접미사가 없어 false", () => {
		expect(isLocalOrigin("040000008200E00074C5B7101A82E008")).toBe(false);
	});

	it("빈 문자열은 false", () => {
		expect(isLocalOrigin("")).toBe(false);
	});
});
