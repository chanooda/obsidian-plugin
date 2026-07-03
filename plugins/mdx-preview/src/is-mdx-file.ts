// 미리보기 대상은 .mdx 확장자 파일 전용.
export function isMdxFile(file: { extension: string } | null): boolean {
	return file?.extension === "mdx";
}
