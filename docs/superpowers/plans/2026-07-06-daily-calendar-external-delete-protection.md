# 외부 원천 일정의 로컬 삭제 보호 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 외부(iCloud 등)에서 생성돼 Obsidian에 동기화된 일정을 노트에서 삭제해도 외부 이벤트가 지워지지 않고 다음 동기화에 복원되도록, `reconcile`의 `delete-remote`를 origin에 따라 게이팅한다.

**Architecture:** origin(로컬/외부)은 이미 uid에 인코딩돼 있다 — 로컬 생성 일정은 `genUid()`가 `@daily-calendar` 접미사를 붙이고, 외부 일정은 원본 uid를 그대로 쓴다. 접미사 판정 헬퍼를 한 곳에 격리하고, `reconcile`의 "로컬만 사라짐" 브랜치에서 remote-origin이면 `delete-remote` 대신 `pull`(복원)을 낸다. 새 저장 필드도, 기존 `data.json` 마이그레이션도 필요 없다.

**Tech Stack:** TypeScript, vitest, esbuild(@repo/config). Obsidian 플러그인 모노레포(pnpm 워크스페이스).

## Global Constraints

- 언어: TypeScript. 들여쓰기는 **탭**. 세미콜론 사용. 큰따옴표 문자열. (루트 CLAUDE.md)
- 주석·사용자 문구는 **한국어**. 주석은 *왜*를 적는다.
- `reconcile`은 **순수 함수**로 유지한다(I/O 없음, `SyncAction[]`만 반환). 부수효과는 `sync-engine`.
- 커밋은 Conventional Commits + 한국어 본문. 스코프는 `daily-calendar`. 커밋 메시지 끝에 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- 테스트: `pnpm --filter daily-calendar test`. 빌드(타입체크 포함): `pnpm --filter daily-calendar build`.
- **불변식**: `LOCAL_UID_SUFFIX`는 `genUid()`(uid 발급)와 `isLocalOrigin()`(origin 판정)이 **반드시 같은 상수**를 참조해야 한다. 이 값을 바꾸면 origin 판정이 바뀐다.

## File Structure

- **Create** `plugins/daily-calendar/src/uid.ts` — `LOCAL_UID_SUFFIX` 상수와 `isLocalOrigin(uid)` 헬퍼. 의존성 없음(순수). `reconcile`(src/sync/)과 `sync-engine`(src/sync/) 양쪽이 `../uid`로 import.
- **Create** `plugins/daily-calendar/src/uid.test.ts` — `isLocalOrigin` 단위 테스트.
- **Modify** `plugins/daily-calendar/src/sync/sync-engine.ts:112-114` — `genUid()`가 `LOCAL_UID_SUFFIX`를 사용.
- **Modify** `plugins/daily-calendar/src/sync/reconcile.ts:68-71` — "로컬만 사라짐" 브랜치를 origin으로 게이팅. 파일 상단에 `isLocalOrigin` import 추가.
- **Modify** `plugins/daily-calendar/src/sync/reconcile.test.ts:85-91` — 기존 delete-remote 테스트의 uid를 local-origin으로 변경 + remote-origin 복원 테스트 추가.
- **Modify** `plugins/daily-calendar/CLAUDE.md:7-9` — "한 줄 요약"에 삭제 보호 규칙 반영.
- **Modify** `plugins/daily-calendar/README.md:4, 117, 그리고 동기화 규칙 표` — 외부 원천 삭제 보호 규칙 반영.

---

### Task 1: origin 판정 헬퍼 추출 + genUid 배선

로컬 uid 접미사를 한 곳으로 격리하고, `genUid()`가 그 상수를 쓰도록 리팩터링한다. 동작 변화 없음(순수 리팩터 + 새 헬퍼).

**Files:**
- Create: `plugins/daily-calendar/src/uid.ts`
- Create: `plugins/daily-calendar/src/uid.test.ts`
- Modify: `plugins/daily-calendar/src/sync/sync-engine.ts:112-114`

**Interfaces:**
- Produces:
  - `export const LOCAL_UID_SUFFIX = "@daily-calendar"` (string)
  - `export function isLocalOrigin(uid: string): boolean` — uid가 로컬 생성(local-origin)인지 판정

- [ ] **Step 1: 실패하는 테스트 작성**

`plugins/daily-calendar/src/uid.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { LOCAL_UID_SUFFIX, isLocalOrigin } from "./uid";

describe("isLocalOrigin", () => {
	it("로컬 생성 uid(접미사 있음)는 true", () => {
		expect(isLocalOrigin(`abc123${LOCAL_UID_SUFFIX}`)).toBe(true);
	});

	it("외부(iCloud) uid는 접미사가 없어 false", () => {
		expect(isLocalOrigin("040000008200E00074C5B7101A82E008")).toBe(false);
	});

	it("빈 문자열은 false", () => {
		expect(isLocalOrigin("")).toBe(false);
	});
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `pnpm --filter daily-calendar test uid`
Expected: FAIL — `Failed to resolve import "./uid"` (모듈 없음).

- [ ] **Step 3: uid.ts 구현**

`plugins/daily-calendar/src/uid.ts` 생성:

```ts
/** 로컬(Obsidian)에서 생성한 일정 uid의 접미사. 이 접미사 유무로 origin을 판정한다. */
export const LOCAL_UID_SUFFIX = "@daily-calendar";

/**
 * uid가 Obsidian에서 생성된(local-origin) 일정인지 판정한다.
 * 외부 앱(iCloud 등)에서 만든 일정은 자체 uid를 그대로 쓰므로 이 접미사가 없다.
 * origin을 별도로 저장하지 않고 uid만으로 판정하므로 기기 간·마이그레이션 없이 일관된다.
 */
export function isLocalOrigin(uid: string): boolean {
	return uid.endsWith(LOCAL_UID_SUFFIX);
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `pnpm --filter daily-calendar test uid`
Expected: PASS (3 tests).

- [ ] **Step 5: genUid가 상수를 쓰도록 배선**

`plugins/daily-calendar/src/sync/sync-engine.ts` 상단 import에 추가(기존 import 블록 근처):

```ts
import { LOCAL_UID_SUFFIX } from "../uid";
```

같은 파일 `genUid`(현재 112-114행)를 수정:

```ts
function genUid(): string {
	return `${randomToken()}${LOCAL_UID_SUFFIX}`;
}
```

- [ ] **Step 6: 전체 테스트 + 빌드로 회귀 없음 확인**

Run: `pnpm --filter daily-calendar test`
Expected: PASS (기존 테스트 전부 + 새 uid 테스트). genUid 리팩터는 동작 동일이라 기존 테스트에 영향 없음.

Run: `pnpm --filter daily-calendar build`
Expected: 타입체크·번들 성공(에러 없음).

- [ ] **Step 7: 커밋**

```bash
git add plugins/daily-calendar/src/uid.ts plugins/daily-calendar/src/uid.test.ts plugins/daily-calendar/src/sync/sync-engine.ts
git commit -m "$(cat <<'EOF'
refactor(daily-calendar): 로컬 uid 접미사를 uid.ts로 추출

genUid와 origin 판정이 같은 LOCAL_UID_SUFFIX 상수를 참조하도록 격리.
isLocalOrigin 헬퍼 추가(다음 태스크에서 reconcile이 사용).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: reconcile 삭제 브랜치를 origin으로 게이팅

remote-origin 일정이 노트에서 사라지면 `delete-remote` 대신 `pull`(복원)을 낸다. local-origin은 기존대로 `delete-remote`.

**Files:**
- Modify: `plugins/daily-calendar/src/sync/reconcile.ts:1`(import), `:68-71`(브랜치)
- Test: `plugins/daily-calendar/src/sync/reconcile.test.ts:85-91`(기존 수정 + 신규 추가)

**Interfaces:**
- Consumes: `isLocalOrigin(uid)` (Task 1)
- Produces: `reconcile(input)` 동작 변경 — `records`에 있고 `local` 없고 `remote` 있을 때, `isLocalOrigin(uid)`이면 `{ type: "delete-remote", uid }`, 아니면 `{ type: "pull", event: remote }`.

- [ ] **Step 1: 실패/변경 테스트 작성**

`plugins/daily-calendar/src/sync/reconcile.test.ts`에서 **기존** "로컬에서 삭제(스냅샷 있음, 로컬 없음)되면 delete-remote" 테스트(85-91행)를 아래로 **교체**한다. uid를 local-origin(접미사 있음)으로 바꿔 delete-remote가 유지됨을 검증:

```ts
	it("로컬 원천 일정을 로컬에서 삭제하면 delete-remote", () => {
		const uid = "f@daily-calendar";
		const actions = run({
			remote: [ev(uid, "원본")],
			records: [rec(uid, "원본")],
		});
		expect(actions).toContainEqual({ type: "delete-remote", uid });
	});

	it("외부 원천 일정을 로컬에서 삭제하면 삭제 대신 pull로 복원", () => {
		const uid = "external-uid-123"; // 접미사 없음 = 외부 원천
		const actions = run({
			remote: [ev(uid, "원본")],
			records: [rec(uid, "원본")],
		});
		expect(actions).toContainEqual({ type: "pull", event: expect.objectContaining({ uid }) });
		expect(actions).not.toContainEqual({ type: "delete-remote", uid });
	});
```

> 참고: `ev`/`rec` 헬퍼는 uid를 인자로 받으므로 접미사 유무만 다르게 주면 된다(파일 상단 5-35행). 다른 기존 테스트(a,b,c,d,e,g,h)는 origin 게이트가 걸리는 브랜치를 타지 않아 수정 불필요.

- [ ] **Step 2: 테스트 실패 확인**

Run: `pnpm --filter daily-calendar test reconcile`
Expected: FAIL — "외부 원천 일정을 로컬에서 삭제하면..." 케이스가 현재 코드에선 `delete-remote`를 내므로 `pull` 기대에 실패.

- [ ] **Step 3: reconcile 수정**

`plugins/daily-calendar/src/sync/reconcile.ts` 1행 import 아래에 추가:

```ts
import { isLocalOrigin } from "../uid";
```

같은 파일 68-71행의 삭제 판정 브랜치를 아래로 교체:

```ts
		// 삭제 판정: 스냅샷 있는데 로컬이 사라짐.
		if (record && !local && remote) {
			// 외부 원천(remote-origin) 일정은 노트에서 지워도 삭제하지 않고 pull로 되살린다.
			// 로컬 원천 일정만 노트 삭제가 원격 삭제로 전파된다.
			if (isLocalOrigin(uid)) actions.push({ type: "delete-remote", uid });
			else actions.push({ type: "pull", event: remote });
			continue;
		}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `pnpm --filter daily-calendar test reconcile`
Expected: PASS — local-origin은 delete-remote, remote-origin은 pull.

- [ ] **Step 5: 전체 테스트 + 빌드**

Run: `pnpm --filter daily-calendar test`
Expected: PASS (전체).

Run: `pnpm --filter daily-calendar build`
Expected: 성공.

- [ ] **Step 6: 커밋**

```bash
git add plugins/daily-calendar/src/sync/reconcile.ts plugins/daily-calendar/src/sync/reconcile.test.ts
git commit -m "$(cat <<'EOF'
feat(daily-calendar): 외부 원천 일정의 로컬 삭제 보호

reconcile의 '로컬만 사라짐' 브랜치를 origin으로 게이팅한다.
외부(remote-origin) 일정은 노트에서 지워도 delete-remote 대신 pull로
복원하고, 로컬 원천 일정만 기존대로 원격 삭제를 전파한다.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: 문서 갱신 (CLAUDE.md, README.md)

"완전 양방향" 서술을 삭제 보호 규칙에 맞게 갱신한다. 코드 변경 없음.

**Files:**
- Modify: `plugins/daily-calendar/CLAUDE.md:9`
- Modify: `plugins/daily-calendar/README.md:4`, `:21`, `:117`(동기화 규칙 표)

- [ ] **Step 1: CLAUDE.md 한 줄 요약 갱신**

`plugins/daily-calendar/CLAUDE.md` 9행:

```
양방향 동기화는 로컬·원격·스냅샷의 **3-way reconcile(LWW)** 로 결정한다.
```

을 아래로 교체:

```
양방향 동기화는 로컬·원격·스냅샷의 **3-way reconcile(LWW)** 로 결정한다.
단, **외부(remote-origin) 일정은 노트에서 삭제할 수 없다** — 노트에서 줄을 지워도 원격 이벤트는 유지되고 다음 동기화에 복원된다(수정·추가는 양방향). origin은 uid 접미사(`@daily-calendar`)로 판정한다(`src/uid.ts`).
```

- [ ] **Step 2: README.md 개요 문장 갱신**

`plugins/daily-calendar/README.md` 4행:

```
데일리 노트와 iCloud(CalDAV) 캘린더를 **양방향**으로 동기화한다.
```

을 아래로 교체:

```
데일리 노트와 iCloud(CalDAV) 캘린더를 **양방향**으로 동기화한다. 단, 외부 앱에서 만든 일정은 노트에서 삭제할 수 없다(수정·추가는 양방향, 삭제는 외부 앱에서만).
```

- [ ] **Step 3: README.md 동기화 규칙 표 갱신**

`plugins/daily-calendar/README.md`의 동기화 규칙 표(현재 117행 `| 스냅샷 있고 로컬만 사라짐 | \`delete-remote\` |`)를 아래 두 줄로 교체:

```
| 스냅샷 있고 로컬만 사라짐 (로컬 원천) | `delete-remote` |
| 스냅샷 있고 로컬만 사라짐 (외부 원천) | `pull` (복원 — 외부 일정은 노트에서 삭제 불가) |
```

표 아래(견고성 설계 위, 121행 근처)에 한 줄 추가:

```
> origin은 uid 접미사(`@daily-calendar` = 로컬 생성)로 판정한다. 외부 일정은 삭제가 외부 앱에서만 가능하고, 노트 삭제는 다음 동기화에 복원된다.
```

- [ ] **Step 4: 렌더/문구 확인**

Run: `git diff --stat plugins/daily-calendar/CLAUDE.md plugins/daily-calendar/README.md`
Expected: 두 파일만 변경. 표 문법(파이프 정렬) 유지 확인.

- [ ] **Step 5: 커밋**

```bash
git add plugins/daily-calendar/CLAUDE.md plugins/daily-calendar/README.md
git commit -m "$(cat <<'EOF'
docs(daily-calendar): 외부 원천 일정 삭제 보호 규칙 반영

CLAUDE.md 한 줄 요약과 README 동기화 규칙 표를 갱신.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-Review

**Spec coverage:**
- origin을 uid 접미사로 판정 → Task 1 (uid.ts, genUid 배선). ✅
- reconcile delete-remote 게이팅 → Task 2. ✅
- 테스트(remote-origin 복원, local-origin 유지) → Task 2 Step 1. ✅
- 문서(CLAUDE.md, README) → Task 3. ✅
- sync-engine 로직 변경 없음 → 계획에 별도 태스크 없음(설계와 일치). ✅
- 마이그레이션 불필요 → 새 저장 필드 없음, 코드에 마이그레이션 태스크 없음. ✅

**Placeholder scan:** TBD/TODO/"적절히 처리" 없음. 모든 코드 스텝에 실제 코드 포함. ✅

**Type consistency:** `LOCAL_UID_SUFFIX`(string), `isLocalOrigin(uid: string): boolean`가 Task 1에서 정의되고 Task 2에서 동일 시그니처로 사용. `genUid()` 반환 형식(`${randomToken()}${LOCAL_UID_SUFFIX}`)이 `isLocalOrigin`의 `endsWith` 판정과 정합. reconcile 액션 타입(`delete-remote`/`pull`)은 기존 `SyncAction` 유니온 그대로. ✅
