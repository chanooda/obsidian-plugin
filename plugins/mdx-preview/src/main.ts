import "@chanooda/mdx/styles.css";
import { Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import {
	MdxPreviewView,
	VIEW_TYPE_MDX_PREVIEW,
} from "./MdxPreviewView";
import { isMdxFile } from "./is-mdx-file";

const REFRESH_DEBOUNCE_MS = 300;

export default class MdxPreviewPlugin extends Plugin {
	private refreshTimer: number | null = null;

	async onload() {
		// .mdx를 마크다운 에디터로 열 수 있게 등록(이미 등록돼 있으면 무시).
		try {
			this.registerExtensions(["mdx"], "markdown");
		} catch (err) {
			console.warn("[mdx-preview] .mdx 확장자 등록 실패", err);
		}

		this.registerView(
			VIEW_TYPE_MDX_PREVIEW,
			(leaf) => new MdxPreviewView(leaf),
		);

		this.addRibbonIcon("file-code", "MDX 미리보기 열기", () => {
			void this.activateView();
		});
		this.addCommand({
			id: "open-mdx-preview",
			name: "MDX 미리보기 열기",
			callback: () => void this.activateView(),
		});
		// Obsidian 기본 "새 노트"는 .md만 만들므로, .mdx 생성 명령을 따로 제공한다.
		this.addCommand({
			id: "create-mdx-file",
			name: "새 MDX 파일 만들기",
			callback: () => void this.createMdxFile(),
		});

		// 활성 파일 전환 시 즉시 반영.
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () =>
				this.syncActiveFile(),
			),
		);
		// 자동 저장(디스크 기록) 시 갱신 — 300ms 디바운스.
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				const active = this.app.workspace.getActiveFile();
				if (file instanceof TFile && active?.path === file.path) {
					this.scheduleRefresh();
				}
			}),
		);
		// 테마 변경 시 --mdx-* 재적용.
		this.registerEvent(
			this.app.workspace.on("css-change", () => {
				for (const leaf of this.app.workspace.getLeavesOfType(
					VIEW_TYPE_MDX_PREVIEW,
				)) {
					const view = leaf.view;
					if (view instanceof MdxPreviewView) view.refreshTheme();
				}
			}),
		);
	}

	onunload() {
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
	}

	// 활성 파일 폴더(없으면 vault 루트)에 새 .mdx를 만들어 열고 미리보기까지 띄운다.
	private async createMdxFile() {
		const parent = this.app.workspace.getActiveFile()?.parent;
		const dir = parent && parent.path !== "/" ? `${parent.path}/` : "";
		let path = `${dir}제목 없는 MDX.mdx`;
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) {
			path = `${dir}제목 없는 MDX ${i}.mdx`;
		}
		try {
			const file = await this.app.vault.create(path, "# 제목\n\n");
			await this.app.workspace.getLeaf(true).openFile(file);
			void this.activateView();
		} catch (err) {
			console.error("[mdx-preview] .mdx 파일 생성 실패", err);
			new Notice("MDX 파일을 만들지 못했습니다.");
		}
	}

	private async activateView() {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE_MDX_PREVIEW)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) {
				new Notice("사이드 패널을 열 수 없습니다.");
				return;
			}
			leaf = right;
			await leaf.setViewState({
				type: VIEW_TYPE_MDX_PREVIEW,
				active: true,
			});
		}
		workspace.revealLeaf(leaf);
		this.syncActiveFile();
	}

	private scheduleRefresh() {
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			this.syncActiveFile();
		}, REFRESH_DEBOUNCE_MS);
	}

	// 현재 활성 파일을 열려 있는 모든 미리보기 뷰에 반영.
	private async syncActiveFile() {
		const views = this.app.workspace
			.getLeavesOfType(VIEW_TYPE_MDX_PREVIEW)
			.map((leaf: WorkspaceLeaf) => leaf.view)
			.filter((v): v is MdxPreviewView => v instanceof MdxPreviewView);
		if (views.length === 0) return;

		const file = this.app.workspace.getActiveFile();
		if (!isMdxFile(file)) {
			for (const view of views)
				view.showPlaceholder("미리보기할 .mdx 파일을 여세요.");
			return;
		}
		const source = await this.app.vault.cachedRead(file as TFile);
		for (const view of views) view.setSource(source);
	}
}
