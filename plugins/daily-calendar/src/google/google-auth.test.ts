import { describe, it, expect, vi } from "vitest";
import { GoogleTokenManager } from "./google-auth";
import type { HttpResponse } from "../ical/caldav-client";

const token = (obj: Record<string, unknown>): HttpResponse => ({
	status: 200,
	headers: {},
	text: JSON.stringify(obj),
});

const cfg = { clientId: "cid", clientSecret: "secret" };

describe("GoogleTokenManager", () => {
	it("buildAuthUrl에 offline+consent와 state가 들어간다", () => {
		const m = new GoogleTokenManager(cfg, vi.fn(), null, vi.fn());
		const url = m.buildAuthUrl("http://127.0.0.1:1234", "st-1");
		expect(url).toContain("access_type=offline");
		expect(url).toContain("prompt=consent");
		expect(url).toContain("state=st-1");
		expect(url).toContain("client_id=cid");
	});

	it("exchangeCode는 refresh token을 저장하고 콜백을 부른다", async () => {
		const onChange = vi.fn(async () => {});
		const req = vi.fn(async (_o: any): Promise<HttpResponse> =>
			token({ access_token: "at-1", expires_in: 3600, refresh_token: "rt-1" }),
		);
		const m = new GoogleTokenManager(cfg, req, null, onChange);
		await m.exchangeCode("code-1", "http://127.0.0.1:1234");
		expect(onChange).toHaveBeenCalledWith("rt-1");
		expect(m.isConnected()).toBe(true);
		const body = req.mock.calls[0][0].body!;
		expect(body).toContain("grant_type=authorization_code");
		expect(body).toContain("code=code-1");
	});

	it("getAccessToken은 캐시가 유효하면 refresh하지 않는다", async () => {
		let clock = 1_000_000;
		const req = vi.fn(async (_o: any): Promise<HttpResponse> =>
			token({ access_token: "at-1", expires_in: 3600 }),
		);
		const m = new GoogleTokenManager(cfg, req, "rt-1", vi.fn(), () => clock);
		const first = await m.getAccessToken();
		expect(first).toBe("at-1");
		clock += 60_000; // 만료 훨씬 전
		const second = await m.getAccessToken();
		expect(second).toBe("at-1");
		expect(req).toHaveBeenCalledOnce();
	});

	it("만료가 임박하면 refresh_token으로 갱신한다", async () => {
		let clock = 0;
		const req = vi.fn(async (_o: any): Promise<HttpResponse> =>
			token({ access_token: "at-x", expires_in: 3600 }),
		);
		req
			.mockResolvedValueOnce(token({ access_token: "at-1", expires_in: 100 }))
			.mockResolvedValueOnce(token({ access_token: "at-2", expires_in: 3600 }));
		const m = new GoogleTokenManager(cfg, req, "rt-1", vi.fn(), () => clock);
		expect(await m.getAccessToken()).toBe("at-1");
		clock += 100_000; // 만료 지남
		expect(await m.getAccessToken()).toBe("at-2");
		expect(req.mock.calls[1][0].body).toContain("grant_type=refresh_token");
	});

	it("refresh token이 없으면 getAccessToken이 에러", async () => {
		const m = new GoogleTokenManager(cfg, vi.fn(), null, vi.fn());
		await expect(m.getAccessToken()).rejects.toThrow(/연결/);
	});

	it("disconnect는 refresh token을 지우고 콜백에 null을 넘긴다", async () => {
		const onChange = vi.fn(async () => {});
		const m = new GoogleTokenManager(cfg, vi.fn(), "rt-1", onChange);
		await m.disconnect();
		expect(m.isConnected()).toBe(false);
		expect(onChange).toHaveBeenCalledWith(null);
	});
});
