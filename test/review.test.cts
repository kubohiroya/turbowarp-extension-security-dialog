const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><main id="app"></main></body></html>',
    {url: 'http://localhost/', pretendToBeVisual: true});
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element',
    'history', 'location', 'HTMLCollection', 'NodeList']) {
    Object.defineProperty(globalThis, name, {value: dom.window[name], configurable: true});
}
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
// React 16's browser scheduler keeps Node's native MessagePort referenced forever.
globalThis.MessageChannel = undefined;
const React = require('react');
const ReactDOM = require('react-dom');
const {act, Simulate} = require('react-dom/test-utils');
const {ExtensionReview} = require('../dist/react.cjs');
const {loadExtensionInfo} = require('../dist/index.cjs');

const row = (key, source, extra = {}) => ({key, ids: [key], source, ...extra});
const catalogRow = (key, extra) => row(key, {kind: 'catalog', url: `https://example.test/${key}.js`}, extra);
const cacheableRow = (key, extra) => row(key, {kind: 'remote-cacheable', url: `https://example.test/${key}.js`, sha256: 'a'.repeat(64)}, extra);

for (const locale of ['en', 'ja']) for (const contact of [
    'mailto:creator@example.test', 'http://creator.example.test/', 'https://creator.example.test/'
]) {
    test(`${locale}: badge, version and creator contact link to their own destinations (${contact})`, () => {
        const view = render({mode: 'add', locale, entries: [catalogRow('a', {
            metadata: {name: 'A', author: 'Creator', authorURL: contact,
                docsURL: 'https://example.github.io/a/', repository: 'https://github.com/example/a',
                version: '1.2.3-rc.1'}, state: {trusted: true}
        })]});
        const row = view.rowFor('a');
        const website = row.querySelector('.twextsec-trusted-link');
        assert.equal(website.href, 'https://example.github.io/a/');
        assert.notEqual(website.querySelector('.twextsec-trusted'), null);
        const release = row.querySelector('.twextsec-head a:not(.twextsec-trusted-link)');
        assert.equal(release.href, 'https://github.com/example/a/releases/tag/v1.2.3-rc.1');
        const creator = row.querySelector('.twextsec-contact a');
        assert.equal(creator.getAttribute('href'), contact);
        assert.match(row.querySelector('.twextsec-claim').textContent, /Creator/);
        for (const link of [website, release, creator]) {
            Simulate.click(link);
            assert.equal(row.querySelector('input[type="checkbox"]').checked, false);
        }
        view.unmount();
    });
}

for (const [locale, label, unknown] of [['en', 'Version', 'Not stated'], ['ja', 'バージョン', '記載なし']]) {
    test(`${locale}: every row states a version, from its address before its own claim`, () => {
        const embedded = {kind: 'embedded-data', sha256: 'a'.repeat(64)};
        const at = url => ({kind: 'legacy', url});
        const npm = 'https://cdn.jsdelivr.net/npm/@example/ext';
        const expected = {
            address: '0.27.0', claim: '0.27.0', gh: '1.2.0', release: '1.3.0-rc.1', listed: '0.28.0', own: '3.1.0',
            range: unknown, latest: unknown, plain: unknown, silent: unknown, inline: unknown
        };
        for (const overview of [true, false]) {
            const view = render({mode: 'open', locale, overview, entries: [
                row('address', at(`${npm}@0.27.0/dist/ext.js`)),
                row('claim', at(`${npm}@0.27.0/dist/ext.js`), {metadata: {version: '9.9.9'}}),
                row('gh', at('https://cdn.jsdelivr.net/gh/example/ext@v1.2.0/ext.js')),
                row('release', at('https://github.com/example/ext/releases/download/v1.3.0-rc.1/ext.js')),
                row('listed', embedded, {state: {trusted: true, listedURL: `${npm}@0.28.0/dist/ext.js`}}),
                row('own', embedded, {metadata: {version: '3.1.0'}}),
                row('range', at(`${npm}@0.27/dist/ext.js`)),
                row('latest', at(`${npm}@latest/dist/ext.js`)),
                row('plain', at('https://example.test/1.2.3/ext.js')),
                row('silent', embedded),
                row('inline', at('data:text/javascript,//%20https://unpkg.com/ext@1.0.0/ext.js'))
            ]});
            for (const [key, version] of Object.entries(expected)) {
                assert.equal(view.rowFor(key).querySelector('.twextsec-head').lastElementChild.textContent,
                    `${label} ${version}`, key);
            }
            view.unmount();
        }
    });
}

for (const [locale, older, different] of [
    ['en', 'This is an older version. The current version is 0.28.0.', 'This code is not the current version, 0.28.0.'],
    ['ja', '古い版です。現在の最新版は 0.28.0 です。', '現在の最新版 0.28.0 とは異なるコードです。']
]) {
    test(`${locale}: a row that is not the current version says so in words and keeps its own picture`, () => {
        const icon = 'data:image/svg+xml,%3Csvg%2F%3E';
        const at = version => ({kind: 'legacy', url: `https://cdn.jsdelivr.net/npm/@example/ext@${version}/dist/ext.js`});
        const embedded = {kind: 'embedded-data', sha256: 'a'.repeat(64)};
        const state = {latestVersion: '0.28.0'};
        const view = render({mode: 'open', locale, overview: true, entries: [
            row('address', at('0.27.0'), {state, metadata: {icon}}),
            row('prerelease', at('0.28.0-rc.2'), {state}),
            row('newer', at('0.29.0'), {state}),
            row('current', at('0.28.0')),
            row('claim', embedded, {state, metadata: {version: '0.9.0', icon}}),
            row('unknown', embedded, {state})
        ]});
        const says = key => view.rowFor(key).querySelector('.twextsec-outdated')?.textContent;
        assert.deepEqual(['address', 'prerelease', 'newer', 'current', 'claim', 'unknown'].map(says),
            [older, older, undefined, undefined, older, different]);
        for (const key of ['address', 'claim']) {
            const picture = view.rowFor(key).querySelector('img.twextsec-preview');
            assert.equal(picture.getAttribute('src'), icon);
            assert.equal(picture.classList.contains('twextsec-preview-fallback'), false);
        }
        assert.ok(view.rowFor('unknown').querySelector('.twextsec-preview-fallback'));
        view.unmount();
    });
}

test('a picture that cannot be shown gives way to the icon in the code before the placeholder', () => {
    const icon = 'data:image/svg+xml,%3Csvg%2F%3E';
    const banner = 'data:image/png;base64,broken';
    const view = render({mode: 'open', overview: true, entries: [cacheableRow('a', {metadata: {banner, icon}})]});
    const picture = () => view.rowFor('a').querySelector('img.twextsec-preview');
    assert.equal(picture().getAttribute('src'), banner);
    act(() => {Simulate.error(picture());});
    assert.equal(picture().getAttribute('src'), icon);
    act(() => {Simulate.error(picture());});
    assert.ok(picture().classList.contains('twextsec-preview-fallback'));
    act(() => {Simulate.error(picture());});
    assert.equal(picture(), null);
    view.unmount();
});

test('description text keeps newlines, links URLs and email, and treats HTML as text', () => {
    const description = 'See https://example.test/a_(b).\nEmail mailto:one@example.test or two@example.test.\n' +
        '<script>alert(1)</script> https://example.test/help#section。';
    const view = render({mode: 'open', entries: [cacheableRow('a', {metadata: {description}})]});
    const about = view.rowFor('a').querySelector('.twextsec-about');
    assert.equal(about.textContent, description);
    assert.deepEqual([...about.querySelectorAll('a')].map(a => a.getAttribute('href')), [
        'https://example.test/a_(b)', 'mailto:one@example.test', 'mailto:two@example.test',
        'https://example.test/help#section'
    ]);
    assert.equal(about.querySelector('script'), null);
    view.unmount();
});

test('missing or unusable link metadata leaves the row readable and selectable', () => {
    const view = render({mode: 'add', entries: [catalogRow('a', {state: {trusted: true}, metadata: {
        version: '1.2.3', repository: 'https://github.com.evil.test/example/a',
        docsURL: 'javascript:alert(1)', authorURL: 'javascript:alert(1)',
        description: 'javascript:alert(1) data:text/html,<b>text</b>'
    }}), catalogRow('b')]});
    assert.equal(view.rowFor('a').querySelector('a'), null);
    assert.equal(view.rowFor('b').querySelector('.twextsec-contact'), null);
    assert.notEqual(view.rowFor('a').querySelector('.twextsec-trusted'), null);
    assert.match(view.rowFor('a').textContent, /1\.2\.3/);
    act(() => Simulate.change(view.rowFor('a').querySelector('input[type="checkbox"]')));
    assert.equal(view.rowFor('a').querySelector('input[type="checkbox"]').checked, true);
    view.unmount();
});

test('an opened project marks the overlay of its dialog and clears the mark', () => {
    const app = document.getElementById('app');
    const portal = document.createElement('div');
    portal.className = 'ReactModalPortal';
    portal.innerHTML = '<div><div role="dialog"></div></div>';
    document.body.append(portal);
    app.removeAttribute('id');
    portal.querySelector('[role="dialog"]').id = 'app';
    const marked = () => portal.firstElementChild.hasAttribute('data-twextsec-open-review');
    const opened = render({mode: 'open', overview: true, entries: [cacheableRow('a')]});
    assert.equal(marked(), true);
    render({mode: 'add', entries: [catalogRow('a')]});
    assert.equal(marked(), false);
    render({mode: 'open', overview: true, entries: [cacheableRow('a')]});
    assert.equal(marked(), true);
    opened.unmount();
    assert.equal(marked(), false);
    portal.remove();
    app.id = 'app';
});

test('no rule asks a box around the code area what is inside it', () => {
    // Such a rule makes the browser check every block of a large project whenever anything is added to the page.
    const css = require('node:fs').readFileSync('src/review.css', 'utf8');
    const rules = [...css.matchAll(/[^{}]*:has\([^{}]*(?=\{)/g)].map(([selector]) => selector.trim());
    assert.deepEqual(rules, ['.twextsec-selection-summary:has(details[open]) + .twextsec-review']);
});

function render(props) {
    const host = document.getElementById('app');
    let answer;
    act(() => {
        ReactDOM.render(React.createElement(ExtensionReview, {
            locale: 'en', onComplete: value => {answer = value;}, ...props
        }), host);
    });
    // Existing per-row cases exercise the individual screen; overview cases opt out explicitly.
    if (props.mode === 'open' && props.overview !== true) {
        act(() => {Simulate.click(host.querySelector('[data-testid="twextsec-individual"]'));});
    }
    return {
        host,
        get answer() { return answer; },
        rows: () => Array.from(host.querySelectorAll('.twextsec-row')),
        rowFor: key => host.querySelector(`.twextsec-row[data-key="${key}"]`),
        radio: (key, group, value) => host.querySelector(
            `input[name="${group}-${key}"][value="${value}"]`),
        execution: (key, value) => host.querySelector(`[data-key="${key}"] button[data-execution="${value}"]`),
        click: testid => act(() => {Simulate.click(host.querySelector(`[data-testid="${testid}"]`));}),
        unmount: () => act(() => {ReactDOM.unmountComponentAtNode(host);})
    };
}

for (const locale of ['ja', 'en']) {
    test(`${locale}: overview only presents information and three explicit actions`, () => {
        const view = render({mode: 'open', locale, overview: true, entries: [cacheableRow('a'), cacheableRow('b')]});
        assert.equal(view.host.querySelectorAll('.twextsec-open-actions button').length, 3);
        assert.equal(view.host.querySelectorAll('.twextsec-row input, .twextsec-row button').length, 0);
        assert.equal(view.host.querySelector('.twextsec-bulk'), null);
        assert.equal(view.host.querySelector('[data-testid="twextsec-complete"]'), null);
        assert.match(view.host.textContent, locale === 'ja' ? /有効にする必要/ : /need to enable/);
        assert.equal(view.answer, undefined);
        const individual = view.host.querySelector('[data-testid="twextsec-individual"]');
        assert.equal(individual.disabled, false);
        assert.equal(individual.getAttribute('aria-pressed'), 'false');
        view.click('twextsec-individual');
        assert.equal(individual.disabled, true);
        assert.equal(individual.getAttribute('aria-pressed'), 'true');
        assert.equal(view.host.querySelector('[data-testid="twextsec-cancel"]').disabled, false);
        assert.equal(view.host.querySelector('[data-testid="twextsec-enable-all"]').disabled, false);
        assert.equal(view.host.querySelector('[role="status"]').textContent,
            locale === 'ja' ? '個別確認モード' : 'Individual review mode');
        assert.equal(view.rowFor('a').querySelectorAll('.twextsec-execution button').length, 3);
        assert.equal(view.rowFor('a').querySelectorAll('.twextsec-execution input, .twextsec-execution .twextsec-choice-icon').length, 0);
        assert.equal(view.answer, undefined);
        view.click('twextsec-cancel');
        assert.equal(view.answer, null);
        view.unmount();
    });
}

test('only the explicit enable-all action approves every extension without the sandbox', () => {
    const view = render({mode: 'open', overview: true, entries: [cacheableRow('a'), cacheableRow('b')],
        initialDecisions: new Map([['a', {execution: 'deny', loading: 'remote-non-cacheable'}]])});
    assert.equal(view.answer, undefined);
    view.click('twextsec-enable-all');
    assert.deepEqual(view.answer.get('a'), {execution: 'unsandboxed', loading: 'remote-non-cacheable'});
    assert.equal(view.answer.get('b').execution, 'unsandboxed');
    view.unmount();
});

test('adding lists the catalog, and ticking one row pulls in what it needs', () => {
    const view = render({
        mode: 'add',
        entries: [catalogRow('base'), catalogRow('app', {dependencies: ['base']})]
    });
    assert.equal(view.rows().length, 2);
    const tick = key => act(() => {
        const box = view.rowFor(key).querySelector('input[type="checkbox"]');
        box.checked = !box.checked;
        Simulate.change(box);
    });
    tick('app');
    const base = view.rowFor('base').querySelector('input[type="checkbox"]');
    assert.equal(base.checked, true);
    // A dependency cannot be unticked, so the list says who required it instead.
    assert.equal(base.disabled, true);
    assert.match(view.rowFor('base').textContent, /Needed by app/);
    view.click('twextsec-complete');
    assert.deepEqual([...view.answer.keys()].sort(), ['app', 'base']);
    view.unmount();
});

test('adding explains what to choose, in the language of the dialog', () => {
    for (const [locale, intro] of [
        ['en', 'Choose the extensions to add to the project. Required extensions are selected automatically.'],
        ['ja', '作品に追加する機能拡張を選んでください。選んだ機能拡張に必要な機能拡張は自動で選ばれます。']
    ]) {
        const view = render({mode: 'add', locale, entries: [catalogRow('a')]});
        assert.equal(document.querySelector('.twextsec-intro').textContent, intro);
        view.unmount();
    }
});

test('adding answers only for the rows that were chosen', () => {
    const view = render({mode: 'add', entries: [catalogRow('a'), catalogRow('b')]});
    act(() => {
        const box = view.rowFor('a').querySelector('input[type="checkbox"]');
        box.checked = true;
        Simulate.change(box);
    });
    view.click('twextsec-complete');
    assert.deepEqual([...view.answer.keys()], ['a']);
    view.unmount();
});

test('opening answers for every row, and cancelling answers for none', () => {
    const view = render({mode: 'open', entries: [cacheableRow('a'), cacheableRow('b')]});
    // Opening has no ticks: the project already names its extensions.
    assert.equal(view.host.querySelector('input[type="checkbox"]'), null);
    view.click('twextsec-cancel');
    assert.equal(view.answer, null);
    view.unmount();
});

test('a trusted row is stated, not asked about, and keeps its loading choice', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('vouched', {state: {trusted: true}})]
    });
    const row = view.rowFor('vouched');
    // Execution trust alone carries no family branding.
    const mark = row.querySelector('.twextsec-head .twextsec-trusted');
    assert.equal(mark.getAttribute('alt'), 'Trusted by the host: runs without the sandbox');
    assert.doesNotMatch(Buffer.from(mark.src.split(',')[1], 'base64').toString(), /TurboWarp/);
    assert.match(mark.getAttribute('src'), /^data:image\/svg\+xml;base64,/);
    assert.equal(view.radio('vouched', 'execution', 'sandboxed'), null);
    assert.notEqual(view.radio('vouched', 'loading', 'remote-non-cacheable'), null);
    view.click('twextsec-complete');
    assert.deepEqual(view.answer.get('vouched'), {execution: 'unsandboxed', loading: 'remote-cacheable'});
    view.unmount();
});

test('a row the opener cannot change states how it loads instead of asking', () => {
    const view = render({
        mode: 'open',
        entries: [
            row('fixed', {kind: 'remote-non-cacheable', url: 'https://example.test/f.js', sha256: 'a'.repeat(64)}),
            row('carried', {kind: 'embedded-data', sha256: 'b'.repeat(64)})
        ]
    });
    assert.equal(view.radio('fixed', 'loading', 'remote-cacheable'), null);
    assert.match(view.rowFor('fixed').querySelector('.twextsec-loading-fixed').textContent,
        /Fetch each time/);
    assert.match(view.rowFor('carried').querySelector('.twextsec-loading-fixed').textContent,
        /as a data address/);
    // No row here has a copy to decline, so the bulk control offers no choice either.
    assert.equal(view.host.querySelector('input[name="loading-all"]'), null);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('fixed').loading, 'remote-non-cacheable');
    assert.equal(view.answer.get('carried').loading, 'embedded-data');
    view.unmount();
});

test('adding offers all four forms, because adding is authoring', () => {
    const view = render({mode: 'add', entries: [catalogRow('a')]});
    for (const form of ['remote-cacheable', 'remote-non-cacheable', 'embedded-file', 'embedded-data']) {
        assert.notEqual(view.radio('a', 'loading', form), null, form);
        assert.notEqual(view.host.querySelector(`input[name="loading-all"][value="${form}"]`), null, form);
    }
    view.unmount();
});

test('individual execution uses exclusive pressed buttons and preserves trusted rows', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a'), cacheableRow('b'), cacheableRow('vouched', {state: {trusted: true}})]
    });
    for (const execution of ['deny', 'sandboxed', 'unsandboxed']) {
        act(() => {view.execution('a', execution).click();});
        assert.equal(view.execution('a', execution).getAttribute('aria-pressed'), 'true');
        assert.equal(view.rowFor('a').querySelectorAll('[aria-pressed="true"]').length, 1);
        assert.equal(view.execution('b', 'sandboxed').getAttribute('aria-pressed'), 'true');
    }
    act(() => {view.execution('a', 'deny').click(); view.execution('b', 'deny').click();});
    assert.equal(view.answer, undefined);
    view.click('twextsec-complete');
    for (const key of ['a', 'b']) {
        assert.deepEqual(view.answer.get(key), {execution: 'deny', loading: 'remote-cacheable'});
    }
    // The trusted row has no execution choice, so a bulk choice cannot reach it.
    assert.equal(view.answer.get('vouched').execution, 'unsandboxed');
    view.unmount();
});

test('a required row in a mixed batch still warns about sandboxed execution without blocking', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a', {metadata: {unsandboxed: 'required', name: 'Needs it'}}), cacheableRow('ordinary')]
    });
    assert.equal(view.rowFor('a').querySelector('.twextsec-requirement').textContent, '⚠️ Needs to run without the sandbox');
    // One that can run inside the sandbox carries no mark at all.
    assert.equal(view.rowFor('ordinary').querySelector('.twextsec-requirement'), null);
    assert.notEqual(view.rowFor('a').querySelector('.twextsec-contradiction'), null);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('a').execution, 'sandboxed');
    view.unmount();
});

test('a row that failed to load says so, and the rest stay answerable', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a', {state: {error: {code: 'DIGEST_MISMATCH', message: 'no match'}}}),
            cacheableRow('b')]
    });
    assert.equal(view.rowFor('a').getAttribute('data-failed'), 'true');
    assert.match(view.rowFor('a').textContent, /DIGEST_MISMATCH/);
    view.click('twextsec-complete');
    assert.deepEqual([...view.answer.keys()].sort(), ['a', 'b']);
    view.unmount();
});

test('without a failure the screen offers no retry and says nothing about the network', () => {
    const view = render({mode: 'open', entries: [cacheableRow('a')], onRetry: () => {}});
    assert.equal(view.host.querySelector('.twextsec-failed'), null);
    assert.equal(view.host.querySelector('[data-testid="twextsec-retry"]'), null);
    assert.doesNotMatch(view.host.textContent, /network problem/);
    view.unmount();
});

test('a failure worth retrying offers to try again, and the button asks the host', () => {
    let retried = 0;
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a')],
        failure: {code: 'LOAD_FAILED', message: 'offline', retryable: true},
        onRetry: () => {retried++;}
    });
    const shown = view.host.querySelector('.twextsec-failed');
    assert.match(shown.textContent, /LOAD_FAILED offline/);
    assert.match(shown.textContent, /may be a network problem/);
    const button = view.host.querySelector('[data-testid="twextsec-retry"]');
    assert.equal(button.textContent, 'Try again');
    view.click('twextsec-retry');
    assert.equal(retried, 1);
    // Retrying is not an answer: the screen stays open and has completed nothing.
    assert.equal(view.answer, undefined);
    view.unmount();
});

test('the retry wording follows the locale', () => {
    const view = render({
        mode: 'open',
        locale: 'ja',
        entries: [cacheableRow('a')],
        failure: {code: 'TIMEOUT', message: 'slow', retryable: true},
        onRetry: () => {}
    });
    assert.match(view.host.textContent, /通信の問題の可能性があります/);
    assert.equal(view.host.querySelector('[data-testid="twextsec-retry"]').textContent, 'もう一度試す');
    view.unmount();
});

test('a retryable failure with nowhere to send the retry offers none', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a')],
        failure: {code: 'TIMEOUT', message: 'slow', retryable: true}
    });
    assert.match(view.host.querySelector('.twextsec-failed').textContent, /TIMEOUT slow/);
    assert.equal(view.host.querySelector('[data-testid="twextsec-retry"]'), null);
    assert.doesNotMatch(view.host.textContent, /network problem/);
    view.unmount();
});

test('a failure not worth retrying is stated without any retry wording', () => {
    // The same code a dropped connection gives: the host's boolean decides, not the code.
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a')],
        failure: {code: 'LOAD_FAILED', message: 'registered a different ID', retryable: false},
        onRetry: () => {}
    });
    assert.match(view.host.querySelector('.twextsec-failed').textContent,
        /LOAD_FAILED registered a different ID/);
    assert.equal(view.host.querySelector('[data-testid="twextsec-retry"]'), null);
    assert.doesNotMatch(view.host.textContent, /network problem|Try again/);
    view.unmount();
});

test('a row error follows the same rule as the whole-load failure', () => {
    let retried = 0;
    const view = render({
        mode: 'open',
        entries: [
            cacheableRow('a', {state: {error: {code: 'FETCH_FAILED', message: '503', retryable: true}}}),
            cacheableRow('b', {state: {error: {code: 'FETCH_FAILED', message: '404', retryable: false}}}),
            cacheableRow('c', {state: {error: {code: 'TRUST_DENIED', message: 'no'}}})
        ],
        onRetry: () => {retried++;}
    });
    const retryIn = key => view.rowFor(key).querySelector('[data-testid="twextsec-retry"]');
    assert.notEqual(retryIn('a'), null);
    assert.match(view.rowFor('a').textContent, /may be a network problem/);
    assert.equal(retryIn('b'), null);
    assert.equal(retryIn('c'), null);
    assert.doesNotMatch(view.rowFor('b').textContent + view.rowFor('c').textContent, /network problem/);
    act(() => {Simulate.click(retryIn('a'));});
    assert.equal(retried, 1);
    view.unmount();
});

for (const locale of ['en', 'ja']) {
    for (const mode of ['add', 'open']) {
        test(`${locale}/${mode}: absent and null failures preserve the original markup`, () => {
            const props = {mode, locale, entries: [cacheableRow('a')]};
            const original = render(props);
            const markup = original.host.innerHTML;
            original.unmount();
            for (const failure of [undefined, null]) {
                const view = render({...props, failure, onRetry: () => assert.fail('Unexpected retry')});
                assert.equal(view.host.innerHTML, markup);
                view.unmount();
            }
        });

        for (const retryable of [true, false, undefined]) {
            test(`${locale}/${mode}: message-only failure with retryable=${retryable}`, () => {
                let retries = 0;
                const failure = {message: locale === 'ja' ? '取得できませんでした' : 'Could not fetch'};
                if (retryable !== undefined) failure.retryable = retryable;
                const view = render({mode, locale, entries: [cacheableRow('a')], failure,
                    onRetry: () => {retries++;}});
                const alert = view.host.querySelector('[role="alert"]');
                assert.ok(alert.textContent.includes(failure.message));
                assert.equal(view.rowFor('a').querySelector('.twextsec-failed'), null);
                const button = alert.querySelector('[data-testid="twextsec-retry"]');
                const note = alert.querySelector('.twextsec-retry-note');
                if (retryable === true) {
                    assert.equal(button.textContent, locale === 'ja' ? 'もう一度試す' : 'Try again');
                    assert.equal(note.textContent, locale === 'ja' ?
                        '通信の問題の可能性があります。' : 'This may be a network problem.');
                    view.click('twextsec-retry');
                    assert.equal(retries, 1);
                    assert.equal(view.answer, undefined);
                } else {
                    assert.equal(button, null);
                    assert.equal(note, null);
                    assert.equal(retries, 0);
                }
                view.unmount();
            });
        }
    }
}

test('the creator name is shown as the extension own claim', () => {
    const view = render({
        mode: 'open',
        entries: [cacheableRow('a', {metadata: {author: 'Someone'}})]
    });
    assert.match(view.rowFor('a').textContent, /Someone/);
    assert.match(view.rowFor('a').textContent, /unverified claim/);
    view.unmount();
});

test('opening uses the frame the host supplies, and adding renders in place', () => {
    const Frame = props => React.createElement('div', {'data-testid': 'frame', 'data-title': props.title}, props.children);
    const opened = render({mode: 'open', entries: [cacheableRow('a')], DialogFrame: Frame});
    assert.notEqual(opened.host.querySelector('[data-testid="frame"]'), null);
    assert.equal(opened.host.querySelector('[data-testid="frame"]').getAttribute('data-title'),
        'Confirmation: This project wants to run extensions');
    opened.unmount();
    const added = render({mode: 'add', entries: [catalogRow('a')], DialogFrame: Frame});
    assert.equal(added.host.querySelector('[data-testid="frame"]'), null);
    added.unmount();
});

test('a preview is shown from the cache when there is one, and fetched once otherwise', async () => {
    const blobs = new Map();
    const fetched = [];
    const cache = {
        read: async url => blobs.get(url) || null,
        write: async (url, blob) => {
            blobs.set(url, blob);
            return true;
        }
    };
    globalThis.fetch = async url => {
        fetched.push(url);
        return {ok: true, blob: async () => new dom.window.Blob(['image'], {type: 'image/png'})};
    };
    globalThis.URL.createObjectURL = () => 'blob:preview';
    globalThis.URL.revokeObjectURL = () => {};
    const entry = cacheableRow('a', {metadata: {name: 'A', banner: 'https://example.test/a.png'}});
    const first = render({mode: 'open', entries: [entry], previewCache: cache});
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    assert.equal(first.host.querySelector('.twextsec-preview').getAttribute('src'), 'blob:preview');
    assert.equal(first.host.querySelector('.twextsec-preview').className, 'twextsec-preview');
    assert.deepEqual(fetched, ['https://example.test/a.png']);
    first.unmount();

    const second = render({mode: 'open', entries: [entry], previewCache: cache});
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    // The second look costs nothing: the picture comes back from the browser, not the network.
    assert.deepEqual(fetched, ['https://example.test/a.png']);
    second.unmount();
});

test('a preview blocked by CORS still displays directly, and a broken image leaves the row readable', async () => {
    globalThis.fetch = async () => {
        throw new Error('offline');
    };
    const entry = cacheableRow('a', {metadata: {name: 'A', banner: 'https://example.test/a.png'}});
    const view = render({mode: 'open', entries: [entry], previewCache: null});
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    const image = view.host.querySelector('.twextsec-preview');
    assert.equal(image.getAttribute('src'), entry.metadata.banner);
    assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');
    act(() => {Simulate.error(image);});
    const fallback = view.host.querySelector('.twextsec-preview-fallback');
    assert.notEqual(fallback, null);
    assert.match(fallback.src, /^data:image\/svg\+xml;base64,/);
    assert.doesNotMatch(Buffer.from(fallback.src.split(',')[1], 'base64').toString(), /TurboWarp/);
    // The row is still readable and still answerable.
    assert.match(view.rowFor('a').textContent, /A/);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('a').execution, 'sandboxed');
    view.unmount();
});

test('partial host metadata still acquires its own banner while retaining the host name and icon', async () => {
    const banner = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    const hostBanner = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=host';
    const read = [];
    const view = render({mode: 'open', overview: true, previewCache: null,
        entries: [cacheableRow('a', {metadata: {name: 'Host name', version: '1.0'}}),
            cacheableRow('b', {metadata: {banner: hostBanner}})],
        loadInfo: async url => {
            read.push(url);
            return {source: '', metadata: {name: 'Source name', banner, author: 'Author'}};
        }});
    try {
        await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
        assert.equal(read.length, 2);
        assert.equal(view.rowFor('a').querySelector('strong').textContent, 'Host name');
        assert.equal(view.rowFor('a').querySelector('.twextsec-preview').getAttribute('src'), banner);
        assert.equal(view.rowFor('b').querySelector('.twextsec-preview').getAttribute('src'), hostBanner);
        assert.equal(view.rowFor('a').querySelector('.twextsec-preview-fallback'), null);
        assert.match(view.rowFor('a').textContent, /Author/);
        assert.equal(view.answer, undefined);
    } finally {view.unmount();}
});

test('verified embedded family rows acquire their catalog SVG without reading or executing embedded source', async () => {
    const banner = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>').toString('base64');
    let sourceReads = 0;
    const previewKeys = [];
    const view = render({mode: 'open', previewCache: null, entries: [
        row('one', {kind: 'embedded-file', sha256: 'a'.repeat(64)}, {state: {trusted: true, plusFamily: true}}),
        row('two', {kind: 'embedded-data', sha256: 'b'.repeat(64)}, {state: {trusted: true, plusFamily: true}})
    ], loadInfo: async () => {sourceReads++; return {source: '', metadata: {}};},
    loadPreview: async (entry, signal) => {
        assert.equal(signal.aborted, false);
        previewKeys.push(entry.key);
        return banner;
    }});
    try {
        await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
        assert.deepEqual(previewKeys, ['one', 'two']);
        for (const key of previewKeys) {
            const image = view.rowFor(key).querySelector('.twextsec-preview');
            assert.equal(image.getAttribute('src'), banner);
            assert.equal(image.classList.contains('twextsec-preview-fallback'), false);
        }
        assert.equal(sourceReads, 0);
        assert.equal(view.answer, undefined);
    } finally {view.unmount();}
});

test('a row with no picture of its own still gets one, without touching the network', async () => {
    const fetched = [];
    globalThis.fetch = async url => {
        fetched.push(url);
        throw new Error('should not be called');
    };
    const view = render({mode: 'open', entries: [cacheableRow('a', {metadata: {name: 'A'}})]});
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    const image = view.rowFor('a').querySelector('.twextsec-preview');
    // The fallback travels inside the bundle, so there is nothing to fetch or keep.
    assert.match(image.getAttribute('src'), /^data:image\/svg\+xml;base64,/);
    // It is only an icon, so it is drawn at icon size rather than as a banner.
    assert.equal(image.className, 'twextsec-preview twextsec-preview-fallback');
    assert.deepEqual(fetched, []);
    view.unmount();
});

test('a row whose address carries the whole extension says so instead of printing it', () => {
    const bundle = `data:application/javascript;base64,${'QQ'.repeat(4000)}`;
    const view = render({
        mode: 'open',
        entries: [{key: bundle, ids: ['inline', 'companion'], source: {kind: 'legacy', url: bundle}}]
    });
    try {
        const entry = view.rows()[0];
        assert.equal(entry.querySelector('.twextsec-source').textContent, 'Written into the project as a data address');
        assert.equal(entry.querySelector('strong').textContent, 'inline, companion');
        assert.equal(entry.querySelector('.twextsec-preview').alt, 'Preview of inline, companion');
    } finally {
        view.unmount();
    }
});

const dataURL = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

for (const [locale, expected] of [
    ['en', 'Written into the project as a data address (the same code as published at https://cdn.example.test/plus.js)'],
    ['ja', '作品の中に data: アドレスとして書かれています（提供元 https://cdn.example.test/plus.js と同じコード）']
]) test(`${locale}: a carried copy the catalog vouched for names where it is published`, () => {
    const url = dataURL('throw new Error("Do not run");');
    const view = render({mode: 'open', locale, entries: [row('plus', {kind: 'legacy', url, sha256: 'd'.repeat(64)},
        {state: {trusted: true, plusFamily: true, listedURL: 'https://cdn.example.test/plus.js'}})]});
    try {
        assert.equal(view.rowFor('plus').querySelector('.twextsec-source').textContent, expected);
    } finally {
        view.unmount();
    }
});

test('embedded names are read even when the host only supplied a banner', async () => {
    const bundle = dataURL('// Name: 埋め込み拡張\n// Description: From the source\nthrow new Error("Do not run");');
    const banner = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    let reading;
    const view = render({
        mode: 'open', locale: 'ja',
        entries: [{key: bundle, ids: ['inline'], source: {kind: 'legacy', url: bundle}, metadata: {banner}}],
        loadInfo: (url, signal) => (reading = loadExtensionInfo(url, signal))
    });
    try {
        const entry = view.rows()[0];
        assert.equal(entry.querySelector('strong').textContent, 'inline');
        await act(async () => {await reading;});
        assert.equal(entry.querySelector('strong').textContent, '埋め込み拡張');
        assert.equal(entry.querySelector('.twextsec-preview').getAttribute('src'), banner);
        assert.equal(entry.querySelector('.twextsec-about').textContent, 'From the source');
    } finally {
        view.unmount();
    }
});

test('embedded code without a header can supply a literal getInfo name for the matching ID', async () => {
    const bundle = dataURL(`
        throw new Error("Do not run");
        class Other { getInfo() { return {id: "other", name: "Wrong name"}; } }
        class Extension { getInfo() { return {"id":"inline","name":"Literal name",blocks:[]}; } }
        Scratch.extensions.register(new Extension());
    `);
    const view = render({
        mode: 'open',
        entries: [{key: bundle, ids: ['inline'], source: {kind: 'legacy', url: bundle}}]
    });
    try {
        await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
        assert.equal(view.rows()[0].querySelector('strong').textContent, 'Literal name');
    } finally {
        view.unmount();
    }
});

test('dynamic names and broken embedded data leave a usable ID heading', async () => {
    const dynamic = dataURL(`
        class Extension { getInfo() { return {id: "inline", name: getName()}; } }
        // getInfo() { return {id: "inline", name: "A name in a comment"}; }
    `);
    const broken = 'data:text/javascript;base64,!!!';
    const requests = new Map();
    const view = render({
        mode: 'open',
        entries: [
            {key: dynamic, ids: ['inline'], source: {kind: 'legacy', url: dynamic}},
            {key: broken, ids: ['broken'], source: {kind: 'legacy', url: broken}}
        ],
        loadInfo: (url, signal) => {
            const request = loadExtensionInfo(url, signal);
            requests.set(url, request);
            return request;
        }
    });
    try {
        await act(async () => {
            await requests.get(dynamic);
            await assert.rejects(requests.get(broken));
        });
        assert.deepEqual(view.rows().map(entry => entry.querySelector('strong').textContent), ['inline', 'broken']);
        view.click('twextsec-cancel');
        assert.equal(view.answer, null);
    } finally {
        view.unmount();
    }
});

test('all-required declarations still allow explicit denial or a sandbox trial and keep caching independent', () => {
    for (const locale of ['ja', 'en']) {
        const entries = [cacheableRow('a'),
            row('b', {kind: 'embedded-data', url: 'data:text/javascript,unused'})]
            .map(entry => ({...entry, metadata: {unsandboxed: 'required'}}));
        let instance;
        const view = render({mode: 'open', locale, entries, ref: value => {instance = value;}});
        assert.equal(view.host.querySelector('input[name="execution-all"]'), null);
        assert.equal(view.host.querySelectorAll('input[name^="execution-"]').length, 0);
        for (const key of ['a', 'b']) {
            assert.equal(view.execution(key, 'unsandboxed').getAttribute('aria-pressed'), 'true');
            assert.equal(view.execution(key, 'sandboxed').disabled, false);
            assert.equal(view.execution(key, 'deny').disabled, false);
        }
        assert.equal(view.answer, undefined);
        act(() => {
            instance.decide('a', {execution: 'sandboxed'});
        });
        assert.equal(view.execution('a', 'sandboxed').getAttribute('aria-pressed'), 'true');
        assert.notEqual(view.rowFor('a').querySelector('.twextsec-contradiction'), null);
        act(() => {view.execution('a', 'deny').click();});
        assert.equal(view.execution('a', 'deny').getAttribute('aria-pressed'), 'true');
        act(() => {view.execution('a', 'unsandboxed').click();});
        assert.equal(view.execution('a', 'unsandboxed').getAttribute('aria-pressed'), 'true');
        const cache = view.radio('a', 'loading', 'remote-non-cacheable');
        act(() => {cache.checked = true; Simulate.change(cache);});
        assert.equal(view.execution('a', 'unsandboxed').getAttribute('aria-pressed'), 'true');
        view.click('twextsec-complete');
        assert.deepEqual(view.answer.get('a'), {execution: 'unsandboxed', loading: 'remote-non-cacheable'});
        view.unmount();
        const cancel = render({mode: 'open', locale, entries});
        cancel.click('twextsec-cancel');
        assert.equal(cancel.answer, null);
        cancel.unmount();
    }
});

test('an embedded all-required batch has no bulk controls and still waits for OK', () => {
    const view = render({mode: 'open', entries: [row('a', {kind: 'embedded-file'},
        {metadata: {unsandboxed: 'required'}})]});
    assert.equal(view.host.querySelector('.twextsec-bulk'), null);
    assert.equal(view.answer, undefined);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('a').execution, 'unsandboxed');
    view.unmount();
});

test('late required declarations preserve the selected sandbox mode without executing or escalating it', async () => {
    const pending = new Map();
    const view = render({mode: 'open', entries: [cacheableRow('a'), cacheableRow('b')],
        loadInfo: url => new Promise(resolve => pending.set(url, resolve))});
    assert.equal(view.execution('a', 'sandboxed').getAttribute('aria-pressed'), 'true');
    await act(async () => {pending.get('https://example.test/a.js')({metadata: {unsandboxed: 'required'}});});
    assert.equal(view.execution('a', 'sandboxed').getAttribute('aria-pressed'), 'true');
    await act(async () => {pending.get('https://example.test/b.js')({metadata: {unsandboxed: 'required'}});});
    assert.equal(view.host.querySelector('input[value="deny"]'), null);
    assert.equal(view.host.querySelector('input[name="execution-all"]'), null);
    assert.equal(view.execution('a', 'sandboxed').getAttribute('aria-pressed'), 'true');
    assert.equal(view.execution('b', 'sandboxed').getAttribute('aria-pressed'), 'true');
    assert.equal(view.answer, undefined);
    view.unmount();
});

test('a declaration that arrives late still warns about a contradicting choice, in both modes', async () => {
    const url = `data:text/javascript,${encodeURIComponent('// Name: X\n// ID: x\n// Unsandboxed: required\n')}`;
    for (const entry of [row('x', {kind: 'legacy', url}), catalogRow('x')]) {
        const mode = entry.source.kind === 'catalog' ? 'add' : 'open';
        let finish;
        const read = new Promise(resolve => {finish = resolve;});
        const view = render({mode, previewCache: null, entries: [entry],
            loadInfo: async () => {await read; return loadExtensionInfo(url);}});
        const warning = () => view.rowFor('x').querySelector('.twextsec-contradiction[role="alert"]');
        const choose = value => act(() => {
            if (mode === 'open') view.execution('x', value).click();
            else view.radio('x', 'execution', value).click();
        });
        try {
            assert.equal(warning(), null, mode);
            // Reading the source takes as long as it takes, so wait for the warning itself.
            finish();
            for (let tries = 0; tries < 200 && !warning(); tries++) {
                await act(async () => {await new Promise(resolve => setTimeout(resolve, 5));});
            }
            assert.notEqual(warning(), null, mode);
            // The warning never changes the choice itself.
            if (mode === 'open') assert.equal(view.execution('x', 'sandboxed').getAttribute('aria-pressed'), 'true');
            else assert.equal(view.radio('x', 'execution', 'sandboxed').checked, true);
            choose('unsandboxed');
            assert.equal(warning(), null, mode);
            choose('sandboxed');
            assert.notEqual(warning(), null, mode);
            assert.equal(view.answer, undefined);
        } finally {view.unmount();}
    }
});

test('a row says its ID once: beside its name, or as the heading when it has none', async () => {
    const view = render({mode: 'open', entries: [
        cacheableRow('a', {metadata: {name: 'A'}}), cacheableRow('b', {metadata: {}})
    ]});
    assert.equal(view.rowFor('a').querySelector('.twextsec-id').textContent, 'a');
    assert.equal(view.rowFor('b').querySelector('strong').textContent, 'b');
    assert.equal(view.rowFor('b').querySelector('.twextsec-id'), null);
    view.unmount();
});

test('when adding, the icon chooses its row like the name does', async () => {
    const view = render({mode: 'add', entries: [catalogRow('a', {metadata: {name: 'A'}})], onComplete: () => {}});
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    const row = view.rowFor('a');
    const box = row.querySelector('input[type="checkbox"]');
    assert.equal(box.checked, false);
    act(() => { Simulate.click(row.querySelector('.twextsec-preview-pick')); });
    assert.equal(row.querySelector('input[type="checkbox"]').checked, true);
    // The checkbox says chosen or not; no words repeat it.
    assert.equal(row.querySelector('.twextsec-state'), null);
    act(() => { Simulate.click(row.querySelector('.twextsec-preview-pick')); });
    assert.equal(row.querySelector('input[type="checkbox"]').checked, false);
    view.unmount();
});

for (const mode of ['add', 'open']) for (const locale of ['ja', 'en']) {
    test(`${mode}/${locale}: resource icons and visible text explain conditional use without granting execution`, () => {
        const declaration = {schemaVersion: 1, resources: [
            {type: 'camera', usage: 'conditional', purpose: {en: 'Read QR frames <script>', ja: 'QR映像を読む <script>'},
                condition: {en: 'When scanning', ja: '撮影する場合'}, via: ['@owner/camera']},
            {type: 'network', usage: 'required', purpose: {en: 'Download a model', ja: 'モデルを取得'},
                data: {direction: 'download', content: {en: 'Model weights', ja: 'モデルの重み'}}}
        ]};
        const base = mode === 'add' ? catalogRow : cacheableRow;
        const view = render({mode, locale, entries: [base('camera', {metadata: {resourceDeclaration: declaration}})]});
        const row = view.rowFor('camera');
        const details = row.querySelector('.twextsec-resources');
        assert.equal(details.querySelectorAll('svg[aria-hidden="true"]').length, 2);
        assert.match(details.querySelector('summary').textContent, locale === 'ja' ? /カメラ（条件付き）/ : /Camera \(conditional\)/);
        assert.match(details.textContent, locale === 'ja' ? /モデルの重み/ : /Model weights/);
        assert.match(details.textContent, /@owner\/camera/);
        assert.equal(details.querySelector('script'), null);
        assert.equal(view.answer, undefined);
        Simulate.click(details.querySelector('summary'));
        assert.equal(view.answer, undefined);
        view.click(mode === 'open' ? 'twextsec-cancel' : 'twextsec-cancel');
        assert.equal(view.answer, null);
        view.unmount();
    });
}

test('resource UI distinguishes missing and reviewed-empty declarations', () => {
    const view = render({mode: 'add', locale: 'ja', entries: [catalogRow('old'),
        catalogRow('empty', {metadata: {resourceDeclaration: {schemaVersion: 1, resources: []}}})]});
    assert.equal(view.rowFor('old').querySelector('.twextsec-resource-status').textContent, 'リソース利用：未申告');
    assert.equal(view.rowFor('empty').querySelector('.twextsec-resource-status').textContent, 'リソース利用の申告：なし');
    view.unmount();
});

test('opening puts its actions at the foot: stop on the left, the main action on the right', () => {
    const view = render({mode: 'open', overview: true, entries: [cacheableRow('a'), cacheableRow('b')]});
    const review = view.host.querySelector('.twextsec-review');
    const actions = review.querySelector('.twextsec-open-actions');
    // After the list, not above it.
    assert.equal(review.lastElementChild, actions);
    assert.equal(actions.compareDocumentPosition(view.rowFor('b')) & dom.window.Node.DOCUMENT_POSITION_PRECEDING, dom.window.Node.DOCUMENT_POSITION_PRECEDING);
    const order = () => [...actions.querySelectorAll('button')].map(button =>
        [button.dataset.testid, button.dataset.dialogAction || null]);
    assert.deepEqual(order(), [['twextsec-cancel', 'cancel'], ['twextsec-individual', null],
        ['twextsec-enable-all', 'confirm']]);
    view.click('twextsec-individual');
    // Reviewing each one makes running the choices the main action, still in the same row.
    assert.deepEqual(order(), [['twextsec-cancel', 'cancel'], ['twextsec-individual', null],
        ['twextsec-enable-all', null], ['twextsec-complete', 'confirm']]);
    assert.equal(view.host.querySelectorAll('.twextsec-actions:not(.twextsec-row .twextsec-actions)').length, 1);
    // The shared action-row class gives these buttons the same cancel and confirm icons as the other dialogs.
    assert.ok(actions.classList.contains('tw-plus-dialog-actions'));
    view.unmount();
});

test('adding marks cancel and add for the shared action row', () => {
    const view = render({mode: 'add', entries: [catalogRow('a')]});
    const actions = view.host.querySelector('.twextsec-review > .twextsec-actions');
    assert.deepEqual([...actions.querySelectorAll('button')].map(button => button.dataset.dialogAction),
        ['cancel', 'confirm']);
    assert.ok(actions.classList.contains('tw-plus-dialog-actions'));
    view.unmount();
});

test('a screen with a withdrawn build beside an unlisted one never offers to run the withdrawn one', () => {
    const view = render({mode: 'open', locale: 'ja', overview: true, entries: [
        row('old', {kind: 'legacy', url: 'https://example.test/old.js'}, {state: {revoked: true}}),
        row('other', {kind: 'legacy', url: 'https://example.test/other.js'})]});
    assert.match(view.rowFor('old').textContent, /取り下げられた版のため、実行できません。/);
    view.click('twextsec-individual');
    assert.equal(view.rowFor('old').querySelector('.twextsec-execution'), null);
    assert.notEqual(view.rowFor('other').querySelector('.twextsec-execution'), null);
    view.click('twextsec-enable-all');
    assert.equal(view.answer.get('old').execution, 'deny');
    assert.equal(view.answer.get('other').execution, 'unsandboxed');
    view.unmount();
});

test('with only withdrawn builds the screen explains and offers to open without them', () => {
    const view = render({mode: 'open', locale: 'ja', overview: true, entries: [
        row('old', {kind: 'legacy', url: 'https://example.test/old.js'}, {state: {revoked: true}})]});
    assert.equal(view.host.querySelector('[data-testid="twextsec-enable-all"]'), null);
    assert.match(view.host.querySelector('[data-testid="twextsec-complete"]').textContent, /動かさずに開く/);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('old').execution, 'deny');
    view.unmount();
});

test('a withdrawn Plus manifest row leaves only the way out, because refusing it stops the project', () => {
    const view = render({mode: 'open', locale: 'ja', overview: true, entries: [cacheableRow('old', {state: {revoked: true}})]});
    assert.deepEqual([...view.host.querySelectorAll('menu button')].map(button => button.dataset.testid), ['twextsec-cancel']);
    assert.equal(view.rowFor('old').querySelector('fieldset'), null);
    view.unmount();
});

test('a row whose usual build shows no blocks says so, and offers the build that does', () => {
    const url = 'https://example.test/a.startup-flags.js';
    const trusted = {state: {trusted: true}};
    const view = render({mode: 'add', locale: 'ja', entries: [
        catalogRow('a', {...trusted, startup: {url, note: {en: 'Part only', ja: '一部だけ使えます。'}}}),
        catalogRow('b', {...trusted, startup: {}}),
        catalogRow('c', trusted)
    ]});
    const text = 'この版は、既定ではブロックが出ません。';
    assert.match(view.rowFor('a').textContent, new RegExp(text));
    assert.match(view.rowFor('a').textContent, /一部だけ使えます。/);
    assert.match(view.rowFor('b').textContent, new RegExp(text));
    // With no build to offer there is nothing to choose.
    assert.equal(view.rowFor('b').querySelector('input[name="startup-b"]'), null);
    assert.equal(view.rowFor('c').querySelector('.twextsec-startup'), null);
    // The author's default stays the default, and the address follows the choice.
    assert.equal(view.radio('a', 'startup', 'off').checked, true);
    assert.equal(view.rowFor('a').querySelector('.twextsec-source').textContent, 'https://example.test/a.js');
    act(() => {Simulate.change(view.radio('a', 'startup', 'on'));});
    assert.equal(view.rowFor('a').querySelector('.twextsec-source').textContent, url);
    for (const key of ['a', 'b']) act(() => {Simulate.change(view.rowFor(key).querySelector('input[type="checkbox"]'));});
    act(() => {Simulate.change(view.radio('a', 'loading', 'embedded-file'));});
    view.click('twextsec-complete');
    assert.deepEqual([...view.answer], [['a', {execution: 'unsandboxed', loading: 'embedded-file', startup: true}],
        ['b', {execution: 'unsandboxed', loading: 'remote-cacheable'}]]);
    view.unmount();
});

test('a chosen build can be undone, starts chosen when recorded, and is not offered on opening', () => {
    const startup = {url: 'https://example.test/a.startup-flags.js'};
    const entries = [catalogRow('a', {state: {trusted: true, loaded: true}, startup})];
    const initialDecisions = new Map([['a', {execution: 'unsandboxed', loading: 'embedded-file', startup: true}]]);
    const view = render({mode: 'add', entries, initialDecisions});
    assert.equal(view.radio('a', 'startup', 'on').checked, true);
    view.click('twextsec-complete');
    assert.equal(view.answer.get('a').startup, true);
    act(() => {Simulate.change(view.radio('a', 'startup', 'off'));});
    view.click('twextsec-complete');
    assert.deepEqual(view.answer.get('a'), {execution: 'unsandboxed', loading: 'embedded-file'});
    view.unmount();
    const opening = render({mode: 'open', entries: [cacheableRow('a', {startup})]});
    assert.equal(opening.host.querySelector('.twextsec-startup'), null);
    opening.unmount();
});
