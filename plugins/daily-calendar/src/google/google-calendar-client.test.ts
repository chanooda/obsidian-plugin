import { describe, it, expect, vi } from "vitest";
import { GoogleCalendarClient, type GoogleAuth } from "./google-calendar-client";
import type { HttpResponse } from "../ical/caldav-client";

const auth = (): GoogleAuth => ({
	getAccessToken: vi.fn(async () => "tok-1"),
	forceRefresh: vi.fn(async () => "tok-2"),
});

const json = (obj: unknown, status = 200): HttpResponse => ({
	status,
	headers: {},
	text: JSON.stringify(obj),
});

describe("GoogleCalendarClient", () => {
	it("Bearer 토큰을 붙인다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ items: [] }));
		const client = new GoogleCalendarClient(auth(), req);
		await client.listCalendars();
		expect(req.mock.calls[0][0].headers.Authorization).toBe("Bearer tok-1");
	});

	it("listEvents는 nextPageToken을 따라 전부 모은다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ items: [] }));
		req
			.mockResolvedValueOnce(json({ items: [{ id: "a" }], nextPageToken: "p2" }))
			.mockResolvedValueOnce(json({ items: [{ id: "b" }] }));
		const client = new GoogleCalendarClient(auth(), req);
		const items = await client.listEvents("cal", new Date(2026, 0, 1), new Date(2026, 1, 1));
		expect(items.map((i) => i.id)).toEqual(["a", "b"]);
		expect(req.mock.calls[1][0].url).toContain("pageToken=p2");
	});

	it("401이면 강제 refresh 후 1회 재시도한다", async () => {
		const a = auth();
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ items: [] }));
		req
			.mockResolvedValueOnce({ status: 401, headers: {}, text: "" })
			.mockResolvedValueOnce(json({ items: [] }));
		const client = new GoogleCalendarClient(a, req);
		await client.listCalendars();
		expect(a.forceRefresh).toHaveBeenCalledOnce();
		expect(req.mock.calls[1][0].headers.Authorization).toBe("Bearer tok-2");
	});

	it("importEvent는 events/import로 POST하고 iCalUID를 담는다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ id: "new-id", etag: '"e"' }));
		const client = new GoogleCalendarClient(auth(), req);
		const res = await client.importEvent("cal", {
			summary: "회의",
			start: { dateTime: "2026-06-17T09:00:00.000Z" },
			end: { dateTime: "2026-06-17T10:00:00.000Z" },
			iCalUID: "u@daily-calendar",
		});
		expect(res.id).toBe("new-id");
		const call = req.mock.calls[0][0];
		expect(call.method).toBe("POST");
		expect(call.url).toContain("/events/import");
		expect(JSON.parse(call.body).iCalUID).toBe("u@daily-calendar");
	});

	it("updateEvent는 etag가 있으면 If-Match 헤더를 보낸다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ id: "g", etag: '"e2"' }));
		const client = new GoogleCalendarClient(auth(), req);
		await client.updateEvent(
			"cal",
			"g-id",
			{ summary: "T", start: { date: "2026-06-17" }, end: { date: "2026-06-18" } },
			'"old-etag"',
		);
		const call = req.mock.calls[0][0];
		expect(call.method).toBe("PUT");
		expect(call.headers["If-Match"]).toBe('"old-etag"');
	});

	it("etag가 없으면 If-Match를 보내지 않는다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => json({ id: "g" }));
		const client = new GoogleCalendarClient(auth(), req);
		await client.deleteEvent("cal", "g-id");
		expect(req.mock.calls[0][0].headers["If-Match"]).toBeUndefined();
	});

	it("deleteEvent는 404/410을 멱등 성공으로 삼킨다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => ({ status: 410, headers: {}, text: "" }));
		const client = new GoogleCalendarClient(auth(), req);
		await expect(client.deleteEvent("cal", "gone-id")).resolves.toBeUndefined();
	});

	it("그 외 4xx는 에러를 던진다", async () => {
		const req = vi.fn(async (_opts: any): Promise<HttpResponse> => ({ status: 403, headers: {}, text: "forbidden" }));
		const client = new GoogleCalendarClient(auth(), req);
		await expect(client.listCalendars()).rejects.toThrow(/403/);
	});
});
