import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type MyPlugin from "./main";
import type { CalendarRef, Provider, SyncRecord } from "./types";
import { BUILTIN_GOOGLE_CLIENT_ID, BUILTIN_GOOGLE_CLIENT_SECRET } from "./google/oauth-defaults";

export interface MyPluginSettings {
	calendarFolder: string;
	icloudUsername: string;
	icloudAppPassword: string;
	/** Google refresh token(연결 시 발급). null이면 미연결. */
	googleRefreshToken: string | null;
	/** 자동 동기화 간격(분). 0이면 자동 끔. */
	syncIntervalMinutes: number;
	/** 새 일정 push 기본 캘린더 id. */
	defaultCalendarId: string;
	/** 발견된 캘린더 캐시(provider 혼재). */
	calendars: CalendarRef[];
	/** 동기화 메타(event-store 직렬화). */
	syncRecords: SyncRecord[];
}

export const DEFAULT_SETTINGS: MyPluginSettings = {
	calendarFolder: "Calendar",
	icloudUsername: "",
	icloudAppPassword: "",
	googleRefreshToken: null,
	syncIntervalMinutes: 15,
	defaultCalendarId: "",
	calendars: [],
	syncRecords: [],
};

export class CalendarSettingTab extends PluginSettingTab {
	plugin: MyPlugin;
	/** 현재 보고 있는 제공자 탭(UI 상태, 저장하지 않음). display() 재렌더 간 유지된다. */
	private activeProvider: Provider = "caldav";

	constructor(app: App, plugin: MyPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// 공통 설정(제공자 무관).
		new Setting(containerEl)
			.setName("Calendar folder")
			.setDesc("데일리 노트가 저장되는 폴더. 비우면 /Calendar")
			.addText((text) =>
				text
					.setPlaceholder("e.g. Daily Notes")
					.setValue(this.plugin.settings.calendarFolder)
					.onChange(async (value) => {
						this.plugin.settings.calendarFolder = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("자동 동기화 간격(분)")
			.setDesc("0이면 자동 동기화를 끕니다. iCloud·Google을 함께 동기화합니다.")
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.syncIntervalMinutes))
					.onChange(async (value) => {
						const n = Number(value);
						this.plugin.settings.syncIntervalMinutes = Number.isFinite(n) ? n : 0;
						await this.plugin.saveSettings();
						this.plugin.restartSyncTimer();
					}),
			);

		// 제공자 탭(iCloud | Google) — 자격증명·캘린더 불러오기는 제공자별로 나눈다.
		containerEl.createEl("h3", { text: "동기화 제공자" });
		this.renderProviderTabs(containerEl);
		if (this.activeProvider === "caldav") this.renderICloudSection(containerEl);
		else this.renderGoogleSection(containerEl);



		containerEl.createEl("h3", { text: "동기화" });

		// 공통: 기본 캘린더(양 제공자 혼재) + 지금 동기화.
		if (this.plugin.settings.calendars.length) {
			new Setting(containerEl)
				.setName("새 일정 기본 캘린더")
				.addDropdown((dd) => {
					for (const c of this.plugin.settings.calendars) {
						dd.addOption(c.id, c.name);
					}
					dd.setValue(this.plugin.settings.defaultCalendarId || this.plugin.settings.calendars[0].id);
					dd.onChange(async (value) => {
						this.plugin.settings.defaultCalendarId = value;
						await this.plugin.saveSettings();
					});
				});
		}

		new Setting(containerEl)
			.setName("지금 동기화")
			.addButton((btn) =>
				btn.setButtonText("동기화 실행").setCta().onClick(() => this.plugin.runSync()),
			);
	}

	/** iCloud | Google 탭 버튼. 연결된 제공자는 ✓로 표시해 전환 없이 상태를 알 수 있게 한다. */
	private renderProviderTabs(containerEl: HTMLElement): void {
		const s = this.plugin.settings;
		const bar = containerEl.createDiv();
		bar.style.display = "flex";
		bar.style.gap = "0.5rem";
		bar.style.marginBottom = "1rem";

		const tab = (label: string, provider: Provider, connected: boolean) => {
			const btn = bar.createEl("button", {
				text: connected ? `${label} ✓` : label,
			});
			if (this.activeProvider === provider) btn.addClass("mod-cta");
			btn.onclick = () => {
				this.activeProvider = provider;
				this.display();
			};
		};

		tab("iCloud", "caldav", !!(s.icloudUsername && s.icloudAppPassword));
		tab("Google", "google", !!s.googleRefreshToken);
	}

	private renderICloudSection(containerEl: HTMLElement): void {
		const warn = containerEl.createEl("p", {
			text: "⚠️ Apple ID와 앱 전용 비밀번호는 data.json에 평문 저장됩니다. vault를 외부에 공유한다면 주의하세요. 앱 전용 비밀번호는 appleid.apple.com에서 발급하세요.",
		});
		warn.style.color = "var(--text-warning)";

		new Setting(containerEl)
			.setName("Apple ID")
			.addText((text) =>
				text
					.setPlaceholder("you@icloud.com")
					.setValue(this.plugin.settings.icloudUsername)
					.onChange(async (value) => {
						this.plugin.settings.icloudUsername = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("앱 전용 비밀번호")
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("xxxx-xxxx-xxxx-xxxx")
					.setValue(this.plugin.settings.icloudAppPassword)
					.onChange(async (value) => {
						this.plugin.settings.icloudAppPassword = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("캘린더 연결")
			.setDesc("iCloud에서 캘린더 목록을 가져옵니다.")
			.addButton((btn) =>
				btn.setButtonText("캘린더 불러오기").onClick(async () => {
					try {
						const cals = await this.plugin.discoverCalendars();
						new Notice(`${cals.length}개 캘린더를 찾았습니다.`);
						this.display();
					} catch (e) {
						new Notice(`실패: ${(e as Error).message}`);
					}
				}),
			);
	}

	private renderGoogleSection(containerEl: HTMLElement): void {
		if (!Platform.isDesktopApp) {
			const note = containerEl.createEl("p", {
				text: "ℹ️ Google 계정 연결(OAuth)은 데스크톱에서만 설정할 수 있습니다. 데스크톱에서 연결하면 동기화된 vault의 모바일에서도 동작합니다.",
			});
			note.style.color = "var(--text-muted)";
		}

		if (!BUILTIN_GOOGLE_CLIENT_ID || !BUILTIN_GOOGLE_CLIENT_SECRET) {
			const err = containerEl.createEl("p", {
				text: "⚠️ Google 자격증명이 이 빌드에 포함되지 않았습니다. 빌드 시 GOOGLE_CLIENT_ID·GOOGLE_CLIENT_SECRET 환경변수를 주입해야 연결할 수 있습니다.",
			});
			err.style.color = "var(--text-error)";
		}

		const warn = containerEl.createEl("p", {
			text: "⚠️ 연결 시 발급되는 토큰(refresh token)은 data.json에 평문 저장되며 캘린더 접근 권한을 가지므로 vault를 외부에 공유하지 마세요.",
		});
		warn.style.color = "var(--text-warning)";

		const connected = !!this.plugin.settings.googleRefreshToken;
		const setting = new Setting(containerEl)
			.setName("Google 계정 연결")
			.setDesc(connected ? "연결됨" : "연결 안 됨");

		if (connected) {
			setting.addButton((btn) =>
				btn.setButtonText("연결 해제").onClick(async () => {
					await this.plugin.disconnectGoogle();
					this.display();
				}),
			);
		} else {
			setting.addButton((btn) =>
				btn
					.setButtonText("Google 계정 연결")
					.setCta()
					.setDisabled(!Platform.isDesktopApp)
					.onClick(async () => {
						try {
							await this.plugin.connectGoogle();
							new Notice("Google 계정이 연결되었습니다.");
							this.display();
						} catch (e) {
							new Notice(`연결 실패: ${(e as Error).message}`);
						}
					}),
			);
		}

		if (connected) {
			new Setting(containerEl)
				.setName("Google 캘린더 연결")
				.setDesc("Google에서 캘린더 목록을 가져옵니다.")
				.addButton((btn) =>
					btn.setButtonText("Google 캘린더 불러오기").onClick(async () => {
						try {
							const cals = await this.plugin.discoverGoogleCalendars();
							new Notice(`${cals.length}개 캘린더를 찾았습니다.`);
							this.display();
						} catch (e) {
							new Notice(`실패: ${(e as Error).message}`);
						}
					}),
				);
		}
	}
}
