import type { CalEvent, CalendarRef } from "../types";
import type { RemoteClient, RemoteFetchedEvent, RemoteRef } from "../sync/remote-client";
import type { CalDavClient } from "./caldav-client";
import { buildICS, parseVEvent } from "./ics";

/** Date를 CalDAV time-range용 UTC 문자열(YYYYMMDDTHHMMSSZ)로 변환. */
function toCalDavUTC(d: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return (
		`${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
		`T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
	);
}

/** 신규 이벤트의 CalDAV href를 계산한다. 컬렉션 경로 + uid.ics. */
function defaultHref(event: CalEvent): string {
	return `${event.calendarId}${encodeURIComponent(event.uid)}.ics`;
}

/**
 * CalDavClient를 RemoteClient 계약으로 감싼다.
 * href 계산·ICS 직렬화·VEVENT 파싱 등 CalDAV 고유 로직을 SyncEngine에서 이리로 옮겨,
 * 엔진이 provider 세부사항에 의존하지 않게 한다.
 */
export class CalDavAdapter implements RemoteClient {
	readonly provider = "caldav" as const;

	constructor(private client: CalDavClient) {}

	async fetchEvents(
		calendar: CalendarRef,
		range: { start: Date; end: Date },
	): Promise<RemoteFetchedEvent[]> {
		const { items } = await this.client.fetchEvents(calendar, {
			start: toCalDavUTC(range.start),
			end: toCalDavUTC(range.end),
		});
		const out: RemoteFetchedEvent[] = [];
		for (const it of items) {
			if (it.deleted || !it.calendarData) continue;
			const event = parseVEvent(it.calendarData, calendar.id);
			if (event) out.push({ event, ref: { id: it.href, etag: it.etag } });
		}
		return out;
	}

	async putEvent(event: CalEvent, ref?: RemoteRef): Promise<RemoteRef> {
		const href = ref?.id ?? defaultHref(event);
		const ics = buildICS(event);
		const { etag } = await this.client.putEvent(href, ics, ref?.etag || undefined);
		return { id: href, etag };
	}

	async deleteEvent(_calendarId: string, ref: RemoteRef): Promise<void> {
		await this.client.deleteEvent(ref.id, ref.etag || undefined);
	}
}
