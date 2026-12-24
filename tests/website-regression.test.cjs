'use strict';

// Seed regression suite for the website gate adapter (Step A of the
// Factory onboarding, agent-factory issue #145). The gate contract
// command is: node --test tests/website-regression.test.cjs
//
// This seed asserts only invariants that are true of the site today,
// so the adapter can be proven with counted tests (> 0) on the exact
// tree. Website issue #2 grows this file into the full regression
// suite (product navigation, transparency texts, purchase-intent
// semantics, sourced claims) within its allowed paths.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

const PAGES = [
    'index.html',
    'software/index.html',
    'vlip/index.html',
    'stepshot/index.html',
    'datenschutz.html',
    'impressum.html',
];

function readPage(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('all entry pages exist and are non-empty', () => {
    for (const rel of PAGES) {
        const stat = fs.statSync(path.join(ROOT, rel));
        assert.ok(stat.isFile() && stat.size > 0, `${rel} missing or empty`);
    }
});

test('every page is a complete HTML document with a title', () => {
    for (const rel of PAGES) {
        const html = readPage(rel);
        assert.ok(/<!doctype html>/i.test(html), `${rel}: no doctype`);
        assert.ok(/<\/html>/i.test(html), `${rel}: no closing </html>`);
        assert.ok(/<title(\s[^>]*)?>[^<]+<\/title>/i.test(html), `${rel}: no <title>`);
    }
});

test('CNAME names the production domain', () => {
    const cname = fs.readFileSync(path.join(ROOT, 'CNAME'), 'utf8').trim();
    assert.equal(cname, 'andreaskrieger-software.de');
});

test('homepage links the legal pages (Impressum, Datenschutz)', () => {
    const html = readPage('index.html');
    assert.ok(html.includes('href="impressum.html"'), 'index.html: no link to impressum.html');
    assert.ok(html.includes('href="datenschutz.html"'), 'index.html: no link to datenschutz.html');
});

test('local src/href references of every page resolve to files', () => {
    const refRe = /(?:src|href)="([^"]+)"/g;
    for (const rel of PAGES) {
        const html = readPage(rel);
        const base = new URL(rel, 'https://site.invalid/');
        let m;
        while ((m = refRe.exec(html)) !== null) {
            const ref = m[1];
            const url = new URL(ref, base);
            if (url.origin !== base.origin) continue;
            const target = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
            assert.ok(target.startsWith(ROOT + path.sep) || target === ROOT, ref);
            assert.ok(
                fs.existsSync(target),
                `${rel}: local reference does not resolve: ${ref}`,
            );
        }
    }
});
