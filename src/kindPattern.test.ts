import { describe, expect, it } from "vitest";
import { matchesKindPattern } from "./index.js";

describe("matchesKindPattern", () => {
    it("matches a kind without a star exactly", () => {
        expect(matchesKindPattern("vrrp.state_changed", "vrrp.state_changed")).toBe(true);
        expect(matchesKindPattern("vrrp.state_changed", "vrrp.state")).toBe(false);
    });

    it("lets a star stand for anything", () => {
        expect(matchesKindPattern("vrrp.incident_opened", "vrrp.*")).toBe(true);
        expect(matchesKindPattern("vrrp.incident_opened", "vrrp.incident_*")).toBe(true);
        expect(matchesKindPattern("keepalived.stopped", "vrrp.*")).toBe(false);
        expect(matchesKindPattern("keepalived.stopped", "*")).toBe(true);
    });

    it("reads everything else literally", () => {
        expect(matchesKindPattern("vrrpXstate_changed", "vrrp.state_changed")).toBe(false);
        expect(matchesKindPattern("a+b", "a+b")).toBe(true);
        expect(matchesKindPattern("aab", "a+b")).toBe(false);
    });

    it("takes several stars", () => {
        expect(matchesKindPattern("job.backup.failed", "*.*.failed")).toBe(true);
        expect(matchesKindPattern("job.failed", "*.*.failed")).toBe(false);
        expect(matchesKindPattern("job.failed", "**")).toBe(true);
        expect(matchesKindPattern("aba", "ab*ba")).toBe(false);
        expect(matchesKindPattern("abba", "ab*ba")).toBe(true);
        expect(matchesKindPattern("a.b.a.b.c", "a*b*b*c")).toBe(true);
    });

    it("matches nothing with a pattern longer than any kind", () => {
        expect(matchesKindPattern("a".repeat(200), "*".repeat(200))).toBe(true);
        expect(matchesKindPattern("a".repeat(201), "*".repeat(201))).toBe(false);
        // The piece that took longest: it differs in the middle, at every place of the kind.
        const started = Date.now();
        const piece = `${"a".repeat(50_000)}b${"a".repeat(50_000)}`;
        expect(matchesKindPattern("a".repeat(200_000), `*${piece}*`)).toBe(false);
        expect(Date.now() - started).toBeLessThan(500);
    });

    it("does not take longer with every star", () => {
        const started = Date.now();
        expect(matchesKindPattern("a".repeat(100_000), "*a*a*a*a*a*b")).toBe(false);
        expect(matchesKindPattern(".".repeat(100_000), "*.*.failed")).toBe(false);
        expect(Date.now() - started).toBeLessThan(500);
    });
});
