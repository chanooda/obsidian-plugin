import { cpSync, lstatSync, mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "deploy.mjs");

// 진짜 vault를 건드리지 않게 임시 폴더에서 돌린다.
function workspace() {
	const base = mkdtempSync(join(tmpdir(), "deploy-"));
	const repo = join(base, "obsidian-plugin");
	const plugin = join(repo, "plugins", "sample");
	mkdirSync(join(plugin, "dist"), { recursive: true });
	writeFileSync(join(plugin, "manifest.json"), JSON.stringify({ id: "sample" }));
	mkdirSync(join(repo, "scripts"));
	cpSync(SCRIPT, join(repo, "scripts", "deploy.mjs"));
	mkdirSync(join(base, "test-vault"));
	const run = (vault: string) =>
		spawnSync("node", [join(repo, "scripts", "deploy.mjs")], {
			env: { ...process.env, OBSIDIAN_VAULT: vault },
		}).status;
	return { base, run };
}

describe("deploy", () => {
	it("테스트 vault에는 연결한다", () => {
		const { base, run } = workspace();
		expect(run(join(base, "test-vault"))).toBe(0);
		const link = join(base, "test-vault", ".obsidian", "plugins", "sample");
		expect(lstatSync(link).isSymbolicLink()).toBe(true);
	});
});
