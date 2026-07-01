# mdx-preview: @chanooda/mdx로 .mdx 파일 사이드 패널 미리보기

## 배경

- `@chanooda/mdx`는 Next.js(RSC)와 순수 React(SPA) 양쪽에서 MDX를 렌더하는 컴포넌트
  모음이다. **GitHub Packages**에 게시되어 있어 설치 시 `.npmrc` + 인증 토큰이 필요하다.
- `/react` 어댑터(`MdxContent`)는 브라우저에서 `@mdx-js/mdx`로 MDX를 **런타임 컴파일**하는
  `"use client"` 컴포넌트다. Obsidian(Electron/브라우저) 환경에 맞는 렌더 경로다.
- 스타일은 자급자족 CSS(`@chanooda/mdx/styles.css`) + `--mdx-*` CSS 변수 테마링이라
  소비자 Tailwind 설정에 의존하지 않는다.
- 목표: vault의 `.mdx` 파일을 편집하면서 **오른쪽 사이드 패널**에서 렌더 결과를 보는 플러그인.

## 결정 사항

- **미리보기 형태**: 사이드 패널 미리보기(커스텀 `ItemView`). 리본/커맨드로 연다.
- **동기화**: `vault.on("modify")` 기준. Obsidian 자동 저장이 자연스러운 디바운스 역할을 하고,
  추가로 300ms 디바운스를 건다. 키 입력마다 재컴파일(`editor-change`)은 하지 않는다
  (런타임 컴파일 비용 + 입력 중간의 깨진 MDX에서 에러 번쩍임 방지).
- **대상 노트**: `.mdx` 확장자 파일 전용. `registerExtensions(["mdx"], "markdown")`으로
  Obsidian이 `.mdx`를 마크다운 에디터로 열게 한다.
- **플랫폼**: 데스크톱 전용(`isDesktopOnly: true`). React 런타임 + shiki 등 무거운 번들.
- **렌더 경로**: `@mdx-js/mdx`의 `evaluate` + `@chanooda/mdx`의 `/config`·`/components`·
  `/react` 컴포넌트로 `MdxContent`와 동일한 파이프라인을 직접 구성한다(에러 표면화 목적,
  아래 책임 분리 참조). 런타임 eval 가능 여부는 구현 첫 단계에서 스파이크로 확인한다(리스크 참조).
- **빌드**: CLAUDE.md 규칙대로 플러그인에서 빌드 설정을 포크하지 않고 `@repo/config`를 최소 확장.

## 아키텍처

### 파일 구조

```
plugins/mdx-preview/
├── manifest.json          # id: mdx-preview, isDesktopOnly: true
├── package.json           # deps: @chanooda/mdx, @mdx-js/mdx, react, react-dom
├── tsconfig.json          # extends @repo/config + "jsx": "react-jsx"
├── esbuild.config.mjs     # 기존 플러그인과 동일 (createPluginBuild)
└── src/
    ├── main.ts            # 진입점: 등록/이벤트/디바운스 (I/O·수명주기)
    ├── MdxPreviewView.tsx # ItemView — React root 마운트/언마운트 (경계)
    ├── MdxApp.tsx         # <MdxContent source> + ErrorBoundary + Suspense (순수 렌더)
    ├── theme.ts           # Obsidian 테마 → --mdx-* 변수 매핑 (순수 함수)
    ├── theme.test.ts      # theme.ts 단위 테스트
    └── __mocks__/obsidian.ts
```

### 책임 분리 (순수 로직 / I/O 경계)

- **`main.ts`** — I/O·수명주기만. 확장자/뷰/커맨드 등록, `vault.on("modify")`·
  `active-leaf-change` 구독, 300ms 디바운스 후 `cachedRead(file)` → 뷰에 소스 전달.
  리본 아이콘 + "MDX 미리보기 열기" 커맨드로 오른쪽 사이드바에 뷰 leaf를 활성화.
- **`MdxPreviewView`** — Obsidian ↔ React 경계. `createRoot(container)`로 마운트,
  `setSource(src)`로 재렌더, `onClose`에서 `root.unmount()`. 컨테이너에 `--mdx-*` 변수 적용.
- **`MdxApp`** — 순수 렌더. `@mdx-js/mdx`의 `evaluate`로 소스를 직접 컴파일한다
  (패키지의 `/config` 플러그인 + `/components`의 `presentationalComponents` +
  `/react`의 `GitHubRepo`·`XPost` 컴포넌트 맵 사용 — `/react`의 `MdxContent`와 동일
  파이프라인). try/catch로 컴파일 에러를 잡아 **에러 배너**를 표시하되 **마지막 정상 렌더는
  유지**한다. `MdxContent`를 직접 쓰지 않는 이유: 그 내부는 async `useEffect`에서 컴파일하며
  실패 시 조용히 `null`을 렌더해(에러를 표면화하지 않음) 라이브 프리뷰에 부적합하고,
  ErrorBoundary도 async 에러를 잡지 못한다. 컴포넌트 렌더 단계 에러(임베드 등) 대비로
  ErrorBoundary는 별도로 감싼다.
- **`theme.ts`** — Obsidian CSS 변수(`--background-primary`, `--text-normal`,
  `--interactive-accent`, `--background-modifier-border`, `--radius-m`) → `--mdx-*` 변수
  매핑을 반환하는 순수 함수. 라이트/다크 테마를 따라가게 한다.

### 데이터 흐름

```
edit .mdx → (자동저장) vault "modify" → debounce 300ms
  → cachedRead(file) → view.setSource(src)
  → root.render(<MdxApp source=src/>) → MdxContent 런타임 컴파일 → DOM
active-leaf-change / file-open
  → 활성 파일이 .mdx면 즉시 setSource, 아니면 placeholder
css-change → theme.ts로 --mdx-* 재계산 후 컨테이너에 재적용
```

## 빌드 변경 (`@repo/config` 최소 확장)

플러그인에서 빌드 설정을 복제·분기하지 않는다(CLAUDE.md). `esbuild.base.mjs`를 일반적으로 확장:

- **CSS 출력 → styles.css**: `import "@chanooda/mdx/styles.css"`가 있으면 esbuild가
  `dist/main.css`를 생성한다. `onEnd`(및 dev watch)에서 `dist/main.css`가 있으면
  `dist/styles.css`로 복사한다(Obsidian이 `styles.css`를 자동 로드). CSS import이 없는
  기존 플러그인(daily-calendar, hello-world)에는 영향 없음.
- **JSX**: 플러그인 `tsconfig.json`에 `"jsx": "react-jsx"`를 두면 esbuild가 tsconfig에서
  읽어 automatic runtime으로 변환한다. base 변경 불필요.
- React/react-dom/@chanooda/mdx/@mdx-js/mdx/shiki 등은 external 목록(OBSIDIAN_EXTERNALS)에
  없으므로 그대로 번들된다.

## 설치 / 인증 (GitHub Packages)

- 모노레포 루트에 `.npmrc` 추가. 토큰이 아닌 **env 참조**라 커밋 안전:

  ```ini
  @chanooda:registry=https://npm.pkg.github.com
  //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
  ```

- 로컬: `read:packages` 권한 PAT를 `GITHUB_TOKEN` 환경변수로 두어야 `pnpm install` 성공.
- CI(`.github/workflows/deploy-vault.yml`): job에 `permissions: packages: read` 추가,
  install 스텝에 `GITHUB_TOKEN`(Actions 기본 토큰) 전달. 동일 소유자 패키지라 기본 토큰으로
  읽기 가능해야 한다(구현 시 확인).

## 에러 처리

- MDX 컴파일 실패 → `MdxApp`의 try/catch가 잡아 패널 상단에 **에러 배너**(한국어 안내 +
  원본 메시지)를 띄우고, **마지막 정상 렌더는 그대로 유지**한다. 유효 소스가 들어오면 배너가
  사라지고 새 렌더로 갱신. (첫 입력부터 에러면 배너만 표시.)
- 컴포넌트 렌더 단계 에러(임베드 실패 등) → ErrorBoundary가 패널 안에 표시(크래시 방지).
- 활성 파일 없음/`.mdx` 아님 → "미리보기할 .mdx 파일을 여세요" placeholder.
- `.mdx` 확장자가 이미 다른 플러그인에 등록된 경우 → 등록 실패를 잡아 Notice로 안내하고 계속 진행.

## 테스트

- `theme.ts`(변수 매핑), `.mdx` 판별 등 순수 로직은 vitest 단위 테스트(`node` 환경,
  `src/__mocks__/obsidian.ts` alias).
- React/`MdxContent` 렌더 자체는 I/O 경계라 단위 테스트에서 제외(수동 검증).
- 완료 주장 전 `pnpm --filter mdx-preview test`와 `build`(타입체크 포함)를 실제로 실행.

## 리스크 (구현 중 검증)

1. **런타임 eval** — `@mdx-js/mdx`가 컴파일된 MDX를 `new Function`으로 평가한다. Obsidian
   Electron에서 CSP가 이를 막지 않는지 **구현 첫 단계 스파이크**로 확인한다. 막히면 `/react`
   대신 다른 렌더 경로(예: 사전 컴파일)를 재설계해야 한다.
2. **번들 크기** — shiki + React로 `main.js`가 수 MB. 데스크톱 전용이라 수용.
3. **`.mdx` 확장자 등록 충돌** — 다른 플러그인이 이미 등록한 경우 대비(에러 처리 참조).
4. **모노레포 첫 React 도입** — react/react-dom/@types 추가. 기존 플러그인 빌드에 영향 없는지
   확인(external 아님, tsconfig는 플러그인별).

## 범위 밖 (YAGNI)

- 일반 `.md` 노트 / 코드블록(```mdx) 렌더링.
- 키 입력마다 실시간 렌더(`editor-change`).
- 모바일 지원.
- 커스텀 MDX 컴포넌트 사용자 등록/확장 API.
