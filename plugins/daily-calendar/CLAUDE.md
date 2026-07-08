# CLAUDE.md — daily-calendar

이 플러그인에서 작업할 때의 가이드. 루트 `CLAUDE.md`의 공통 규칙도 함께 따른다.
제품 명세는 `README.md`(기획서) 참고.

## 한 줄 요약

데일리 노트 마크다운이 **데이터 원본**이고, 캘린더 뷰와 원격(iCloud CalDAV·Google Calendar)은 그것을 읽고/쓰는 표현이다.
양방향 동기화는 로컬·원격·스냅샷의 **3-way reconcile(LWW)** 로 결정한다.
단, **외부(remote-origin) 일정은 노트에서 삭제할 수 없다** — 노트에서 줄을 지워도 원격 이벤트는 유지되고 다음 동기화에 복원된다(수정·추가는 양방향). origin은 uid 접미사(`@daily-calendar`)로 판정한다(`src/uid.ts`).

**여러 provider 동시 사용.** iCloud와 Google을 함께 동기화한다. 각 캘린더의 `CalendarRef.provider`로 담당 client를 라우팅하고(`SyncEngine.clientFor`), reconcile/uid/note-repository/event-store는 provider를 전혀 모른다(무변경 재사용). remote 계층만 `RemoteClient` 인터페이스 뒤로 추상화되어 있다.

## 디렉터리 지도

```
src/
├── main.ts              Plugin 진입점. 뷰/명령/설정 등록, 동기화 타이머, 폴더 마이그레이션
├── calendar-view.ts     월간 그리드 뷰 (표시 전용 파서 parseEvents 포함)
├── settings.ts          설정 탭(iCloud|Google 제공자 탭) + MyPluginSettings / DEFAULT_SETTINGS
├── daily-note-path.ts   경로 계산(YYYY/YYYY-MM/) + 평평한 노트 탐지
├── vault-utils.ts       ensureParentFolders
├── types.ts             CalEvent / NoteEvent / CalendarRef / SyncRecord
├── ui/event-modal.ts    새 일정 입력 모달
├── http-deps.ts         Obsidian requestUrl 래퍼(CalDAV·Google·OAuth 공용)
├── ical/
│   ├── caldav-client.ts CalDAV HTTP (discover/fetch/put/delete)
│   ├── caldav-adapter.ts CalDavClient → RemoteClient 어댑터(href/ICS/파싱 캡슐화)
│   ├── caldav-xml.ts    PROPFIND/REPORT XML 생성·파싱
│   └── ics.ts           VEVENT ↔ CalEvent (ical.js)
├── google/
│   ├── google-calendar-client.ts  REST v3 HTTP(list/import/update/delete, 페이지네이션, 401 재시도)
│   ├── google-calendar-adapter.ts GoogleCalendarClient → RemoteClient 어댑터
│   ├── google-events.ts           Google Event JSON ↔ CalEvent (iCalUID↔uid)
│   ├── google-auth.ts             OAuth2 토큰 매니저(access 캐시·refresh)
│   ├── google-oauth-flow.ts       데스크톱 loopback 인증 흐름(node:http, 동적 import)
│   └── oauth-defaults.ts          빌드 시 주입되는 내장 client id/secret(env→esbuild define)
├── sync/
│   ├── sync-engine.ts   동기화 오케스트레이션 + provider 라우팅 + CalEvent↔NoteEvent 변환
│   ├── remote-client.ts RemoteClient 인터페이스(fetch/put/delete) + RemoteRef
│   ├── calendar-registry.ts  provider별 캘린더 병합·이름 충돌 접미사(순수 함수)
│   ├── reconcile.ts     3-way LWW 동기화 결정 (순수 함수, provider 무관)
│   ├── event-store.ts   uid·localId 인덱스
│   └── note-repository.ts "## 일정" 섹션 파싱/upsert/remove
└── __mocks__/obsidian.ts  테스트용 obsidian 모킹
```

## 명령어

루트에서 turbo로 돌리는 게 기본이지만, 이 플러그인만 빠르게 보려면:

```bash
pnpm --filter daily-calendar test        # vitest 1회 실행
pnpm --filter daily-calendar test --watch
pnpm --filter daily-calendar build       # tsc 타입체크 + esbuild 프로덕션 번들
pnpm --filter daily-calendar dev         # watch 빌드
```

테스트는 `vitest`, 환경은 `node`. `obsidian` import는 `src/__mocks__/obsidian.ts`로 alias된다(`vitest.config.ts`).

## 반드시 알아야 할 불변식 (어기면 데이터 손상)

1. **파서가 둘이다.** 일정 줄 문법을 바꾸면 **양쪽 모두** 고쳐야 한다:
   - `note-repository.parseNoteEvents` — 동기화용, `## 일정` 섹션만, 메타데이터 완전 파싱.
   - `calendar-view.parseEvents` — 표시용, 노트 전체 리스트, 할 일 인식, 메타 떼고 표시.
   `renderEventLines`(쓰기)와 두 파서(읽기)의 round-trip이 깨지면 동기화가 일정을 중복/유실한다.

2. **`uid`가 동일성의 기준이다.** `localId`(블록 ID)는 노트 안 위치 찾기용. 둘의 매핑은 `SyncRecord`.
   새 로컬 일정은 `genUid()`로 uid를, `genLocalId()`로 `ic-` 블록 ID를 발급한다.

3. **동기화 창(과거 3개월~미래 12개월) 밖은 reconcile에서 제외한다.**
   로컬 노트도 같은 창으로 필터해야 한다. 안 그러면 창 밖 일정이 "원격에 없음 → 삭제"로 오인되어 사라진다.
   창을 넓히거나 좁힐 때 `syncWindow`와 `collectLocal`의 필터를 함께 본다.

   **같은 이유로, 조회에 성공한 캘린더만 reconcile 대상이다.** `syncAll`은 `fetchedCalendars`(조회 성공한 id)를 모아 `local`·`records`를 그 캘린더로 필터한 뒤 reconcile에 넘긴다. 조회 실패(일시적 인증·네트워크 오류)나 설정에서 사라진 캘린더(예: Google 연결 해제)는 원격 상태를 알 수 없으므로, 그 이벤트를 "원격에 없음 → 삭제"로 오인하면 노트가 대량 삭제된다. **삭제 판정은 반드시 성공적으로 조회한 캘린더에 대해서만.**

4. **store 분실 재채택.** `data.json`이 없거나 새 기기일 때, 블록 ID 있는 노트 일정을
   내용 키(`contentKey = calendarId|allDay|startISO|title`)로 원격과 매칭해 매핑을 되살린다.
   내용 키 구성요소를 바꾸면 재채택 정확도가 달라지니 신중히.

5. **메타데이터 꼬리표 순서.** `renderEventLines`가 만드는 순서: `시각 제목 [캘린더] ^localId (종일)`.
   표시 파서는 뒤에서부터 `(종일)` → `^ic-` → `[캘린더]` 순으로 떼어낸다. 순서를 바꾸면 정규식이 깨진다.

6. **reconcile은 순수 함수다.** I/O 없이 `SyncAction[]`만 반환한다. 부수효과는 `sync-engine`의 `doPush`/`doPull`/`doDelete*`에 둔다. 테스트하기 쉬운 이 경계를 유지한다.

7. **provider 라우팅은 `calendarId`로만 한다.** `SyncEngine.clientFor(calendarId)`가 `CalendarRef.provider`로 담당 `RemoteClient`를 고른다. `SyncEngine`은 CalDAV/Google 세부(href·ICS·events.import·etag)를 몰라야 한다 — 전부 각 어댑터(`caldav-adapter`/`google-calendar-adapter`) 안에 있다. 엔진에 provider 조건 분기를 넣지 말 것.

8. **`collectLocal`은 기존 매핑의 `rec.calendarId`를 신뢰한다(이름으로 재계산 금지).** 이름으로 재계산하면 provider 간 동일 이름 캘린더에서 소속이 흔들려 매 동기화마다 스퓨리어스 push/오배송이 난다. 신규(레코드 없는) 줄에만 `calIdByName`을 쓴다.

9. **Google uid는 `iCalUID`다(내부 `id` 아님).** 신규 이벤트는 `events.insert`가 아니라 **`events.import`(+iCalUID=uid)** 로 만들어야 우리가 지정한 uid가 그대로 왕복해 reconcile이 중복 생성하지 않는다. `RemoteRef.id`(=`SyncRecord.href`)에는 Google 내부 `id`를 저장해 update/delete에 쓴다. 반복 일정(RRULE)은 `singleEvents=true` 인스턴스가 iCalUID를 공유해 uid 유일성을 깨므로 **미지원**.

10. **OAuth 토큰: refresh token만 영속, access token은 메모리.** `GoogleTokenManager`가 만료 60초 전 자동 갱신, 401 시 강제 refresh 후 1회 재시도(`GoogleCalendarClient.request`). refresh token은 `data.json` 평문 저장(iCloud 앱 비밀번호와 동일 취급, 로그·에러에 노출 금지). client id/secret 변경 시 `rebuildGoogleAuth()`로 매니저를 새로 만든다(캐시 무효화).

11. **client id/secret은 빌드 시 주입한다(소스에 안 둔다, UI 입력 없음).** `google/oauth-defaults.ts`가 `process.env.GOOGLE_CLIENT_ID/SECRET`을 읽고, `esbuild.config.mjs`의 `define`이 빌드 시점 문자열 리터럴로 치환한다(값 출처: 로컬 루트 `.env`, CI는 GitHub Secret). `buildGoogleAuth`는 이 내장값만 쓴다 — 없으면 null(미설정)이라 설정 탭에 경고를 띄우고 연결 버튼이 실패한다. 데스크톱 OAuth는 public client라 secret이 기밀은 아니지만, **번들이 담기는 배포 저장소(vault)는 private로 유지**한다(공개 시 Google이 secret을 자동 무효화). CI에 `GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET` secret을 등록하지 않으면 빈 값으로 빌드되어 Google 연결이 불가하다.

## 자주 하는 작업

- **일정 줄 문법 변경** → `note-repository`(파싱+렌더), `calendar-view.parseEvents`, 관련 테스트 모두 수정.
- **동기화 규칙 변경** → `reconcile.ts`(순수 로직)와 `reconcile.test.ts`. 액션 실행은 `sync-engine`.
- **CalDAV 요청 변경** → `caldav-client.ts` + `caldav-xml.ts`. iCloud는 `calendar-query`로 본문을 인라인 수신(이유는 `fetchEvents` 주석 참고). 엔진과의 접점은 `caldav-adapter.ts`.
- **Google 요청 변경** → `google-calendar-client.ts`(REST) + `google-events.ts`(JSON↔CalEvent 매핑) + `google-calendar-adapter.ts`(엔진 접점). 필드 추가 시 `google-events`의 매핑 두 방향(`googleEventToCalEvent`/`calEventToGoogleBody`)을 함께 본다.
- **새 remote provider 추가** → `RemoteClient`(`remote-client.ts`) 구현 + 어댑터 + `CalendarRef.provider` 확장 + `main.syncEngine()`의 clients 배열/`calendar-registry`의 라벨. reconcile/uid/note-repository는 손대지 않는다.
- **새 설정 추가** → `settings.ts`의 `MyPluginSettings` + `DEFAULT_SETTINGS` + 설정 탭 UI. 설정 탭은 공통 설정(폴더·간격·기본 캘린더·동기화)은 탭 밖에, provider별 설정(자격증명·캘린더 불러오기)은 `[iCloud]`/`[Google]` 탭 안에 둔다. provider별 설정이면 `renderICloudSection`/`renderGoogleSection`에, 공통이면 `display()` 본문에 추가한다.
- **VEVENT 필드 추가** → `ics.ts`의 `parseVEvent`/`buildICS` 양쪽 + `CalEvent` 타입(+ Google 쓴다면 `google-events`도).

## 테스트 관례

- 순수 로직(`reconcile`, `note-repository`, `daily-note-path`, `ical/*`)은 단위 테스트로 커버한다.
- 새 분기·엣지 케이스를 추가하면 같은 파일의 `*.test.ts`에 케이스를 추가한다.
- Obsidian API에 의존하는 코드는 `__mocks__/obsidian.ts`에 필요한 최소 stub만 추가해 테스트한다.

## 주의 / 함정

- 비밀번호는 `data.json`에 평문 저장된다. 로깅·에러 메시지에 노출하지 않는다.
- 날짜는 **로컬 타임존** 기준으로 다룬다(`new Date(year, month, date)`). 종일 일정은 `ICAL.Time.fromDateString`(date-only)로 직렬화.
- `vault.create`는 상위 폴더를 자동 생성하지 않는다 → 파일 생성/이동 전 `ensureParentFolders` 호출.
- 폴더 마이그레이션(`migrateFolderStructure`)은 멱등이어야 한다. 경로 규칙을 바꾸면 마이그레이션도 함께 검토.
