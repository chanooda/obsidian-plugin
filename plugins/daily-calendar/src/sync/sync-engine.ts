import { Notice, TFile, type Vault } from "obsidian";
import type { CalEvent, CalendarRef, NoteEvent, Provider } from "../types";
import type { RemoteClient, RemoteRef } from "./remote-client";
import { dailyNotePath } from "../daily-note-path";
import { ensureParentFolders } from "../vault-utils";
import { LOCAL_UID_SUFFIX } from "../uid";
import { EventStore } from "./event-store";
import { reconcile, snapshotOf } from "./reconcile";
import {
	parseNoteEvents,
	upsertEvent,
	removeEvent,
} from "./note-repository";

/** NoteEvent를 특정 날짜 기준 CalEvent로 변환. */
export function noteEventToCalEvent(
	ne: NoteEvent,
	day: Date,
	uid: string,
	calendarId: string,
): CalEvent {
	const base = new Date(day.getFullYear(), day.getMonth(), day.getDate());
	const start = new Date(base);
	if (!ne.allDay && ne.startMinutes !== null) {
		start.setMinutes(ne.startMinutes);
	}
	let end: Date | null = null;
	if (!ne.allDay && ne.endMinutes !== null) {
		end = new Date(base);
		end.setMinutes(ne.endMinutes);
	}
	return {
		uid,
		title: ne.title,
		description: ne.description,
		start,
		end,
		allDay: ne.allDay,
		calendarId,
		lastModified: null,
	};
}

/** CalEvent를 NoteEvent로 변환(마크다운 기록용). */
export function calEventToNoteEvent(
	ce: CalEvent,
	localId: string,
	calendarName: string,
): NoteEvent {
	const startMinutes = ce.allDay
		? null
		: ce.start.getHours() * 60 + ce.start.getMinutes();
	const endMinutes =
		ce.allDay || !ce.end ? null : ce.end.getHours() * 60 + ce.end.getMinutes();
	return {
		localId,
		title: ce.title,
		description: ce.description,
		startMinutes,
		endMinutes,
		allDay: ce.allDay,
		calendarName,
		startLine: 0,
		endLine: 0,
	};
}

/** 내용 기반 매칭 키(store 분실 시 재채택용). */
function contentKey(calendarId: string, allDay: boolean, startISO: string, title: string): string {
	return `${calendarId}|${allDay}|${startISO}|${title}`;
}

/** ISO yyyy-mm-dd 로컬 날짜 문자열. */
function dayKey(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/**
 * 동기화 시간 창을 계산한다. 너무 넓으면 과거 일정까지 노트로 쏟아지므로
 * 과거 3개월 ~ 미래 12개월로 제한한다. 로컬·원격 모두 이 창으로 필터해야
 * 창 밖 일정이 "삭제됨"으로 오인되지 않는다(데이터 손실 방지).
 */
function syncWindow(now: Date): { startDay: Date; endDay: Date } {
	const startDay = new Date(now.getFullYear(), now.getMonth() - 3, 1);
	const endDay = new Date(now.getFullYear(), now.getMonth() + 13, 0);
	return { startDay, endDay };
}

let idCounter = 0;
function randomToken(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	idCounter += 1;
	return `${Date.now().toString(36)}${idCounter.toString(36)}`;
}
function genLocalId(): string {
	return `ic-${randomToken().replace(/-/g, "").slice(0, 12)}`;
}
function genUid(): string {
	return `${randomToken()}${LOCAL_UID_SUFFIX}`;
}

export interface SyncEngineConfig {
	folder: string;
	calendars: CalendarRef[];
	/** 새 일정 push 대상 캘린더 id(모달 미지정 시 기본). */
	defaultCalendarId: string;
}

export class SyncEngine {
	private clientsByProvider = new Map<Provider, RemoteClient>();

	constructor(
		private vault: Vault,
		clients: RemoteClient[],
		private store: EventStore,
		private config: SyncEngineConfig,
		private persist: () => Promise<void>,
	) {
		for (const c of clients) this.clientsByProvider.set(c.provider, c);
	}

	/** calendarId → provider → 담당 client. 미설정 provider면 에러. */
	private clientFor(calendarId: string): RemoteClient {
		const provider =
			this.config.calendars.find((c) => c.id === calendarId)?.provider ?? "caldav";
		const client = this.clientsByProvider.get(provider);
		if (!client) throw new Error(`"${provider}" 연동이 설정되지 않았습니다.`);
		return client;
	}

	private calName(id: string): string {
		return this.config.calendars.find((c) => c.id === id)?.name ?? "";
	}
	private calIdByName(name: string): string {
		return (
			this.config.calendars.find((c) => c.name === name)?.id ??
			this.config.defaultCalendarId
		);
	}
	private notePath(day: string): string {
		return dailyNotePath(this.config.folder, day);
	}

	/** 전체 양방향 동기화 1회 실행. */
	async syncAll(): Promise<void> {
		try {
			const { startDay, endDay } = syncWindow(new Date());
			// 종료일 당일 이벤트까지 포함하도록 창 끝을 하루 더한다(범위 끝은 배타적).
			const range = {
				start: startDay,
				end: new Date(endDay.getTime() + 24 * 60 * 60 * 1000),
			};

			// 1) 원격 수집(시간 창 내). 한 캘린더 실패가 전체를 막지 않게 격리.
			//    캘린더별 provider로 담당 client를 골라 조회한다(iCloud·Google 혼재 가능).
			//    성공적으로 조회한 캘린더만 기록한다 — 조회 실패/설정에서 사라진 캘린더는
			//    원격 상태를 알 수 없으므로 reconcile 대상에서 제외한다(데이터 손실 방지).
			const remote: CalEvent[] = [];
			const remoteMeta = new Map<string, RemoteRef>();
			const fetchedCalendars = new Set<string>();
			for (const cal of this.config.calendars) {
				try {
					const fetched = await this.clientFor(cal.id).fetchEvents(cal, range);
					for (const { event, ref } of fetched) {
						remote.push(event);
						remoteMeta.set(event.uid, ref);
					}
					fetchedCalendars.add(cal.id);
				} catch (e) {
					console.error(`캘린더 "${cal.name}" 조회 실패`, e);
				}
			}

			// 2) 로컬 수집(시간 창 내 데일리 노트).
			const { local, hints, mtime } = await this.collectLocal(
				remote,
				remoteMeta,
				startDay,
				endDay,
			);

			// 3) reconcile. 성공적으로 조회한 캘린더의 이벤트만 대상으로 한다.
			//    조회에 실패했거나(일시적 인증·네트워크 오류) 설정에서 제거된 캘린더는
			//    "원격에 없음 → 삭제"로 오인되면 안 되므로 local·records에서도 제외한다.
			const authoritative = (calendarId: string) => fetchedCalendars.has(calendarId);
			const actions = reconcile({
				local: local.filter((e) => authoritative(e.calendarId)),
				remote,
				records: this.store.all().filter((r) => authoritative(r.calendarId)),
				localMtime: mtime,
			});

			// 4) 액션 실행. 한 건(한 provider) 실패가 나머지를 막지 않도록 격리한다.
			let failed = 0;
			for (const action of actions) {
				try {
					if (action.type === "push") await this.doPush(action.event, hints.get(action.event.uid));
					else if (action.type === "pull") await this.doPull(action.event, remoteMeta.get(action.event.uid));
					else if (action.type === "delete-remote") await this.doDeleteRemote(action.uid);
					else if (action.type === "delete-local") await this.doDeleteLocal(action.uid);
				} catch (e) {
					failed += 1;
					console.error(`동기화 액션 실패 (${action.type})`, e);
				}
			}

			await this.persist();
			const ok = actions.length - failed;
			new Notice(
				failed ? `동기화 완료 (${ok}건, 실패 ${failed}건)` : `동기화 완료 (${ok}건)`,
			);
		} catch (e) {
			console.error(e);
			new Notice(`동기화 실패: ${(e as Error).message}`);
		}
	}

	private async collectLocal(
		remote: CalEvent[],
		remoteMeta: Map<string, RemoteRef>,
		startDay: Date,
		endDay: Date,
	): Promise<{
		local: CalEvent[];
		hints: Map<string, { newLocalId: string; notePath: string }>;
		mtime: Date;
	}> {
		const local: CalEvent[] = [];
		const hints = new Map<string, { newLocalId: string; notePath: string }>();
		let mtime = new Date(0);

		// 내용 키 → 원격 이벤트(재채택 매칭용).
		const remoteByKey = new Map<string, CalEvent>();
		for (const ev of remote) {
			remoteByKey.set(
				contentKey(ev.calendarId, ev.allDay, ev.start.toISOString(), ev.title),
				ev,
			);
		}

		const folder = this.config.folder.trim();
		const files = this.vault.getMarkdownFiles().filter((f) =>
			folder ? f.path.startsWith(`${folder}/`) : true,
		);
		for (const file of files) {
			const day = file.basename; // YYYY-MM-DD
			if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
			const dayDate = new Date(`${day}T00:00:00`);
			// 시간 창 밖의 노트는 원격 조회 범위 밖이므로 reconcile에서 제외한다
			// (창 밖 일정이 "원격에 없음 → 삭제"로 오인되는 것을 막는다).
			if (dayDate < startDay || dayDate > endDay) continue;
			if (file.stat.mtime > mtime.getTime()) mtime = new Date(file.stat.mtime);
			const content = await this.vault.cachedRead(file);
			for (const ne of parseNoteEvents(content)) {
				const rec = ne.localId ? this.store.byLocalId(ne.localId) : undefined;

				if (rec) {
					// 정상: 기존 매핑 사용. calendarId는 기록된 값을 신뢰한다
					// (이름으로 재계산하면 provider 간 동일 이름 충돌 시 소속이 흔들린다).
					local.push(noteEventToCalEvent(ne, dayDate, rec.uid, rec.calendarId));
					continue;
				}

				// 신규 후보 이벤트(아직 uid 미정). 소속은 이름으로 결정.
				const calId = this.calIdByName(ne.calendarName);
				const candidate = noteEventToCalEvent(ne, dayDate, "", calId);

				if (ne.localId) {
					// 블록ID는 있는데 store 기록 없음(분실/새 기기).
					// 내용으로 원격과 매칭되면 그 매핑을 재채택(중복 방지).
					const key = contentKey(calId, candidate.allDay, candidate.start.toISOString(), candidate.title);
					const matched = remoteByKey.get(key);
					if (matched) {
						const meta = remoteMeta.get(matched.uid);
						this.store.put({
							uid: matched.uid,
							localId: ne.localId,
							calendarId: matched.calendarId,
							etag: meta?.etag ?? "",
							href: meta?.id ?? "",
							notePath: file.path,
							snapshot: snapshotOf(matched),
						});
						local.push({ ...candidate, uid: matched.uid });
						continue;
					}
					// 원격에 없으면 신규로 push하되, 기존 블록ID를 그대로 재사용(마크다운 중복 방지).
					const uid = genUid();
					hints.set(uid, { newLocalId: ne.localId, notePath: file.path });
					local.push({ ...candidate, uid });
					continue;
				}

				// 블록ID 자체가 없는 완전 신규 줄.
				const uid = genUid();
				hints.set(uid, { newLocalId: genLocalId(), notePath: file.path });
				local.push({ ...candidate, uid });
			}
		}
		return { local, hints, mtime };
	}

	private async doPush(
		event: CalEvent,
		hint?: { newLocalId: string; notePath: string },
	): Promise<void> {
		const existing = this.store.byUid(event.uid);
		const localId = existing?.localId ?? hint?.newLocalId ?? genLocalId();
		const prevRef: RemoteRef | undefined = existing
			? { id: existing.href, etag: existing.etag }
			: undefined;
		const ref = await this.clientFor(event.calendarId).putEvent(event, prevRef);

		const notePath =
			existing?.notePath ?? hint?.notePath ?? this.notePath(dayKey(event.start));
		await this.writeNote(notePath, (content) =>
			upsertEvent(content, calEventToNoteEvent(event, localId, this.calName(event.calendarId))),
		);
		this.store.put({
			uid: event.uid,
			localId,
			calendarId: event.calendarId,
			etag: ref.etag ?? "",
			href: ref.id,
			notePath,
			snapshot: snapshotOf(event),
		});
	}

	private async doPull(event: CalEvent, meta?: RemoteRef): Promise<void> {
		const existing = this.store.byUid(event.uid);
		const localId = existing?.localId ?? genLocalId();
		const notePath = this.notePath(dayKey(event.start));
		await this.writeNote(notePath, (content) =>
			upsertEvent(content, calEventToNoteEvent(event, localId, this.calName(event.calendarId))),
		);
		this.store.put({
			uid: event.uid,
			localId,
			calendarId: event.calendarId,
			etag: meta?.etag ?? existing?.etag ?? "",
			href: meta?.id ?? existing?.href ?? "",
			notePath,
			snapshot: snapshotOf(event),
		});
	}

	private async doDeleteRemote(uid: string): Promise<void> {
		const rec = this.store.byUid(uid);
		if (!rec) return;
		await this.clientFor(rec.calendarId).deleteEvent(rec.calendarId, {
			id: rec.href,
			etag: rec.etag || undefined,
		});
		this.store.remove(uid);
	}

	private async doDeleteLocal(uid: string): Promise<void> {
		const rec = this.store.byUid(uid);
		if (!rec) return;
		await this.writeNote(rec.notePath, (content) => removeEvent(content, rec.localId));
		this.store.remove(uid);
	}

	/** 파일을 읽어 transform 적용 후 저장(없으면 상위 폴더까지 만들고 생성). */
	private async writeNote(path: string, transform: (c: string) => string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			const content = await this.vault.read(file);
			await this.vault.modify(file, transform(content));
		} else {
			await ensureParentFolders(this.vault, path);
			await this.vault.create(path, transform(`# ${path.replace(/.*\//, "").replace(/\.md$/, "")}\n`));
		}
	}

	/** 모달에서 새 일정 생성 → 즉시 push. */
	async createEvent(input: {
		day: Date;
		title: string;
		description: string;
		startMinutes: number | null;
		endMinutes: number | null;
		allDay: boolean;
		calendarId: string;
	}): Promise<void> {
		const uid = genUid();
		const ne: NoteEvent = {
			localId: null,
			title: input.title,
			description: input.description,
			startMinutes: input.startMinutes,
			endMinutes: input.endMinutes,
			allDay: input.allDay,
			calendarName: this.calName(input.calendarId),
			startLine: 0,
			endLine: 0,
		};
		const ce = noteEventToCalEvent(ne, input.day, uid, input.calendarId);
		await this.doPush(ce);
		await this.persist();
	}
}
