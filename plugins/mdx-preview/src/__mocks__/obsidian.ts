/** 단위 테스트용 obsidian 패키지 최소 스텁. */

export class Notice {
	constructor(public message: string) {}
}

export class TFile {
	constructor(
		public path: string,
		public extension = "md",
		public basename = "",
	) {}
}
