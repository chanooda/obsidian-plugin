import { describe, it, expect, vi } from "vitest";
import { GoogleCalendarAdapter } from "./google-calendar-adapter";
import type { GoogleCalendarClient } from "./google-calendar-client";
import type { CalEvent, CalendarRef } from "../types";

const CAL: CalendarRef = {
	id: "cal@group.calendar.google.com",
	name: "업무",
	provider: "google",
};

const event = (over: Partial<CalEvent> = {}): CalEvent => ({
	uid: "u@daily-calendar",
	title: "회의",
	description: "",
	start: new Date(2026, 5, 17, 9, 0, 0),
	end: new Date(2026, 5, 17, 10, 0, 0),
	allDay: false,
	calendarId: CAL.id,
	lastModified: null,
	...over,
});

describe("GoogleCalendarAdapter", () => {
	it("provider가 google다", () => {
		const adapter = new GoogleCalendarAdapter({} as GoogleCalendarClient);
		expect(adapter.provider).toBe("google");
	});

	it("fetchEvents는 Google id를 ref.id로 쓰고 iCalUID를 uid로 쓴다", async () => {
		const client = {
			listEvents: vi.fn(async () => [
				{
					id: "goog-id",
					iCalUID: "ext-uid",
					summary: "외부",
					start: { dateTime: "2026-06-17T09:00:00Z" },
					end: { dateTime: "2026-06-17T10:00:00Z" },
					etag: '"e"',
				},
			]),
		} as unknown as GoogleCalendarClient;
		const adapter = new GoogleCalendarAdapter(client);
		const out = await adapter.fetchEvents(CAL, { start: new Date(), end: new Date() });
		expect(out).toHaveLength(1);
		expect(out[0].event.uid).toBe("ext-uid");
		expect(out[0].ref).toEqual({ id: "goog-id", etag: '"e"' });
	});

	it("putEvent는 신규면 import(+iCalUID), 반환 id를 ref로", async () => {
		const importEvent = vi.fn(async (_cal: any, _body: any) => ({ id: "new-goog-id", etag: '"e2"' }));
		const client = { importEvent, updateEvent: vi.fn() } as unknown as GoogleCalendarClient;
		const adapter = new GoogleCalendarAdapter(client);
		const ref = await adapter.putEvent(event());
		expect(ref).toEqual({ id: "new-goog-id", etag: '"e2"' });
		expect(importEvent.mock.calls[0][1].iCalUID).toBe("u@daily-calendar");
	});

	it("putEvent는 ref가 있으면 update(by id)하고 etag를 If-Match로 넘긴다", async () => {
		const updateEvent = vi.fn(async () => ({ id: "goog-id", etag: '"e3"' }));
		const client = { updateEvent, importEvent: vi.fn() } as unknown as GoogleCalendarClient;
		const adapter = new GoogleCalendarAdapter(client);
		const ref = await adapter.putEvent(event(), { id: "goog-id", etag: '"old"' });
		expect(updateEvent).toHaveBeenCalledWith(CAL.id, "goog-id", expect.anything(), '"old"');
		expect(ref.etag).toBe('"e3"');
	});

	it("deleteEvent는 ref.id(=Google id)와 etag로 삭제", async () => {
		const deleteEvent = vi.fn(async () => {});
		const client = { deleteEvent } as unknown as GoogleCalendarClient;
		const adapter = new GoogleCalendarAdapter(client);
		await adapter.deleteEvent(CAL.id, { id: "goog-id", etag: '"e"' });
		expect(deleteEvent).toHaveBeenCalledWith(CAL.id, "goog-id", '"e"');
	});
});
