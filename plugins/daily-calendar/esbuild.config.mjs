import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { existsSync } from "fs";
import { createPluginBuild } from "@repo/config/esbuild";

const pluginDir = dirname(fileURLToPath(import.meta.url));
const production = process.argv[2] === "production";

// Google OAuth client id/secret은 소스에 두지 않고 빌드 시 주입한다.
// 로컬: 루트 .env(gitignore됨)에서 읽는다. CI: GitHub Secret을 env로 넘긴다.
// 값이 없으면 빈 문자열로 치환되어 "사용자가 설정에서 직접 입력" 방식으로 폴백된다.
const rootEnv = join(pluginDir, "../../.env");
if (existsSync(rootEnv)) {
	try {
		process.loadEnvFile(rootEnv);
	} catch {
		// Node <20.12 등 loadEnvFile 미지원 시 무시(셸 env로 넘어온 값만 사용).
	}
}

await createPluginBuild({
	pluginDir,
	production,
	define: {
		"process.env.GOOGLE_CLIENT_ID": JSON.stringify(process.env.GOOGLE_CLIENT_ID ?? ""),
		// 정식 이름은 GOOGLE_CLIENT_SECRET. 기존 .env의 GOOGLE_SECRET도 폴백으로 받는다.
		"process.env.GOOGLE_CLIENT_SECRET": JSON.stringify(
			process.env.GOOGLE_CLIENT_SECRET ?? process.env.GOOGLE_SECRET ?? "",
		),
	},
});
