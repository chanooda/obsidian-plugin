import { describe, it, expect, vi } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { CalDavClient, type HttpResponse } from "./caldav-client";
import { CalDavAdapter } from "./caldav-adapter";
import type { CalEvent, CalendarRef } from "../types";

const deps = (responder: (url: string, opts: any) => HttpResponse) => ({
	requestUrl: vi.fn(async (opts: any) => responder(opts.url, opts)),
	parseXml: (xml: string) =>
		new DOMParser().parseFromString(xml, "text/xml") as unknown as XMLDocument,
});

const CAL: CalendarRef = {
	id: "/123/calendars/work/",
	name: "업무",
	provider: "caldav",
};

const event = (over: Partial<CalEvent> = {}): CalEvent => ({
	uid: "abc@daily-calendar",
	title: "회의",
	description: "",
	start: new Date(2026, 5, 17, 9, 0, 0),
	end: new Date(2026, 5, 17, 10, 0, 0),
	allDay: false,
	calendarId: "/123/calendars/work/",
	lastModified: null,
	...over,
});

describe("CalDavAdapter", () => {
	it("provider가 caldav다", () => {
		const adapter = new CalDavAdapter(
			new CalDavClient({ username: "u", appPassword: "p" }, deps(() => ({ status: 200, headers: {}, text: "" }))),
		);
		expect(adapter.provider).toBe("caldav");
	});

	it("putEvent는 신규면 uid 기반 href로 PUT하고 RemoteRef를 돌려준다", async () => {
		const d = deps(() => ({ status: 201, headers: { etag: '"e1"' }, text: "" }));
		const adapter = new CalDavAdapter(new CalDavClient({ username: "u", appPassword: "p" }, d));
		const ref = await adapter.putEvent(event());
		expect(ref.id).toBe("/123/calendars/work/abc%40daily-calendar.ics");
		expect(ref.etag).toBe('"e1"');
		const call = d.requestUrl.mock.calls[0][0];
		expect(call.method).toBe("PUT");
		expect(call.body).toContain("BEGIN:VEVENT");
		expect(call.headers["If-Match"]).toBeUndefined();
	});

	it("putEvent는 기존 ref가 있으면 그 href로 If-Match 조건부 PUT한다", async () => {
		const d = deps(() => ({ status: 200, headers: { etag: '"e2"' }, text: "" }));
		const adapter = new CalDavAdapter(new CalDavClient({ username: "u", appPassword: "p" }, d));
		const ref = await adapter.putEvent(event(), {
			id: "/123/calendars/work/existing.ics",
			etag: '"old"',
		});
		expect(ref.id).toBe("/123/calendars/work/existing.ics");
		const call = d.requestUrl.mock.calls[0][0];
		expect(call.headers["If-Match"]).toBe('"old"');
	});

	it("deleteEvent는 ref.id를 DELETE한다", async () => {
		const d = deps(() => ({ status: 204, headers: {}, text: "" }));
		const adapter = new CalDavAdapter(new CalDavClient({ username: "u", appPassword: "p" }, d));
		await adapter.deleteEvent(CAL.id, { id: "/123/calendars/work/x.ics", etag: '"e"' });
		const call = d.requestUrl.mock.calls[0][0];
		expect(call.method).toBe("DELETE");
		expect(call.url).toContain("/123/calendars/work/x.ics");
		expect(call.headers["If-Match"]).toBe('"e"');
	});

	it("fetchEvents는 REPORT 결과를 CalEvent+ref로 정규화한다", async () => {
		const ics = [
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"BEGIN:VEVENT",
			"UID:ext-1",
			"SUMMARY:외부일정",
			"DTSTART:20260617T090000Z",
			"DTEND:20260617T100000Z",
			"END:VEVENT",
			"END:VCALENDAR",
		].join("\n");
		const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/123/calendars/work/ext-1.ics</d:href>
    <d:propstat><d:prop>
      <d:getetag>"et-1"</d:getetag>
      <c:calendar-data>${ics}</c:calendar-data>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`;
		const d = deps(() => ({ status: 207, headers: {}, text: xml }));
		const adapter = new CalDavAdapter(new CalDavClient({ username: "u", appPassword: "p" }, d));
		const out = await adapter.fetchEvents(CAL, {
			start: new Date(2026, 5, 1),
			end: new Date(2026, 6, 1),
		});
		expect(out).toHaveLength(1);
		expect(out[0].event.uid).toBe("ext-1");
		expect(out[0].event.title).toBe("외부일정");
		expect(out[0].ref).toEqual({ id: "/123/calendars/work/ext-1.ics", etag: '"et-1"' });
		// time-range가 UTC 문자열로 변환돼 REPORT 본문에 들어갔는지.
		expect(d.requestUrl.mock.calls[0][0].body).toContain("time-range");
	});
});
