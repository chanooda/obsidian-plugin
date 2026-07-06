/** 로컬(Obsidian)에서 생성한 일정 uid의 접미사. 이 접미사 유무로 origin을 판정한다. */
export const LOCAL_UID_SUFFIX = "@daily-calendar";

/**
 * uid가 Obsidian에서 생성된(local-origin) 일정인지 판정한다.
 * 외부 앱(iCloud 등)에서 만든 일정은 자체 uid를 그대로 쓰므로 이 접미사가 없다.
 * origin을 별도로 저장하지 않고 uid만으로 판정하므로 기기 간·마이그레이션 없이 일관된다.
 */
export function isLocalOrigin(uid: string): boolean {
	return uid.endsWith(LOCAL_UID_SUFFIX);
}
