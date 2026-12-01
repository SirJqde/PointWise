// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { findElement, buildSnapshot } from '../lib/snapshot';

beforeEach(() => {
    // jsdom has no real layout, so fake a normal element size.
    HTMLElement.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 30, width: 100, height: 30, toJSON() { } }) as DOMRect;
    document.body.innerHTML = '';
    // jsdom may not have CSS.escape, so provide a simple one.
    if (!(globalThis as any).CSS) {
        (globalThis as any).CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '\\$&') };
    }
});

describe('findElement', () => {
    it('finds an element by its selector', () => {
        document.body.innerHTML = '<button id="go">Submit</button>';
        expect(findElement({ selector: '#go' })?.id).toBe('go');
    });

    it('falls back to the label when the selector is stale', () => {
        document.body.innerHTML = '<button id="new">Submit</button>';
        expect(findElement({ selector: '#old', label: 'Submit' })?.id).toBe('new');
    });

    it('finds by aria-label', () => {
        document.body.innerHTML = '<button id="x" aria-label="Apply now"></button>';
        expect(findElement({ label: 'apply now' })?.id).toBe('x');
    });

    it('returns null when nothing matches', () => {
        document.body.innerHTML = '<button>Cancel</button>';
        expect(findElement({ label: 'Submit' })).toBeNull();
    });

    it('returns null instead of guessing when two match', () => {
        document.body.innerHTML = '<button>Next</button><button>Next</button>';
        expect(findElement({ label: 'Next' })).toBeNull();
    });

    it('ignores hidden elements', () => {
        document.body.innerHTML = '<button style="display:none">Submit</button>';
        expect(findElement({ label: 'Submit' })).toBeNull();
    });

    it('never returns password fields', () => {
        document.body.innerHTML = '<input type="password" aria-label="Password">';
        expect(findElement({ label: 'Password' })).toBeNull();
    });
});

describe('buildSnapshot labels', () => {
    it('includes a plain text button in the snapshot', () => {
        document.body.innerHTML = '<button id="go">Submit</button>';
        const labels = buildSnapshot().elements.map((e) => e.label);
        expect(labels).toContain('Submit');
    });

    it('does not use typed text as a label', () => {
        document.body.innerHTML = '<input id="n" type="text" value="Typed Secret">';
        const labels = buildSnapshot().elements.map((e) => e.label);
        expect(labels).not.toContain('Typed Secret');
    });
});