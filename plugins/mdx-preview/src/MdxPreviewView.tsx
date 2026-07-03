import { ItemView, type WorkspaceLeaf } from "obsidian";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import MdxApp from "./MdxApp";
import { ErrorBoundary } from "./ErrorBoundary";
import { applyThemeVars, mdxThemeVars } from "./theme";

export const VIEW_TYPE_MDX_PREVIEW = "mdx-preview-view";

export class MdxPreviewView extends ItemView {
	private root: Root | null = null;
	private host!: HTMLElement;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType() {
		return VIEW_TYPE_MDX_PREVIEW;
	}

	getDisplayText() {
		return "MDX 미리보기";
	}

	getIcon() {
		return "file-code";
	}

	async onOpen() {
		this.host = this.contentEl.createDiv({ cls: "mdx-preview-host" });
		this.refreshTheme();
		this.root = createRoot(this.host);
		this.showPlaceholder("미리보기할 .mdx 파일을 여세요.");
	}

	async onClose() {
		this.root?.unmount();
		this.root = null;
	}

	// vault 테마 변수를 --mdx-*로 미러링. css-change 시 다시 호출된다.
	refreshTheme() {
		if (!this.host) return;
		const read = (name: string) =>
			getComputedStyle(document.body).getPropertyValue(name);
		applyThemeVars(this.host, mdxThemeVars(read));
	}

	setSource(source: string) {
		this.root?.render(
			<StrictMode>
				<ErrorBoundary>
					<MdxApp source={source} />
				</ErrorBoundary>
			</StrictMode>,
		);
	}

	showPlaceholder(message: string) {
		this.root?.render(
			<div className="mdx-preview-placeholder">{message}</div>,
		);
	}
}
