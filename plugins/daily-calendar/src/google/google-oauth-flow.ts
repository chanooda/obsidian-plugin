import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { GoogleTokenManager } from "./google-auth";

/** 브라우저에 보여줄 완료/오류 안내(창을 닫으면 됨). */
function resultPage(message: string): string {
	return `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:2rem">
<h3>${message}</h3><p>이 창을 닫고 Obsidian으로 돌아가세요.</p></body>`;
}

function randomState(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/**
 * 데스크톱 loopback 흐름으로 Google 계정을 연결한다(RFC 8252).
 * 임시 로컬 서버(127.0.0.1:임의포트)를 열어 리다이렉트의 code를 받고 토큰으로 교환한다.
 * Google은 OOB(복사·붙여넣기) 흐름을 폐기했으므로 데스크톱은 loopback이 표준이다.
 */
export function runLoopbackAuth(
	tokenManager: GoogleTokenManager,
	openExternal: (url: string) => void,
	timeoutMs = 5 * 60_000,
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const state = randomState();
		let settled = false;

		const server = http.createServer((httpReq, httpRes) => {
			// 요청 경로에서 code/state를 파싱. 호스트는 실제 바인딩 주소로 채운다.
			const url = new URL(httpReq.url ?? "/", "http://127.0.0.1");
			if (url.pathname !== "/") {
				httpRes.writeHead(404).end();
				return;
			}
			const code = url.searchParams.get("code");
			const gotState = url.searchParams.get("state");
			const err = url.searchParams.get("error");

			const finish = (ok: boolean, message: string, e?: Error) => {
				httpRes.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
				httpRes.end(resultPage(message));
				server.close();
				if (settled) return;
				settled = true;
				if (ok) resolve();
				else reject(e ?? new Error(message));
			};

			if (err) return finish(false, "인증이 취소되었습니다.", new Error(err));
			if (!code || gotState !== state) {
				return finish(false, "잘못된 인증 응답입니다.", new Error("state 불일치 또는 code 없음"));
			}
			const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
			tokenManager
				.exchangeCode(code, redirectUri)
				.then(() => finish(true, "Google 계정이 연결되었습니다."))
				.catch((e: Error) => finish(false, "토큰 교환에 실패했습니다.", e));
		});

		server.on("error", (e) => {
			if (settled) return;
			settled = true;
			reject(e);
		});

		// 포트 0 → OS가 임의 포트 배정. 바인딩 후 실제 포트로 redirect_uri를 만든다.
		server.listen(0, "127.0.0.1", () => {
			const port = (server.address() as AddressInfo).port;
			const redirectUri = `http://127.0.0.1:${port}`;
			openExternal(tokenManager.buildAuthUrl(redirectUri, state));
		});

		setTimeout(() => {
			if (settled) return;
			settled = true;
			server.close();
			reject(new Error("인증 시간이 초과되었습니다."));
		}, timeoutMs).unref?.();
	});
}
