/**
 * JSON templates with `{{path}}` placeholders, filled in on the *parsed* tree, never as text.
 *
 * What a context carries -- an error message, a hostname -- is put into the tree as a value,
 * so a quote or a brace in it cannot break the JSON or smuggle in keys of its own, and nothing
 * in a template is ever executed.
 *
 * - A string that is nothing but one placeholder, `"{{event.data}}"`, becomes the value
 *   itself, with its type: a number stays a number, an object an object, a missing value null.
 * - A placeholder inside a longer string is written as text: a missing value as "", an object
 *   as its JSON.
 * - A `{{` that is not closed is an error; `{{'{{'}}` writes the braces themselves.
 * - Filters follow the path and can be chained: `default(<literal>)` stands in for a value that
 *   is missing, null or "", `join(", ")` turns an array into text, `map("name")` takes one
 *   field of every item, `upper` and `lower` change the case, `truncate(12)` keeps the first
 *   characters of a text, `urlencode` makes a value fit into a link. A filter handed a value
 *   of the wrong type passes it on unchanged -- like a missing value, that never fails a render.
 *
 * Conditions and loops are JSON objects with a directive key, borrowed from JSON-e so the
 * template stays a data structure:
 *
 * - `{"$if": "<condition>", "then": …, "else": …}` -- a branch that is left out drops the key
 *   (in an object) or the item (in an array). A condition is `path`, `!path`,
 *   `path == <literal>` or `path != <literal>`; there is no expression language.
 * - `{"$map": "<path>", "each(m)": …}` or `"each(m, i)"` -- one item per element of the array,
 *   with `m` (and the index `i`) as further roots inside it. Anything but an array gives [].
 * - `{"$join": …, "with": "\n"}` -- renders what it holds and joins an array into text.
 * - A key starting with `$$` is written with one `$` less, for a target that wants `$if` itself.
 *
 * Loops only run over arrays the context carries, and nesting is capped, so a render always
 * ends. A template is compiled into a tree that both the check and the render use, so the two
 * cannot disagree about the grammar.
 *
 * Kept free of Node and of any dependency, so a browser previews a template with the same
 * code a server renders it with -- a preview that rendered differently would be worse than none.
 */

// ── Placeholders ─────────────────────────────────────────────────────────────

const SEGMENT = /^[A-Za-z_][A-Za-z0-9_-]*$|^\d+$/;
const FILTER_CALL = /^([a-z]+)\s*(?:\(([\s\S]*)\))?$/;
/** A loop variable. No leading underscore, so `__proto__` cannot become a root. */
const VARIABLE = /^[A-Za-z][A-Za-z0-9_]*$/;

type Filter =
    | { name: "default"; fallback: unknown }
    | { name: "join"; separator: string }
    | { name: "map"; field: string[] }
    | { name: "upper" }
    | { name: "lower" }
    | { name: "truncate"; length: number }
    | { name: "urlencode" };

interface Expression {
    path: string[];
    filters: Filter[];
}

/**
 * Where the placeholder whose content starts at `start` ends: at the first `}}` outside a
 * quoted text and outside the braces of a JSON object, so `default({})` keeps its braces.
 * -1 when it is not closed. Another `{{` on the way says so at once, as no value contains one.
 */
function findEnd(text: string, start: number): number {
    let quote: string | null = null;
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (quote) {
            if (c === "\\" && quote === '"') i++;
            else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === "{") {
            if (text[i + 1] === "{") return -1;
            depth++;
        } else if (c === "}") {
            if (depth > 0) depth--;
            else if (text[i + 1] === "}") return i;
        }
    }
    return -1;
}

/** Splits at every bar outside a quoted literal: `default("a|b")` keeps its bar. */
function splitPipes(source: string): string[] {
    const parts: string[] = [];
    let start = 0;
    let quote: string | null = null;
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (quote) {
            if (c === "\\" && quote === '"') i++;
            else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === "|") {
            parts.push(source.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(source.slice(start));
    return parts.map((part) => part.trim());
}

/** A JSON value, or text in single quotes -- which saves escaping quotes inside the JSON template. */
function parseLiteral(text: string): unknown {
    const single = /^'([^']*)'$/.exec(text.trim());
    if (single) return single[1];
    return JSON.parse(text);
}

/**
 * `event.data.vrid` -> segments, checking that the first one is a root in scope. `label` says
 * in the message what the path was part of, such as `"{{event.x}}"`.
 */
function parsePath(text: string, roots: readonly string[], label: string): string[] {
    const path = text.split(".");
    if (!path.every((segment) => SEGMENT.test(segment))) {
        throw new Error(`${label}: "${text}" is not a path`);
    }
    if (!roots.includes(path[0])) {
        throw new Error(`${label}: a path starts with ${roots.join(", ")}`);
    }
    return path;
}

function parseFilter(text: string, source: string): Filter {
    const call = FILTER_CALL.exec(text);
    const name = call?.[1];
    const arg = call?.[2];
    const literal = (what: string): unknown => {
        try {
            return parseLiteral(arg ?? "");
        } catch {
            throw new Error(`"{{${source}}}": ${name}(...) takes ${what}`);
        }
    };
    switch (name) {
        case "default":
            return { name, fallback: literal(`a JSON value, such as "text" or 0`) };
        case "join": {
            if (arg === undefined) return { name, separator: ", " };
            const separator = literal("the text to put between the items");
            if (typeof separator !== "string") {
                throw new Error(`"{{${source}}}": join(...) takes the text to put between the items`);
            }
            return { name, separator };
        }
        case "map": {
            const field = arg === undefined ? undefined : literal("the name of a field, such as \"name\"");
            if (typeof field !== "string" || !field.split(".").every((s) => SEGMENT.test(s))) {
                throw new Error(`"{{${source}}}": map(...) takes the name of a field, such as "name"`);
            }
            return { name, field: field.split(".") };
        }
        case "upper":
        case "lower":
        case "urlencode":
            if (arg !== undefined) break;
            return { name };
        case "truncate": {
            const length = arg === undefined ? undefined : literal("the number of characters to keep, such as 12");
            if (typeof length !== "number" || !Number.isInteger(length) || length < 1) {
                throw new Error(`"{{${source}}}": truncate(...) takes the number of characters to keep, such as 12`);
            }
            return { name, length };
        }
    }
    throw new Error(
        `"{{${source}}}": "${text}" is not a filter -- there are default(…), join(…), map(…), truncate(…), upper, lower and urlencode`,
    );
}

/** Parses what stands between the braces. Throws with a message meant for the operator. */
function parseExpression(source: string, roots: readonly string[]): Expression {
    const [pathPart, ...filterParts] = splitPipes(source);
    return {
        path: parsePath(pathPart, roots, `"{{${source}}}"`),
        filters: filterParts.map((part) => parseFilter(part, source)),
    };
}

/** Walks own properties only, so `{{event.constructor}}` finds nothing. */
function lookup(value: unknown, path: readonly string[]): unknown {
    for (const segment of path) {
        if (value === null || typeof value !== "object") return undefined;
        if (!Object.prototype.hasOwnProperty.call(value, segment)) return undefined;
        value = (value as Record<string, unknown>)[segment];
    }
    return value;
}

function isMissing(value: unknown): boolean {
    return value === undefined || value === null || value === "";
}

/** Half a surrogate pair is no character: encodeURIComponent throws on it. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Text as one piece of a URL: nothing in it can end the piece or start another one. */
function encodeText(text: string): string {
    return encodeURIComponent(text.replace(LONE_SURROGATE, "\ufffd"));
}

function applyFilter(value: unknown, filter: Filter): unknown {
    switch (filter.name) {
        case "default":
            return isMissing(value) ? filter.fallback : value;
        case "join":
            return Array.isArray(value) ? value.map(asText).join(filter.separator) : value;
        case "map":
            return Array.isArray(value) ? value.map((item) => lookup(item, filter.field) ?? null) : value;
        case "upper":
            return typeof value === "string" ? value.toUpperCase() : value;
        case "lower":
            return typeof value === "string" ? value.toLowerCase() : value;
        case "truncate":
            // By character, not by UTF-16 unit: a cut must not leave half an emoji behind.
            return typeof value === "string" ? Array.from(value).slice(0, filter.length).join("") : value;
        case "urlencode":
            return isMissing(value) ? value : encodeText(asText(value));
    }
}

/** The context, plus whatever loop variables are in scope. */
type Scope = Readonly<Record<string, unknown>>;

function resolve(scope: Scope, expression: Expression): unknown {
    return expression.filters.reduce(applyFilter, lookup(scope, expression.path));
}

function asText(value: unknown): string {
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return JSON.stringify(value);
}

// ── Conditions ───────────────────────────────────────────────────────────────

const CONDITION = /^(!?)\s*([^\s=!]+)\s*(?:(==|!=)\s*([\s\S]+))?$/;

interface Condition {
    path: string[];
    negate: boolean;
    /** Present only for `==` and `!=`. */
    compare?: { equal: boolean; literal: unknown };
}

function parseCondition(source: string, roots: readonly string[]): Condition {
    const match = CONDITION.exec(source.trim());
    if (!match || (match[1] && match[3])) {
        throw new Error(
            `"$if": "${source}" is not a condition -- write path, !path, path == 'text' or path != 'text'`,
        );
    }
    const path = parsePath(match[2], roots, `"$if": "${source}"`);
    if (!match[3]) return { path, negate: match[1] === "!" };
    let literal: unknown;
    try {
        literal = parseLiteral(match[4]);
    } catch {
        throw new Error(`"$if": "${match[4].trim()}" is not a value -- write 'text', "text", 0, true or null`);
    }
    return { path, negate: false, compare: { equal: match[3] === "==", literal } };
}

/** False for what is missing, null, "", false, 0 or an empty array. */
function isTruthy(value: unknown): boolean {
    if (Array.isArray(value)) return value.length > 0;
    return !isMissing(value) && value !== false && value !== 0;
}

function test(condition: Condition, scope: Scope): boolean {
    const value = lookup(scope, condition.path);
    if (!condition.compare) return isTruthy(value) !== condition.negate;
    const { equal, literal } = condition.compare;
    const same =
        literal !== null && typeof literal === "object"
            ? JSON.stringify(value) === JSON.stringify(literal)
            : (value ?? null) === literal;
    return same === equal;
}

// ── Compiling ────────────────────────────────────────────────────────────────

/** How deep `$if`, `$map` and `$join` may nest in each other. */
const MAX_DIRECTIVE_DEPTH = 8;
/** How deep a template may nest at all -- beyond this a recursive walk risks the stack. */
const MAX_DEPTH = 64;

const DIRECTIVES = ["$if", "$map", "$join"] as const;
const EACH = /^each\(\s*([^,\s)]+)\s*(?:,\s*([^,\s)]+)\s*)?\)$/;

type Part = string | Expression;

type TemplateNode =
    | { type: "literal"; value: unknown }
    | { type: "value"; expression: Expression }
    | { type: "text"; parts: Part[] }
    | { type: "array"; items: TemplateNode[] }
    | { type: "object"; entries: { key: Part[]; value: TemplateNode }[] }
    | { type: "if"; condition: Condition; then?: TemplateNode; else?: TemplateNode }
    | { type: "map"; source: Expression; item: string; index?: string; each: TemplateNode }
    | { type: "join"; inner: TemplateNode; separator: string };

interface Where {
    /** Where the node sits, such as `content.$join`; "" at the top. */
    location: string;
    roots: readonly string[];
    depth: number;
    directives: number;
}

/** An error that already says where it happened, so no enclosing node prefixes it again. */
function locatedError(location: string, message: string): Error {
    return Object.assign(new Error(location ? `${location}: ${message}` : message), { located: true });
}

function inside(where: Where, step: string, directive = false): Where {
    const location = where.location && !step.startsWith("[") ? `${where.location}.${step}` : where.location + step;
    if (where.depth + 1 > MAX_DEPTH) throw locatedError(location, `nested deeper than ${MAX_DEPTH} levels`);
    if (directive && where.directives + 1 > MAX_DIRECTIVE_DEPTH) {
        throw locatedError(location, `$if, $map and $join nest deeper than ${MAX_DIRECTIVE_DEPTH} levels`);
    }
    return { ...where, location, depth: where.depth + 1, directives: where.directives + (directive ? 1 : 0) };
}

/** Text in single quotes instead of a path: `{{'{{'}}` writes two braces. */
const QUOTED = /^\s*'([^']*)'\s*$/;

/** What an error shows of a placeholder that is not closed: its path, and one brace if it has one. */
const UNCLOSED = /^\{\{\s*[\w$.-]*\s*\}?/;

/**
 * Splits a text into what is written as it is and the placeholders in it. A `{{` that is not
 * closed is refused: passed on as text, a typo would reach the target instead of the value.
 */
function compileText(text: string, roots: readonly string[]): Part[] {
    const parts: Part[] = [];
    let last = 0;
    let open = text.indexOf("{{");
    while (open >= 0) {
        // Of three braces the last two open the placeholder: `{{{event.id}}}` is `{…}`.
        while (text[open + 2] === "{") open++;
        const end = findEnd(text, open + 2);
        if (end < 0) {
            // Only as far as the path goes: what follows may be a token of the URL.
            const shown = UNCLOSED.exec(text.slice(open, open + 40))![0];
            const excerpt = open + shown.length < text.length ? `${shown}…` : shown;
            throw new Error(`"${excerpt}": a placeholder ends with }} -- write {{'{{'}} for the braces themselves`);
        }
        const source = text.slice(open + 2, end);
        if (open > last) parts.push(text.slice(last, open));
        parts.push(QUOTED.exec(source)?.[1] ?? parseExpression(source, roots));
        last = end + 2;
        open = text.indexOf("{{", last);
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
}

function compile(template: unknown, where: Where): TemplateNode {
    try {
        return compileNode(template, where);
    } catch (e) {
        // Say where, once: the innermost node that failed prefixes its location.
        if ((e as { located?: boolean }).located) throw e;
        throw locatedError(where.location, (e as Error).message);
    }
}

function compileNode(template: unknown, where: Where): TemplateNode {
    if (typeof template === "string") {
        const parts = compileText(template, where.roots);
        // Nothing but one placeholder: the value itself, with its type.
        if (parts.length === 1 && typeof parts[0] !== "string") return { type: "value", expression: parts[0] };
        return parts.every((part) => typeof part === "string")
            ? { type: "literal", value: parts.join("") }
            : { type: "text", parts };
    }
    if (Array.isArray(template)) {
        return { type: "array", items: template.map((item, i) => compile(item, inside(where, `[${i}]`))) };
    }
    if (template === null || typeof template !== "object") return { type: "literal", value: template };

    const object = template as Record<string, unknown>;
    const found = DIRECTIVES.filter((name) => Object.prototype.hasOwnProperty.call(object, name));
    if (found.length > 1) throw new Error(`${found.join(" and ")} cannot share one object`);
    if (found.length === 1) return compileDirective(found[0], object, where);

    return {
        type: "object",
        entries: Object.entries(object).map(([key, value]) => ({
            // `$$if` is written as `$if`: the way to send a key that would otherwise be a directive.
            key: compileText(key.startsWith("$$") ? key.slice(1) : key, where.roots),
            value: compile(value, inside(where, key)),
        })),
    };
}

function onlyKeys(object: Record<string, unknown>, directive: string, allowed: string[]): void {
    const extra = Object.keys(object).filter((key) => key !== directive && !allowed.includes(key));
    if (extra.length > 0) {
        throw new Error(`"${directive}" takes ${allowed.map((k) => `"${k}"`).join(" and ")}, not "${extra[0]}"`);
    }
}

/** `"{{event.data.members}}"` and `"event.data.members"` both name the array to loop over. */
function unwrap(source: string): string {
    const text = source.trim();
    return text.startsWith("{{") && findEnd(text, 2) === text.length - 2 ? text.slice(2, -2) : source;
}

function compileDirective(
    directive: (typeof DIRECTIVES)[number],
    object: Record<string, unknown>,
    where: Where,
): TemplateNode {
    const value = object[directive];
    const here = inside(where, directive, true);

    if (directive === "$if") {
        onlyKeys(object, directive, ["then", "else"]);
        if (typeof value !== "string") throw new Error(`"$if" takes a condition as text, such as "event.data.master"`);
        if (!("then" in object) && !("else" in object)) throw new Error(`"$if" needs "then", "else" or both`);
        return {
            type: "if",
            condition: parseCondition(value, where.roots),
            then: "then" in object ? compile(object.then, inside(here, "then")) : undefined,
            else: "else" in object ? compile(object.else, inside(here, "else")) : undefined,
        };
    }

    if (directive === "$map") {
        const eachKeys = Object.keys(object).filter((key) => key.startsWith("each"));
        if (eachKeys.length !== 1) throw new Error(`"$map" needs exactly one "each(name)"`);
        onlyKeys(object, directive, eachKeys);
        if (typeof value !== "string") throw new Error(`"$map" takes the path of an array, such as "event.data.members"`);
        const each = EACH.exec(eachKeys[0]);
        const names = each ? [each[1], each[2]].filter((name) => name !== undefined) : [];
        if (!each || !names.every((name) => VARIABLE.test(name))) {
            throw new Error(`"${eachKeys[0]}" is not "each(name)" or "each(name, index)"`);
        }
        const taken = names.find((name) => where.roots.includes(name));
        if (taken) throw new Error(`"${eachKeys[0]}": "${taken}" is already in use`);
        if (names[0] === names[1]) throw new Error(`"${eachKeys[0]}": item and index need two names`);
        return {
            type: "map",
            source: parseExpression(unwrap(value), where.roots),
            item: names[0],
            index: names[1],
            each: compile(object[eachKeys[0]], { ...inside(here, eachKeys[0]), roots: [...where.roots, ...names] }),
        };
    }

    onlyKeys(object, directive, ["with"]);
    const separator = object.with ?? "";
    if (typeof separator !== "string") throw new Error(`"with" takes the text to put between the items`);
    return { type: "join", inner: compile(value, here), separator };
}

// ── Rendering ────────────────────────────────────────────────────────────────

/** A `$if` without the branch it took: the key or the item it stood for is left out. */
const OMIT = Symbol("omit");

function renderParts(parts: Part[], scope: Scope): string {
    return parts.map((part) => (typeof part === "string" ? part : asText(resolve(scope, part)))).join("");
}

function evaluate(node: TemplateNode, scope: Scope): unknown {
    switch (node.type) {
        case "literal":
            return node.value;
        case "value":
            return resolve(scope, node.expression) ?? null;
        case "text":
            return renderParts(node.parts, scope);
        case "array":
            return node.items.map((item) => evaluate(item, scope)).filter((item) => item !== OMIT);
        case "object": {
            const result: Record<string, unknown> = {};
            for (const entry of node.entries) {
                const value = evaluate(entry.value, scope);
                if (value !== OMIT) result[renderParts(entry.key, scope)] = value;
            }
            return result;
        }
        case "if": {
            const branch = test(node.condition, scope) ? node.then : node.else;
            return branch ? evaluate(branch, scope) : OMIT;
        }
        case "map": {
            const source = resolve(scope, node.source);
            if (!Array.isArray(source)) return [];
            return source
                .map((item, i) => {
                    const inner: Record<string, unknown> = { ...scope, [node.item]: item };
                    if (node.index) inner[node.index] = i;
                    return evaluate(node.each, inner);
                })
                .filter((item) => item !== OMIT);
        }
        case "join": {
            const value = evaluate(node.inner, scope);
            return Array.isArray(value) ? value.map(asText).join(node.separator) : value;
        }
    }
}

/**
 * Fills a URL. A value is encoded, so that it stays one part of the path or one parameter --
 * except at the very beginning, where it is the address itself. `urlencode` is
 * done last wherever it stands, and once: a filter after it could undo it or cut a code in half.
 */
function renderUrl(parts: Part[], scope: Scope): string {
    return parts
        .map((part, i) => {
            if (typeof part === "string") return part;
            const filters = part.filters.filter((filter) => filter.name !== "urlencode");
            const text = asText(resolve(scope, { ...part, filters }));
            return i === 0 && filters.length === part.filters.length ? text : encodeText(text);
        })
        .join("");
}

/**
 * Fills a header value. Line breaks and other control characters become a space, as a header
 * cannot hold them. The rest is returned as UTF-8, one character per byte: that is the only
 * form `fetch` takes for anything beyond Latin-1, and it sends the bytes as they are.
 */
function renderHeader(parts: Part[], scope: Scope): string {
    const text = renderParts(parts, scope).replace(/\p{Cc}+/gu, " ");
    return encodeText(text).replace(/%([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

// ── The engine ───────────────────────────────────────────────────────────────

/** What a template is rendered with: one value per root. */
export type TemplateContext<Root extends string = string> = Readonly<Record<Root, unknown>>;

export interface TemplateEngineOptions<Root extends string> {
    /** What a placeholder may start with, such as `["event", "client"]`. Anything else is a typo. */
    roots: readonly Root[];
}

export interface TemplateEngine<Root extends string = string> {
    /** The roots the engine was created with. */
    readonly roots: readonly Root[];
    /** Fills a parsed template. Throws on a template that does not compile. */
    renderTemplate(template: unknown, context: TemplateContext<Root>): unknown;
    /** Fills the placeholders of a string as text. For a URL or a header there is a function each. */
    renderTemplateText(text: string, context: TemplateContext<Root>): string;
    /** Fills a URL. Values are encoded, so none of them can add a parameter or leave its path. */
    renderTemplateUrl(url: string, context: TemplateContext<Root>): string;
    /** Fills a header value in the form `fetch` takes: UTF-8, without line breaks. */
    renderTemplateHeader(value: string, context: TemplateContext<Root>): string;
    /**
     * Why a template, given as JSON text, cannot be used, or null. Meant to be asked before a
     * template is stored, so a broken one is refused then instead of failing on its first render.
     */
    templateError(source: string): string | null;
    /** Why strings with placeholders -- a URL, header values -- cannot be used, or null. */
    placeholderError(node: unknown): string | null;
}

/**
 * An engine for templates whose paths start with one of `roots`. The roots are the only thing
 * the grammar leaves open: everything else reads the same for every engine.
 */
export function createTemplateEngine<const Root extends string>(
    options: TemplateEngineOptions<Root>,
): TemplateEngine<Root> {
    const roots: readonly Root[] = [...options.roots];
    if (roots.length === 0) throw new Error("A template engine needs at least one root");
    // A root is what a loop variable is: a name a path starts with.
    const invalid = roots.find((root) => !VARIABLE.test(root));
    if (invalid !== undefined) throw new Error(`"${invalid}" cannot be a root: a root is a name such as "event"`);
    const twice = roots.find((root, i) => roots.indexOf(root) !== i);
    if (twice !== undefined) throw new Error(`"${twice}" is a root twice`);

    const compileTemplate = (template: unknown): TemplateNode =>
        compile(template, { location: "", roots, depth: 0, directives: 0 });

    return {
        roots,
        renderTemplate(template, context) {
            const result = evaluate(compileTemplate(template), context as Scope);
            return result === OMIT ? null : result;
        },
        renderTemplateText(text, context) {
            return renderParts(compileText(text, roots), context as Scope);
        },
        renderTemplateUrl(url, context) {
            return renderUrl(compileText(url, roots), context as Scope);
        },
        renderTemplateHeader(value, context) {
            return renderHeader(compileText(value, roots), context as Scope);
        },
        templateError(source) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(source);
            } catch (e) {
                return `Not valid JSON: ${(e as Error).message}`;
            }
            try {
                compileTemplate(parsed);
                return null;
            } catch (e) {
                return (e as Error).message;
            }
        },
        placeholderError(node) {
            try {
                for (const text of Array.isArray(node) ? node : [node]) {
                    if (typeof text === "string") compileText(text, roots);
                }
                return null;
            } catch (e) {
                return (e as Error).message;
            }
        },
    };
}
