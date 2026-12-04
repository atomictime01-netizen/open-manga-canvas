/**
 * Content check run before any credits are charged.
 *
 * The built-in rule is deliberately tiny: it only refuses sexual content involving minors.
 * Plug a real classifier in with `setModerator`.
 */

export type ModerationResult = { ok: true } | { ok: false; reason: string };

export type Moderator = (text: string) => ModerationResult | Promise<ModerationResult>;

const MINOR_TERMS =
	/\b(child|children|kid|kids|minor|minors|underage|under-age|preteen|pre-teen|toddler|infant|loli|lolicon|shota|shotacon|schoolgirl|schoolboy|(?:[1-9]|1[0-7])[\s-]*(?:yo|y\/o|years?[\s-]*old))\b/i;

const SEXUAL_TERMS =
	/\b(nude|naked|nsfw|sex|sexual|sexy|erotic|porn|pornographic|hentai|explicit|lewd|topless|genitals?|nipples?|undress(?:ed|ing)?|fetish|aroused|orgasm)\b/i;

export const defaultModerator: Moderator = (text) => {
	if (MINOR_TERMS.test(text) && SEXUAL_TERMS.test(text)) {
		return { ok: false, reason: 'Sexual content involving minors is not allowed.' };
	}
	return { ok: true };
};

let active: Moderator = defaultModerator;

/** Replace the moderation rule. Returns the previous one. */
export function setModerator(moderator: Moderator): Moderator {
	const previous = active;
	active = moderator;
	return previous;
}

/** Check every piece of user text in a request as one unit. */
export async function moderate(...texts: Array<string | undefined | null>): Promise<ModerationResult> {
	const joined = texts.filter((t): t is string => typeof t === 'string' && t.trim() !== '').join('\n');
	if (!joined) return { ok: true };
	return active(joined);
}
