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

/* =====================================================================
   Website issue #2 regression suite (added on top of the 7 seed tests).
   Static copy/link/payload checks plus hermetic mock-request behaviour
   tests: the real inline landing-page scripts run in a vm sandbox with
   a stubbed fetch. No network, no real leads, no live analytics.
   ===================================================================== */

const vm = require('node:vm');

test('homepage has labelled DE/EN product links with site-navigation UTM', () => {
    const html = readPage('index.html');
    assert.ok(html.includes('href="vlip/?utm_source=aks_home&amp;utm_campaign=site_navigation"'), 'index.html: Vlip link with whitelisted UTM missing');
    assert.ok(html.includes('href="stepshot/?utm_source=aks_home&amp;utm_campaign=site_navigation"'), 'index.html: StepShot link with whitelisted UTM missing');
    for (const label of ['Vlip entdecken', 'Discover Vlip', 'StepShot entdecken', 'Discover StepShot']) {
        assert.ok(html.includes(label), `index.html: missing link label "${label}"`);
    }
    assert.ok(html.includes(':focus-visible'), 'index.html: no visible focus style');
});

test('homepage mockups do not present decorative controls as buttons', () => {
    // Check the element itself, not the quote position of the JS string
    // literal that carries it (concatenation style must not matter).
    const html = readPage('index.html');
    assert.ok(!html.includes('<button class="tool'), 'index.html: decorative tool rendered as <button>');
    assert.ok(!html.includes('<button class="dbtn'), 'index.html: decorative dbtn rendered as <button>');
    assert.ok(html.includes('<span class="tool'), 'index.html: decorative tool span missing');
    assert.ok(html.includes('<span class="dbtn fill"'), 'index.html: decorative dbtn span missing');
});

test('landing pages link back home and to Datenschutz/Impressum at the forms and footer', () => {
    for (const rel of ['vlip/index.html', 'stepshot/index.html']) {
        const html = readPage(rel);
        for (const href of ['href="../index.html"', 'href="../datenschutz.html"', 'href="../impressum.html"']) {
            assert.ok(html.includes(href), `${rel}: missing ${href}`);
        }
        assert.ok(html.includes('form-legal'), `${rel}: no legal links at the form`);
        for (const key of ['backHome', 'footPrivacy', 'footImprint']) {
            assert.ok(html.includes(`${key}:`), `${rel}: i18n key ${key} missing`);
        }
        assert.ok(html.includes('Datenschutz') && html.includes('Impressum'), `${rel}: DE legal labels missing`);
        assert.ok(html.includes('Privacy') && html.includes('Imprint'), `${rel}: EN legal labels missing`);
    }
});

test('no external font requests, reservation wording, launch promises or first-try guarantees remain', () => {
    const forbidden = [
        'fonts.googleapis.com',
        'fonts.gstatic.com',
        'Reserve mine',
        'Meins reservieren',
        'Launching before the deadline',
        'Start noch vor der Frist',
        'launches ahead of the deadline',
        'startet vor der Frist',
        'Captured whole, first try',
        'beim ersten Versuch',
        'wipes itself at every reboot',
        'löscht sich bei jedem Neustart',
        'would have kept none of these',
        'hätte nichts davon behalten',
        'One reboot, and the whole history is gone',
        'Ein Neustart, und der ganze Verlauf ist mit weg',
    ];
    for (const rel of ['index.html', 'vlip/index.html', 'stepshot/index.html']) {
        const html = readPage(rel);
        for (const phrase of forbidden) {
            assert.ok(!html.includes(phrase), `${rel}: forbidden phrase present: ${phrase}`);
        }
    }
});

test('sourced DE/EN claims match the cited official sources', () => {
    const vlip = readPage('vlip/index.html');
    assert.ok(vlip.includes('https://support.microsoft.com/de-de/windows/apps/using-the-clipboard'), 'vlip: Microsoft clipboard source link missing');
    assert.ok(vlip.includes('pinned items stay pinned'), 'vlip: EN pinned-retained statement missing');
    assert.ok(vlip.includes('angeheftete Einträge bleiben angeheftet'), 'vlip: DE pinned-retained statement missing');
    const stepshot = readPage('stepshot/index.html');
    assert.ok(stepshot.includes('https://support.techsmith.com/hc/de/articles/203732728-TechSmith-Support-Richtlinie'), 'stepshot: TechSmith support policy (DE) link missing');
    assert.ok(stepshot.includes('https://support.techsmith.com/hc/en-us/articles/27009223314701-TechSmith-Transition-to-Annual-Subscription-Pricing-Model-in-2025'), 'stepshot: TechSmith transition link missing');
    for (const phrase of ['December 31, 2026', 'October 2, 2027', '31.12.2026', '02.10.2027', 'perpetual', 'unbefristete', 'subscribed versions', 'abonnierte Versionen']) {
        assert.ok(stepshot.includes(phrase), `stepshot: sourced statement missing: ${phrase}`);
    }
});

test('stepshot visible hero/final copy qualifies the 2026 support end with missing maintenance', () => {
    const stepshot = readPage('stepshot/index.html');
    // Static (EN) visible copy, not only the sourced note at the foot of the page.
    assert.ok(stepshot.includes('<h1 class="rise rise-1" data-i18n="heroH1">Snagit 2024 support without'), 'stepshot: static hero H1 missing maintenance qualifier');
    assert.ok(stepshot.includes('data-i18n="finalH2">Snagit 2024 support without'), 'stepshot: static final H2 missing maintenance qualifier');
    assert.ok(stepshot.includes('StepShot: Snagit 2024 support without active maintenance ends December 31, 2026'), 'stepshot: EN title missing maintenance qualifier');
    assert.ok(stepshot.includes('active maintenance ends<br>December 31, 2026.'), 'stepshot: EN hero H1 missing qualified date');
    assert.ok(stepshot.includes('active maintenance ends<br>December 31.'), 'stepshot: EN final H2 missing qualified date');
    assert.ok(stepshot.includes('Ohne aktive Wartung endet der Support für Snagit 2024 am 31. Dezember 2026'), 'stepshot: DE title missing maintenance qualifier');
    assert.ok(stepshot.includes('der Support für Snagit 2024<br>am 31. Dezember 2026.'), 'stepshot: DE hero H1 missing qualified date');
    assert.ok(stepshot.includes('der Support für Snagit 2024<br>am 31. Dezember.'), 'stepshot: DE final H2 missing qualified date');
});

test('vlip and homepage copy qualify unverified claims and soften Ditto wording', () => {
    const vlip = readPage('vlip/index.html');
    const home = readPage('index.html');
    // Categorical, unverified product/security claims must be gone (DE+EN).
    for (const phrase of [
        'Survives every reboot',
        'Überlebt jeden Neustart',
        'works offline from the first second',
        'anything can open',
        'anyone can open',
        'die jeder öffnen kann',
        'unencrypted SQLite',
        'unverschlüsselte',
        'copied passwords included',
        'kopierte Passwörter inklusive',
        "Vlip's model is bundled and works offline",
    ]) {
        assert.ok(!vlip.includes(phrase), `vlip: categorical claim still present: ${phrase}`);
    }
    for (const phrase of ['Verschlüsselt, und du findest', 'bleibt durchsuchbar erhalten, auch nach einem Neustart. Komplett lokal']) {
        assert.ok(!home.includes(phrase), `index.html: categorical claim still present: ${phrase}`);
    }
    // Planned/evaluated qualification present in both locales and statically.
    for (const phrase of ['Planned: survives restarts', 'Geplant: übersteht Neustarts', 'planned to be bundled', 'no categorical claim', 'keine kategorische Aussage']) {
        assert.ok(vlip.includes(phrase), `vlip: planned qualification missing: ${phrase}`);
    }
    assert.ok(home.includes('Geplant: bleibt erhalten'), 'index.html: DE planned qualification missing');
    assert.ok(home.includes('Planned: stays put'), 'index.html: EN planned qualification missing');
    // 2xx acknowledges transport only; no mail/delivery guarantee (DE+EN, both pages).
    for (const html of [vlip, readPage('stepshot/index.html')]) {
        assert.ok(html.includes('not guaranteed'), 'landing: transport-only wording (EN) missing');
        assert.ok(html.includes('nicht garantiert'), 'landing: transport-only wording (DE) missing');
    }
});

test('price cells, endpoints and payload semantics are preserved', () => {
    const vlip = readPage('vlip/index.html');
    for (const phrase of ['https://form.taxi/s/zbe8e28q', '"$14.99"', '"$9.99"', 'price_cell', 'current_tool', 'intent = "buy-intent"', '"launch-list"', '"utm_source"', '"utm_medium"', '"utm_campaign"']) {
        assert.ok(vlip.includes(phrase), `vlip: missing ${phrase}`);
    }
    const stepshot = readPage('stepshot/index.html');
    for (const phrase of ['https://form.taxi/s/7qhj323y', '"buy-29"', '"launch-list"', '"$29"', 'withUtm', '"utm_source"', '"utm_medium"', '"utm_campaign"']) {
        assert.ok(stepshot.includes(phrase), `stepshot: missing ${phrase}`);
    }
});

test('datenschutz.html documents the real embedded services without contradiction', () => {
    const html = readPage('datenschutz.html');
    for (const phrase of ['GoatCounter', 'Form.taxi', 'ausschließlich der Launch-Liste dienen', 'sobald die einmalige Benachrichtigung erfolgt ist', 'bei Widerruf der Einwilligung unverzüglich', 'spätestens 12 Monate nach Eingang der Anmeldung', 'Andere Geschäfts- oder Vertragskorrespondenz', 'unverbindliches Interesse', 'gc.zgo.at', 'form.taxi']) {
        assert.ok(html.includes(phrase), `datenschutz.html: missing ${phrase}`);
    }
    for (const phrase of ['Betreiberentscheidung ausstehend', 'keine Analyse- oder Tracking-Dienste', 'Es werden keine Schriftarten oder sonstigen Inhalte von Drittanbietern geladen']) {
        assert.ok(!html.includes(phrase), `datenschutz.html: false blanket claim still present: ${phrase}`);
    }
});

function landingScript(rel) {
    const html = readPage(rel);
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    const main = scripts.find((s) => s.includes('form.taxi/s/'));
    assert.ok(main, `${rel}: inline form script not found`);
    return main;
}

function runLanding(rel, opts = {}) {
    // Two-CTA harness: hero + final forms, two buy buttons, two notes.
    // fetch is always the stub below, so no live request can occur.
    function makeNote(key) {
        return {
            innerHTML: '', className: '', _msgKey: undefined, _cls: '', _check: false,
            attrs: {},
            getAttribute(k) { return k === 'data-i18n' ? key : (k in this.attrs ? this.attrs[k] : null); },
            setAttribute(k, v) { this.attrs[k] = v; },
        };
    }
    function makeInput(v) { return { value: v, focusCalls: 0, focus() { this.focusCalls++; } }; }
    function makeBtn() {
        return {
            disabled: false, _h: {}, attrs: {},
            addEventListener(type, fn) { this._h[type] = fn; },
            setAttribute(k, v) { this.attrs[k] = v; },
            getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
        };
    }
    const noteHero = makeNote('noteHero');
    const noteFinal = makeNote('noteFinal');
    const inputHero = makeInput(opts.email ?? '');
    const inputFinal = makeInput(opts.emailFinal ?? opts.email ?? '');
    const submitHero = makeBtn();
    const submitFinal = makeBtn();
    const buyHero = makeBtn();
    const buyFinal = makeBtn();
    const selectHero = opts.tool === null ? null : { value: opts.tool ?? 'Win+V', focusCalls: 0, focus() { this.focusCalls++; } };
    const selectFinal = opts.tool === null ? null : { value: opts.toolFinal ?? opts.tool ?? 'Win+V', focusCalls: 0, focus() { this.focusCalls++; } };
    function makeBlock(note, input) {
        return {
            querySelector(sel) {
                if (sel.includes('form-note')) return note;
                if (sel.includes('email')) return input;
                return null;
            },
        };
    }
    const blockHero = makeBlock(noteHero, inputHero);
    const blockFinal = makeBlock(noteFinal, inputFinal);
    function makeForm(input, submitBtn, select, block) {
        return {
            _h: {}, attrs: {},
            addEventListener(type, fn) { this._h[type] = fn; },
            setAttribute(k, v) { this.attrs[k] = v; },
            getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
            querySelector(sel) {
                if (sel.includes('email')) return input;
                if (sel.includes('submit')) return submitBtn;
                if (sel.includes('tool-select')) return select;
                return null;
            },
            closest() { return block; },
        };
    }
    const formHero = makeForm(inputHero, submitHero, selectHero, blockHero);
    const formFinal = makeForm(inputFinal, submitFinal, selectFinal, blockFinal);
    buyHero.closest = () => blockHero;
    buyFinal.closest = () => blockFinal;
    function makeBackLink() {
        return {
            innerHTML: '', attrs: { href: '../index.html' },
            getAttribute(k) {
                if (k === 'data-i18n') return 'backHome';
                return k in this.attrs ? this.attrs[k] : null;
            },
            setAttribute(k, v) { this.attrs[k] = v; },
        };
    }
    const backHomeLinks = [makeBackLink(), makeBackLink()];
    const i18nEls = [...backHomeLinks, noteHero, noteFinal];
    function makeLangBtn(l) {
        return {
            _lang: l, _h: {}, attrs: {},
            getAttribute(k) { return k === 'data-setlang' ? l : (k in this.attrs ? this.attrs[k] : null); },
            setAttribute(k, v) { this.attrs[k] = v; },
            addEventListener(type, fn) { this._h[type] = fn; },
        };
    }
    const langBtns = [makeLangBtn('de'), makeLangBtn('en')];
    const metaDesc = {
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    };
    const sessionData = {};
    const storageKey = opts.storageKey || (rel.startsWith('vlip') ? 'vlip-lang' : 'stepshot-lang');
    if (opts.sessionLang) sessionData[storageKey] = opts.sessionLang;
    const localData = {};
    if (opts.localLang) localData['aks-lang'] = opts.localLang;
    const calls = [];
    const fetchImpl = opts.fetch || (async () => acknowledged());
    const doc = {
        documentElement: { lang: '', classList: { add() {}, toggle() {} } },
        title: '',
        querySelector(sel) {
            if (sel.includes('meta[name=description]')) return metaDesc;
            return null;
        },
        getElementById() { return null; },
        querySelectorAll(sel) {
            if (sel === '.signup-form') return [formHero, formFinal];
            if (sel === '.buy-btn') return [buyHero, buyFinal];
            if (sel.includes('backHome')) return backHomeLinks;
            if (sel === '[data-setlang]') return langBtns;
            if (sel === '.form-note') return [noteHero, noteFinal];
            if (sel === '[data-i18n]') return i18nEls;
            return [];
        },
    };
    const win = {
        matchMedia() { return { matches: true }; },
        location: { search: opts.search || '' },
        sessionStorage: {
            getItem(k) { return k in sessionData ? sessionData[k] : null; },
            setItem(k, v) { sessionData[k] = v; },
        },
        localStorage: {
            getItem(k) { return k in localData ? localData[k] : null; },
            setItem(k, v) { localData[k] = v; },
        },
        addEventListener() {},
    };
    const sandbox = {
        window: win,
        document: doc,
        localStorage: win.localStorage,
        sessionStorage: win.sessionStorage,
        navigator: { language: opts.navigatorLang || 'en' },
        fetch(url, init) { calls.push({ url, init }); return fetchImpl(url, init); },
        URLSearchParams,
        FormData,
        console,
    };
    vm.createContext(sandbox);
    vm.runInContext(landingScript(rel), sandbox);
    return {
        note: noteHero, noteFinal, input: inputHero, inputFinal,
        submitBtn: submitHero, submitFinalBtn: submitFinal, buyBtn: buyHero, buyFinal,
        select: selectHero, selectFinal, calls, doc, backHomeLinks, langBtns, sessionData,
        submit() { formHero._h.submit({ preventDefault() {} }); },
        submitFinal() { formFinal._h.submit({ preventDefault() {} }); },
        clickBuy() { buyHero._h.click(); },
        clickBuyFinal() { buyFinal._h.click(); },
        setLang(l) { langBtns.find((b) => b._lang === l)._h.click(); },
        lang() { return doc.documentElement.lang; },
    };
}

async function flush() {
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
}

function acknowledged() { return { ok: true, status: 200, json: async () => ({ success: true }) }; }

function payloadOf(h) {
    assert.equal(h.calls.length, 1, 'expected exactly one mocked request');
    assert.equal(h.calls[0].init.headers.Accept, "application/json");
    assert.equal(h.calls[0].init.headers["Content-Type"], undefined);
    assert.ok(h.calls[0].init.body instanceof FormData);
    return Object.fromEntries(h.calls[0].init.body);
}

function deferredFetch() {
    let resolveFn;
    const promise = new Promise((res) => { resolveFn = res; });
    return { fetch: () => promise, resolve(v) { resolveFn(v); } };
}

test('vlip mock: invalid email sends nothing and warns', async () => {
    const h = runLanding('vlip/index.html', { email: 'not-an-email' });
    h.submit();
    await flush();
    assert.equal(h.calls.length, 0);
    assert.match(h.note.className, /warn/);
});

test('vlip mock: missing tool sends nothing and warns', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', tool: '' });
    h.submit();
    await flush();
    assert.equal(h.calls.length, 0);
    assert.match(h.note.innerHTML, /what do you use today/i);
});

test('vlip mock: valid submit on acknowledged 200 posts preserved payload and confirms', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', search: '?utm_source=aks_home&utm_campaign=site_navigation' });
    h.submit();
    await flush();
    assert.equal(h.calls[0].url, 'https://form.taxi/s/zbe8e28q');
    assert.deepEqual(payloadOf(h), {
        price: '$14.99', price_cell: 'a-14.99', lang: 'en',
        utm_source: 'aks_home', utm_campaign: 'site_navigation',
        email: 'a@b.de', intent: 'launch-list', current_tool: 'Win+V',
    });
    assert.match(h.note.innerHTML, /Received, thank you/);
    assert.match(h.note.innerHTML, /not guaranteed/);
    assert.equal(h.input.value, '');
    assert.equal(h.submitBtn.disabled, false);
});

test('vlip mock: price cell b and UTM whitelist are forwarded', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', search: '?cell=b&utm_medium=news' });
    h.submit();
    await flush();
    const p = payloadOf(h);
    assert.equal(p.price, '$9.99');
    assert.equal(p.price_cell, 'b-9.99');
    assert.equal(p.utm_medium, 'news');
    assert.ok(!('utm_source' in p));
});

test('vlip mock: non-2xx and network error warn retryably without confirming', async () => {
    for (const fetchImpl of [async () => ({ ok: false, status: 500 }), async () => { throw new Error('offline'); }]) {
        const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: fetchImpl });
        h.submit();
        await flush();
        assert.match(h.note.className, /warn/);
        assert.match(h.note.innerHTML, /try again/i);
        assert.ok(!h.note.innerHTML.includes('Received, thank you'), 'must not confirm on failure');
        assert.equal(h.input.value, 'a@b.de');
        assert.equal(h.submitBtn.disabled, false);
    }
});

test('vlip mock: double submit while in flight sends once', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: () => new Promise(() => {}) });
    h.submit();
    h.submit();
    assert.equal(h.calls.length, 1);
});

test('vlip mock: buy click confirms only on acknowledged 200 as non-binding interest', async () => {
    const ok = runLanding('vlip/index.html', { email: '' });
    ok.clickBuy();
    await flush();
    const p = payloadOf(ok);
    assert.equal(p.intent, 'buy-intent');
    assert.ok(!('email' in p));
    assert.match(ok.note.innerHTML, /non-binding interest/);

    const bad = runLanding('vlip/index.html', { email: '', fetch: async () => { throw new Error('offline'); } });
    bad.clickBuy();
    await flush();
    assert.match(bad.note.className, /warn/);
    assert.ok(!bad.note.innerHTML.includes('non-binding interest'), 'must not confirm interest on failed POST');
});

test('vlip mock: double buy click while in flight sends once', async () => {
    const h = runLanding('vlip/index.html', { email: '', fetch: () => new Promise(() => {}) });
    h.clickBuy();
    h.clickBuy();
    assert.equal(h.calls.length, 1);
});

test('stepshot mock: invalid email sends nothing and warns', async () => {
    const h = runLanding('stepshot/index.html', { email: 'nope' });
    h.submit();
    await flush();
    assert.equal(h.calls.length, 0);
    assert.match(h.note.className, /warn/);
});

test('stepshot mock: valid submit on acknowledged 200 posts preserved payload plus whitelisted UTM', async () => {
    const h = runLanding('stepshot/index.html', { email: 'a@b.de', search: '?utm_source=aks_home&utm_campaign=site_navigation&utm_medium=x' });
    h.submit();
    await flush();
    assert.equal(h.calls[0].url, 'https://form.taxi/s/7qhj323y');
    assert.deepEqual(payloadOf(h), {
        email: 'a@b.de', intent: 'launch-list', price: '$29', lang: 'en',
        utm_source: 'aks_home', utm_campaign: 'site_navigation', utm_medium: 'x',
    });
    assert.match(h.note.innerHTML, /Received, thank you/);
    assert.match(h.note.innerHTML, /not guaranteed/);
    assert.equal(h.input.value, '');
});

test('stepshot mock: non-2xx and network error warn retryably without confirming', async () => {
    for (const fetchImpl of [async () => ({ ok: false, status: 503 }), async () => { throw new Error('offline'); }]) {
        const h = runLanding('stepshot/index.html', { email: 'a@b.de', fetch: fetchImpl });
        h.submit();
        await flush();
        assert.match(h.note.className, /warn/);
        assert.ok(!h.note.innerHTML.includes('Received, thank you'), 'must not confirm on failure');
        assert.equal(h.input.value, 'a@b.de');
        assert.equal(h.submitBtn.disabled, false);
    }
});

test('stepshot mock: double submit while in flight sends once', async () => {
    const h = runLanding('stepshot/index.html', { email: 'a@b.de', fetch: () => new Promise(() => {}) });
    h.submit();
    h.submit();
    assert.equal(h.calls.length, 1);
});

test('stepshot mock: buy click confirms only on acknowledged 200 as non-binding interest', async () => {
    const ok = runLanding('stepshot/index.html', { email: '', search: '?utm_source=aks_home' });
    ok.clickBuy();
    await flush();
    const p = payloadOf(ok);
    assert.deepEqual(p, { intent: 'buy-29', price: '$29', lang: 'en', utm_source: 'aks_home' });
    assert.match(ok.note.innerHTML, /non-binding interest/);

    const bad = runLanding('stepshot/index.html', { email: '', fetch: async () => ({ ok: false, status: 500 }) });
    bad.clickBuy();
    await flush();
    assert.match(bad.note.className, /warn/);
    assert.ok(!bad.note.innerHTML.includes('non-binding interest'), 'must not confirm interest on failed POST');
});

test('stepshot mock: double buy click while in flight sends once', async () => {
    const h = runLanding('stepshot/index.html', { email: '', fetch: () => new Promise(() => {}) });
    h.clickBuy();
    h.clickBuy();
    assert.equal(h.calls.length, 1);
});

test('vlip mock: pending hero submit blocks final submit and both buy buttons', async () => {
    const d = deferredFetch();
    const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: d.fetch });
    h.submit();
    assert.equal(h.calls.length, 1);
    assert.equal(h.submitBtn.disabled, true);
    assert.equal(h.submitFinalBtn.disabled, true);
    assert.equal(h.buyBtn.disabled, true);
    assert.equal(h.buyFinal.disabled, true);
    assert.equal(h.note.attrs['aria-busy'], 'true');
    h.submitFinal();
    h.clickBuy();
    h.clickBuyFinal();
    assert.equal(h.calls.length, 1, 'cross-CTA duplicate POST while pending');
    d.resolve(acknowledged());
    await flush();
    assert.equal(h.submitBtn.disabled, false);
    assert.equal(h.submitFinalBtn.disabled, false);
    assert.equal(h.buyBtn.disabled, false);
    assert.equal(h.buyFinal.disabled, false);
    assert.equal(h.note.attrs['aria-busy'], 'false');
    assert.match(h.note.innerHTML, /Received, thank you/);
    h.submitFinal();
    await flush();
    assert.equal(h.calls.length, 2, 'final form works again after release');
});

test('stepshot mock: pending buy blocks both submits and the other buy', async () => {
    const d = deferredFetch();
    const h = runLanding('stepshot/index.html', { email: 'a@b.de', fetch: d.fetch });
    h.clickBuyFinal();
    assert.equal(h.calls.length, 1);
    assert.equal(h.submitBtn.disabled, true);
    assert.equal(h.submitFinalBtn.disabled, true);
    assert.equal(h.buyBtn.disabled, true);
    assert.equal(h.buyFinal.disabled, true);
    assert.equal(h.noteFinal.attrs['aria-busy'], 'true');
    h.submit();
    h.clickBuy();
    assert.equal(h.calls.length, 1, 'cross-CTA duplicate POST while pending');
    d.resolve(acknowledged());
    await flush();
    assert.equal(h.noteFinal.attrs['aria-busy'], 'false');
    assert.match(h.noteFinal.innerHTML, /non-binding interest/);
    assert.equal(h.submitBtn.disabled, false);
    assert.equal(h.buyFinal.disabled, false);
});

test('vlip mock: 204 without acknowledgement is retryable failure', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: async () => ({ status: 204 }) });
    h.submit();
    await flush();
    assert.match(h.note.className, /warn/);
    assert.equal(h.input.value, 'a@b.de');
});

test('stepshot mock: 204 buy without acknowledgement is retryable failure', async () => {
    const h = runLanding('stepshot/index.html', { email: '', fetch: async () => ({ ok: true, status: 204 }) });
    h.clickBuy();
    await flush();
    assert.match(h.note.className, /warn/);
    assert.equal(h.buyBtn.disabled, false);
});

test('vlip mock: 500 then retry sends again with unchanged payload', async () => {
    let attempt = 0;
    const h = runLanding('vlip/index.html', {
        email: 'a@b.de',
        search: '?utm_source=aks_home&utm_campaign=site_navigation',
        fetch: async () => (++attempt === 1 ? { ok: false, status: 500 } : acknowledged()),
    });
    h.submit();
    await flush();
    assert.match(h.note.className, /warn/);
    assert.equal(h.calls.length, 1);
    h.submit();
    await flush();
    assert.equal(h.calls.length, 2);
    assert.deepEqual(Object.fromEntries(h.calls[0].init.body), Object.fromEntries(h.calls[1].init.body));
    assert.match(h.note.innerHTML, /Received, thank you/);
});

test('vlip mock: language switch during pending keeps translated sending state', async () => {
    const d = deferredFetch();
    const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: d.fetch });
    h.submit();
    assert.match(h.note.innerHTML, /Sending/);
    h.setLang('de');
    assert.equal(h.lang(), 'de');
    assert.match(h.note.innerHTML, /Wird gesendet/);
    assert.equal(h.note.attrs['aria-busy'], 'true');
    assert.equal(h.submitFinalBtn.disabled, true);
    assert.equal(h.calls.length, 1);
    d.resolve(acknowledged());
    await flush();
    assert.match(h.note.innerHTML, /Angekommen, danke/);
    h.setLang('en');
    assert.match(h.note.innerHTML, /Received, thank you/);
    assert.ok(!h.note.innerHTML.includes('In private testing on Windows'), 'success must not revert to idle note');
});

test('vlip mock: error status survives language switch translated', async () => {
    const h = runLanding('vlip/index.html', { email: 'a@b.de', fetch: async () => ({ ok: false, status: 500 }) });
    h.submit();
    await flush();
    assert.match(h.note.innerHTML, /try again/);
    h.setLang('de');
    assert.match(h.note.innerHTML, /noch einmal/);
    assert.match(h.note.className, /warn/);
});

test('stepshot mock: language switch during pending keeps translated state', async () => {
    const d = deferredFetch();
    const h = runLanding('stepshot/index.html', { email: 'a@b.de', fetch: d.fetch });
    h.submit();
    assert.match(h.note.innerHTML, /Sending/);
    h.setLang('de');
    assert.match(h.note.innerHTML, /Wird gesendet/);
    assert.equal(h.note.attrs['aria-busy'], 'true');
    d.resolve(acknowledged());
    await flush();
    assert.match(h.note.innerHTML, /Angekommen, danke/);
    h.setLang('en');
    assert.match(h.note.innerHTML, /Received, thank you/);
});

test('stepshot mock: network error then retry sends again with unchanged payload', async () => {
    let attempt = 0;
    const h = runLanding('stepshot/index.html', {
        email: 'a@b.de',
        fetch: async () => { if (++attempt === 1) throw new Error('offline'); return acknowledged(); },
    });
    h.submit();
    await flush();
    assert.match(h.note.className, /warn/);
    h.submit();
    await flush();
    assert.equal(h.calls.length, 2);
    assert.deepEqual(Object.fromEntries(h.calls[0].init.body), Object.fromEntries(h.calls[1].init.body));
    assert.match(h.note.innerHTML, /Received, thank you/);
});

test('vlip mock: valid ?lang=de wins over navigator, invalid ?lang=fr falls back', async () => {
    const de = runLanding('vlip/index.html', { email: 'a@b.de', search: '?lang=de', navigatorLang: 'en' });
    assert.equal(de.lang(), 'de');
    de.submit();
    await flush();
    assert.equal(payloadOf(de).lang, 'de');
    assert.equal(de.backHomeLinks[0].attrs.href, '../index.html?lang=de');

    const fr = runLanding('vlip/index.html', { email: 'a@b.de', search: '?lang=fr', navigatorLang: 'en' });
    assert.equal(fr.lang(), 'en');
    fr.submit();
    await flush();
    assert.equal(payloadOf(fr).lang, 'en');
    assert.equal(fr.backHomeLinks[0].attrs.href, '../index.html?lang=en');
});

test('stepshot mock: valid ?lang=en wins over stored de, invalid ?lang=fr falls back to stored', async () => {
    const en = runLanding('stepshot/index.html', { email: 'a@b.de', search: '?lang=en', sessionLang: 'de' });
    assert.equal(en.lang(), 'en');
    en.submit();
    await flush();
    assert.equal(payloadOf(en).lang, 'en');

    const fr = runLanding('stepshot/index.html', { email: 'a@b.de', search: '?lang=fr', sessionLang: 'de' });
    assert.equal(fr.lang(), 'de');
    fr.submit();
    await flush();
    assert.equal(payloadOf(fr).lang, 'de');
    assert.equal(fr.backHomeLinks[1].attrs.href, '../index.html?lang=de');
});

test('landing mocks only ever call the exact Form.taxi endpoint (no live request)', async () => {
    for (const [rel, endpoint] of [['vlip/index.html', 'https://form.taxi/s/zbe8e28q'], ['stepshot/index.html', 'https://form.taxi/s/7qhj323y']]) {
        const h = runLanding(rel, { email: 'a@b.de' });
        h.submit();
        h.clickBuy();
        await flush();
        assert.ok(h.calls.length >= 1);
        for (const c of h.calls) assert.equal(c.url, endpoint);
    }
});

function runHome(opts = {}) {
    const html = readPage('index.html');
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    const main = scripts.find((s) => s.includes('vlipHTML'));
    assert.ok(main, 'index.html: main script not found');
    const stored = {};
    if (opts.storedLang) stored['aks-lang'] = opts.storedLang;
    function makeToggle(l) {
        return {
            _lang: l, _h: {}, classes: new Set(),
            getAttribute(k) { return k === 'data-lang' ? l : null; },
            addEventListener(t, fn) { this._h[t] = fn; },
            classList: { toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); }, _s: null },
        };
    }
    const toggles = [makeToggle('de'), makeToggle('en')];
    toggles.forEach((t) => { t.classList._s = t.classes; });
    function makeSceneLink(key, href) {
        return {
            _key: key, attrs: { href },
            getAttribute(k) { return k === 'data-i' ? key : (k === 'href' ? this.attrs.href : null); },
            setAttribute(k, v) { this.attrs[k] = v; },
        };
    }
    const sceneLinks = [
        makeSceneLink('vlip_link', 'vlip/?utm_source=aks_home&utm_campaign=site_navigation'),
        makeSceneLink('ss_link', 'stepshot/?utm_source=aks_home&utm_campaign=site_navigation'),
    ];
    const docEl = { lang: '', classList: { add() {} } };
    const doc = {
        documentElement: docEl,
        title: '',
        querySelector() { return null; },
        getElementById() { return null; },
        querySelectorAll(sel) {
            if (sel === 'a.scene-link') return sceneLinks;
            if (sel === '.langtoggle button') return toggles;
            return [];
        },
    };
    const win = {
        matchMedia() { return { matches: true }; },
        location: { search: opts.search || '' },
        addEventListener() {},
    };
    const sandbox = {
        window: win,
        document: doc,
        navigator: { language: opts.navigatorLang || 'en-US' },
        localStorage: {
            getItem(k) { return k in stored ? stored[k] : null; },
            setItem(k, v) { stored[k] = v; },
        },
        URLSearchParams,
        setTimeout, clearTimeout, setInterval, clearInterval,
        console,
    };
    vm.createContext(sandbox);
    vm.runInContext(main, sandbox);
    return { docEl, sceneLinks, stored };
}

test('homepage: valid ?lang= wins over stored and is appended to product links with UTM', () => {
    const h = runHome({ search: '?lang=de', storedLang: 'en', navigatorLang: 'en-US' });
    assert.equal(h.docEl.lang, 'de');
    assert.equal(h.sceneLinks[0].attrs.href, 'vlip/?utm_source=aks_home&utm_campaign=site_navigation&lang=de');
    assert.equal(h.sceneLinks[1].attrs.href, 'stepshot/?utm_source=aks_home&utm_campaign=site_navigation&lang=de');
    assert.equal(h.stored['aks-lang'], 'de');
});

test('homepage: invalid ?lang=fr falls back to stored, then navigator', () => {
    const storedCase = runHome({ search: '?lang=fr', storedLang: 'en', navigatorLang: 'de-DE' });
    assert.equal(storedCase.docEl.lang, 'en');
    assert.ok(storedCase.sceneLinks[0].attrs.href.endsWith('&lang=en'));
    const navCase = runHome({ search: '?lang=fr', navigatorLang: 'de-DE' });
    assert.equal(navCase.docEl.lang, 'de');
    assert.ok(navCase.sceneLinks[1].attrs.href.endsWith('&lang=de'));
});

test('Form.taxi: both launch and buy requests reject unacknowledged responses', async () => {
    for (const rel of ['vlip/index.html', 'stepshot/index.html']) {
        for (const action of ['submit', 'clickBuy']) {
            for (const makeResponse of [
                () => ({ status: 204, ok: true }),
                () => ({ status: 200, ok: true, json: async () => ({ success: false }) }),
                () => ({ status: 200, ok: true, json: async () => ({ success: "true" }) }),
                () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('invalid JSON'); } }),
            ]) {
                const h = runLanding(rel, { email: 'a@b.de', fetch: async () => makeResponse() });
                h[action]();
                await flush();
                assert.match(h.note.className, /warn/, rel + ' ' + action);
                assert.equal(h.input.value, 'a@b.de');
                assert.equal(h.submitBtn.disabled, false);
            }
        }
    }
});

test('Form.taxi: both CTAs retain their pending lock through JSON parsing', async () => {
    for (const rel of ['vlip/index.html', 'stepshot/index.html']) {
        const d = deferredFetch();
        const h = runLanding(rel, { email: 'a@b.de', fetch: async () => ({ status: 200, ok: true, json: d.fetch }) });
        h.submit();
        await flush();
        assert.equal(h.buyBtn.disabled, true);
        h.clickBuy();
        assert.equal(h.calls.length, 1);
        d.resolve({ success: true });
        await flush();
        assert.match(h.note.className, /ok/);
        assert.equal(h.buyBtn.disabled, false);
    }
});
