/**
 * 빌드 시 주입되는 내장 Google OAuth 자격증명.
 *
 * `esbuild.config.mjs`의 `define`이 `process.env.GOOGLE_CLIENT_ID/SECRET`을
 * 빌드 시점의 문자열 리터럴로 치환한다(소스·저장소엔 값이 남지 않는다).
 * 값의 출처: 로컬은 루트 `.env`, CI는 GitHub Secret.
 *
 * 주입값이 없으면 빈 문자열이 되어, 사용자가 설정에서 직접 입력하는
 * 방식(BYO)으로 자연스럽게 폴백된다. 데스크톱 OAuth는 public client라
 * client secret이 기밀이 아니지만(RFC 8252), 번들이 담긴 배포 저장소는
 * private로 유지한다.
 *
 * 테스트(vitest)에는 esbuild define이 없으므로 `process.env`를 그대로 읽어
 * 대개 빈 문자열이 된다(폴백 경로가 테스트된다).
 */
export const BUILTIN_GOOGLE_CLIENT_ID: string = process.env.GOOGLE_CLIENT_ID ?? "";
export const BUILTIN_GOOGLE_CLIENT_SECRET: string = process.env.GOOGLE_CLIENT_SECRET ?? "";
