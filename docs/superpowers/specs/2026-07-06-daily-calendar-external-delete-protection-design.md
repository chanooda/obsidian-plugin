# daily-calendar: 외부 원천 일정의 로컬 삭제 보호 (origin 기반 삭제 단방향화)

- 날짜: 2026-07-06
- 대상 플러그인: `plugins/daily-calendar`
- 브랜치: `feat/daily-calendar-delete-protection`

## 배경 / 문제

현재 daily-calendar는 데일리 노트(마크다운) ↔ iCloud(CalDAV)를 **완전 양방향**으로 동기화한다.
3-way LWW `reconcile`이 `push` / `pull` / `delete-remote` / `delete-local` 액션을 결정한다.

앞으로 Google Calendar 등 다른 외부 앱과도 동기화할 예정이며, **외부 앱을 존재의 원천**으로
삼고 싶다. 특히 노트에서 실수로 일정 줄을 지웠을 때 외부 캘린더 이벤트까지 삭제되는 것을 막아야 한다.

## 요구사항 (사용자 확정)

- **Obsidian에서 만든 일정(local-origin)**: 추가·수정·삭제가 외부·Obsidian 양쪽에 동일하게 적용된다(현행 양방향 유지).
- **외부에서 만들어져 Obsidian에 동기화된 일정(remote-origin)**:
  - **수정**은 외부 캘린더에도 반영된다(양방향 유지).
  - **Obsidian에서의 삭제는 막는다.** 노트에서 줄을 지워도 외부 이벤트는 유지되고, 다음 동기화 때 노트에 다시 복원된다.
- **외부에서 삭제**되면 origin과 무관하게 노트에서도 사라진다(외부 = 존재의 원천, 현행 `delete-local` 유지).

정리하면, 이 변경은 "완전 단방향화"가 아니라 **삭제 방향만 origin에 따라 제어**하는 것이다.
바뀌는 액션은 오직 하나: **remote-origin 이벤트의 `delete-remote`를 막고 `pull`(복원)로 대체**한다.

## 핵심 설계: origin은 이미 uid에 인코딩되어 있다

새 상태를 저장할 필요가 없다. 현재 uid 발급 방식이 origin을 이미 구분한다:

- 로컬 생성 이벤트 → `genUid()`가 `...@daily-calendar` 접미사를 부여.
- 외부 생성 이벤트 → iCloud VEVENT의 원본 uid를 그대로 사용(해당 접미사 없음).
- store 분실 재채택(내용 키 매칭)으로 원격 uid를 물려받는 경우 → 원격 uid → 자연히 remote-origin.
- `createEvent` 모달(로컬 추가) → `genUid()` → local-origin.
- 원격 신규 `pull` → iCloud uid → remote-origin.

즉 **`uid.endsWith("@daily-calendar")` == local-origin**.

이 판정의 장점:
- **마이그레이션 불필요.** 기존 `data.json`의 옛 로컬 이벤트는 이미 접미사를 갖고 있고, 옛 원격 이벤트는 갖고 있지 않아 자동·정확 분류된다.
- **기기 간 일관성.** origin이 uid 자체에 있으므로 `data.json` 동기화 여부와 무관하게 어느 기기에서나 같은 판정.
- **프로바이더 무관.** Google Calendar 등도 자체 uid를 쓰므로 접미사가 없어 remote-origin으로 올바르게 분류된다.

유일한 약점(동작이 uid 문자열 포맷에 결합됨)은 상수 + 헬퍼 한 곳으로 격리해 완화한다.

### 대안 (기각)

- **A. `SyncRecord`에 `origin: "local" | "remote"` 필드 추가.** 명시적·자기설명적이지만, 기존 데이터에
  기본값/마이그레이션이 필요("remote"로 방어)하고, 기기 간 일관성이 `data.json` 동기화에 의존한다.
  uid 접미사 방식이 마이그레이션 없이 기존 데이터를 정확히 분류하므로 이점이 없다.
- **C. 전역 설정 토글("외부 일정 삭제 금지").** local/remote가 섞인 상태에서 개별 이벤트를 구분하지 못해
  요구사항을 충족하지 못한다.

## 변경 사항

### 1. `LOCAL_UID_SUFFIX` 상수 추출 + `isLocalOrigin` 헬퍼

- `"@daily-calendar"` 리터럴을 상수로 추출해 한 곳에서 관리한다.
- `sync-engine.genUid()`가 이 상수를 사용하도록 변경(리터럴 중복 제거).
- `isLocalOrigin(uid: string): boolean => uid.endsWith(LOCAL_UID_SUFFIX)` 헬퍼를 `reconcile`이 사용.
- 배치: `reconcile.ts`가 순수 모듈이고 `sync-engine`을 import하지 않아야 하므로, 상수/헬퍼는
  의존성 없는 위치(예: `types.ts` 또는 작은 `uid.ts`)에 두고 `reconcile`과 `sync-engine` 양쪽에서 import한다.

### 2. `reconcile.ts` — 삭제 판정 브랜치 한 곳만 수정

```ts
// 로컬 줄이 사라졌지만 원격엔 존재.
if (record && !local && remote) {
    // 외부 원천 일정은 노트에서 지워도 삭제하지 않고 되살린다(다음 pull로 복원).
    if (isLocalOrigin(uid)) actions.push({ type: "delete-remote", uid });
    else actions.push({ type: "pull", event: remote });
    continue;
}
```

- 나머지 브랜치(신규 push/pull, `delete-local`, LWW 충돌 해소)는 **그대로 유지**한다.
- `delete-local`(외부 삭제 → 노트 삭제)은 두 origin 모두 유지 = 외부가 존재의 원천.
- reconcile은 계속 순수 함수(I/O 없음, `SyncAction[]` 반환). 입력 시그니처 변경 없음(uid만으로 판정).

### 3. sync-engine — 변경 없음

`doPush` / `doPull` / `collectLocal` / `createEvent`는 그대로다. uid가 이미 origin을 담고 있어
추가 배선이 필요 없다. remote-origin 삭제가 `pull` 액션으로 재분류되면 기존 `doPull`이 노트 줄을 복원한다.

### 4. 테스트 (`reconcile.test.ts`)

- **remote-origin 로컬 삭제 → 복원**: record 존재 + 로컬 없음 + 원격 존재 + uid에 접미사 없음 → `pull` 액션.
- **local-origin 로컬 삭제 → delete-remote 유지**: 같은 상황 + uid에 `@daily-calendar` 접미사 → `delete-remote` 액션.
- **외부 삭제(delete-local)**: 두 origin 모두에서 기존대로 `delete-local` 유지되는지 확인(회귀 방지).
- 기존 케이스는 uid 접미사 유무에 맞춰 기대값이 유지되는지 점검한다.

### 5. 문서

- `plugins/daily-calendar/CLAUDE.md`의 "한 줄 요약"에서 "완전 양방향" 서술을 갱신:
  외부 원천 일정은 로컬 삭제가 불가(수정·추가는 양방향)라는 규칙을 명시.
- `README.md`(있으면 동기화 동작 설명 부분)도 동일하게 갱신.

## 동작 시나리오 (검증용)

1. 외부 앱에서 만든 일정이 노트에 pull됨 → 노트에서 그 줄 삭제 → 다음 동기화: 노트에 다시 나타남(외부 유지). ✅
2. 외부 앱에서 만든 일정을 노트에서 시각/제목 수정 → 다음 동기화: 외부 캘린더에도 반영(LWW). ✅
3. Obsidian에서 새 일정 생성 → 외부에 push → 노트에서 그 줄 삭제 → 다음 동기화: 외부에서도 삭제. ✅
4. Obsidian에서 만든 일정을 외부 앱에서 삭제 → 다음 동기화: 노트에서도 삭제(delete-local). ✅
5. 외부 앱에서 만든 일정을 외부 앱에서 삭제 → 다음 동기화: 노트에서도 삭제(delete-local). ✅

## 불변식 / 주의

- `LOCAL_UID_SUFFIX`를 바꾸면 origin 판정이 바뀐다. genUid와 판정이 반드시 같은 상수를 참조하도록 유지한다.
- reconcile은 순수 함수 경계를 유지한다(부수효과는 sync-engine).
- 기존 data.json은 마이그레이션 없이 그대로 동작한다(uid 접미사로 자동 분류).

## 범위 밖 (YAGNI)

- Google Calendar 등 실제 다중 프로바이더 연결. 단, origin 판정이 프로바이더 무관하므로 이 설계가 확장을 가로막지 않는다.
- origin별 UI 표시(예: 외부 일정 배지). 필요 시 별도 작업.
