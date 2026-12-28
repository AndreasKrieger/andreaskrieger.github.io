// Reproducible local browser check for website issue #2 (Playwright).
//
// Serves the workspace over http://127.0.0.1 and verifies in a real
// Chromium:
//  - every page and local asset answers HTTP 200 (hermetic, local only)
//  - strict request allowlist: only the local origin is continued;
//    the two exact Form.taxi endpoints are mocked (2xx incl. 204,
//    4xx, 5xx, network abort, delayed/pending) and GoatCounter's
//    count.js is fulfilled empty locally. Every other external
//    request is aborted and recorded as a failure. No real lead or
//    analytics hit can be produced.
//  - form behaviour through the real pages: valid submit payload,
//    204 buy, retryable errors with distinct retry, shared pending
//    lock across both CTAs, language switch preserving status
//  - ?lang= valid/invalid handling and return/product link language
//  - overflow at desktop/tablet/mobile widths + screenshots,
//    keyboard focus, reduced motion
//
// Usage: node tests/website-regression/browser-check.mjs
// Requires a locally installed playwright package (nothing is
// installed by this script). Exit 0 = pass, 1 = check failures,
// 2 = BLOCKED (no driver; fail-closed, never a pass).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAGES = ['/', '/vlip/', '/stepshot/', '/datenschutz.html', '/impressum.html'];
const VIEWPORTS = [
    { name: 'desktop-1440', width: 1440, height: 900 },
    { name: 'tablet-900', width: 900, height: 900 },
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-420', width: 420, height: 844 },
];
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };

function startServer() {
    const server = http.createServer((req, res) => {
        try {
            const url = new URL(req.url, 'http://127.0.0.1');
            let rel = decodeURIComponent(url.pathname);
            if (rel.endsWith('/')) rel += 'index.html';
            const file = path.join(ROOT, rel);
            if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                res.writeHead(404).end('not found');
                return;
            }
            res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
            fs.createReadStream(file).pipe(res);
        } catch {
            res.writeHead(500).end();
        }
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function httpChecks(base) {
    const failures = [];
    for (const page of PAGES) {
        const res = await fetch(base + page);
        if (!res.ok) failures.push(`${page} -> HTTP ${res.status}`);
    }
    for (const page of ['/', '/vlip/', '/stepshot/']) {
        const html = await (await fetch(base + page)).text();
        if (html.includes('fonts.googleapis.com') || html.includes('fonts.gstatic.com')) {
            failures.push(`${page} still references Google Fonts`);
        }
    }
    return failures;
}

function resetMock(state) {
    state.mock = { status: 200, abort: false, delayMs: 0 };
    state.captured.length = 0;
}

// Strict allowlist: local origin continues; the exact Form.taxi
// endpoints are mocked; GoatCounter count.js is served empty
// locally; anything else is aborted and recorded as a violation.
function attachAllowlist(context, base, state) {
    return context.route('**/*', async (route) => {
        const req = route.request();
        const url = req.url();
        let u;
        try { u = new URL(url); } catch { state.violations.push(url); await route.abort(); return; }
        if (u.origin === base) { await route.continue(); return; }
        const isFormTaxi = u.origin === 'https://form.taxi' &&
            (u.pathname === '/s/zbe8e28q' || u.pathname === '/s/7qhj323y');
        if (isFormTaxi) {
            const requestHeaders = req.headers();
            if (requestHeaders.accept !== 'application/json' || !requestHeaders['content-type']?.startsWith('multipart/form-data;')) {
                state.violations.push('Invalid Form.taxi request headers: ' + url);
                await route.abort();
                return;
            }
            const data = await new Response(req.postDataBuffer(), {
                headers: { 'Content-Type': requestHeaders['content-type'] }
            }).formData();
            state.captured.push({ url, method: req.method(), body: JSON.stringify(Object.fromEntries(data)) });
            if (state.mock.hold) await state.mock.hold;
            if (state.mock.delayMs) await new Promise((r) => setTimeout(r, state.mock.delayMs));
            if (state.mock.abort) { await route.abort('failed'); return; }
            if (state.mock.status === 204) { await route.fulfill({ status: 204 }); return; }
            await route.fulfill({ status: state.mock.status, contentType: 'application/json', body: state.mock.body ?? JSON.stringify({ success: state.mock.status === 200 }) });
            return;
        }
        if (u.origin === 'https://gc.zgo.at' && u.pathname === '/count.js') {
            await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
            return;
        }
        state.violations.push(url);
        await route.abort();
    });
}

async function waitNote(page, index, needle, label, failures) {
    try {
        await page.waitForFunction(
            ({ i, n }) => {
                const el = document.querySelectorAll('.form-note')[i];
                return !!el && el.textContent.includes(n);
            },
            { i: index, n: needle },
            { timeout: 8000 },
        );
    } catch {
        failures.push(`${label}: note ${index} never showed "${needle}"`);
    }
}

async function waitNoteClass(page, index, cls, label, failures) {
    try {
        await page.waitForFunction(
            ({ i, c }) => {
                const el = document.querySelectorAll('.form-note')[i];
                return !!el && el.className.split(/\s+/).includes(c);
            },
            { i: index, c: cls },
            { timeout: 8000 },
        );
    } catch {
        failures.push(`${label}: note ${index} never got class "${cls}"`);
    }
}

async function fillHero(page, needsTool) {
    const form = page.locator('.signup-form').nth(0);
    await form.locator('input[type=email]').fill('a@b.de');
    if (needsTool) await form.locator('select.tool-select').selectOption('Win+V');
    return form;
}

async function landingScenarios(browser, base, state, failures, shots) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    await attachAllowlist(ctx, base, state);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const check = (cond, label) => { if (!cond) failures.push(label); };

    const configs = [
        { path: '/vlip/', endpoint: '/s/zbe8e28q', price: '$14.99', buyIntent: 'buy-intent', needsTool: true },
        { path: '/stepshot/', endpoint: '/s/7qhj323y', price: '$29', buyIntent: 'buy-29', needsTool: false },
    ];

    for (const cfg of configs) {
        // 2xx submit: preserved payload, transport-only acknowledgement.
        resetMock(state);
        await page.goto(base + cfg.path + '?utm_source=aks_home&utm_campaign=site_navigation', { waitUntil: 'domcontentloaded' });
        const form = await fillHero(page, cfg.needsTool);
        await form.locator('button[type=submit]').click();
        await waitNote(page, 0, 'Received, thank you', `${cfg.path} 2xx submit`, failures);
        check(state.captured.length === 1, `${cfg.path} 2xx: expected 1 request, got ${state.captured.length}`);
        if (state.captured.length === 1) {
            check(state.captured[0].url.endsWith(cfg.endpoint), `${cfg.path} 2xx: wrong endpoint ${state.captured[0].url}`);
            const body = JSON.parse(state.captured[0].body);
            check(body.email === 'a@b.de' && body.intent === 'launch-list' && body.price === cfg.price &&
                body.lang === 'en' && body.utm_source === 'aks_home' && body.utm_campaign === 'site_navigation',
                `${cfg.path} 2xx: payload changed: ${state.captured[0].body}`);
        }
        const noteText = await page.evaluate(() => document.querySelectorAll('.form-note')[0].textContent);
        check(noteText.includes('not guaranteed'), `${cfg.path} 2xx: no transport-only wording`);

        // 204 buy: missing provider acknowledgement is a retryable failure.
        resetMock(state);
        state.mock.status = 204;
        await page.goto(base + cfg.path, { waitUntil: 'domcontentloaded' });
        await page.locator('.buy-btn').nth(0).click();
        await waitNoteClass(page, 0, 'warn', `${cfg.path} 204 buy`, failures);
        check(state.captured.length === 1, `${cfg.path} 204: expected 1 request`);
        if (state.captured.length === 1) {
            const body = JSON.parse(state.captured[0].body);
            check(body.intent === cfg.buyIntent && !('email' in body), `${cfg.path} 204: buy payload changed`);
        }

        // 200 alone is insufficient. Verify refusal and malformed JSON for both CTAs.
        for (const body of ['{"success":false}', 'not JSON', '{"success":"true"}']) {
            resetMock(state);
            state.mock.body = body;
            await page.goto(base + cfg.path, { waitUntil: 'domcontentloaded' });
            const f = await fillHero(page, cfg.needsTool);
            await f.locator('button[type=submit]').click();
            await waitNoteClass(page, 0, 'warn', `${cfg.path} 200 without acknowledgement`, failures);
            check(await f.locator('input[type=email]').inputValue() === 'a@b.de', `${cfg.path}: input lost on failed acknowledgement`);
            await page.locator('.buy-btn').nth(1).click();
            await waitNoteClass(page, 1, 'warn', `${cfg.path} buy without acknowledgement`, failures);
            check(state.captured.length === 2, `${cfg.path}: expected 2 failed mocked acknowledgement requests`);
        }

        // 4xx and 5xx: retryable warning, then distinct retry succeeds
        // with an unchanged payload.
        for (const status of [400, 500]) {
            resetMock(state);
            state.mock.status = status;
            await page.goto(base + cfg.path + '?utm_source=aks_home', { waitUntil: 'domcontentloaded' });
            const f = await fillHero(page, cfg.needsTool);
            await f.locator('button[type=submit]').click();
            await waitNoteClass(page, 0, 'warn', `${cfg.path} ${status}`, failures);
            const badText = await page.evaluate(() => document.querySelectorAll('.form-note')[0].textContent);
            check(!badText.includes('Received, thank you'), `${cfg.path} ${status}: must not confirm`);
            check(!(await f.locator('button[type=submit]').isDisabled()), `${cfg.path} ${status}: submit must be re-enabled`);
            state.mock.status = 200;
            await f.locator('button[type=submit]').click();
            await waitNote(page, 0, 'Received, thank you', `${cfg.path} ${status} retry`, failures);
            check(state.captured.length === 2, `${cfg.path} ${status}: retry must send a second request`);
            if (state.captured.length === 2) {
                check(state.captured[0].body === state.captured[1].body, `${cfg.path} ${status}: retry payload changed`);
            }
        }

        // Network abort: retryable warning, no confirmation.
        resetMock(state);
        state.mock.abort = true;
        await page.goto(base + cfg.path, { waitUntil: 'domcontentloaded' });
        const nf = await fillHero(page, cfg.needsTool);
        await nf.locator('button[type=submit]').click();
        await waitNoteClass(page, 0, 'warn', `${cfg.path} network`, failures);
        check(state.captured.length === 1, `${cfg.path} network: expected 1 attempted request`);

        // Pending: shared lock across both CTAs, aria-busy, one POST.
        resetMock(state);
        let releasePending;
        state.mock.hold = new Promise((resolve) => { releasePending = resolve; });
        await page.goto(base + cfg.path, { waitUntil: 'domcontentloaded' });
        const pf = await fillHero(page, cfg.needsTool);
        await pf.locator('button[type=submit]').click();
        await waitNote(page, 0, 'Sending', `${cfg.path} pending`, failures);
        check(await page.locator('.signup-form').nth(1).locator('button[type=submit]').isDisabled(), `${cfg.path} pending: final submit not disabled`);
        check(await page.locator('.buy-btn').nth(0).isDisabled(), `${cfg.path} pending: hero buy not disabled`);
        check(await page.locator('.buy-btn').nth(1).isDisabled(), `${cfg.path} pending: final buy not disabled`);
        const busy = await page.evaluate(() => document.querySelectorAll('.form-note')[0].getAttribute('aria-busy'));
        check(busy === 'true', `${cfg.path} pending: aria-busy missing (got ${busy})`);
        await page.evaluate(() => {
            document.querySelectorAll('.signup-form')[1].dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
            document.querySelectorAll('.buy-btn')[1].click();
        });
        await page.waitForTimeout(300);
        check(state.captured.length === 1, `${cfg.path} pending: duplicate POST sent`);
        releasePending();
        await waitNote(page, 0, 'Received, thank you', `${cfg.path} pending resolve`, failures);

        // Locale: switch during pending keeps translated status;
        // valid/invalid ?lang= and return-link language.
        resetMock(state);
        let releaseLocale;
        state.mock.hold = new Promise((resolve) => { releaseLocale = resolve; });
        await page.goto(base + cfg.path + '?lang=en', { waitUntil: 'domcontentloaded' });
        check(await page.evaluate(() => document.documentElement.lang) === 'en', `${cfg.path} ?lang=en not applied`);
        const lf = await fillHero(page, cfg.needsTool);
        await lf.locator('button[type=submit]').click();
        await waitNote(page, 0, 'Sending', `${cfg.path} locale pending`, failures);
        await page.locator('[data-setlang="de"]').click();
        await waitNote(page, 0, 'Wird gesendet', `${cfg.path} locale switch`, failures);
        check(await page.evaluate(() => document.querySelector('a[data-i18n="backHome"]').getAttribute('href')) === '../index.html?lang=de',
            `${cfg.path}: return link language missing`);
        releaseLocale();
        await waitNote(page, 0, 'Angekommen, danke', `${cfg.path} locale resolve`, failures);
        await page.locator('[data-setlang="en"]').click();
        await waitNote(page, 0, 'Received, thank you', `${cfg.path} locale back`, failures);

        await page.goto(base + cfg.path + '?lang=fr', { waitUntil: 'domcontentloaded' });
        check(await page.evaluate(() => document.documentElement.lang) === 'en', `${cfg.path} ?lang=fr must fall back to en`);
        await page.goto(base + cfg.path + '?lang=de', { waitUntil: 'domcontentloaded' });
        check(await page.evaluate(() => document.documentElement.lang) === 'de', `${cfg.path} ?lang=de not applied`);
        await page.screenshot({ path: path.join(shots, `${cfg.path === '/vlip/' ? 'vlip' : 'stepshot'}-locale-de.png`), fullPage: true });
    }

    // Homepage: ?lang= handling and product-link language (UTM kept).
    await page.goto(base + '/?lang=de', { waitUntil: 'domcontentloaded' });
    check(await page.evaluate(() => document.documentElement.lang) === 'de', 'home ?lang=de not applied');
    const vlipHref = await page.evaluate(() => document.querySelector('a.scene-link[data-i="vlip_link"]').getAttribute('href'));
    check(vlipHref === 'vlip/?utm_source=aks_home&utm_campaign=site_navigation&lang=de', `home vlip link language missing: ${vlipHref}`);
    await page.goto(base + '/?lang=fr', { waitUntil: 'domcontentloaded' });
    check(await page.evaluate(() => document.documentElement.lang) === 'de', 'home invalid lang must retain stored de');
    await page.evaluate(() => localStorage.removeItem('aks-lang'));
    await page.goto(base + '/?lang=fr', { waitUntil: 'domcontentloaded' });
    check(await page.evaluate(() => document.documentElement.lang) === 'en', 'home invalid lang without stored locale must fall back to navigator en');

    // Keyboard: tab reaches controls with visible focus; mockup
    // decoration is not presented as buttons.
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const fakeButtons = await page.evaluate(() => document.querySelectorAll('button.dbtn, button.tool').length);
    check(fakeButtons === 0, 'home: decorative mockup controls rendered as buttons');
    let sawFocusable = false;
    let sawOutline = false;
    for (let i = 0; i < 10; i++) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body) return null;
            const cs = getComputedStyle(el);
            return { tag: el.tagName, outline: cs.outlineStyle + '/' + cs.outlineWidth };
        });
        if (info && (info.tag === 'A' || info.tag === 'BUTTON')) sawFocusable = true;
        if (info && info.outline !== 'none/0px' && !info.outline.startsWith('none/')) sawOutline = true;
    }
    check(sawFocusable, 'home: keyboard tab never reached a link/button');
    check(sawOutline, 'home: no visible focus outline seen via keyboard');

    await ctx.close();
}

async function overflowShots(browser, base, state, failures, shots) {
    for (const vp of VIEWPORTS) {
        for (const p of ['/', '/vlip/', '/stepshot/']) {
            const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: 'en-US' });
            await attachAllowlist(ctx, base, state);
            const page = await ctx.newPage();
            const url = base + p + (p === '/' ? '' : '?utm_source=aks_home&utm_campaign=site_navigation');
            await page.goto(url, { waitUntil: 'domcontentloaded' });
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
            if (overflow > 0) failures.push(`OVERFLOW ${p} @${vp.name}: ${overflow}px`);
            const name = p === '/' ? 'home' : p.slice(1, -1);
            await page.screenshot({ path: path.join(shots, `${name}-${vp.name}.png`), fullPage: true });
            await ctx.close();
        }
    }
    // Reduced motion: content visible without animation.
    const ctx = await browser.newContext({ viewport: { width: 900, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await attachAllowlist(ctx, base, state);
    const page = await ctx.newPage();
    await page.goto(base + '/vlip/', { waitUntil: 'domcontentloaded' });
    const rm = await page.evaluate(() => ({
        mq: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        opacity: (() => { const el = document.querySelector('[data-reveal]'); return el ? getComputedStyle(el).opacity : null; })(),
    }));
    if (!rm.mq) failures.push('reduced-motion: media query did not match');
    if (rm.opacity !== '1') failures.push(`reduced-motion: reveal opacity ${rm.opacity} (expected 1)`);
    await ctx.close();
}

const server = await startServer();
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
let exitCode = 0;
const failures = (await httpChecks(base));
if (failures.length) {
    console.error('HTTP CHECK FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n'));
    exitCode = 1;
} else {
    console.log('HTTP checks passed: all pages resolve locally, no Google Fonts references.');
}

let pw = null;
try { pw = await import('playwright'); } catch { pw = null; }
if (!pw) {
    console.error('BLOCKED: no Playwright driver installed; real-browser check not executed (fail-closed). Install playwright locally (outside this script) and re-run.');
    server.close();
    process.exitCode = exitCode === 0 ? 2 : exitCode;
} else {
    const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'aks-browser-check-'));
    const state = { mock: { status: 200, abort: false, delayMs: 0 }, captured: [], violations: [] };
    const browser = await pw.chromium.launch();
    try {
        await landingScenarios(browser, base, state, failures, shots);
        await overflowShots(browser, base, state, failures, shots);
    } catch (err) {
        failures.push(`browser harness error: ${err && err.message ? err.message : err}`);
    } finally {
        await browser.close();
    }
    for (const v of state.violations) failures.push(`external request blocked (allowlist): ${v}`);
    if (failures.length) {
        console.error('BROWSER CHECK FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n'));
        exitCode = 1;
    } else {
        console.log('Browser checks (playwright) passed: mocks, pending lock, locale, overflow, keyboard, reduced-motion.');
    }
    console.log(`Screenshots: ${shots}`);
    server.close();
    process.exitCode = exitCode;
}
