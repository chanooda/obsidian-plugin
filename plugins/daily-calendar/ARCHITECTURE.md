# daily-calendar 코드 아키텍처 (개발자 온보딩)

이 문서는 **처음 이 코드를 이어받는 개발자**를 위한 코드 수준 설명서다.
"무엇을 만드는가"는 [`README.md`](./README.md)(제품 명세), "작업할 때의 규칙"은
[`CLAUDE.md`](./CLAUDE.md)를 본다. 이 문서는 **코드가 실제로 어떻게 짜여 있고 왜 그런가**를
모듈·데이터 흐름·불변식 단위로 설명한다.

---

## 1. 한눈에 보는 구조

이 플러그인은 **같은 일정 데이터의 여러 표현**을 다룬다.

```
   ┌─────────────────┐   parse/render   ┌──────────────────┐
   │  데일리 노트     │ ◀──────────────▶ │  동기화 엔진     │
   │  (마크다운)      │                  │  (SyncEngine)    │
   │  "## 일정" 섹션  │                  │                  │
   └────────┬─────────┘                  └────────┬─────────┘
            │ 표시용 파싱                          │ RemoteClient
            ▼                          ┌───────────┴───────────┐
   ┌─────────────────┐              ▼                       ▼
   │  캘린더 뷰       │      ┌──────────────┐        ┌──────────────┐
   │  (월간 그리드)   │      │ iCloud       │        │ Google       │
   └─────────────────┘      │ (CalDAV/ICS) │        │ (REST/OAuth) │
                            └──────────────┘        └──────────────┘
```

- **데일리 노트 마크다운이 로컬 데이터 원본**이다. `{folder}/YYYY/YYYY-MM/YYYY-MM-DD.md`의
  `## 일정` 섹션에 일정이 한 줄씩 들어간다.
- **캘린더 뷰**는 노트를 *표시용으로* 읽어 월간 그리드로 보여준다(읽기 전용 표현).
- **동기화 엔진**은 노트 ↔ 원격(iCloud·Google)을 3-way reconcile(LWW)로 맞춘다. 두 제공자를
  **동시에** 켤 수 있고, 각 캘린더의 `provider`로 담당 client를 라우팅한다([§7](#7-원격-레이어--remoteclient-추상화)).
- 단, **외부(iCloud·Google 등)에서 만든 일정은 노트에서 삭제할 수 없다** — 노트 줄을 지워도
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
├── main.ts              Plugin 진입점 — 뷰/명령/설정 등록, 동기화 타이머, 폴더 마이그레이션, 의존성 조립(+Google OAuth 배선)
├── calendar-view.ts     월간 그리드 뷰 + 표시 전용 파서 parseEvents + 할 일 토글
├── settings.ts          설정 탭(제공자 탭 UI) + MyPluginSettings / DEFAULT_SETTINGS
├── http-deps.ts         Obsidian requestUrl 래퍼(CalDAV·Google·OAuth 공용 전송)
├── daily-note-path.ts   경로 계산(YYYY/YYYY-MM/) + 평평한 노트 탐지(마이그레이션용)
├── vault-utils.ts       ensureParentFolders (vault.create 전 상위 폴더 생성)
├── uid.ts               LOCAL_UID_SUFFIX + isLocalOrigin (origin 판정, provider 무관)
├── types.ts             Provider / CalEvent / NoteEvent / CalendarRef / SyncRecord / CalEventSnapshot
├── ui/event-modal.ts    "새 일정" 입력 모달
├── ical/
│   ├── caldav-client.ts CalDAV HTTP (discover/fetch/put/delete). 의존성 주입(requestUrl, parseXml)
│   ├── caldav-adapter.ts CalDavClient → RemoteClient 어댑터(href/ICS/파싱을 여기 캡슐화)
│   ├── caldav-xml.ts    PROPFIND/REPORT XML 생성 + multistatus 파싱
│   └── ics.ts           VEVENT ↔ CalEvent 변환 (ical.js)
├── google/
│   ├── google-calendar-client.ts  REST v3 HTTP(list/import/update/delete, 페이지네이션, 401 재시도)
│   ├── google-calendar-adapter.ts GoogleCalendarClient → RemoteClient 어댑터
│   ├── google-events.ts           Google Event JSON ↔ CalEvent (iCalUID↔uid, 종일 end 보정)
│   ├── google-auth.ts             GoogleTokenManager(OAuth2 access 캐시·refresh·회전)
│   ├── google-oauth-flow.ts       데스크톱 loopback 인증 흐름(node:http, 동적 import)
│   └── oauth-defaults.ts          내장 client id/secret(빌드 시 env→esbuild define로 주입)
└── sync/
    ├── sync-engine.ts   동기화 오케스트레이션 + provider 라우팅(clientFor) + CalEvent↔NoteEvent 변환 + I/O
    ├── remote-client.ts RemoteClient 인터페이스(fetch/put/delete) + RemoteRef
    ├── calendar-registry.ts  provider별 캘린더 병합·이름 충돌 접미사(순수 함수)
    ├── reconcile.ts     3-way LWW 동기화 결정 (순수 함수, provider 무관)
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
            ├─▶ sync/remote-client.ts (인터페이스) ◀── ical/caldav-adapter.ts ─▶ ical/caldav-client.ts ─▶ caldav-xml, ics
            │                                      ◀── google/google-calendar-adapter.ts ─▶ google/google-calendar-client.ts ─▶ google-events, google-auth
            └─▶ daily-note-path, vault-utils, uid.ts
```

**핵심**: `SyncEngine`은 구체 client가 아니라 `RemoteClient` 인터페이스에만 의존한다. CalDAV/Google
세부(href·ICS·events.import·etag·OAuth)는 각 어댑터 안에 갇혀 있고, 엔진에는 provider 조건 분기가
전혀 없다(라우팅은 `clientFor(calendarId)` 한 곳). `reconcile`·`note-repository`·`event-store`·`uid`는
provider를 몰라 그대로 재사용된다.

`obsidian` API에 닿는 코드(`main`, `calendar-view`, `sync-engine`의 I/O, `event-modal`,
`settings`, `vault-utils`, `http-deps`, `google-oauth-flow`)와 **순수 로직**(`reconcile`,
`note-repository`, `daily-note-path`, `ical/*`, `google-events`, `calendar-registry`, `uid`)이
분리되어 있다. 순수 로직은 단위 테스트로 커버된다.

---

## 3. 데이터 모델 ([`types.ts`](./src/types.ts))

```ts
Provider      // "caldav" | "google". 캘린더를 어느 client로 라우팅할지 결정.

CalEvent      // 동기화 단위의 정규화 일정. uid가 동일성의 기준.
  uid           // 원격 UID. iCloud는 VEVENT UID, Google은 iCalUID. 로컬 생성 시 genUid()로 부여(@daily-calendar 접미사)
  title, description
  start: Date   // 종일이면 그 날짜 00:00(로컬)
  end: Date|null
  allDay
  calendarId    // 소속 CalendarRef.id (CalDAV 경로 또는 Google calendarId)
  lastModified: Date|null  // 원격 수정시각(iCloud LAST-MODIFIED / Google updated). LWW 비교용

NoteEvent     // 데일리 노트 한 줄(+하위 설명 불릿)에서 파싱한 표현
  localId: string|null  // 블록ID에서 캐럿(^)을 뺀 값 "ic-xxx". 노트 안 위치 찾기용. 신규면 null
  title, description
  startMinutes|null, endMinutes|null  // 자정 기준 분
  allDay
  calendarName  // [대괄호] 안 이름
  startLine, endLine    // 노트 본문 줄 범위 [start, end)

CalendarRef   // 연결된 원격 캘린더 한 개 (data.json 캐시)
  id            // 고유 식별자(CalDAV 경로 또는 Google calendarId)
  name          // 사람이 보는 이름. 제공자 간 이름 충돌 시 "(Google)" 접미사가 붙는다
  provider      // "caldav" | "google" — clientFor 라우팅의 근거
  color?, syncToken?

SyncRecord    // event-store에 보관하는 일정별 동기화 메타 (data.json 영속)
  uid           // ← CalEvent.uid
  localId       // ← NoteEvent.localId. uid↔localId 매핑의 핵심
  calendarId
  etag          // 원격 ETag(변경 감지·낙관적 동시성). CalDAV·Google 공통
  href          // opaque 원격 식별자. CalDAV는 .ics href, Google은 event id. update/delete 라우팅에 사용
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
2. **원격 수집** — 각 `CalendarRef`마다 `clientFor(cal.id).fetchEvents(cal, range)`(provider별 어댑터)로
   `CalEvent[]` + `RemoteRef`. 캘린더별 try/catch로 **한 캘린더 실패가 전체를 막지 않게** 격리하고,
   **조회에 성공한 캘린더 id만 `fetchedCalendars`에 기록**한다. `remoteMeta: uid → RemoteRef`도 모은다.
3. **로컬 수집** — `collectLocal(...)`이 창 내 데일리 노트를 읽어 `parseNoteEvents` → `CalEvent[]`.
   여기서 **uid 배정**이 일어난다(아래 §5.1). 노트들의 최신 mtime도 계산(LWW용).
4. **reconcile** — 순수 함수가 `local`/`remote`/`records`/`localMtime`을 받아 `SyncAction[]` 결정.
   **`local`·`records`는 `fetchedCalendars`로 필터**해서 넘긴다 — 조회 실패했거나 설정에서 사라진
   캘린더(예: Google 연결 해제)의 이벤트를 "원격에 없음 → 삭제"로 오인하지 않게 한다(§10 불변식 11).
5. **액션 실행** — `doPush`/`doPull`/`doDeleteRemote`/`doDeleteLocal`. **액션별 try/catch로 격리**해
   한 provider 장애가 나머지를 막지 않는다.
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

액션은 이벤트의 `calendarId`로 `clientFor(...)`를 다시 조회해 **해당 provider의 어댑터**로 라우팅된다.
`RemoteRef`(= `{id, etag}`)를 store의 `href`/`etag`와 주고받는다.

- `doPush(event, hint?)` — 기존 record가 있으면 그 `{href, etag}`를 `RemoteRef`로 넘겨
  `clientFor(cal).putEvent(event, ref?)` 호출 → 노트에 `upsertEvent` → store 갱신. CalDAV면 내부에서
  `buildICS`+href 계산, Google이면 신규는 `events.import`(+iCalUID=uid) / 갱신은 `events.update`(by id).
- `doPull(event, meta?)` — 노트에 `upsertEvent`(원격 → 노트) → store 갱신. notePath는
  `event.start` 날짜의 데일리 노트로 계산. **삭제된 remote-origin 일정의 복원도 이 경로**로 이뤄진다.
- `doDeleteRemote(uid)` — `clientFor(rec.calendarId).deleteEvent(calendarId, {id, etag})` → store에서 제거.
- `doDeleteLocal(uid)` — 노트에서 `removeEvent` → store에서 제거.

- `createEvent(input)` — "새 일정" 모달의 진입점. `genUid()`(→ local-origin) 후 `doPush`.
  즉 **모달로 만든 일정은 항상 로컬 생성 → 삭제도 양방향**. push 대상 provider는 `input.calendarId`로 결정.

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
  - 프로바이더 무관 — Google Calendar 일정도 자체 uid(`iCalUID`)를 쓰므로 접미사가 없어
    remote-origin으로 올바르게 분류된다. **실제로 Google 연동이 이 설계 위에 그대로 얹혔다**
    (reconcile·uid 무변경, [§7](#7-원격-레이어--remoteclient-추상화)).
- `delete-local`은 **두 origin 모두** 유지 = 외부에서 지우면 노트에서도 사라진다.
- 설계 배경: [`docs/superpowers/specs/2026-07-06-daily-calendar-external-delete-protection-design.md`](../../docs/superpowers/specs/2026-07-06-daily-calendar-external-delete-protection-design.md)

`reconcile`은 **I/O가 없는 순수 함수**여야 한다. 부수효과는 전부 `sync-engine`의 `do*`에 둔다.
이 경계가 테스트 가능성의 핵심이다([`reconcile.test.ts`](./src/sync/reconcile.test.ts)).

---

## 7. 원격 레이어 — RemoteClient 추상화

`SyncEngine`이 원격과 주고받을 때 쓰는 계약은 **[`sync/remote-client.ts`](./src/sync/remote-client.ts)의
`RemoteClient` 인터페이스** 하나다. 캘린더 발견(discover)은 동기화가 아니라 설정 시점 작업이라 여기 없다.

```ts
interface RemoteClient {
  readonly provider: Provider;
  fetchEvents(cal, {start, end}): Promise<{ event: CalEvent; ref: RemoteRef }[]>;
  putEvent(event, ref?): Promise<RemoteRef>;      // ref 없으면 생성, 있으면 갱신
  deleteEvent(calendarId, ref): Promise<void>;
}
RemoteRef = { id: string; etag?: string }          // CalDAV: id=href, Google: id=event id
```

`SyncEngine`은 `clientsByProvider: Map<Provider, RemoteClient>`를 들고 `clientFor(calendarId)`가
`CalendarRef.provider`로 담당 client를 고른다. **엔진에는 CalDAV/Google 조건 분기가 없다.**

### 7.1 iCloud / CalDAV ([`ical/`](./src/ical))

- **`caldav-adapter.ts`** — `CalDavClient`를 `RemoteClient`로 감싼다. `toCalDavUTC`(Date→UTC 문자열),
  href 계산(`{calendarId}{uid}.ics`), `buildICS`/`parseVEvent` 호출을 **여기에 캡슐화**(예전엔 엔진에 있었음).
- **`caldav-client.ts`** — HTTP는 생성자로 주입받은 `deps.requestUrl`/`deps.parseXml`로 수행
  (테스트에서 모킹 가능; 실제 주입은 `main.caldavDeps()`가 `http-deps` + `DOMParser`로).
  - `discoverCalendars()`: current-user-principal → calendar-home-set → 캘린더 목록(PROPFIND 3연쇄).
    반환에 `provider: "caldav"` 스탬프.
  - `fetchEvents(cal, range?)`: **`calendar-query` REPORT**로 조회. iCloud의 `sync-collection`은
    `calendar-data`를 인라인으로 안 주는 경우가 있어(href/etag만) 일정이 누락된다 → `calendar-query`는
    본문을 항상 인라인 반환하므로 이걸 기본으로 쓴다. **`syncToken`(증분)은 현재 미사용**.
  - `putEvent(href, ics, ifMatch?)` / `deleteEvent(href, ifMatch?)`: `If-Match`로 조건부.
- **`caldav-xml.ts`** — 요청 XML 빌더와 multistatus 파서. `localName` 기반 순회라 네임스페이스에 둔감.
- **`ics.ts`** — `ical.js`로 VEVENT ↔ CalEvent. `buildICS`는 **종일은 date-only**, 시간 일정은
  로컬 존(`fromJSDate(..., false)`). 이 구분을 어기면 종일/시간이 뒤섞인다.

### 7.2 Google Calendar ([`google/`](./src/google))

- **`google-calendar-adapter.ts`** — `GoogleCalendarClient`를 `RemoteClient`로 감싼다.
  `ref` 없으면 `importEvent`(신규), 있으면 `updateEvent`(by id). `RemoteRef.id`는 **Google event id**
  (iCalUID 아님), `etag`는 If-Match로 넘긴다.
- **`google-calendar-client.ts`** — REST v3 얇은 클라이언트(HTTP·인증·페이지네이션만).
  - `listCalendars()` = `calendarList.list`, `listEvents()` = `events.list`(`singleEvents=true`,
    `nextPageToken` 순회 필수). `syncToken`은 CalDAV와 같은 이유로 미사용.
  - **신규는 `events.insert`가 아니라 `events.import`** — insert는 커스텀 iCalUID를 못 넣어 uid가
    매 동기화 흔들린다. import는 우리가 준 `iCalUID`를 보존해 다음 pull에서 그대로 돌려준다.
  - `updateEvent`/`deleteEvent`는 `etag`를 받아 `If-Match`(412로 충돌 감지). 401은 강제 refresh 후 1회 재시도,
    delete의 404/410은 멱등 성공으로 삼킨다.
- **`google-events.ts`** — Google Event JSON ↔ CalEvent(순수). uid는 **`item.iCalUID`**를 쓰고,
  종일은 `date`(exclusive end), 시간은 `dateTime`. push 시 종일 end는 `start+1일`, 시간 end 없으면 `start`로
  채운다(Google이 end를 필수로 요구). `updated`→`lastModified`. `status:"cancelled"`는 null(삭제 취급).
- **`google-auth.ts`** — `GoogleTokenManager`. refresh token만 `data.json`에 저장, access token은 메모리
  캐시(만료 60초 전 자동 갱신). `buildAuthUrl`(offline+consent), `exchangeCode`, `getAccessToken`,
  `forceRefresh`(401용), refresh 응답에 새 refresh token이 오면 회전 저장.
- **`google-oauth-flow.ts`** — 데스크톱 loopback(RFC 8252). `node:http` 임시 서버(127.0.0.1:임의포트)로
  승인 code를 받고 토큰 교환. `main.connectGoogle()`이 **동적 import**로 불러(모바일 로드 회피) 브라우저를 연다.
- **`oauth-defaults.ts`** — OAuth client id/secret. 소스에 두지 않고 `process.env.GOOGLE_CLIENT_ID/SECRET`을
  읽으며, `esbuild.config.mjs`의 `define`이 빌드 시점 문자열 리터럴로 치환한다(로컬 루트 `.env`, CI는 GitHub Secret).
  값이 없으면 빈 문자열 → `buildGoogleAuth`가 `null`을 반환해 연결이 불가하다. UI 입력 경로는 없다.

### 7.3 캘린더 병합 ([`sync/calendar-registry.ts`](./src/sync/calendar-registry.ts))

`mergeDiscoveredCalendars(existing, discovered, provider)`(순수): 다른 provider 캘린더는 보존, 같은
provider는 교체(syncToken은 id로 승계), **다른 provider와 이름이 겹치면 `"업무 (Google)"` 접미사**를 붙여
노트의 `[캘린더]` 태그·기본 캘린더 드롭다운에서 소속이 모호해지지 않게 한다.

---

## 8. UI 레이어

- **`calendar-view.ts`** (`CalendarView extends ItemView`) — 월간 그리드.
  - vault의 create/modify/delete/rename 이벤트를 구독하고 **300ms 디바운스**로 재렌더.
  - 셀 클릭 → 데일리 노트 생성/열기(날짜별 탭 1개 유지). 셀 "+" → `EventModal` → `createEvent`.
  - 할 일 체크박스 토글은 노트의 해당 줄 `[ ]↔[x]`를 직접 수정 → modify 이벤트로 자동 재렌더.
  - `dailyNoteTemplate`이 새 노트 초기 본문(`## 일정` 포함)을 만든다.
- **`ui/event-modal.ts`** (`EventModal extends Modal`) — 제목/설명/종일/시각/캘린더 입력.
  확정 시 `onSubmit(EventModalResult)` 호출(시각은 자정 기준 분으로 변환).
- **`settings.ts`** — `MyPluginSettings`/`DEFAULT_SETTINGS`와 설정 탭.
  - **제공자 탭 UI**: 공통 설정(캘린더 폴더, 자동 동기화 간격, 기본 캘린더, "동기화 실행")은 탭 밖에,
    자격증명·"캘린더 불러오기"처럼 provider별 설정만 `[iCloud]`/`[Google]` 탭 안에 둔다. 활성 탭은
    `activeProvider` 클래스 필드(저장 안 함, `display()` 재렌더 간 유지)로 기억하고, 연결된 제공자는
    탭 라벨에 `✓`를 붙여 전환 없이도 상태를 보인다(`mod-cta`로 활성 탭 강조).
  - iCloud 탭: Apple ID·앱 전용 비밀번호·"캘린더 불러오기". Google 탭: "계정 연결"
    (데스크톱 전용, `Platform.isDesktopApp` 가드)·"Google 캘린더 불러오기". **Client ID/Secret 입력칸은 없다** —
    빌드 주입값을 쓰며(§7.2 `oauth-defaults.ts`), 주입값이 없으면 경고만 표시한다.
  - **자격증명(iCloud 비번)·토큰(Google refresh)은 `data.json`에 평문 저장**되므로 각 탭에서 경고를 노출한다.

---

## 9. 진입점 & 조립 ([`main.ts`](./src/main.ts))

`onload`에서:
- 설정 로드 → `EventStore.fromJSON(settings.syncRecords)`로 store 복원. `loadSettings`는 레거시
  `calendars`에 `provider` 필드가 없으면 `"caldav"`로 정규화한다(마이그레이션 스크립트 불필요).
- `CalendarView` 등록, 리본 아이콘, "캘린더 동기화 실행" 명령, 설정 탭, 동기화 타이머.
- `onLayoutReady` 후 `migrateFolderStructure()` — 평평한 `YYYY-MM-DD.md`를 `YYYY/YYYY-MM/`로 이동.
  **멱등**이어야 한다(매 실행 안전). 이동 후 store의 `notePath`도 갱신.
- **의존성 조립 지점**: `syncEngine()`이 vault + `RemoteClient[]` + store + 설정으로 `SyncEngine`을 만든다.
  clients 배열은 항상 `CalDavAdapter`를 담고, Google이 연결돼 있으면 `GoogleCalendarAdapter`를 더한다.
  `persistSyncState`가 store → `data.json` 반영.
- **Google 팩토리**: `googleAuthManager()`(지연 생성)·`rebuildGoogleAuth()`(매니저 재생성)·
  `googleClient()`(연결 시에만)·`connectGoogle()`/`disconnectGoogle()`·`discoverGoogleCalendars()`.
  `buildGoogleAuth()`는 빌드 주입된 내장 client id/secret(`oauth-defaults.ts`)만 쓰고, 없으면 `null`이다.
  `obsidianRequest`(`http-deps`)를 CalDAV·Google·OAuth가 공유한다.
- `runSync()`의 전제조건은 "iCloud 또는 Google 중 하나라도 설정됨"으로 완화돼 있다.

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
10. **자격증명·토큰 평문** — 로그·에러·커밋에 노출 금지. HTTP 에러는 상태 코드만 노출한다.
11. **provider 라우팅은 `clientFor(calendarId)` 한 곳.** 엔진에 CalDAV/Google 분기를 넣지 말 것 —
    provider 세부는 각 어댑터에 갇혀 있다. `collectLocal`은 기존 매핑의 `rec.calendarId`를 신뢰한다
    (이름으로 재계산하면 provider 간 동일 이름에서 소속이 흔들린다).
12. **삭제 판정은 조회에 성공한 캘린더에 대해서만.** `syncAll`은 `fetchedCalendars`로 `local`·`records`를
    필터해 reconcile에 넘긴다. 조회 실패(토큰 만료 등)나 설정에서 사라진 캘린더를 "원격에 없음 → 삭제"로
    오인하면 노트가 대량 삭제된다.
13. **Google uid는 `iCalUID`.** 신규는 `events.import`(+iCalUID=uid)로 만들어 왕복을 닫는다. RRULE은 미지원.

---

## 11. 흔한 작업별 진입점

| 하려는 것 | 손대는 파일 |
| --- | --- |
| 일정 줄 문법 변경 | `note-repository`(파싱+렌더) + `calendar-view.parseEvents` + 각 테스트 |
| 동기화 규칙 변경 | `reconcile.ts`(순수) + `reconcile.test.ts`; 실행은 `sync-engine`의 `do*` |
| origin/삭제 정책 변경 | `uid.ts`(판정) + `reconcile.ts`(분기) |
| CalDAV 요청 변경 | `caldav-client.ts` + `caldav-xml.ts`; 엔진 접점은 `caldav-adapter.ts` |
| Google 요청/매핑 변경 | `google-calendar-client.ts`(REST) + `google-events.ts`(매핑 두 방향) + `google-calendar-adapter.ts` |
| Google OAuth 변경 | `google-auth.ts`(토큰) + `google-oauth-flow.ts`(loopback) + `main`의 배선 |
| 새 remote 프로바이더 추가 | `RemoteClient` 구현 + 어댑터 + `Provider`(types) 확장 + `main.syncEngine()` clients + `calendar-registry` 라벨 |
| 증분(sync-token) pull 붙이기 | `caldav-xml`의 `buildSyncCollection`/`parseSyncToken`(미wiring) → `caldav-client.fetchEvents` |
| VEVENT/이벤트 필드 추가 | `ics.ts`(CalDAV) 또는 `google-events.ts`(Google)의 매핑 양쪽 + `CalEvent` 타입 |
| 새 설정 추가 | `settings.ts`의 `MyPluginSettings` + `DEFAULT_SETTINGS` + 탭 UI |
| 뷰 표시/상호작용 변경 | `calendar-view.ts` (+ `styles.css`) |

### 새 외부 프로바이더 추가 패턴 (Google이 이 패턴의 선례)

원격 레이어는 이제 `RemoteClient` 인터페이스([§7](#7-원격-레이어--remoteclient-추상화))로 추상화돼 있다.
새 프로바이더는:

- `RemoteClient`(fetch/put/delete)를 구현한 **어댑터**를 만들고, 필요하면 그 밑에 얇은 REST/프로토콜
  클라이언트를 둔다(CalDAV·Google 두 선례 참고). JSON↔CalEvent 매핑은 별도 순수 모듈로 분리한다.
- `Provider` 유니온(`types.ts`)에 값을 추가하고, discover 결과에 `provider`를 스탬프한 뒤
  `calendar-registry.mergeDiscoveredCalendars`로 병합한다.
- `main.syncEngine()`의 clients 배열에 어댑터를 조건부로 더한다. **`reconcile`·`uid`·`note-repository`·
  `event-store`·`sync-engine`의 라우팅 로직은 손대지 않는다** — provider 무관 설계라 그대로 재사용된다.
- origin/삭제 보호는 자동으로 동작한다(외부 uid에 `@daily-calendar` 접미사가 없으므로 remote-origin).

---

## 12. 빌드 · 테스트 · 배포

```bash
pnpm --filter daily-calendar test          # vitest 1회 (환경 node)
pnpm --filter daily-calendar test --watch
pnpm --filter daily-calendar build         # tsc 타입체크 + esbuild 프로덕션 번들
pnpm --filter daily-calendar dev           # watch 빌드
```

- **테스트 대상은 순수 로직** — `reconcile`, `note-repository`, `daily-note-path`, `ical/*`, `uid`,
  `google/*`(events·client·adapter·auth), `calendar-registry`, `sync-engine`(변환 + provider 라우팅).
  `obsidian` import는 `src/__mocks__/obsidian.ts`로 alias(`vitest.config.ts`). Google 클라이언트/토큰은
  주입된 `RequestFn`을 페이크로, `sync-engine.routing.test.ts`는 페이크 `RemoteClient`로 라우팅을 검증한다.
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
- **Google `id`와 `iCalUID`는 다르다.** `CalEvent.uid`는 반드시 `iCalUID`, `SyncRecord.href`(=`RemoteRef.id`)는
  Google 내부 `id`. 둘을 섞으면 uid가 흔들리거나 update/delete가 엉뚱한 리소스를 친다.
- **Google refresh token은 앱 게시 상태가 "테스트"면 7일 후 만료**된다. 만료되면 fetch가 401×2로 실패하는데,
  §10 불변식 12(조회 성공 캘린더만 삭제 판정) 덕분에 노트가 지워지진 않고 그 provider만 조용히 건너뛴다.
  프로덕션(게시됨) 상태로 올리면 만료가 사라진다.
- **Google OAuth 로그인은 데스크톱 전용**(loopback `node:http`). 모바일에선 이미 발급된 토큰으로 동기화만 된다.
```
