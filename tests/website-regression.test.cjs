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

function decodeEntities(value) {
    return value.replace(/&(#(?:[xX][0-9A-Fa-f]+|\d+)|[A-Za-z][A-Za-z0-9]+);/g, (whole, body) => {
        if (body[0] === '#') {
            const isHex = body[1] === 'x' || body[1] === 'X';
            const codePoint = parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
            return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : whole;
        }
        switch (body.toLowerCase()) {
            case 'amp': return '&';
            case 'lt': return '<';
            case 'gt': return '>';
            case 'quot': return '"';
            case 'apos': return "'";
            default: return whole;
        }
    });
}

// Small tolerant tag scanner: comments and raw script/style/title text are
// not markup, attribute values may be double-quoted, single-quoted or
// unquoted, names are case-insensitive, and the first duplicate wins.
function parseTags(html) {
    const tags = [];
    const rawText = new Set(['script', 'style', 'title', 'textarea']);
    let i = 0;
    while (i < html.length) {
        const lt = html.indexOf('<', i);
        if (lt === -1) break;
        if (html.startsWith('<!--', lt)) {
            const end = html.indexOf('-->', lt + 4);
            i = end === -1 ? html.length : end + 3;
            continue;
        }
        if (html.startsWith('<![CDATA[', lt)) {
            const end = html.indexOf(']]>', lt + 9);
            i = end === -1 ? html.length : end + 3;
            continue;
        }
        const next = html[lt + 1];
        if (next === '!' || next === '?' || next === '/') {
            const end = html.indexOf('>', lt + 2);
            i = end === -1 ? html.length : end + 1;
            continue;
        }
        if (!next || !/[A-Za-z]/.test(next)) {
            i = lt + 1;
            continue;
        }
        let j = lt + 1;
        const nameStart = j;
        while (j < html.length && !/[\s/>]/.test(html[j])) j++;
        const tag = html.slice(nameStart, j).toLowerCase();
        const attrs = new Map();
        while (j < html.length) {
            while (j < html.length && /[\s/]/.test(html[j])) j++;
            if (j >= html.length || html[j] === '>') break;
            const attrStart = j;
            while (j < html.length && !/[\s=/>]/.test(html[j])) j++;
            if (j === attrStart) {
                j++;
                continue;
            }
            const name = html.slice(attrStart, j).toLowerCase();
            while (j < html.length && /\s/.test(html[j])) j++;
            let value = '';
            if (html[j] === '=') {
                j++;
                while (j < html.length && /\s/.test(html[j])) j++;
                const quote = html[j];
                if (quote === '"' || quote === "'") {
                    j++;
                    const valueStart = j;
                    const endQuote = html.indexOf(quote, j);
                    if (endQuote === -1) {
                        value = html.slice(valueStart);
                        j = html.length;
                    } else {
                        value = html.slice(valueStart, endQuote);
                        j = endQuote + 1;
                    }
                } else if (quote !== undefined && quote !== '>') {
                    const valueStart = j;
                    while (j < html.length && !/[\s>]/.test(html[j])) j++;
                    value = html.slice(valueStart, j);
                }
            }
            if (!attrs.has(name)) attrs.set(name, decodeEntities(value));
        }
        if (j < html.length && html[j] === '>') j++;
        tags.push({ tag, attrs });
        i = j;
        if (rawText.has(tag)) {
            const closeRe = new RegExp(`</${tag}(?=[\\s/>]|$)`, 'gi');
            closeRe.lastIndex = i;
            const m = closeRe.exec(html);
            i = m ? m.index : html.length;
        }
    }
    return tags;
}

function brokenLocalRefs(html, rel, existsFn = fs.existsSync) {
    const siteBase = new URL(rel, 'https://site.invalid/');
    let docBase = siteBase;
    let baseSeen = false;
    const broken = [];
    for (const { tag, attrs } of parseTags(html)) {
        if (tag === 'base' && attrs.has('href') && !baseSeen) {
            baseSeen = true;
            try {
                docBase = new URL(attrs.get('href'), docBase);
            } catch {
                // An invalid base value leaves the previous base in effect.
            }
            continue;
        }
        for (const name of ['href', 'src']) {
            if (!attrs.has(name)) continue;
            const ref = attrs.get(name);
            let url;
            try {
                url = new URL(ref, docBase);
            } catch {
                broken.push(ref);
                continue;
            }
            if (url.origin !== siteBase.origin) continue;
            let target;
            try {
                target = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
            } catch {
                broken.push(ref);
                continue;
            }
            if (!(target === ROOT || target.startsWith(ROOT + path.sep)) || !existsFn(target)) {
                broken.push(ref);
            }
        }
    }
    return broken;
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
    for (const rel of PAGES) {
        const broken = brokenLocalRefs(readPage(rel), rel);
        assert.deepEqual(
            broken,
            [],
            broken.length ? `${rel}: local reference does not resolve: ${broken.join(', ')}` : rel,
        );
    }
});

test('local references are checked in double, single and unquoted forms', () => {
    const existing = new Set([
        path.join(ROOT, 'index.html'),
        path.join(ROOT, 'assets/js/main.js'),
    ]);
    const exists = (target) => existing.has(target);
    const html = [
        '<a href="/index.html">ok</a>',
        '<link href="/missing-double">',
        "<a href='/missing-single'>x</a>",
        '<a href=/missing-unquoted>x</a>',
        '<script src=/assets/js/main.js></script>',
        "<script src='assets/js/main.js?v=1#top'></script>",
        '<script SRC="/assets/js/main.js"></script>',
    ].join('\n');
    assert.deepEqual(
        brokenLocalRefs(html, 'index.html', exists).sort(),
        ['/missing-double', '/missing-single', '/missing-unquoted'],
    );
    assert.deepEqual(
        brokenLocalRefs('<a href="/%2e%2e%2fsecret">x</a>', 'index.html', () => true),
        ['/%2e%2e%2fsecret'],
    );
});

test('data-*, comments, text and external URLs are not local references', () => {
    const existing = new Set([
        path.join(ROOT, 'index.html'),
        path.join(ROOT, 'assets/js/main.js'),
    ]);
    const exists = (target) => existing.has(target);
    const html = [
        '<a href="https://example.invalid/missing">ext</a>',
        "<a href='//example.invalid/missing'>proto</a>",
        '<img data-src="/missing-data" src="/assets/js/main.js">',
        '<a data-href="/missing-data-href" href="/index.html">ok</a>',
        '<!-- <a href="/missing-comment"> -->',
        '<p title="href=\'/missing-in-title-attr\'">href="/missing-text"</p>',
        '<script>const s = "<a href=\'/missing-script\'>";</script>',
        '<a href="/index.html" href="/missing-duplicate">ok</a>',
    ].join('\n');
    assert.deepEqual(brokenLocalRefs(html, 'index.html', exists), []);
});
