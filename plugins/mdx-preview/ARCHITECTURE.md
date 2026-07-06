# mdx-preview 코드 아키텍처 (개발자 온보딩)

이 문서는 **처음 이 코드를 이어받는 개발자**를 위한 코드 수준 설명서다.
"무엇을 만드는가"·사용법은 [`README.md`](./README.md), "작업할 때의 규칙"은
[`CLAUDE.md`](./CLAUDE.md)를 본다. 이 문서는 **코드가 실제로 어떻게 짜여 있고 왜 그런가**를
모듈·데이터 흐름·불변식 단위로 설명한다.

---

## 1. 한눈에 보는 구조

`.mdx` 파일을 **우측 사이드 패널에서 실시간으로 렌더**하는 데스크톱 전용 플러그인이다.
핵심은 **`@chanooda/mdx`의 컴파일 파이프라인을 플러그인이 직접 호출**한다는 것 — 그래야
컴파일 에러가 콘솔에 묻히지 않고 화면 배너로 보인다.

```
 ┌──────────────┐  active-leaf-change / vault.modify(300ms)
 │  main.ts     │  ──────────────────────────────────────────┐
 │  (Plugin)    │  css-change ─────────┐                      │
 └──────────────┘                      │ refreshTheme()       │ setSource(source)
                                       ▼                      ▼   / showPlaceholder(msg)
                              ┌─────────────────────────────────────┐
                              │  MdxPreviewView (ItemView)          │
                              │  React root(createRoot) on host DOM │
                              └───────────────┬─────────────────────┘
                                              │ <MdxApp source>
                                              ▼
                    ┌──────────────────────────────────────────────┐
                    │  <ErrorBoundary>          렌더 단계 예외 격리 │
                    │    └ <MdxApp>   evaluate(source) → <Content>  │
                    │         └ 컴파일 에러 → mdx-preview-error 배너 │
                    └──────────────────────────────────────────────┘
```

- **원본 데이터는 vault의 `.mdx` 파일**. 플러그인은 활성 `.mdx` 소스를 읽어 뷰에 밀어넣기만 한다
  (편집은 일반 마크다운 에디터가 담당 — `.mdx`를 `markdown`으로 등록).
- **뷰는 React root 하나**를 host DOM에 마운트하고, 소스가 바뀔 때마다 `MdxApp`을 다시 렌더한다.
- **컴파일은 `MdxApp` 안의 `evaluate`** 가 런타임에 수행한다(§4).

---

## 2. 모듈 지도 & 의존 방향

```
src/
├── main.ts              Plugin 진입점 — 확장자/뷰/리본/명령 등록, 이벤트 배선, .mdx 생성
├── MdxPreviewView.tsx   ItemView — React root 마운트, 테마 적용, setSource/showPlaceholder
├── MdxApp.tsx           MDX 자체 컴파일(evaluate) + 렌더 + 컴파일 에러 상태
├── ErrorBoundary.tsx    렌더 단계 런타임 예외 격리(컴파일 성공 후 렌더가 던지는 경우)
├── format-error.ts      컴파일 에러 → 배너 문구 (순수)
├── is-mdx-file.ts       TFile → .mdx 여부 판별 (순수)
├── theme.ts             Obsidian 테마 변수 → --mdx-* 매핑 (순수) + DOM 적용
└── __mocks__/obsidian.ts 테스트용 obsidian 모킹
```

```
main.ts (Obsidian 배선)
  ├─▶ is-mdx-file.ts                         (순수)
  └─▶ MdxPreviewView.tsx (React root)
        ├─▶ theme.ts  (mdxThemeVars/applyThemeVars, 순수+DOM)
        ├─▶ ErrorBoundary.tsx
        └─▶ MdxApp.tsx
              ├─▶ @mdx-js/mdx (evaluate)
              ├─▶ @chanooda/mdx/{config,components,react}  ← 컴파일 파이프라인 재사용
              └─▶ format-error.ts                          (순수)
```

**Obsidian API에 닿는 코드**(`main`, `MdxPreviewView`)와 **React 렌더**(`MdxApp`,
`ErrorBoundary`), **순수 로직**(`is-mdx-file`, `theme`, `format-error`)이 나뉜다.
테스트 대상은 순수 로직 3개뿐이다(§8).

---

## 3. 렌더 파이프라인 (뷰 ↔ React)

- **`MdxPreviewView`**(`ItemView`)
  - `onOpen`: host DOM(`mdx-preview-host`) 생성 → `refreshTheme()` → `createRoot(host)` →
    placeholder 렌더.
  - `setSource(source)`: React root에 `<StrictMode><ErrorBoundary><MdxApp source/></…>` 렌더.
    **root는 재생성하지 않고 `render`만 다시 호출**한다(뷰 1개당 root 1개).
  - `showPlaceholder(msg)`: `.mdx`가 아닐 때 안내 문구 렌더.
  - `refreshTheme()`: `getComputedStyle(document.body)`로 Obsidian 변수를 읽어(`read`)
    `mdxThemeVars`가 만든 `--mdx-*`를 host에 `applyThemeVars`로 세팅. `css-change`마다 재호출.
  - `onClose`: `root.unmount()`.
- **`MdxApp`**(함수 컴포넌트)
  - 상태를 **`Content`(마지막 정상 렌더)와 `error`로 분리**해 둔다 — 컴파일이 실패해도 직전
    렌더가 유지되어 화면이 깜빡이며 사라지지 않는다.
  - `useEffect([source])`: `evaluate(source, …)`로 재컴파일 → 성공 시 `setContent(Compiled)` +
    `setError(null)`, 실패 시 `setError(formatCompileError(err))`(Content는 유지).
  - **stale 응답 방지**: effect마다 `active` 플래그를 두고 cleanup에서 `active=false` — 이전
    소스의 늦은 컴파일 결과가 최신 렌더를 덮어쓰지 않게 한다.
  - 마크업: `mdx-preview-error`(배너) + `Content`(렌더) 또는 `mdx-preview-empty`("렌더 중…").

---

## 4. 왜 자체 컴파일하는가 (핵심 설계)

`@chanooda/mdx`의 `/react`가 완성된 `MdxContent`를 주지만, 그건 **비동기 컴파일 에러를 삼키고
`null`을 렌더**한다(라이브러리로선 합리적 기본값이나, 미리보기에선 "왜 안 보이지"만 남는다).

그래서 `MdxApp`이 **동일한 파이프라인을 직접 조립**한다:

| 조각 | 출처 | 역할 |
| --- | --- | --- |
| `evaluate` | `@mdx-js/mdx` | MDX 소스를 런타임 컴파일 |
| `remarkPlugins`, `rehypePrettyCodeOptions` | `@chanooda/mdx/config` | remark/rehype 설정 재사용 |
| `presentationalComponents` | `@chanooda/mdx/components` | HTML 태그 → 컴포넌트 매핑 |
| `GitHubRepo`, `XPost` | `@chanooda/mdx/react` | 패키지 제공 커스텀 컴포넌트 |
| `rehypePrettyCode` | (직접 rehype 플러그인으로) | 코드 하이라이트(shiki) |

`MdxContent`와 **같은 결과**를 내되 `evaluate`를 직접 호출하므로 `catch`에서 에러를 잡아
배너에 띄울 수 있다. **파이프라인을 바꿀 때는 `@chanooda/mdx`가 내부적으로 쓰는 옵션과
어긋나지 않는지 확인**한다 — 불일치하면 이 미리보기가 패키지 소비처(`MdxContent`)와 다르게 렌더된다.

`components` 맵은 `{ ...presentationalComponents, GitHubRepo, XPost }`로 조립되어 `<Content
components={components}/>`에 주입된다.

---

## 5. 데이터 흐름 (파일 → 화면)

1. `main.ts`가 두 이벤트를 구독한다:
   - **`active-leaf-change`** — 파일 전환 즉시 `syncActiveFile()`.
   - **`vault "modify"`** — 활성 파일이 디스크에 기록되면(자동 저장) `scheduleRefresh()`로
     **300ms 디바운스** 후 `syncActiveFile()`.
2. `syncActiveFile()`:
   - 열린 미리보기 뷰가 없으면 아무것도 안 함(early return).
   - 활성 파일이 `.mdx`가 아니면 → 모든 뷰에 `showPlaceholder`.
   - `.mdx`면 `vault.cachedRead`로 소스를 읽어 → 모든 뷰에 `setSource(source)`.
3. `MdxPreviewView.setSource` → `MdxApp`이 `useEffect`로 재컴파일·재렌더.
4. **`css-change`**(테마 전환) → 모든 뷰의 `refreshTheme()`로 `--mdx-*` 재적용.

> **편집 경로는 이 플러그인이 관여하지 않는다.** `.mdx`를 `markdown`으로 등록해 Obsidian 기본
> 에디터로 편집하고, 그 결과 `modify` 이벤트를 받아 미리보기만 갱신한다.

### 부수 명령/진입점 (`main.ts`)

- **리본 아이콘 / "MDX 미리보기 열기" 명령** → `activateView()`: 우측 사이드 리프에 뷰를
  열거나 기존 뷰를 reveal한 뒤 `syncActiveFile()`.
- **"새 MDX 파일 만들기" 명령** → `createMdxFile()`: Obsidian 기본 "새 노트"는 `.md`만
  만들므로 별도 제공. 활성 파일 폴더(없으면 루트)에 `제목 없는 MDX[ N].mdx`를 **중복 넘버링**으로
  만들고 열어 미리보기까지 띄운다. (순수 로직으로 분리돼 있지 않으니 이 함수 자체를 고친다.)

---

## 6. 테마 미러링 ([`theme.ts`](./src/theme.ts))

`MAP`이 Obsidian 변수 → `@chanooda/mdx`의 `--mdx-*`를 연결한다:

```
--mdx-background   ← --background-primary
--mdx-text-primary ← --text-normal
--mdx-accent       ← --interactive-accent
--mdx-border       ← --background-modifier-border
--mdx-radius       ← --radius-m
```

- `mdxThemeVars(read)` — 순수 함수. `read(obsidianVar)`가 **빈 값이면 그 변수를 생략**해서
  패키지 기본값이 남게 한다(테마에 없는 변수를 빈 문자열로 덮지 않기 위함).
- `applyThemeVars(el, vars)` — host 엘리먼트에 `style.setProperty`.
- 테마 변수를 추가/변경하면 `MAP`에 넣고 `theme.test.ts`에 케이스를 더한다. `refreshTheme`이
  같은 시그니처(`read` 주입)로 호출하는지 확인.

---

## 7. 에러 처리 3층

컴파일과 렌더는 실패 지점이 달라 계층을 나눠 잡는다:

| 층 | 언제 | 어디서 | 표시 |
| --- | --- | --- | --- |
| **컴파일 에러** | `evaluate`가 던짐(문법 오류 등) | `MdxApp`의 try/catch | `mdx-preview-error` 배너 + `formatCompileError` 문구, 직전 렌더 유지 |
| **렌더 런타임 예외** | 컴파일은 성공, 컴포넌트 렌더가 던짐 | `ErrorBoundary` | `mdx-preview-error`("렌더 오류: …"), 콘솔 로그 |
| **stale 결과** | 늦게 도착한 이전 소스의 컴파일 | `MdxApp`의 `active` 플래그 | 무시(덮어쓰지 않음) |

`formatCompileError`는 원본 메시지를 함께 노출해(어느 줄이 문제인지) 배너에 담는다.

---

## 8. 빌드 특이사항 (반드시 알아둘 것)

- **CSS 번들 → `styles.css`**: `main.ts`가 `@chanooda/mdx/styles.css`를 import하면 `@repo/config`의
  esbuild가 번들된 CSS를 `dist/styles.css`로 뽑는다(Obsidian이 자동으로 읽는 파일명). 새 CSS
  import를 추가해도 별도 등록 없이 같은 파이프라인을 탄다.
- **`moduleResolution: "bundler"` 를 플러그인 로컬 `tsconfig.json`에만 추가**했다. `@chanooda/mdx`가
  `/config`·`/components`·`/react` subpath `exports`를 쓰는데 이를 타입 레벨에서 해석하려면 필요.
  **공유 base(`@repo/config/tsconfig.json`)는 건드리지 않는다** — 이건 subpath exports를 쓰는 이
  플러그인만의 사정이라 각 플러그인에서 override하는 게 맞다.
- **번들 ~10MB**(React + shiki 하이라이터)는 의도된 트레이드오프. `manifest.json`의
  `isDesktopOnly: true`라 모바일은 애초에 대상이 아니다.

---

## 9. 설치 / 인증 ([루트 `.npmrc`])

`@chanooda/mdx`는 공개 npm이 아니라 **GitHub Packages**에 있다. 로컬 `pnpm install`이 되려면:

1. 루트 `.npmrc`가 `@chanooda:registry=https://npm.pkg.github.com` + `${GITHUB_AUTH_TOKEN}` 인증.
2. `read:packages` 권한 토큰을 환경변수 `GITHUB_AUTH_TOKEN`으로 셸(또는 `~/.npmrc`)에 설정.
3. CI는 워크플로 토큰(`packages: read`)으로 자동 인증.

---

## 10. 불변식 / 주의

1. **`.mdx` 판별은 `is-mdx-file.ts`의 `isMdxFile` 한 곳**이 유일한 지점. 대상 확장을 바꾸면 여기+테스트만.
2. **뷰당 React root는 하나.** `setSource`/`showPlaceholder`는 root를 새로 만들지 않고 `render`만
   다시 호출한다. root 생성/파기는 `onOpen`/`onClose`에만.
3. **컴파일 에러가 나도 `Content`(직전 정상 렌더)는 유지.** 이 분리를 없애면 편집 중 문법이 잠깐
   깨질 때마다 화면이 빈다.
4. **`active` 플래그로 stale 컴파일 무시** — effect cleanup에서 `active=false`. 제거하면 빠른 연속
   편집 시 이전 소스가 최신을 덮을 수 있다.
5. **미리보기 파이프라인은 `@chanooda/mdx`와 동기화**되어야 한다(§4). 패키지의 config/components/react
   export가 바뀌면 `MdxApp`도 갱신.
6. **`moduleResolution: "bundler"`는 플러그인 로컬 override**로 유지(공유 base로 올리지 않는다).
7. **데스크톱 전용**을 전제로 번들 크기를 허용한다. 모바일 지원이 필요해지면 번들 전략부터 재검토.

---

## 11. 흔한 작업별 진입점

| 하려는 것 | 손대는 곳 |
| --- | --- |
| 미리보기 대상 확장 판단 변경 | `is-mdx-file.ts`의 `isMdxFile` + 테스트 |
| 테마 변수 추가/변경 | `theme.ts`의 `MAP`/`mdxThemeVars` + 테스트. `refreshTheme` 시그니처 확인 |
| 컴파일 파이프라인(remark/rehype/컴포넌트) 변경 | `MdxApp.tsx` — `@chanooda/mdx` export와 정합 유지 |
| 컴파일 에러 배너 문구/포맷 | `format-error.ts`의 `formatCompileError` + 테스트 |
| 렌더 예외 처리 변경 | `ErrorBoundary.tsx` |
| "새 MDX 파일 만들기" 동작(위치/기본 이름/템플릿/넘버링) | `main.ts`의 `createMdxFile` |
| 갱신 트리거/디바운스 변경 | `main.ts`의 이벤트 구독 + `REFRESH_DEBOUNCE_MS` |
| CSS 추가 | `main.ts`에서 CSS import(자동으로 `dist/styles.css`로 번들) |

---

## 12. 테스트 · 빌드

```bash
pnpm --filter mdx-preview test          # vitest 1회 (환경 node)
pnpm --filter mdx-preview test --watch
pnpm --filter mdx-preview build         # tsc 타입체크 + esbuild 프로덕션 번들
pnpm --filter mdx-preview dev           # watch 빌드
```

- **단위 테스트는 순수 로직만**: `is-mdx-file`, `theme`(변수 매핑), `format-error`.
  React 컴파일/렌더(`MdxApp`)는 직접 테스트하지 않는다 — 순수 함수로 뽑아낸 부분만 검증 대상이다.
  `obsidian` import는 `src/__mocks__/obsidian.ts`로 alias.
- 완료 주장 전 반드시 `test`와 `build`(타입체크 포함)를 실제로 돌린다.
```
