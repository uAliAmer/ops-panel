/**
 * A colleague's card, one for the whole app.
 *
 * Any face (chat author, seen-by, typing) calls `profile.show(id, name)`;
 * ProfileSheet, mounted once in the layout, draws it. «رسالة خاصة» on the card
 * hands a DM request to ChatChip through `profile.dm`, which opens it and
 * clears it.
 */
class Profile {
	id = $state<string | null>(null);
	name = $state('');
	dm = $state<{ id: string; name: string } | null>(null);

	show(id: string | null | undefined, name?: string | null) {
		if (!id) return;
		this.id = id;
		this.name = name ?? '';
	}
	close() {
		this.id = null;
	}
	message(id: string, name: string) {
		this.id = null;
		this.dm = { id, name };
	}
}

export const profile = new Profile();
