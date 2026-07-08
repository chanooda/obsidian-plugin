import type { CalEvent, CalendarRef, Provider } from "../types";

/**
 * 원격 리소스에 대한 provider-무관 참조.
 * CalDAV는 id=href, Google은 id=event id. etag는 양쪽 다 변경 감지에 쓴다.
 */
export interface RemoteRef {
	id: string;
	etag?: string;
}

/** fetchEvents가 돌려주는 이벤트 + 그 원격 참조. */
export interface RemoteFetchedEvent {
	event: CalEvent;
	ref: RemoteRef;
}

/**
 * SyncEngine이 원격 캘린더와 주고받을 때 쓰는 최소 인터페이스.
 * CalDAV(href/ics/etag)든 Google(REST/JSON)이든 이 계약 뒤로 숨긴다.
 * 캘린더 발견(discover)은 동기화가 아니라 설정 시점 작업이므로 여기 포함하지 않는다.
 */
export interface RemoteClient {
	readonly provider: Provider;

	/**
	 * 시간 창(Date 범위) 안의 이벤트를 CalEvent로 정규화해 반환한다.
	 * 범위 포맷 변환(CalDAV UTC 문자열, Google RFC3339)은 구현체 책임.
	 */
	fetchEvents(
		calendar: CalendarRef,
		range: { start: Date; end: Date },
	): Promise<RemoteFetchedEvent[]>;

	/**
	 * 이벤트를 생성/갱신한다. ref가 없으면 신규 생성, 있으면 그 참조로 갱신.
	 * 갱신된 원격 참조(새 etag 포함)를 반환해 store에 저장하게 한다.
	 */
	putEvent(event: CalEvent, ref?: RemoteRef): Promise<RemoteRef>;

	/** 원격에서 이벤트를 삭제한다. */
	deleteEvent(calendarId: string, ref: RemoteRef): Promise<void>;
}
