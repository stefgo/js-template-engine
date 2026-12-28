/** Longer than any kind; comparing takes the length of the kind times that of the pattern. */
const MAX_PATTERN_LENGTH = 200;

/**
 * Whether a dotted kind, such as `job.failed`, matches a pattern: `job.*` matches every kind
 * below `job.`, and anything without `*` has to match exactly.
 *
 * Compared piece by piece, not as a regular expression: with several stars that would try
 * every way to divide the text among them, and a long kind could keep a server busy for
 * minutes. Taking the first place a piece fits is enough, as a star stands for anything.
 * A pattern of more than 200 characters matches nothing.
 */
export function matchesKindPattern(kind: string, pattern: string): boolean {
    if (pattern.length > MAX_PATTERN_LENGTH) return false;
    const [head, ...pieces] = pattern.split("*");
    const tail = pieces.pop();
    if (tail === undefined) return kind === pattern;
    if (!kind.startsWith(head)) return false;
    let at = head.length;
    for (const piece of pieces) {
        const found = kind.indexOf(piece, at);
        if (found < 0) return false;
        at = found + piece.length;
    }
    return kind.length - tail.length >= at && kind.endsWith(tail);
}
