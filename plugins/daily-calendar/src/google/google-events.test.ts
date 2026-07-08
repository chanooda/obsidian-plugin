import { describe, it, expect } from "vitest";
import {
	calEventToGoogleBody,
	googleEventToCalEvent,
	type GoogleEventResource,
} from "./google-events";
import type { CalEvent } from "../types";

const CAL = "cal@group.calendar.google.com";

describe("googleEventToCalEvent", () => {
	it("시간 지정 이벤트를 파싱하고 uid는 iCalUID를 쓴다", () => {
		const item: GoogleEventResource = {
			id: "goog-internal-id",
			iCalUID: "ext-uid-1",
			status: "confirmed",
			summary: "회의",
			description: "안건",
			start: { dateTime: "2026-06-17T09:00:00Z" },
			end: { dateTime: "2026-06-17T10:00:00Z" },
			updated: "2026-06-16T12:00:00Z",
			etag: '"etag-1"',
		};
		const ce = googleEventToCalEvent(item, CAL)!;
		expect(ce.uid).toBe("ext-uid-1"); // id가 아니라 iCalUID
		expect(ce.title).toBe("회의");
		expect(ce.allDay).toBe(false);
		expect(ce.start.toISOString()).toBe("2026-06-17T09:00:00.000Z");
		expect(ce.end?.toISOString()).toBe("2026-06-17T10:00:00.000Z");
		expect(ce.lastModified?.toISOString()).toBe("2026-06-16T12:00:00.000Z");
		expect(ce.calendarId).toBe(CAL);
	});

	it("종일 이벤트는 로컬 자정 start + end null", () => {
		const item: GoogleEventResource = {
			id: "g2",
			iCalUID: "ext-uid-2",
			start: { date: "2026-06-17" },
			end: { date: "2026-06-18" },
		};
		const ce = googleEventToCalEvent(item, CAL)!;
		expect(ce.allDay).toBe(true);
		expect(ce.end).toBeNull();
		expect(ce.start.getFullYear()).toBe(2026);
		expect(ce.start.getMonth()).toBe(5);
		expect(ce.start.getDate()).toBe(17);
		expect(ce.start.getHours()).toBe(0);
	});

	it("취소된 이벤트는 null", () => {
		expect(
			googleEventToCalEvent({ iCalUID: "x", status: "cancelled", start: { date: "2026-06-17" } }, CAL),
		).toBeNull();
	});

	it("iCalUID가 없으면 null", () => {
		expect(
			googleEventToCalEvent({ id: "g", start: { dateTime: "2026-06-17T09:00:00Z" } }, CAL),
		).toBeNull();
	});
});

describe("calEventToGoogleBody", () => {
	const base = (over: Partial<CalEvent> = {}): CalEvent => ({
		uid: "u@daily-calendar",
		title: "회의",
		description: "",
		start: new Date(2026, 5, 17, 9, 0, 0),
		end: new Date(2026, 5, 17, 10, 0, 0),
		allDay: false,
		calendarId: CAL,
		lastModified: null,
		...over,
	});

	it("시간 지정 이벤트는 dateTime으로 직렬화", () => {
		const body = calEventToGoogleBody(base());
		expect(body.summary).toBe("회의");
		expect(body.start.dateTime).toBe(new Date(2026, 5, 17, 9, 0, 0).toISOString());
		expect(body.end.dateTime).toBe(new Date(2026, 5, 17, 10, 0, 0).toISOString());
	});

	it("종일 이벤트는 date + 배타적 end(다음날) 채움", () => {
		const body = calEventToGoogleBody(base({ allDay: true, end: null }));
		expect(body.start.date).toBe("2026-06-17");
		expect(body.end.date).toBe("2026-06-18");
	});

	it("시간 지정인데 end가 없으면 start로 채운다", () => {
		const body = calEventToGoogleBody(base({ end: null }));
		expect(body.end.dateTime).toBe(body.start.dateTime);
	});

	it("description이 없으면 필드를 넣지 않는다", () => {
		expect(calEventToGoogleBody(base()).description).toBeUndefined();
	});
});
