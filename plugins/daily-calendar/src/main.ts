import { Notice, Platform, Plugin, TFile } from "obsidian";
import { CalendarView, VIEW_TYPE_CALENDAR } from "./calendar-view";
import {
	CalendarSettingTab,
	DEFAULT_SETTINGS,
	MyPluginSettings,
} from "./settings";
import type { CalendarRef } from "./types";
import { CalDavClient } from "./ical/caldav-client";
import { CalDavAdapter } from "./ical/caldav-adapter";
import { GoogleCalendarClient } from "./google/google-calendar-client";
import { GoogleCalendarAdapter } from "./google/google-calendar-adapter";
import { GoogleTokenManager } from "./google/google-auth";
import { BUILTIN_GOOGLE_CLIENT_ID, BUILTIN_GOOGLE_CLIENT_SECRET } from "./google/oauth-defaults";
import type { RemoteClient } from "./sync/remote-client";
import { mergeDiscoveredCalendars } from "./sync/calendar-registry";
import { obsidianRequest } from "./http-deps";
import { dailyNotePath, flatDailyNoteKey } from "./daily-note-path";
import { ensureParentFolders } from "./vault-utils";
import { EventStore } from "./sync/event-store";
import { SyncEngine } from "./sync/sync-engine";

export default class MyPlugin extends Plugin {
	settings!: MyPluginSettings;
	private store!: EventStore;
	private syncTimer: number | null = null;
	/** Google 토큰 매니저(access token 메모리 캐시 유지). 자격증명 변경 시 rebuild. */
	private googleAuth: GoogleTokenManager | null = null;

	async onload() {
		await this.loadSettings();
		this.store = EventStore.fromJSON(this.settings.syncRecords);

		this.registerView(
			VIEW_TYPE_CALENDAR,
			(leaf) => new CalendarView(leaf, this),
		);

		const ribbonIconEl = this.addRibbonIcon("calendar-days", "Calendar Reborn", () => {
			this.activateView();
		});
		ribbonIconEl.addClass("my-plugin-ribbon-class");

		this.addCommand({
			id: "icloud-sync-now",
			name: "캘린더 동기화 실행",
			callback: () => this.runSync(),
		});

		this.addSettingTab(new CalendarSettingTab(this.app, this));
		this.restartSyncTimer();

		// 레이아웃이 준비되면 평평한 데일리 노트를 연/월 폴더 구조로 이동.
		this.app.workspace.onLayoutReady(() => {
			void this.migrateFolderStructure();
		});
	}

	/**
	 * 설정 폴더 바로 아래 평평하게 놓인 데일리 노트(YYYY-MM-DD.md)를
	 * 연/월 폴더(`YYYY/YYYY-MM/`)로 이동한다. 멱등적이라 매번 안전하게 호출 가능.
	 */
	async migrateFolderStructure(): Promise<void> {
		const folder = this.settings.calendarFolder;
		const moves: { file: TFile; from: string; to: string }[] = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			const dayKey = flatDailyNoteKey(folder, file.path);
			if (!dayKey) continue;
			const to = dailyNotePath(folder, dayKey);
			if (to !== file.path) moves.push({ file, from: file.path, to });
		}
		if (!moves.length) return;

		for (const mv of moves) {
			try {
				await ensureParentFolders(this.app.vault, mv.to);
				await this.app.fileManager.renameFile(mv.file, mv.to);
			} catch (e) {
				console.error(`노트 이동 실패: ${mv.from} → ${mv.to}`, e);
			}
		}

		// 이동된 경로를 동기화 레코드에 반영.
		const fromTo = new Map(moves.map((m) => [m.from, m.to]));
		for (const rec of this.store.all()) {
			const to = fromTo.get(rec.notePath);
			if (to) this.store.put({ ...rec, notePath: to });
		}
		await this.persistSyncState();
		this.refreshCalendarViews();
		new Notice(`데일리 노트 ${moves.length}개를 연/월 폴더로 정리했습니다.`);
	}

	onunload() {
		if (this.syncTimer !== null) window.clearInterval(this.syncTimer);
	}

	async activateView() {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_CALENDAR);
		if (existing.length > 0) {
			existing.slice(1).forEach((leaf) => leaf.detach());
			workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = workspace.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_CALENDAR, active: true });
		workspace.revealLeaf(leaf);
	}

	private caldavDeps() {
		return {
			requestUrl: obsidianRequest,
			parseXml: (xml: string) =>
				new DOMParser().parseFromString(xml, "text/xml") as unknown as XMLDocument,
		};
	}

	private client(): CalDavClient {
		return new CalDavClient(
			{
				username: this.settings.icloudUsername,
				appPassword: this.settings.icloudAppPassword,
			},
			this.caldavDeps(),
		);
	}

	/** 현재 설정 기준 GoogleTokenManager. 자격증명(client id/secret) 없으면 null. */
	googleAuthManager(): GoogleTokenManager | null {
		if (!this.googleAuth) this.googleAuth = this.buildGoogleAuth();
		return this.googleAuth;
	}

	/** client id/secret 변경 시 토큰 매니저를 새로 만든다(설정 onChange에서 호출). */
	rebuildGoogleAuth(): void {
		this.googleAuth = this.buildGoogleAuth();
	}

	private buildGoogleAuth(): GoogleTokenManager | null {
		// 자격증명은 빌드 시 주입된 내장값 하나뿐(env→esbuild define). 미주입이면 null.
		if (!BUILTIN_GOOGLE_CLIENT_ID || !BUILTIN_GOOGLE_CLIENT_SECRET) return null;
		return new GoogleTokenManager(
			{ clientId: BUILTIN_GOOGLE_CLIENT_ID, clientSecret: BUILTIN_GOOGLE_CLIENT_SECRET },
			obsidianRequest,
			this.settings.googleRefreshToken,
			async (token) => {
				this.settings.googleRefreshToken = token;
				await this.saveSettings();
			},
		);
	}

	/** 연결된 Google 클라이언트. 자격증명 없거나 미연결이면 null. */
	private googleClient(): GoogleCalendarClient | null {
		const auth = this.googleAuthManager();
		if (!auth || !auth.isConnected()) return null;
		return new GoogleCalendarClient(auth, obsidianRequest);
	}

	syncEngine(): SyncEngine {
		const clients: RemoteClient[] = [new CalDavAdapter(this.client())];
		const google = this.googleClient();
		if (google) clients.push(new GoogleCalendarAdapter(google));
		return new SyncEngine(
			this.app.vault,
			clients,
			this.store,
			{
				folder: this.settings.calendarFolder,
				calendars: this.settings.calendars,
				defaultCalendarId:
					this.settings.defaultCalendarId || this.settings.calendars[0]?.id || "",
			},
			() => this.persistSyncState(),
		);
	}

	async discoverCalendars(): Promise<CalendarRef[]> {
		const cals = await this.client().discoverCalendars();
		this.settings.calendars = mergeDiscoveredCalendars(
			this.settings.calendars,
			cals,
			"caldav",
		);
		this.ensureDefaultCalendar();
		await this.saveSettings();
		return this.settings.calendars;
	}

	async discoverGoogleCalendars(): Promise<CalendarRef[]> {
		const google = this.googleClient();
		if (!google) throw new Error("먼저 Google 계정을 연결하세요.");
		const cals = await google.listCalendars();
		this.settings.calendars = mergeDiscoveredCalendars(
			this.settings.calendars,
			cals,
			"google",
		);
		this.ensureDefaultCalendar();
		await this.saveSettings();
		return this.settings.calendars;
	}

	private ensureDefaultCalendar(): void {
		const exists = this.settings.calendars.some(
			(c) => c.id === this.settings.defaultCalendarId,
		);
		if (!exists) this.settings.defaultCalendarId = this.settings.calendars[0]?.id ?? "";
	}

	/** 데스크톱 loopback 흐름으로 Google 계정을 연결한다. */
	async connectGoogle(): Promise<void> {
		if (!Platform.isDesktopApp) {
			throw new Error("Google 연결은 데스크톱에서만 가능합니다.");
		}
		this.rebuildGoogleAuth();
		const auth = this.googleAuthManager();
		if (!auth) throw new Error("Google 자격증명이 빌드에 포함되지 않았습니다.");
		// node:http 로컬 서버는 데스크톱 전용이므로 동적 import로 모바일 로드를 피한다.
		const { runLoopbackAuth } = await import("./google/google-oauth-flow");
		await runLoopbackAuth(auth, (url) => this.openExternal(url));
	}

	async disconnectGoogle(): Promise<void> {
		const auth = this.googleAuthManager();
		if (auth) await auth.disconnect();
		// 연결 해제 시 Google 캘린더 목록도 정리.
		this.settings.calendars = this.settings.calendars.filter(
			(c) => c.provider !== "google",
		);
		this.ensureDefaultCalendar();
		await this.saveSettings();
	}

	/** 외부 브라우저로 URL 열기(Electron shell 우선, 실패 시 window.open). */
	private openExternal(url: string): void {
		try {
			const electron = (window as unknown as { require?: (m: string) => any }).require?.(
				"electron",
			);
			if (electron?.shell?.openExternal) {
				electron.shell.openExternal(url);
				return;
			}
		} catch {
			/* 무시하고 폴백 */
		}
		window.open(url, "_blank");
	}

	async runSync(): Promise<void> {
		const hasICloud = !!(this.settings.icloudUsername && this.settings.icloudAppPassword);
		const hasGoogle = !!this.googleClient();
		if (!hasICloud && !hasGoogle) {
			new Notice("먼저 설정에서 iCloud 또는 Google 동기화를 설정하세요.");
			return;
		}
		if (!this.settings.calendars.length) {
			new Notice("먼저 설정에서 캘린더를 불러오세요.");
			return;
		}
		await this.syncEngine().syncAll();
		await this.persistSyncState();
		this.refreshCalendarViews();
	}

	restartSyncTimer() {
		if (this.syncTimer !== null) {
			window.clearInterval(this.syncTimer);
			this.syncTimer = null;
		}
		const minutes = this.settings.syncIntervalMinutes;
		if (minutes > 0) {
			this.syncTimer = window.setInterval(
				() => void this.runSync(),
				minutes * 60 * 1000,
			);
			this.registerInterval(this.syncTimer);
		}
	}

	private refreshCalendarViews() {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CALENDAR)) {
			const view = leaf.view;
			if (view instanceof CalendarView) view.forceRender();
		}
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		// 레거시 data.json에는 provider 필드가 없다 → caldav로 정규화.
		this.settings.calendars = this.settings.calendars.map((c) => ({
			...c,
			provider: c.provider ?? "caldav",
		}));
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	/** event-store 상태를 settings에 반영 후 저장. */
	async persistSyncState() {
		this.settings.syncRecords = this.store.toJSON();
		await this.saveData(this.settings);
	}
}
