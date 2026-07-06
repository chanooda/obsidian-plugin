# daily-calendar 코드 아키텍처 (개발자 온보딩)

이 문서는 **처음 이 코드를 이어받는 개발자**를 위한 코드 수준 설명서다.
"무엇을 만드는가"는 [`README.md`](./README.md)(제품 명세), "작업할 때의 규칙"은
[`CLAUDE.md`](./CLAUDE.md)를 본다. 이 문서는 **코드가 실제로 어떻게 짜여 있고 왜 그런가**를
모듈·데이터 흐름·불변식 단위로 설명한다.

---

## 1. 한눈에 보는 구조

이 플러그인은 **같은 일정 데이터의 세 가지 표현**을 다룬다.

```
   ┌─────────────────┐   parse/render   ┌──────────────────┐
   │  데일리 노트     │ ◀──────────────▶ │  동기화 엔진     │
   │  (마크다운)      │                  │  (SyncEngine)    │
   │  "## 일정" 섹션  │                  │                  │
   └────────┬─────────┘                  └────────┬─────────┘
            │ 표시용 파싱                          │ CalDAV HTTP
            ▼                                      ▼
   ┌─────────────────┐                  ┌──────────────────┐
   │  캘린더 뷰       │                  │  iCloud (CalDAV) │
   │  (월간 그리드)   │                  │  Apple Calendar  │
   └─────────────────┘                  └──────────────────┘
```

- **데일리 노트 마크다운이 로컬 데이터 원본**이다. `{folder}/YYYY/YYYY-MM/YYYY-MM-DD.md`의
  `## 일정` 섹션에 일정이 한 줄씩 들어간다.
- **캘린더 뷰**는 노트를 *표시용으로* 읽어 월간 그리드로 보여준다(읽기 전용 표현).
- **동기화 엔진**은 노트 ↔ iCloud를 3-way reconcile(LWW)로 맞춘다.
- 단, **외부(iCloud 등)에서 만든 일정은 노트에서 삭제할 수 없다** — 노트 줄을 지워도
  다음 동기화에 복원된다. 수정·추가와 로컬 생성 일정은 여전히 양방향이다.
  (origin은 uid 접미사로 판정 → [§6](#6-동기화-reconcile), [`src/uid.ts`](./src/uid.ts))

### 왜 두 개의 파서인가 (가장 중요한 함정)

일정 줄 하나를 **두 곳에서 서로 다른 목적으로 파싱**한다. 문법을 바꾸면 둘 다 고쳐야 한다.

| 파서 | 위치 | 목적 | 범위 |
| --- | --- | --- | --- |
| `parseNoteEvents` | `sync/note-repository.ts` | **동기화용**. 메타데이터(localId/캘린더/종일) 완전 파싱 | `## 일정` 섹션만 |
| `parseEvents` | `calendar-view.ts` | **표시용**. 메타 떼고 제목만, 할 일 인식 | 노트 전체 리스트 항목 |

쓰기는 `renderEventLines`(note-repository) 한 곳. **쓰기 1 + 읽기 2의 round-trip이 깨지면
동기화가 일정을 중복 생성하거나 유실**한다.

---

## 2. 디렉터리 / 모듈 지도

```
src/
├── main.ts              Plugin 진입점 — 뷰/명령/설정 등록, 동기화 타이머, 폴더 마이그레이션, 의존성 조립
├── calendar-view.ts     월간 그리드 뷰 + 표시 전용 파서 parseEvents + 할 일 토글
├── settings.ts          설정 탭 + MyPluginSettings / DEFAULT_SETTINGS
├── daily-note-path.ts   경로 계산(YYYY/YYYY-MM/) + 평평한 노트 탐지(마이그레이션용)
├── vault-utils.ts       ensureParentFolders (vault.create 전 상위 폴더 생성)
├── uid.ts               LOCAL_UID_SUFFIX + isLocalOrigin (origin 판정)
├── types.ts             CalEvent / NoteEvent / CalendarRef / SyncRecord / CalEventSnapshot
├── ui/event-modal.ts    "새 일정" 입력 모달
├── ical/
│   ├── caldav-client.ts CalDAV HTTP (discover/fetch/put/delete). 의존성 주입(requestUrl, parseXml)
│   ├── caldav-xml.ts    PROPFIND/REPORT XML 생성 + multistatus 파싱
│   └── ics.ts           VEVENT ↔ CalEvent 변환 (ical.js)
└── sync/
    ├── sync-engine.ts   동기화 오케스트레이션 + CalEvent↔NoteEvent 변환 + I/O(doPush/doPull/…)
    ├── reconcile.ts     3-way LWW 동기화 결정 (순수 함수)
    ├── event-store.ts   uid·localId 인덱스 (in-memory, data.json에 직렬화)
    └── note-repository.ts "## 일정" 섹션 파싱/렌더/upsert/remove
```

### 레이어 의존 방향

```
main.ts (조립)
  ├─▶ calendar-view.ts ─▶ ui/event-modal.ts
  │         └─▶ daily-note-path, vault-utils
  └─▶ sync/sync-engine.ts
            ├─▶ sync/reconcile.ts ─▶ uid.ts        (순수)
            ├─▶ sync/note-repository.ts             (순수)
            ├─▶ sync/event-store.ts
            ├─▶ ical/caldav-client.ts ─▶ ical/caldav-xml.ts  (순수 XML)
            ├─▶ ical/ics.ts (ical.js)
            └─▶ daily-note-path, vault-utils, uid.ts
```

`obsidian` API에 닿는 코드(`main`, `calendar-view`, `sync-engine`의 I/O, `event-modal`,
`settings`, `vault-utils`)와 **순수 로직**(`reconcile`, `note-repository`, `daily-note-path`,
`ical/*`, `uid`)이 분리되어 있다. 순수 로직은 단위 테스트로 커버된다.

---

## 3. 데이터 모델 ([`types.ts`](./src/types.ts))

```ts
CalEvent      // 동기화 단위의 정규화 일정. uid가 동일성의 기준.
  uid           // iCloud VEVENT UID. 로컬 생성 시 genUid()로 부여(@daily-calendar 접미사)
  title, description
  start: Date   // 종일이면 그 날짜 00:00(로컬)
  end: Date|null
  allDay
  calendarId    // 소속 CalendarRef.id (= CalDAV 컬렉션 경로)
  lastModified: Date|null  // iCloud LAST-MODIFIED. LWW 비교용

NoteEvent     // 데일리 노트 한 줄(+하위 설명 불릿)에서 파싱한 표현
  localId: string|null  // 블록ID에서 캐럿(^)을 뺀 값 "ic-xxx". 노트 안 위치 찾기용. 신규면 null
  title, description
  startMinutes|null, endMinutes|null  // 자정 기준 분
  allDay
  calendarName  // [대괄호] 안 이름
  startLine, endLine    // 노트 본문 줄 범위 [start, end)

SyncRecord    // event-store에 보관하는 일정별 동기화 메타 (data.json 영속)
  uid           // ← CalEvent.uid
  localId       // ← NoteEvent.localId. uid↔localId 매핑의 핵심
  calendarId
  etag          // iCloud ETag(변경 감지)
  href          // CalDAV 리소스 경로(.ics)
  notePath      // 이 일정이 기록된 데일리 노트 경로
  snapshot: CalEventSnapshot  // 마지막 동기화 시점 상태(3-way 비교 기준)

CalEventSnapshot  // 직렬화 가능한 스냅샷(Date는 ISO 문자열)
```

**핵심 관계**: `uid`는 *동일성*(같은 일정인가), `localId`는 *위치*(노트 어느 줄인가).
둘의 매핑을 `SyncRecord`가 들고 있고, `EventStore`가 uid·localId 두 키로 인덱싱한다.

---

## 4. 마크다운 일정 문법 ([`note-repository.ts`](./src/sync/note-repository.ts))

`renderEventLines`가 만드는 한 줄의 형태(꼬리표 순서가 불변식):

```
- HH:MM[-HH:MM] 제목 [캘린더] ^ic-localId (종일)
	- 설명 불릿(선택, 여러 줄)
```

- 시각·`[캘린더]`·`^블록ID`·`(종일)`은 모두 선택적.
- **표시 파서(`calendar-view.parseEvents`)는 뒤에서부터 `(종일)` → `^ic-` → `[캘린더]` 순으로
  떼어낸다.** 이 순서를 바꾸면 정규식이 깨진다([`calendar-view.ts:71-76`](./src/calendar-view.ts)).
- `parseNoteEvents`는 `## 일정`(레벨 무관, `#{1,6}\s+일정`) 섹션의 최상위 `- ` 불릿만 일정으로
  보고, 들여쓴 하위 불릿은 설명으로 수집한다. 다음 헤딩을 만나면 섹션 종료.
- 쓰기 함수:
  - `renderEventLines(NoteEvent) → string[]` — 줄 배열 생성
  - `upsertEvent(content, NoteEvent) → content` — localId 일치 블록 교체, 없으면 섹션 끝에 추가.
    섹션 자체가 없으면 본문 끝에 `## 일정` 생성
  - `removeEvent(content, localId) → content` — 해당 블록 제거

> 표시 파서(`parseEvents`)는 `## 일정` 섹션에 국한하지 않고 **노트 전체**의 리스트 항목을 읽으며,
> `- [ ]`/`- [x]` 체크박스를 **할 일**로 인식한다(뷰에서 토글 가능). 동기화 대상은 아니다.

---

## 5. 동기화 파이프라인 ([`sync-engine.ts`](./src/sync/sync-engine.ts))

`SyncEngine.syncAll()`이 1회 동기화의 오케스트레이션이다. 단계:

1. **시간 창 계산** — `syncWindow(now)` = 과거 3개월 ~ 미래 12개월. 로컬·원격 **둘 다** 이 창으로
   필터해야 창 밖 일정이 "원격에 없음 → 삭제"로 오인되지 않는다(데이터 손실 방지 불변식).
2. **원격 수집** — 각 `CalendarRef`마다 `client.fetchEvents(cal, range)` → `parseVEvent`로
   `CalEvent[]`. 캘린더별 try/catch로 **한 캘린더 실패가 전체를 막지 않게** 격리.
   `remoteMeta: uid → {href, etag}`도 같이 모은다.
3. **로컬 수집** — `collectLocal(...)`이 창 내 데일리 노트를 읽어 `parseNoteEvents` → `CalEvent[]`.
   여기서 **uid 배정**이 일어난다(아래 §5.1). 노트들의 최신 mtime도 계산(LWW용).
4. **reconcile** — 순수 함수가 `local`/`remote`/`records`/`localMtime`을 받아 `SyncAction[]` 결정.
5. **액션 실행** — `doPush`/`doPull`/`doDeleteRemote`/`doDeleteLocal`.
6. `persist()` → `data.json`에 store 직렬화, `Notice`로 결과 표시.

### 5.1 collectLocal의 uid 배정 (가장 미묘한 부분)

노트의 각 `NoteEvent`를 `CalEvent`로 만들 때 uid를 어떻게 정하는가:

- **store에 localId 기록 있음** → 기존 `record.uid` 사용(정상 경로).
- **블록ID는 있는데 store 기록 없음**(data.json 분실/새 기기):
  - **내용 키**(`contentKey = calendarId|allDay|startISO|title`)로 원격과 매칭되면 그 원격 uid를
    **재채택**해 매핑 복원(중복 생성 방지). → 재채택된 일정은 원격 uid를 가지므로 **remote-origin**.
  - 원격에 없으면 새 `genUid()` 발급하되 **기존 블록ID 재사용**(마크다운 중복 방지) → local-origin.
- **블록ID 자체가 없는 완전 신규 줄** → `genUid()` + `genLocalId()` → local-origin.

`genUid()`는 `` `${randomToken()}${LOCAL_UID_SUFFIX}` `` 형태라 **로컬 생성 일정은 uid 끝에
`@daily-calendar`가 붙는다**. 이게 origin 판정의 근거다(§6).

### 5.2 액션 실행부

- `doPush(event, hint?)` — `buildICS` → `client.putEvent(href, ics, etag)` → 노트에 `upsertEvent` →
  store 갱신. 신규면 hint의 localId/notePath, 기존이면 record 값 사용.
- `doPull(event, meta?)` — 노트에 `upsertEvent`(원격 → 노트) → store 갱신. notePath는
  `event.start` 날짜의 데일리 노트로 계산. **삭제된 remote-origin 일정의 복원도 이 경로**로 이뤄진다.
- `doDeleteRemote(uid)` — `client.deleteEvent(href, etag)` → store에서 제거.
- `doDeleteLocal(uid)` — 노트에서 `removeEvent` → store에서 제거.

- `createEvent(input)` — "새 일정" 모달의 진입점. `genUid()`(→ local-origin) 후 `doPush`.
  즉 **모달로 만든 일정은 항상 로컬 생성 → 삭제도 양방향**.

---

## 6. 동기화 reconcile ([`reconcile.ts`](./src/sync/reconcile.ts))

순수 함수. `local`/`remote`/`records`를 uid로 합쳐 각 uid마다 액션을 결정한다.

| 상황 | 액션 |
| --- | --- |
| 로컬에만 있고 스냅샷 없음 | `push` (신규 로컬 → 원격) |
| 원격에만 있고 스냅샷 없음 | `pull` (신규 원격 → 노트) |
| 양쪽 있는데 스냅샷 없음(드묾) | `pull` (원격을 진실로) |
| 스냅샷 있고 **로컬만 사라짐** — 로컬 원천 | `delete-remote` |
| 스냅샷 있고 **로컬만 사라짐** — 외부 원천 | **`pull` (복원)** ← 삭제 보호 |
| 스냅샷 있고 원격만 사라짐 | `delete-local` (외부가 존재의 원천) |
| 한쪽만 변경 | 변경된 쪽 → 반대쪽 |
| 양쪽 변경(충돌) | **LWW**: 원격 `lastModified` vs 노트 mtime, 최신 우선(동률이면 원격) |

### origin 기반 삭제 보호 (이 플러그인의 핵심 규칙)

`record && !local && remote` 브랜치에서만 origin으로 분기한다:

```ts
if (isLocalOrigin(uid)) actions.push({ type: "delete-remote", uid });
else actions.push({ type: "pull", event: remote });  // 외부 일정은 복원
```

- **왜 uid로 판정하나**: origin을 따로 저장하지 않고 `uid.endsWith("@daily-calendar")`로 본다.
  - 마이그레이션 불필요 — 기존 `data.json`의 옛 로컬 일정은 이미 접미사가 있고, 옛 외부 일정은 없다.
  - 기기 간 일관 — origin이 uid 자체에 있어 `data.json` 동기화 여부와 무관.
  - 프로바이더 무관 — Google Calendar 등 다른 외부 앱도 자체 uid를 쓰므로 접미사가 없어
    remote-origin으로 올바르게 분류된다(향후 확장이 이 설계를 가로막지 않는다).
- `delete-local`은 **두 origin 모두** 유지 = 외부에서 지우면 노트에서도 사라진다.
- 설계 배경: [`docs/superpowers/specs/2026-07-06-daily-calendar-external-delete-protection-design.md`](../../docs/superpowers/specs/2026-07-06-daily-calendar-external-delete-protection-design.md)

`reconcile`은 **I/O가 없는 순수 함수**여야 한다. 부수효과는 전부 `sync-engine`의 `do*`에 둔다.
이 경계가 테스트 가능성의 핵심이다([`reconcile.test.ts`](./src/sync/reconcile.test.ts)).

---

## 7. iCloud / CalDAV 레이어 ([`ical/`](./src/ical))

- **`caldav-client.ts`** — HTTP는 생성자로 주입받은 `deps.requestUrl`/`deps.parseXml`로 수행
  (테스트에서 모킹 가능; 실제 주입은 `main.caldavDeps()`가 Obsidian `requestUrl` + `DOMParser`로).
  - `discoverCalendars()`: current-user-principal → calendar-home-set → 캘린더 목록(PROPFIND 3연쇄).
  - `fetchEvents(cal, range?)`: **`calendar-query` REPORT**로 조회. iCloud의 `sync-collection`은
    `calendar-data`를 인라인으로 안 주는 경우가 있어(href/etag만) 일정이 누락된다 → `calendar-query`는
    본문을 항상 인라인 반환하므로 이걸 기본으로 쓴다. **`syncToken`(증분)은 현재 미사용**.
  - `putEvent(href, ics, ifMatch?)` / `deleteEvent(href, ifMatch?)`: `If-Match`로 조건부.
- **`caldav-xml.ts`** — 요청 XML 빌더(`buildCalendarQuery`/`buildCalendarPropfind`)와 multistatus
  파서(`parseCalendarList`/`parseEventReport`). `localName` 기반 순회라 네임스페이스 접두사에 둔감.
  - `parseEventReport`는 status 404를 `deleted: true`로 표시.
  - `buildSyncCollection`/`parseSyncToken`은 **구현돼 있지만 아직 wiring되지 않음**(증분 동기화용
    자리). 증분 pull을 붙이려면 여기서 시작한다.
- **`ics.ts`** — `ical.js`로 VEVENT ↔ CalEvent.
  - `parseVEvent`: 첫 VEVENT를 파싱. `startDate.isDate`로 종일 판정, `last-modified`를 LWW용으로 추출.
  - `buildICS`: **종일은 date-only(`ICAL.Time.fromDateString`)**, 시간 일정은
    `ICAL.Time.fromJSDate(..., false)`(로컬 존). 이 구분을 어기면 종일/시간이 뒤섞인다.

---

## 8. UI 레이어

- **`calendar-view.ts`** (`CalendarView extends ItemView`) — 월간 그리드.
  - vault의 create/modify/delete/rename 이벤트를 구독하고 **300ms 디바운스**로 재렌더.
  - 셀 클릭 → 데일리 노트 생성/열기(날짜별 탭 1개 유지). 셀 "+" → `EventModal` → `createEvent`.
  - 할 일 체크박스 토글은 노트의 해당 줄 `[ ]↔[x]`를 직접 수정 → modify 이벤트로 자동 재렌더.
  - `dailyNoteTemplate`이 새 노트 초기 본문(`## 일정` 포함)을 만든다.
- **`ui/event-modal.ts`** (`EventModal extends Modal`) — 제목/설명/종일/시각/캘린더 입력.
  확정 시 `onSubmit(EventModalResult)` 호출(시각은 자정 기준 분으로 변환).
- **`settings.ts`** — `MyPluginSettings`/`DEFAULT_SETTINGS`와 설정 탭. Apple ID·앱 전용 비밀번호,
  캘린더 폴더, 자동 동기화 간격, 기본 캘린더, "캘린더 불러오기"/"동기화 실행" 버튼.
  **비밀번호는 `data.json`에 평문 저장**되므로 UI에서 경고를 노출한다.

---

## 9. 진입점 & 조립 ([`main.ts`](./src/main.ts))

`onload`에서:
- 설정 로드 → `EventStore.fromJSON(settings.syncRecords)`로 store 복원.
- `CalendarView` 등록, 리본 아이콘, "iCloud 동기화 실행" 명령, 설정 탭, 동기화 타이머.
- `onLayoutReady` 후 `migrateFolderStructure()` — 평평한 `YYYY-MM-DD.md`를 `YYYY/YYYY-MM/`로 이동.
  **멱등**이어야 한다(매 실행 안전). 이동 후 store의 `notePath`도 갱신.
- **의존성 조립 지점**: `syncEngine()`이 vault + `CalDavClient`(주입된 `caldavDeps`) + store + 설정으로
  `SyncEngine`을 만든다. `persistSyncState`가 store → `data.json` 반영.

---

## 10. 불변식 (어기면 데이터 손상)

1. **파서가 둘**(`parseNoteEvents` 동기화용 + `parseEvents` 표시용). 문법 변경 시 `renderEventLines`
   포함 셋 다 수정 + round-trip 테스트.
2. **uid = 동일성, localId = 위치.** 매핑은 `SyncRecord`. origin은 uid 접미사(`@daily-calendar`).
   `genUid()`와 `isLocalOrigin()`은 **같은 `LOCAL_UID_SUFFIX` 상수**를 참조해야 한다(`uid.ts`).
3. **동기화 창(과거 3개월~미래 12개월) 밖은 reconcile에서 제외.** `syncWindow`와 `collectLocal`
   필터를 함께 본다. 안 그러면 창 밖 일정이 "삭제됨"으로 오인.
4. **store 분실 재채택**은 `contentKey = calendarId|allDay|startISO|title`. 구성요소를 바꾸면
   재채택 정확도가 달라진다.
5. **메타 꼬리표 순서** `시각 제목 [캘린더] ^localId (종일)` — 표시 파서가 뒤에서부터 뗀다.
6. **`reconcile`은 순수 함수.** 부수효과는 `sync-engine`.
7. **날짜는 로컬 타임존**(`new Date(y, m, d)`). 종일은 date-only 직렬화(`ics.buildICS`).
8. **`vault.create` 전 `ensureParentFolders`** — 상위 폴더 자동 생성 안 됨.
9. **`migrateFolderStructure`는 멱등.** 경로 규칙 변경 시 함께 검토.
10. **비밀번호 평문** — 로그·에러·커밋에 노출 금지.

---

## 11. 흔한 작업별 진입점

| 하려는 것 | 손대는 파일 |
| --- | --- |
| 일정 줄 문법 변경 | `note-repository`(파싱+렌더) + `calendar-view.parseEvents` + 각 테스트 |
| 동기화 규칙 변경 | `reconcile.ts`(순수) + `reconcile.test.ts`; 실행은 `sync-engine`의 `do*` |
| origin/삭제 정책 변경 | `uid.ts`(판정) + `reconcile.ts`(분기) |
| CalDAV 요청 변경 | `caldav-client.ts` + `caldav-xml.ts` |
| 증분(sync-token) pull 붙이기 | `caldav-xml`의 `buildSyncCollection`/`parseSyncToken`(미wiring) → `caldav-client.fetchEvents` |
| VEVENT 필드 추가 | `ics.ts`의 `parseVEvent`/`buildICS` 양쪽 + `CalEvent` 타입 |
| 새 설정 추가 | `settings.ts`의 `MyPluginSettings` + `DEFAULT_SETTINGS` + 탭 UI |
| 뷰 표시/상호작용 변경 | `calendar-view.ts` (+ `styles.css`) |

### 새 외부 프로바이더(예: Google Calendar) 추가 시 고려점

- 현재 원격 레이어는 iCloud CalDAV에 결합돼 있다(`caldav-client`가 `caldav.icloud.com` 하드코딩,
  `SyncEngine`이 `CalDavClient`를 직접 받음). 다른 프로바이더를 붙이려면 **원격 클라이언트를 인터페이스로
  추상화**(discover/fetch/put/delete)하고 `SyncEngine`이 그 인터페이스에 의존하게 바꾸는 게 자연스럽다.
- **origin/삭제 보호는 프로바이더 무관하게 이미 동작**한다 — 외부 uid에 `@daily-calendar` 접미사가
  없으면 remote-origin으로 분류되므로 새 프로바이더 일정도 자동으로 삭제 보호를 받는다.
- `CalendarRef.id`가 곧 `CalEvent.calendarId`(현재는 CalDAV 경로)라는 가정이 여러 곳에 있으니,
  프로바이더별 식별자 체계를 도입하면 이 가정을 함께 손봐야 한다.

---

## 12. 빌드 · 테스트 · 배포

```bash
pnpm --filter daily-calendar test          # vitest 1회 (환경 node)
pnpm --filter daily-calendar test --watch
pnpm --filter daily-calendar build         # tsc 타입체크 + esbuild 프로덕션 번들
pnpm --filter daily-calendar dev           # watch 빌드
```

- **테스트 대상은 순수 로직** — `reconcile`, `note-repository`, `daily-note-path`, `ical/*`, `uid`,
  `sync-engine`(일부). `obsidian` import는 `src/__mocks__/obsidian.ts`로 alias(`vitest.config.ts`).
- 완료 주장 전 반드시 `test`와 `build`(타입체크 포함)를 실제로 돌린다.
- 배포: 빌드된 `dist/`(main.js + manifest.json + styles.css)를 vault의
  `.obsidian/plugins/<id>`로 심링크. 로컬 `deploy.mjs`는 **테스트 vault 전용**, 실제 배포는 main
  머지 시 CI만 수행(루트 `CLAUDE.md` 참고).

---

## 13. 알아두면 좋은 함정

- **뷰 파서는 `## 일정` 밖 리스트도 읽는다.** 노트 아무 데나 있는 `- 할 일`도 그리드에 뜨지만
  동기화 대상은 아니다(동기화는 `## 일정` 섹션만).
- **`fetchEvents`는 `syncToken`을 항상 `undefined`로 반환**한다(증분 미구현). 매 동기화가 창 전체를
  full-fetch 한다. 대량 캘린더에서 느리면 여기가 최적화 지점.
- **LWW 충돌의 로컬 시각은 "노트 파일 mtime"** — 일정 단위가 아니라 노트 파일 단위다. 같은 노트의
  다른 일정을 건드려도 mtime이 갱신되므로 세밀하진 않다(단순함과의 트레이드오프).
- **재채택 내용 키에 `description`이 없다.** 제목/시각/종일/캘린더만으로 매칭하므로, 설명만 다른
  동시각 동제목 일정은 재채택 시 혼동될 수 있다.
```
