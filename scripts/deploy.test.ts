import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "deploy.mjs");

// 실제 vault를 건드리지 않게 저장소와 ontology를 나란히 둔 임시 폴더에서 돌린다.
function workspace() {
	const base = mkdtempSync(join(tmpdir(), "deploy-"));
	const repo = join(base, "obsidian-plugin");
	const plugin = join(repo, "plugins", "sample");
	mkdirSync(join(plugin, "dist"), { recursive: true });
	writeFileSync(join(plugin, "manifest.json"), JSON.stringify({ id: "sample" }));
	mkdirSync(join(repo, "scripts"));
	cpSync(SCRIPT, join(repo, "scripts", "deploy.mjs"));
	const installed = join(base, "ontology", "vault", ".obsidian", "plugins", "sample");
	mkdirSync(installed, { recursive: true });
	writeFileSync(join(installed, "data.json"), "{}");
	mkdirSync(join(base, "test-vault"));
	const run = (vault: string) =>
		spawnSync("node", [join(repo, "scripts", "deploy.mjs")], {
			env: { ...process.env, OBSIDIAN_VAULT: vault },
		}).status;
	return { base, installed, run };
}

describe("deploy", () => {
	it("실제 vault는 막고 설정을 지우지 않는다", () => {
		const { base, installed, run } = workspace();
		expect(run(join(base, "ontology", "vault"))).toBe(1);
		expect(existsSync(join(installed, "data.json"))).toBe(true);
	});

	it("심볼릭 링크로 돌아가도 막는다", () => {
		const { base, installed, run } = workspace();
		symlinkSync(join(base, "ontology", "vault"), join(base, "alias"));
		expect(run(join(base, "alias"))).toBe(1);
		expect(existsSync(join(installed, "data.json"))).toBe(true);
	});

	it("테스트 vault에는 연결한다", () => {
		const { base, run } = workspace();
		expect(run(join(base, "test-vault"))).toBe(0);
		const link = join(base, "test-vault", ".obsidian", "plugins", "sample");
		expect(lstatSync(link).isSymbolicLink()).toBe(true);
	});
});
