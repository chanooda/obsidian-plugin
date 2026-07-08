import { requestUrl } from "obsidian";
import type { HttpResponse } from "./ical/caldav-client";

/** CalDAV·Google·OAuth 요청이 공유하는 HTTP 전송 시그니처(Obsidian requestUrl 호환). */
export type RequestFn = (opts: {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string;
}) => Promise<HttpResponse>;

/**
 * Obsidian `requestUrl`을 감싼 전송. CORS/CSP를 우회하고 데스크톱·모바일에서 동일하게 동작한다.
 * `throw: false`로 상태 코드를 직접 검사한다(호출부가 4xx를 해석).
 */
export const obsidianRequest: RequestFn = async (opts) => {
	const res = await requestUrl({
		url: opts.url,
		method: opts.method,
		headers: opts.headers,
		body: opts.body,
		throw: false,
	});
	return { status: res.status, headers: res.headers, text: res.text };
};
