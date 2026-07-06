# CLAUDE.md — mdx-preview

이 플러그인에서 작업할 때의 가이드. 루트 `CLAUDE.md`의 공통 규칙도 함께 따른다.
제품/사용 가이드는 `README.md` 참고.

## 한 줄 요약

`.mdx` 파일을 우측 사이드 패널에서 실시간으로 미리본다. `@chanooda/mdx`의 컴파일 파이프라인을
플러그인이 직접 호출해 렌더하므로, 컴파일 에러가 콘솔이 아니라 화면 배너로 보인다.

## 범위 (하지 않는 것)

- **데스크톱 전용**(`manifest.json`의 `isDesktopOnly: true`). React + `shiki` 번들 때문에 산출물이
  ~10MB로 커서 모바일은 애초에 고려하지 않는다.
- **`.mdx` 파일만** 대상. 일반 `.md`나 코드 블록 미리보기는 범위 밖이다(`is-mdx-file.ts`의
  `isMdxFile`이 유일한 판별 지점).

## 디렉터리 지도

```
src/
├── main.ts              Plugin 진입점. 확장자 등록, 뷰/리본/명령 등록, 이벤트 배선
├── MdxPreviewView.tsx    ItemView. React root 마운트, 테마 재적용, setSource/showPlaceholder
├── MdxApp.tsx            MDX 자체 컴파일(evaluate) + 렌더 + 컴파일 에러 상태
├── ErrorBoundary.tsx     렌더 중 런타임 예외 캐치(컴파일은 성공했지만 렌더가 던지는 경우)
├── format-error.ts       컴파일 에러 → 배너용 문자열 포맷
├── is-mdx-file.ts        TFile → .mdx 여부 판별(순수 함수)
├── theme.ts              vault 테마 변수 읽기 → --mdx-* 매핑(순수 함수) + DOM 적용
└── __mocks__/obsidian.ts 테스트용 obsidian 모킹
```

## 명령어

루트에서 turbo로 돌리는 게 기본이지만, 이 플러그인만 빠르게 보려면:

```bash
pnpm --filter mdx-preview test        # vitest 1회 실행
pnpm --filter mdx-preview test --watch
pnpm --filter mdx-preview build       # tsc 타입체크 + esbuild 프로덕션 번들
pnpm --filter mdx-preview dev         # watch 빌드
```

## 렌더링: 왜 자체 컴파일하는가

`@chanooda/mdx`는 `/react`에서 완성된 `MdxContent` 컴포넌트를 제공하지만, 그 컴포넌트는 내부에서
비동기 컴파일 에러를 삼키고 `null`을 렌더한다(라이브러리 소비처 기준으로는 합리적인 기본값이지만,
실시간 미리보기에서는 "왜 안 보이지"만 남고 원인을 알 수 없다).

그래서 `MdxApp.tsx`가 같은 파이프라인을 **직접** 조립한다:

- `@mdx-js/mdx`의 `evaluate` — MDX 소스를 런타임에 컴파일.
- `@chanooda/mdx/config`의 `remarkPlugins`, `rehypePrettyCodeOptions` — remark/rehype 설정을 그대로 재사용.
- `@chanooda/mdx/components`의 `presentationalComponents` — MDX가 렌더할 HTML 태그 매핑.
- `@chanooda/mdx/react`의 `GitHubRepo`, `XPost` — 패키지 제공 커스텀 컴포넌트.

즉 `@chanooda/mdx`의 `MdxContent`와 **동일한 파이프라인**이지만, `evaluate`를 직접 호출하므로
`catch`에서 컴파일 에러를 잡아 `formatCompileError`로 포맷해 배너(`mdx-preview-error`)에 띄운다.
에러가 나도 마지막으로 성공한 `Content`는 그대로 유지한다(깜빡이며 사라지지 않게).
파이프라인을 바꿀 때는 `@chanooda/mdx`가 내부적으로 쓰는 옵션과 어긋나지 않는지 확인한다 —
불일치하면 이 플러그인의 렌더 결과가 패키지 소비처(`MdxContent`)와 달라진다.

## 데이터 흐름

1. `main.ts`가 `active-leaf-change`(파일 전환)와 `vault "modify"`(자동 저장, 300ms 디바운스)를 구독해
   현재 활성 파일이 `.mdx`인지 `isMdxFile`로 판별한다.
2. `.mdx`면 `vault.cachedRead`로 소스를 읽어 열려 있는 모든 `MdxPreviewView`에 `setSource`로 밀어넣는다.
   아니면 `showPlaceholder`로 안내 문구를 띄운다.
3. `MdxPreviewView`는 React root에 `MdxApp`을 렌더한다. `MdxApp`의 `useEffect`가 소스 변경마다
   재컴파일(`evaluate`)하고, 언마운트/재실행 시 `active` 플래그로 stale 응답을 무시한다.
4. `workspace "css-change"`(테마 전환)마다 모든 미리보기 뷰의 `refreshTheme()`을 호출해
   `theme.ts`의 `mdxThemeVars`로 Obsidian CSS 변수를 다시 읽고 `--mdx-*`에 매핑한다.

## 빌드 특이사항

- **CSS 번들 → `styles.css`**: `@repo/config`의 esbuild가 번들된 CSS를 `dist/styles.css`로 뽑아낸다
  (Obsidian이 플러그인 로드 시 자동으로 읽는 파일명). `main.ts`가 `@chanooda/mdx/styles.css`를 import하는
  것도 이 경로로 흘러든다. 새 CSS import를 추가해도 별도 등록 없이 같은 파이프라인을 탄다.
- **`tsconfig.json`에 `moduleResolution: "bundler"`를 플러그인 로컬로 추가**했다(`@repo/config/tsconfig.json`
  공유 base는 건드리지 않음). `@chanooda/mdx`가 `/config`, `/components`, `/react` 같은 subpath
  `exports`를 쓰는데, 이걸 타입 레벨에서 해석하려면 `bundler` 리졸루션이 필요하다. 다른 플러그인에
  똑같이 적용하고 싶다면 base가 아니라 각 플러그인 `tsconfig.json`에서 override할 것 — 이 옵션이
  전체 base에 필요한 게 아니라 subpath exports를 쓰는 이 플러그인만의 사정이기 때문.
- 번들 크기(~10MB, React + shiki 하이라이터 포함)는 의도된 트레이드오프다. 데스크톱 전용이라 문제 없음.

## 설치 / 인증 (필수)

`@chanooda/mdx`는 npm 공개 레지스트리가 아니라 **GitHub Packages**에 있다. 로컬에서
`pnpm install`을 돌리려면:

1. 저장소 루트 `.npmrc`가 `@chanooda:registry=https://npm.pkg.github.com`로 스코프를 매핑하고
   `${GITHUB_AUTH_TOKEN}`으로 인증한다.
2. `read:packages` 권한을 가진 GitHub 토큰을 환경변수 `GITHUB_AUTH_TOKEN`으로 셸(또는 `~/.npmrc`)에
   설정해 둬야 `pnpm install`이 이 패키지를 내려받을 수 있다.
3. CI는 워크플로에 주입된 토큰(`packages: read` 권한)으로 자동 인증한다. 루트 `CLAUDE.md`의
   "명령어" 섹션도 함께 참고.

## 테스트

- `pnpm --filter mdx-preview test`(vitest, `node` 환경). Obsidian API는 `src/__mocks__/obsidian.ts`로 모킹.
- 순수 로직만 단위 테스트로 커버한다: `is-mdx-file.ts`, `theme.ts`(변수 매핑), `format-error.ts`.
  React 컴파일/렌더(`MdxApp`)는 직접 테스트하지 않는다 — 순수 함수로 뽑아낸 부분만 검증 대상.
- 새 판별 분기나 테마 변수를 추가하면 같은 폴더의 `*.test.ts`에 케이스를 더한다.

## 자주 하는 작업

- **미리보기 대상 확장 판단 변경** → `is-mdx-file.ts`의 `isMdxFile` + 테스트.
- **테마 변수 추가/변경** → `theme.ts`의 `mdxThemeVars`/`applyThemeVars` + 테스트. `MdxPreviewView.refreshTheme`이
  같은 시그니처로 호출하는지 확인.
- **컴파일 파이프라인(remark/rehype/컴포넌트) 변경** → `MdxApp.tsx`. `@chanooda/mdx`의 `/config`,
  `/components`, `/react` export가 바뀌면 여기서 갱신해야 패키지 소비처와 렌더가 어긋나지 않는다.
- **에러 배너 문구/포맷 변경** → `format-error.ts`의 `formatCompileError` + 테스트.
- **"새 MDX 파일 만들기" 동작 변경**(생성 위치, 기본 이름/템플릿, 중복 이름 넘버링) → `main.ts`의
  `createMdxFile`. 순수 로직으로 뽑혀 있지 않으니 이 함수 자체를 직접 고친다.
