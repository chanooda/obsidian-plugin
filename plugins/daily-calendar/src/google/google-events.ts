import type { CalEvent } from "../types";

/** Google Calendar Events 리소스(우리가 쓰는 필드만). */
export interface GoogleEventResource {
	id?: string;
	iCalUID?: string;
	/** "confirmed" | "tentative" | "cancelled". cancelled면 삭제된 것으로 취급. */
	status?: string;
	summary?: string;
	description?: string;
	start?: GoogleEventDate;
	end?: GoogleEventDate;
	/** RFC3339. LWW 비교용(LAST-MODIFIED에 대응). */
	updated?: string;
	etag?: string;
}

export interface GoogleEventDate {
	/** 종일: "YYYY-MM-DD". */
	date?: string;
	/** 시간 지정: RFC3339. */
	dateTime?: string;
	timeZone?: string;
}

/** put 요청 바디(iCalUID는 import 시 adapter가 따로 채운다). */
export interface GoogleEventBody {
	summary: string;
	description?: string;
	start: GoogleEventDate;
	end: GoogleEventDate;
}

function ymd(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/** "YYYY-MM-DD"를 로컬 자정 Date로. (종일 일정은 로컬 타임존 기준으로 다룬다.) */
function parseYmd(s: string): Date {
	const [y, m, d] = s.split("-").map(Number);
	return new Date(y, m - 1, d);
}

/**
 * Google Event JSON을 CalEvent로 정규화한다. 쓸 수 없으면(취소·uid 없음·시작 없음) null.
 * uid는 반드시 `iCalUID`를 쓴다 — Google 내부 `id`가 아니라. 그래야 우리가 import 시 지정한
 * uid가 그대로 왕복해 reconcile이 동일 일정으로 인식하고, origin 판정도 provider-무관하게 된다.
 */
export function googleEventToCalEvent(
	item: GoogleEventResource,
	calendarId: string,
): CalEvent | null {
	if (item.status === "cancelled") return null;
	const uid = item.iCalUID;
	if (!uid || !item.start) return null;

	const allDay = !!item.start.date;
	let start: Date;
	if (allDay) {
		start = parseYmd(item.start.date!);
	} else if (item.start.dateTime) {
		start = new Date(item.start.dateTime);
	} else {
		return null;
	}

	// 종일 일정의 end는 노트 표현이 항상 버리므로(ics.ts와 동일 관례) null로 통일한다.
	let end: Date | null = null;
	if (!allDay && item.end?.dateTime) end = new Date(item.end.dateTime);

	return {
		uid,
		title: item.summary ?? "",
		description: item.description ?? "",
		start,
		end,
		allDay,
		calendarId,
		lastModified: item.updated ? new Date(item.updated) : null,
	};
}

/**
 * CalEvent를 Google put 바디로 변환한다.
 * 종일은 Google이 end.date를 필수로 요구하고 배타적(다음날)이므로 start+1일을 채운다.
 * 시간 지정인데 end가 없으면 Google 400을 피하려 start(0-길이)로 채운다.
 */
export function calEventToGoogleBody(event: CalEvent): GoogleEventBody {
	const body: GoogleEventBody = {
		summary: event.title,
		start: {} as GoogleEventDate,
		end: {} as GoogleEventDate,
	};
	if (event.description) body.description = event.description;

	if (event.allDay) {
		const endExclusive = event.end ?? new Date(event.start.getTime());
		if (!event.end) endExclusive.setDate(endExclusive.getDate() + 1);
		body.start = { date: ymd(event.start) };
		body.end = { date: ymd(endExclusive) };
	} else {
		body.start = { dateTime: event.start.toISOString() };
		body.end = { dateTime: (event.end ?? event.start).toISOString() };
	}
	return body;
}
