import { describe, it, expect } from "vitest";
import { mergeDiscoveredCalendars } from "./calendar-registry";
import type { CalendarRef } from "../types";

const cal = (over: Partial<CalendarRef>): CalendarRef => ({
	id: "id",
	name: "n",
	provider: "caldav",
	...over,
});

describe("mergeDiscoveredCalendars", () => {
	it("다른 provider의 캘린더는 보존한다", () => {
		const existing = [cal({ id: "g1", name: "구글업무", provider: "google" })];
		const discovered = [cal({ id: "/c/work/", name: "업무", provider: "caldav" })];
		const merged = mergeDiscoveredCalendars(existing, discovered, "caldav");
		expect(merged.map((c) => c.id).sort()).toEqual(["/c/work/", "g1"]);
	});

	it("같은 provider는 교체하고 syncToken을 id로 이어받는다", () => {
		const existing = [cal({ id: "/c/a/", name: "A", provider: "caldav", syncToken: "t1" })];
		const discovered = [cal({ id: "/c/a/", name: "A", provider: "caldav" })];
		const merged = mergeDiscoveredCalendars(existing, discovered, "caldav");
		expect(merged).toHaveLength(1);
		expect(merged[0].syncToken).toBe("t1");
	});

	it("다른 provider와 이름이 겹치면 접미사를 붙인다", () => {
		const existing = [cal({ id: "/c/work/", name: "업무", provider: "caldav" })];
		const discovered = [cal({ id: "g-work", name: "업무", provider: "google" })];
		const merged = mergeDiscoveredCalendars(existing, discovered, "google");
		const google = merged.find((c) => c.provider === "google")!;
		expect(google.name).toBe("업무 (Google)");
		// iCloud 원래 이름은 그대로.
		expect(merged.find((c) => c.provider === "caldav")!.name).toBe("업무");
	});

	it("이름 충돌이 없으면 원래 이름 유지", () => {
		const existing = [cal({ id: "/c/work/", name: "업무", provider: "caldav" })];
		const discovered = [cal({ id: "g-personal", name: "개인", provider: "google" })];
		const merged = mergeDiscoveredCalendars(existing, discovered, "google");
		expect(merged.find((c) => c.provider === "google")!.name).toBe("개인");
	});

	it("재발견은 안정적이다(접미사가 중복 누적되지 않음)", () => {
		let cals = mergeDiscoveredCalendars(
			[cal({ id: "/c/work/", name: "업무", provider: "caldav" })],
			[cal({ id: "g-work", name: "업무", provider: "google" })],
			"google",
		);
		// iCloud 재발견: google은 "업무 (Google)"로 남아 충돌하지 않음 → iCloud "업무" 유지.
		cals = mergeDiscoveredCalendars(
			cals,
			[cal({ id: "/c/work/", name: "업무", provider: "caldav" })],
			"caldav",
		);
		expect(cals.find((c) => c.provider === "caldav")!.name).toBe("업무");
		expect(cals.find((c) => c.provider === "google")!.name).toBe("업무 (Google)");
	});
});
