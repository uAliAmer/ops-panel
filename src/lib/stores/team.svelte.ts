/**
 * The team, for order assignment (docs/ORDER_ASSIGNMENT_PLAN.md): everyone who
 * can hold an order, who is on, who has paused, and whether the auto-assigner
 * runs. One copy for the whole app — the cards' faces, the handover popover,
 * the header's face and the profile card all read it.
 *
 * Kept fresh the way every live list here is (CLAUDE.md, «The socket replays
 * nothing»): the socket's team_updated and reconnect, the window coming back
 * into focus, and a 60s poll while the panel is in front.
 */
import { api, type Team, type TeamMember } from '$lib/api';
import { socketStore } from '$lib/stores/socket.svelte';

const POLL_MS = 60_000;

class TeamStore {
	data = $state<Team | null>(null);
	#started = false;
	#loading: Promise<void> | null = null;

	get people(): TeamMember[] {
		return this.data?.people ?? [];
	}
	get me(): TeamMember | null {
		return this.data?.me ?? null;
	}
	/** Is the auto-assigner on? Decides who hears the loud new-order sound. */
	get auto(): boolean {
		return this.data?.auto ?? false;
	}
	/**
	 * Does the turn reach every order? Only then is the loud new-order sound the
	 * holder's alone. Auto on with a branch whose turn is empty or all paused
	 * leaves its orders with no person — and they must still ring for everyone,
	 * or a storefront order lands in silence.
	 */
	get turnCovers(): boolean {
		if (!this.auto || !this.branches.length) return false;
		return this.branches.every((b) => this.people.some((p) => p.branch === b.key && p.rotation && !p.paused));
	}
	get branches() {
		return this.data?.branches ?? [];
	}

	person(id: string | null | undefined): TeamMember | null {
		if (!id) return null;
		return this.people.find((p) => p.id === id) ?? null;
	}

	/** «عكد», «بابلون» — the first word of the branch's name. */
	branchShort(key: string | null | undefined): string {
		if (!key) return '';
		return this.branches.find((b) => b.key === key)?.short ?? key;
	}

	/** The people of one branch, in the order the turn walks. */
	inBranch(key: string): TeamMember[] {
		return this.people.filter((p) => p.branch === key);
	}

	load(): Promise<void> {
		this.#loading ??= api
			.getTeam()
			.then((res) => {
				if (res.success && res.data) this.data = res.data;
			})
			.catch(() => {
				/* faces fall back to what the order itself carries */
			})
			.finally(() => {
				this.#loading = null;
			});
		return this.#loading;
	}

	/** Start keeping it fresh; safe to call more than once. */
	start(): () => void {
		if (this.#started) return () => {};
		this.#started = true;
		void this.load();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void this.load();
		}, POLL_MS);
		const onFocus = () => void this.load();
		window.addEventListener('focus', onFocus);
		const offTeam = socketStore.onTeamChange(() => void this.load());
		const offReconnect = socketStore.onReconnect(() => void this.load());
		return () => {
			this.#started = false;
			clearInterval(timer);
			window.removeEventListener('focus', onFocus);
			offTeam();
			offReconnect();
		};
	}

	/** An order moved between two people: their counts follow at once. */
	moved(fromId: string | null | undefined, toId: string | null | undefined) {
		if (!this.data || fromId === toId) return;
		for (const p of this.data.people) {
			if (p.id === fromId) p.open = Math.max(0, p.open - 1);
			if (p.id === toId) p.open += 1;
		}
	}

	/** My own switch flipped: the faces say so before the next poll. */
	setMyPaused(paused: boolean) {
		const me = this.data?.me;
		if (!me) return;
		me.paused = paused;
		const row = this.person(me.id);
		if (row) row.paused = paused;
	}
}

export const team = new TeamStore();
