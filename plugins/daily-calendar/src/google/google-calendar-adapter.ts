import type { CalEvent, CalendarRef } from "../types";
import type { RemoteClient, RemoteFetchedEvent, RemoteRef } from "../sync/remote-client";
import type { GoogleCalendarClient } from "./google-calendar-client";
import { calEventToGoogleBody, googleEventToCalEvent } from "./google-events";

/**
 * GoogleCalendarClient를 RemoteClient 계약으로 감싼다.
 * RemoteRef.id = Google event id(iCalUID 아님). 신규는 import(+iCalUID=uid), 갱신은 update(by id).
 */
export class GoogleCalendarAdapter implements RemoteClient {
	readonly provider = "google" as const;

	constructor(private client: GoogleCalendarClient) {}

	async fetchEvents(
		calendar: CalendarRef,
		range: { start: Date; end: Date },
	): Promise<RemoteFetchedEvent[]> {
		const items = await this.client.listEvents(calendar.id, range.start, range.end);
		const out: RemoteFetchedEvent[] = [];
		for (const it of items) {
			const event = googleEventToCalEvent(it, calendar.id);
			if (event && it.id) out.push({ event, ref: { id: it.id, etag: it.etag } });
		}
		return out;
	}

	async putEvent(event: CalEvent, ref?: RemoteRef): Promise<RemoteRef> {
		const body = calEventToGoogleBody(event);
		if (ref?.id) {
			const updated = await this.client.updateEvent(event.calendarId, ref.id, body, ref.etag);
			return { id: updated.id ?? ref.id, etag: updated.etag };
		}
		const created = await this.client.importEvent(event.calendarId, {
			...body,
			iCalUID: event.uid,
		});
		if (!created.id) throw new Error("Google import 응답에 event id가 없습니다.");
		return { id: created.id, etag: created.etag };
	}

	async deleteEvent(calendarId: string, ref: RemoteRef): Promise<void> {
		await this.client.deleteEvent(calendarId, ref.id, ref.etag);
	}
}
