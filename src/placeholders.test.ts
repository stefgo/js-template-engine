import { describe, expect, it } from "vitest";
import { createTemplateEngine } from "./index.js";

const engine = createTemplateEngine({ roots: ["event"] });
const event = { id: 7, message: "down", list: ["a", "b"], empty: null };
const render = (template: unknown) => engine.renderTemplate(template, { event });
const check = (template: unknown) => engine.templateError(JSON.stringify(template));

describe("braces inside a placeholder", () => {
    it.each([
        ["{{event.x | default({})}}", {}],
        [`{{event.x | default({"a":{"b":[{}]}})}}`, { a: { b: [{}] } }],
        ["{{event.list | join('}')}}", "a}b"],
        ["{{event.list | join('}}')}}", "a}}b"],
        ["{{event.list | join('{{')}}", "a{{b"],
        [`{{event.list | join("\\"}}")}}`, `a"}}b`],
        ["{{event.x | default('C:\\')}}", "C:\\"],
        ["{{event.x | default('\\') | upper}}", "\\"],
    ])("%s", (template, expected) => {
        expect(check(template)).toBeNull();
        expect(render(template)).toEqual(expected);
    });

    it("reads the last two of three braces as the placeholder", () => {
        expect(check("{{{event.id}}}")).toBeNull();
        expect(render("{{{event.id}}}")).toBe("{7}");
    });

    it("loops over a source with braces in a filter", () => {
        const template = { $map: "{{event.x | default([{}])}}", "each(m)": "{{m}}" };
        expect(check(template)).toBeNull();
        expect(render(template)).toEqual([{}]);
    });
});

describe("braces that open no placeholder", () => {
    it.each(["{{event.message}", "{{event.message", "{{ {{event.message}}", "{{event.x | default('a)}}"])(
        "%s is refused",
        (text) => {
            expect(check({ text })).toMatch(/^text: "\{\{.*a placeholder ends with \}\}/);
            expect(check({ [text]: 1 })).toMatch(/a placeholder ends with \}\}/);
            expect(engine.placeholderError(["ok", text])).toMatch(/a placeholder ends with \}\}/);
        },
    );

    it("quotes only the beginning of a long text", () => {
        expect(check("{{" + "x".repeat(1000))!.length).toBeLessThan(150);
    });

    it("fail a render as well as the check", () => {
        expect(() => render({ text: "{{event.message} {{event.id}}" })).toThrow(/a placeholder ends with \}\}/);
        expect(() => engine.renderTemplateText("{{event.id}", { event })).toThrow(/a placeholder ends with \}\}/);
        expect(() => render("{{ {a} }}")).toThrow(/is not a path/);
    });

    it("shows no more than the path of one that is not closed", () => {
        const shown = (text: string) => /^"(.*?)": a placeholder ends/.exec(engine.placeholderError([text]) ?? "")?.[1];
        expect(shown("https://x.test/{{event.id}?token=secret")).toBe("{{event.id}…");
        expect(shown("https://x.test/{{event.id?token=secret")).toBe("{{event.id…");
        expect(shown("https://x.test/{{event.id | default('secret")).toBe("{{event.id …");
        expect(shown("{{event.id}")).toBe("{{event.id}");
    });

    it("are written with a text in single quotes", () => {
        expect(check("{{'{{'}} name }} is {{event.id}}")).toBeNull();
        expect(render("{{'{{'}} name }} is {{event.id}}")).toBe("{{ name }} is 7");
        expect(render("{{'{{event.id}}'}}")).toBe("{{event.id}}");
        expect(engine.renderTemplateText("{{'{{'}}", { event })).toBe("{{");
    });

    it("leaves single braces and closing ones alone", () => {
        for (const text of ["{event.id}", "a }} b", '{"a":{"b":1}}', "{ {event.id} }"]) {
            expect(check(text)).toBeNull();
            expect(render(text)).toBe(text);
        }
    });
});

it("stays fast on a long text full of braces", () => {
    const started = Date.now();
    for (const piece of ["{{ ", "{{'", `{{"`, "{{{", "{{x '", "{{x {'", `{{"{{'`, "{{a}", "{{a|b({'}}"]) {
        const text = piece.repeat(65_536 / piece.length);
        engine.placeholderError(text);
    }
    expect(Date.now() - started).toBeLessThan(1000);
});
