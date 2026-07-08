import type { RequestFn } from "../http-deps";
import type { GoogleAuth } from "./google-calendar-client";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/calendar";
/** access token은 만료 이 시간(ms) 전에 미리 갱신한다. */
const REFRESH_SKEW_MS = 60_000;

export interface GoogleOAuthConfig {
	clientId: string;
	clientSecret: string;
}

interface TokenResponse {
	access_token: string;
	expires_in: number;
	refresh_token?: string;
}

/**
 * Google OAuth2 토큰 매니저. refresh token만 영속화하고 access token은 메모리 캐시한다.
 * getAccessToken/forceRefresh로 GoogleAuth를 구현해 GoogleCalendarClient에 주입된다.
 */
export class GoogleTokenManager implements GoogleAuth {
	private accessToken: string | null = null;
	private expiresAt = 0;

	constructor(
		private config: GoogleOAuthConfig,
		private req: RequestFn,
		private refreshToken: string | null,
		/** refresh token이 새로 발급/변경될 때 호출(data.json 영속화). */
		private onRefreshTokenChanged: (token: string | null) => Promise<void>,
		private now: () => number = () => Date.now(),
	) {}

	/** 연결 여부(= refresh token 보유). */
	isConnected(): boolean {
		return !!this.refreshToken;
	}

	/** 사용자를 보낼 동의 화면 URL. access_type=offline+prompt=consent로 refresh token을 보장한다. */
	buildAuthUrl(redirectUri: string, state: string): string {
		const p = new URLSearchParams({
			client_id: this.config.clientId,
			redirect_uri: redirectUri,
			response_type: "code",
			scope: SCOPE,
			access_type: "offline",
			prompt: "consent",
			state,
		});
		return `${AUTH_ENDPOINT}?${p.toString()}`;
	}

	/** 리다이렉트로 받은 code를 토큰으로 교환하고 refresh token을 영속화한다. */
	async exchangeCode(code: string, redirectUri: string): Promise<void> {
		const res = await this.tokenRequest({
			grant_type: "authorization_code",
			code,
			redirect_uri: redirectUri,
			client_id: this.config.clientId,
			client_secret: this.config.clientSecret,
		});
		this.applyToken(res);
		if (res.refresh_token) {
			this.refreshToken = res.refresh_token;
			await this.onRefreshTokenChanged(res.refresh_token);
		}
	}

	async getAccessToken(): Promise<string> {
		if (this.accessToken && this.now() < this.expiresAt - REFRESH_SKEW_MS) {
			return this.accessToken;
		}
		return this.refresh();
	}

	async forceRefresh(): Promise<string> {
		this.accessToken = null;
		return this.refresh();
	}

	/** 연결 해제: 메모리·영속 토큰을 모두 지운다. */
	async disconnect(): Promise<void> {
		this.accessToken = null;
		this.expiresAt = 0;
		this.refreshToken = null;
		await this.onRefreshTokenChanged(null);
	}

	private async refresh(): Promise<string> {
		if (!this.refreshToken) {
			throw new Error("Google 계정이 연결되지 않았습니다. 설정에서 다시 연결하세요.");
		}
		const res = await this.tokenRequest({
			grant_type: "refresh_token",
			refresh_token: this.refreshToken,
			client_id: this.config.clientId,
			client_secret: this.config.clientSecret,
		});
		this.applyToken(res);
		// refresh 응답에 새 refresh token이 오면(회전) 갱신 저장.
		if (res.refresh_token && res.refresh_token !== this.refreshToken) {
			this.refreshToken = res.refresh_token;
			await this.onRefreshTokenChanged(res.refresh_token);
		}
		return res.access_token;
	}

	private applyToken(res: TokenResponse): void {
		this.accessToken = res.access_token;
		this.expiresAt = this.now() + res.expires_in * 1000;
	}

	private async tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
		const res = await this.req({
			url: TOKEN_ENDPOINT,
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(params).toString(),
		});
		if (res.status >= 400) {
			// 토큰·시크릿이 새지 않도록 상태 코드만 노출한다.
			throw new Error(`Google 토큰 요청 실패: ${res.status}`);
		}
		return JSON.parse(res.text) as TokenResponse;
	}
}
