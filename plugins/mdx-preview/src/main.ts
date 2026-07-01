import "@chanooda/mdx/styles.css";
import { Notice, Plugin } from "obsidian";

export default class MdxPreviewPlugin extends Plugin {
	async onload() {
		this.addRibbonIcon("file-code", "MDX 미리보기", () => {
			new Notice("MDX 미리보기 (준비 중)");
		});
	}

	onunload() {}
}
