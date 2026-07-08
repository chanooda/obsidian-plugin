import { describe, it, expect } from "vitest";
import type { Vault } from "obsidian";
import { SyncEngine } from "./sync-engine";
import { snapshotOf } from "./reconcile";
import { EventStore } from "./event-store";
import type { CalEvent, CalendarRef, SyncRecord } from "../types";
import type {
	RemoteClient,
	RemoteFetchedEvent,
	RemoteRef,
} from "./remote-client";
import type { Provider } from "../types";

/** RemoteClient 페이크 — 호출을 기록한다. */
class FakeClient implements RemoteClient {
	fetchCalls: CalendarRef[] = [];
	deleted: { calendarId: string; ref: RemoteRef }[] = [];
	put: { event: CalEvent; ref?: RemoteRef }[] = [];

	fetchShouldThrow = false;

	constructor(
		public readonly provider: Provider,
		private events: RemoteFetchedEvent[] = [],
	) {}

	async fetchEvents(cal: CalendarRef): Promise<RemoteFetchedEvent[]> {
		this.fetchCalls.push(cal);
		if (this.fetchShouldThrow) throw new Error("조회 실패(테스트)");
		return this.events;
	}
	async putEvent(event: CalEvent, ref?: RemoteRef): Promise<RemoteRef> {
		this.put.push({ event, ref });
		return { id: "new-remote-id", etag: '"new"' };
	}
	async deleteEvent(calendarId: string, ref: RemoteRef): Promise<void> {
		this.deleted.push({ calendarId, ref });
	}
}

/** 최소 in-memory Vault. */
function fakeVault(): Vault {
	const files = new Map<string, { path: string; basename: string; stat: { mtime: number } }>();
	const contents = new Map<string, string>();
	const folders = new Set<string>();
	return {
		getMarkdownFiles: () => [...files.values()],
		getAbstractFileByPath: (p: string) =>
			files.get(p) ?? (folders.has(p) ? ({ path: p } as unknown) : null),
		cachedRead: async (f: { path: string }) => contents.get(f.path) ?? "",
		read: async (f: { path: string }) => contents.get(f.path) ?? "",
		modify: async (f: { path: string }, c: string) => contents.set(f.path, c),
		create: async (p: string, c: string) => {
			const f = { path: p, basename: p.replace(/.*\//, "").replace(/\.md$/, ""), stat: { mtime: 0 } };
			files.set(p, f);
			contents.set(p, c);
			return f;
		},
		createFolder: async (p: string) => folders.add(p),
	} as unknown as Vault;
}

const IC: CalendarRef = { id: "/ic/work/", name: "업무", provider: "caldav" };
const G: CalendarRef = { id: "g@group.calendar.google.com", name: "구글", provider: "google" };

const evOf = (uid: string, calendarId: string): CalEvent => ({
	uid,
	title: "T",
	description: "",
	start: new Date(2026, 6, 6, 9, 0, 0),
	end: null,
	allDay: false,
	calendarId,
	lastModified: new Date(2026, 6, 1),
});

const recOf = (ev: CalEvent, href: string, localId: string): SyncRecord => ({
	uid: ev.uid,
	localId,
	calendarId: ev.calendarId,
	etag: '"e"',
	href,
	notePath: "p.md",
	snapshot: snapshotOf(ev),
});

const config = {
	folder: "",
	calendars: [IC, G],
	defaultCalendarId: IC.id,
};

describe("SyncEngine provider 라우팅", () => {
	it("캘린더별 provider의 client로만 fetch한다", async () => {
		const ic = new FakeClient("caldav");
		const g = new FakeClient("google");
		const engine = new SyncEngine(fakeVault(), [ic, g], new EventStore(), config, async () => {});
		await engine.syncAll();
		expect(ic.fetchCalls).toEqual([IC]);
		expect(g.fetchCalls).toEqual([G]);
	});

	it("삭제는 각 이벤트의 provider client로만 라우팅된다(교차 삭제 없음)", async () => {
		// 두 local-origin 이벤트가 원격엔 살아있고 노트엔 없음 → 각자 delete-remote.
		const evIc = evOf("u-ic@daily-calendar", IC.id);
		const evG = evOf("u-g@daily-calendar", G.id);
		const ic = new FakeClient("caldav", [{ event: evIc, ref: { id: "ic-href", etag: '"1"' } }]);
		const g = new FakeClient("google", [{ event: evG, ref: { id: "g-eventid", etag: '"2"' } }]);
		const store = EventStore.fromJSON([
			recOf(evIc, "ic-href", "ic-1"),
			recOf(evG, "g-eventid", "ic-2"),
		]);
		const engine = new SyncEngine(fakeVault(), [ic, g], store, config, async () => {});

		await engine.syncAll();

		// iCloud 이벤트는 caldav client로만, Google 이벤트는 google client로만 삭제.
		// 삭제 시 If-Match는 저장된 레코드의 etag를 쓴다(원격에서 갓 읽은 값이 아니라).
		expect(ic.deleted).toEqual([{ calendarId: IC.id, ref: { id: "ic-href", etag: '"e"' } }]);
		expect(g.deleted).toEqual([{ calendarId: G.id, ref: { id: "g-eventid", etag: '"e"' } }]);
		// 둘 다 store에서 제거됨.
		expect(store.all()).toHaveLength(0);
	});

	it("한 캘린더 조회가 실패하면 그 캘린더 이벤트는 삭제하지 않는다(데이터 손실 방지)", async () => {
		// Google 조회는 실패, iCloud는 정상. 두 provider 모두 local-origin 레코드가 노트에 없음.
		const evIc = evOf("u-ic@daily-calendar", IC.id);
		const evG = evOf("u-g@daily-calendar", G.id);
		const ic = new FakeClient("caldav", [{ event: evIc, ref: { id: "ic-href", etag: '"1"' } }]);
		const g = new FakeClient("google", [{ event: evG, ref: { id: "g-eventid", etag: '"2"' } }]);
		g.fetchShouldThrow = true; // Google 조회 실패(예: 토큰 만료)
		const store = EventStore.fromJSON([
			recOf(evIc, "ic-href", "ic-1"),
			recOf(evG, "g-eventid", "ic-2"),
		]);
		const engine = new SyncEngine(fakeVault(), [ic, g], store, config, async () => {});

		await engine.syncAll();

		// iCloud는 정상 조회됐고 노트에 없으므로 삭제 전파.
		expect(ic.deleted).toHaveLength(1);
		// Google은 조회 실패 → 원격 상태 불명 → 삭제하지 않음. 레코드도 남는다.
		expect(g.deleted).toHaveLength(0);
		expect(store.byUid("u-g@daily-calendar")).toBeDefined();
	});

	it("설정에서 사라진(client 없는) provider의 이벤트는 건드리지 않는다", async () => {
		// Google 캘린더가 설정에 남아있지만 Google client는 주입되지 않음(연결 해제 상황 근사).
		// clientFor가 에러를 던져 조회 실패 → fetchedCalendars에 안 들어감 → 삭제 대상 제외.
		const evG = evOf("u-g@daily-calendar", G.id);
		const ic = new FakeClient("caldav");
		const store = EventStore.fromJSON([recOf(evG, "g-eventid", "ic-2")]);
		const engine = new SyncEngine(fakeVault(), [ic], store, config, async () => {});

		await engine.syncAll();

		// Google 레코드는 그대로 — 삭제되지 않는다.
		expect(store.byUid("u-g@daily-calendar")).toBeDefined();
	});

	it("createEvent는 대상 캘린더의 provider client로 push한다", async () => {
		const ic = new FakeClient("caldav");
		const g = new FakeClient("google");
		const store = new EventStore();
		const engine = new SyncEngine(fakeVault(), [ic, g], store, config, async () => {});

		await engine.createEvent({
			day: new Date(2026, 6, 6),
			title: "회의",
			description: "",
			startMinutes: 540,
			endMinutes: 600,
			allDay: false,
			calendarId: G.id,
		});

		expect(g.put).toHaveLength(1);
		expect(g.put[0].event.calendarId).toBe(G.id);
		expect(ic.put).toHaveLength(0);
		// 저장된 레코드는 google client가 반환한 원격 id를 href로 갖는다.
		expect(store.all()[0].href).toBe("new-remote-id");
	});
});
