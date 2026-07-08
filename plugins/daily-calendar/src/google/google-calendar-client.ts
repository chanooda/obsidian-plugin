import type { CalendarRef } from "../types";
import type { RequestFn } from "../http-deps";
import type { GoogleEventBody, GoogleEventResource } from "./google-events";

/** access token을 공급하고, 401 시 강제 갱신할 수 있는 인증원. google-auth.ts가 구현한다. */
export interface GoogleAuth {
	getAccessToken(): Promise<string>;
	/** 401 응답 시 강제 refresh 후 새 access token 반환. */
	forceRefresh(): Promise<string>;
}

const BASE = "https://www.googleapis.com/calendar/v3";

/** Google이 events.list 한 페이지에 담아주는 응답. */
interface EventsListPage {
	items?: GoogleEventResource[];
	nextPageToken?: string;
}

interface CalendarListPage {
	items?: {
		id: string;
		summary?: string;
		backgroundColor?: string;
		primary?: boolean;
	}[];
	nextPageToken?: string;
}

/**
 * Google Calendar REST v3 얇은 클라이언트. HTTP·인증·페이지네이션만 담당하고
 * CalEvent 변환은 하지 않는다(그건 google-calendar-adapter가 google-events로 처리).
 */
export class GoogleCalendarClient {
	constructor(
		private auth: GoogleAuth,
		private req: RequestFn,
	) {}

	/** Bearer 인증 + 401 1회 재시도. 실패 시 에러(토큰은 메시지에 노출하지 않는다). */
	private async request(
		method: string,
		path: string,
		body?: unknown,
		ifMatch?: string,
	): Promise<unknown> {
		const url = `${BASE}${path}`;
		const payload = body === undefined ? undefined : JSON.stringify(body);
		const send = (token: string) => {
			const headers: Record<string, string> = {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			};
			// ETag 기반 낙관적 동시성. 조회~쓰기 사이 외부 변경이 있으면 412로 거부된다.
			if (ifMatch) headers["If-Match"] = ifMatch;
			return this.req({ url, method, headers, body: payload });
		};

		let res = await send(await this.auth.getAccessToken());
		if (res.status === 401) res = await send(await this.auth.forceRefresh());

		// delete는 이미 지워졌으면 404/410 → 멱등 성공으로 취급.
		if (method === "DELETE" && (res.status === 404 || res.status === 410)) return {};
		if (res.status >= 400) {
			throw new Error(`Google ${method} ${path} 실패: ${res.status}`);
		}
		return res.text ? JSON.parse(res.text) : {};
	}

	async listCalendars(): Promise<CalendarRef[]> {
		const cals: CalendarRef[] = [];
		let pageToken: string | undefined;
		do {
			const q = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : "";
			const page = (await this.request("GET", `/users/me/calendarList${q}`)) as CalendarListPage;
			for (const c of page.items ?? []) {
				cals.push({
					id: c.id,
					name: c.summary ?? c.id,
					provider: "google",
					color: c.backgroundColor,
				});
			}
			pageToken = page.nextPageToken;
		} while (pageToken);
		return cals;
	}

	/** 시간 창 안의 단일 인스턴스 이벤트를 모두(페이지 순회) 가져온다. */
	async listEvents(
		calendarId: string,
		timeMin: Date,
		timeMax: Date,
	): Promise<GoogleEventResource[]> {
		const out: GoogleEventResource[] = [];
		let pageToken: string | undefined;
		do {
			const params = new URLSearchParams({
				singleEvents: "true",
				maxResults: "2500",
				timeMin: timeMin.toISOString(),
				timeMax: timeMax.toISOString(),
			});
			if (pageToken) params.set("pageToken", pageToken);
			const page = (await this.request(
				"GET",
				`/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
			)) as EventsListPage;
			out.push(...(page.items ?? []));
			pageToken = page.nextPageToken;
		} while (pageToken);
		return out;
	}

	/** 신규 이벤트를 우리 uid(iCalUID)로 import. events.insert가 아닌 이유는 아래 주석 참고. */
	async importEvent(
		calendarId: string,
		body: GoogleEventBody & { iCalUID: string },
	): Promise<GoogleEventResource> {
		// events.insert는 커스텀 iCalUID 지정을 지원하지 않아(서버가 임의 생성) uid가 매 sync 흔들린다.
		// events.import는 iCalUID를 그대로 보존하고 list에서 동일 값으로 돌려준다.
		return (await this.request(
			"POST",
			`/calendars/${encodeURIComponent(calendarId)}/events/import`,
			body,
		)) as GoogleEventResource;
	}

	/** 기존 이벤트(Google id)를 갱신. etag가 있으면 If-Match 조건부(412로 충돌 감지). */
	async updateEvent(
		calendarId: string,
		eventId: string,
		body: GoogleEventBody,
		etag?: string,
	): Promise<GoogleEventResource> {
		return (await this.request(
			"PUT",
			`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
			body,
			etag,
		)) as GoogleEventResource;
	}

	async deleteEvent(calendarId: string, eventId: string, etag?: string): Promise<void> {
		await this.request(
			"DELETE",
			`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
			undefined,
			etag,
		);
	}
}
