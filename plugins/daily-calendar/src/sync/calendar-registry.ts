import type { CalendarRef, Provider } from "../types";

/** 사용자에게 보여줄 provider 라벨(이름 충돌 시 접미사). */
export function providerLabel(provider: Provider): string {
	return provider === "google" ? "Google" : "iCloud";
}

/**
 * 한 provider의 새 캘린더 목록을 기존 목록에 병합한다(순수 함수).
 * - 다른 provider의 캘린더는 그대로 보존한다(iCloud discover가 Google 목록을 지우지 않게).
 * - 같은 provider는 새 목록으로 교체하되 syncToken은 id로 이어받는다.
 * - 다른 provider에 같은 이름이 있으면 접미사(예: "업무 (Google)")를 붙여 구분한다
 *   — 노트의 [캘린더] 태그·기본 캘린더 드롭다운에서 소속이 모호해지지 않게.
 */
export function mergeDiscoveredCalendars(
	existing: CalendarRef[],
	discovered: CalendarRef[],
	provider: Provider,
): CalendarRef[] {
	const others = existing.filter((c) => c.provider !== provider);
	const prev = new Map(
		existing.filter((c) => c.provider === provider).map((c) => [c.id, c]),
	);
	const otherNames = new Set(others.map((c) => c.name));

	const merged = discovered.map((c) => {
		const name = otherNames.has(c.name)
			? `${c.name} (${providerLabel(provider)})`
			: c.name;
		return { ...c, name, syncToken: prev.get(c.id)?.syncToken ?? c.syncToken };
	});
	return [...others, ...merged];
}
