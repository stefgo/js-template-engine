import { describe, expect, it } from "vitest";
import { createTemplateEngine } from "./index.js";

const { renderTemplate, renderTemplateHeader, renderTemplateText, renderTemplateUrl, templateError } =
    createTemplateEngine({ roots: ["event"] });
const url = (template: string, v: unknown) => renderTemplateUrl(template, { event: { v } });
const header = (template: string, v: unknown) => renderTemplateHeader(template, { event: { v } });
const utf8 = (text: string) => decodeURIComponent(text.replace(/[^ -~]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`));

describe("renderTemplateUrl", () => {
    it.each([
        ["R&D: 100% #3", "R%26D%3A%20100%25%20%233"],
        ["x&priority=10", "x%26priority%3D10"],
        ["../../admin?x=", "..%2F..%2Fadmin%3Fx%3D"],
        ["MASTER → BACKUP 🔴", "MASTER%20%E2%86%92%20BACKUP%20%F0%9F%94%B4"],
        ["half \ud83d", "half%20%EF%BF%BD"],
        [255, "255"],
        [null, ""],
        [{ a: 1 }, "%7B%22a%22%3A1%7D"],
    ])("keeps %j one piece", (value, expected) => {
        expect(url("https://x.test/a/{{event.v}}/b?m={{event.v}}&p=1", value)).toBe(
            `https://x.test/a/${expected}/b?m=${expected}&p=1`,
        );
    });

    it("leaves what the template itself says, and a value that is the address", () => {
        expect(url("https://x.test/a?b=c&d={{event.v}}#e", "1")).toBe("https://x.test/a?b=c&d=1#e");
        expect(url("{{event.v}}/hook?m={{event.v}}", "https://x.test:80")).toBe(
            "https://x.test:80/hook?m=https%3A%2F%2Fx.test%3A80",
        );
    });

    it("encodes last, whatever follows urlencode", () => {
        expect(url("https://x.test/?q={{event.v | urlencode | default('a&b=c d')}}", "")).toBe("https://x.test/?q=a%26b%3Dc%20d");
        expect(url("https://x.test/?q={{event.v | urlencode | truncate(3)}}", "a&b&c")).toBe("https://x.test/?q=a%26b");
        expect(url("{{event.v | urlencode}}.x.test/", "a/b")).toBe("a%2Fb.x.test/");
        expect(url("{{event.v}}/x", "https://x.test")).toBe("https://x.test/x");
    });

    it("does not encode twice", () => {
        expect(url("https://x.test/{{event.v | urlencode}}", "a b")).toBe("https://x.test/a%20b");
        expect(url("https://x.test/{{event.v | urlencode | default('-')}}", "a b")).toBe("https://x.test/a%20b");
    });
});

describe("renderTemplateHeader", () => {
    it("returns UTF-8 bytes that fetch accepts", () => {
        for (const text of ["MASTER → BACKUP", "Störung 🔴", "plain"]) {
            const value = header("{{event.v}}", text);
            expect(value).toMatch(/^[\u0020-\u00ff]*$/);
            expect(utf8(value)).toBe(text);
        }
    });

    it("writes line breaks and control characters as a space", () => {
        expect(header("a {{event.v}}", "b\r\nX-Evil: 1\u0000")).toBe("a b X-Evil: 1 ");
    });

    it("leaves a token alone", () => {
        expect(header("Bearer a%20b/c+d==", null)).toBe("Bearer a%20b/c+d==");
    });
});

describe("the filter urlencode", () => {
    it("fits a value into a link of the body", () => {
        const template = { click: "https://x.test/?q={{event.v | urlencode}}" };
        expect(templateError(JSON.stringify(template))).toBeNull();
        expect(renderTemplate(template, { event: { v: "a&b" } })).toEqual({ click: "https://x.test/?q=a%26b" });
        expect(renderTemplateText("{{event.v | urlencode | default('-')}}", { event: {} })).toBe("-");
        expect(templateError('"{{event.v | urlencode(1)}}"')).toMatch(/is not a filter/);
    });
});
