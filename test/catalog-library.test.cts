// SPDX-License-Identifier: MPL-2.0
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createCatalogLibrary} = require('../dist/catalog-library.cjs');

const entry = {id: 'example', url: 'https://example.test/extension.js', dependencies: [], metadata: {name: 'Example'}};
const fixture = (ports = {}) => {
    const calls = [];
    const vm = {extensionManager: {isExtensionLoaded: () => false, _loadedExtensions: new Map()}};
    const View = createCatalogLibrary({catalog: {read: async () => ({catalog: {extensions: []}})},
        readSettings: async () => ({decisions: new Map()}), applySettings: async () => [entry.id],
        loadExtensions: async () => [], loaderEnabled: true, isRetryable: () => true, styles: {}, ...ports});
    const view = new View({vm, locale: 'en', permissions: {}, onBusyChange: busy => calls.push(['busy', busy]),
        onCategorySelected: id => calls.push(['category', id]), onRequestClose: () => calls.push(['close'])});
    view.alive = true;
    view.controller = new AbortController();
    view.state.entries = [entry];
    view.setState = update => Object.assign(view.state, update);
    return {view, calls};
};
test('a disposed library aborts work and never navigates after a delayed apply', async () => {
    let finish;
    const {view, calls} = fixture({applySettings: () => new Promise(resolve => {finish = resolve;})});
    const pending = view.handleComplete(new Map([[entry.id, {execution: 'unsandboxed', loading: 'embedded-data'}]]));
    view.componentWillUnmount();
    assert.equal(view.controller.signal.aborted, true);
    finish([entry.id]);
    await pending;
    assert.deepEqual(calls, [['busy', true]]);
});
test('retry repeats the original selection and reports success through host callbacks', async () => {
    const selections = [];
    const {view, calls} = fixture({applySettings: async (_vm, selection) => {
        selections.push(selection.decisions);
        if (selections.length === 1) throw Object.assign(new Error('temporary'), {code: 'TEMPORARY'});
        return [entry.id];
    }});
    const decisions = new Map([[entry.id, {execution: 'unsandboxed', loading: 'embedded-file'}]]);
    await view.handleComplete(decisions);
    assert.equal(view.state.failure.retryable, true);
    await view.handleRetry();
    assert.deepEqual(selections, [decisions, decisions]);
    assert.deepEqual(calls.slice(-3), [['category', entry.id], ['close'], ['busy', false]]);
});
test('cancelling a selection closes the library without applying settings', async () => {
    const {view, calls} = fixture({applySettings: () => {throw new Error('must not apply');}});
    await view.handleComplete(null);
    assert.deepEqual(calls, [['close']]);
});

test('a published operation blocks catalog additions, retry and closing until it settles', async () => {
    let applications = 0;
    const {view, calls} = fixture({applySettings: async () => {applications++; return [entry.id];}});
    const decisions = new Map([[entry.id, {execution: 'sandboxed', loading: 'embedded-file'}]]);
    view.answered = decisions;
    view.state.publishedBusy = true;
    await view.handleComplete(null);
    await view.handleComplete(decisions);
    await view.handleRetry();
    assert.equal(applications, 0);
    assert.deepEqual(calls, []);
    view.state.publishedBusy = false;
    await view.handleRetry();
    assert.equal(applications, 1);
    assert.deepEqual(calls, [['busy', true], ['category', entry.id], ['close'], ['busy', false]]);
});

test('trusted preview icons decorate immutable parsed entries without changing catalog metadata', async () => {
    const catalogEntry = {id: 'preview', name: 'Preview', version: '1.0.0', url: 'https://example.test/preview.js',
        sha256: 'a'.repeat(64), unsandboxed: 'optional', dependencies: [], banner: 'https://example.test/original.svg'};
    const icon = 'data:image/svg+xml;base64,PHN2Zy8+';
    let settingsEntries;
    const {view} = fixture({catalog: {read: async () => ({catalog: {schemaVersion: 1, extensions: [catalogEntry]},
        icons: {preview: icon}})}, readSettings: async (_vm, entries) => {
        settingsEntries = entries;
        return {decisions: new Map()};
    }});
    await view.handleFetchCatalog();
    assert.equal(view.state.fetchError, false);
    assert.equal(view.state.entries[0].metadata.banner, icon);
    assert.equal(settingsEntries, view.state.entries);
    assert.equal(catalogEntry.banner, 'https://example.test/original.svg');
});

const {startingDecisions} = require('../dist/catalog-library.cjs');
const npm = version => `https://cdn.jsdelivr.net/npm/@kubohiroya/turbowarp-example@${version}/dist/`;
const quiet = {...entry, url: `${npm('2.0.0')}example.js`, sha256: 'a'.repeat(64),
    variants: [{url: `${npm('2.0.0')}example.startup-flags.js`, sha256: 'b'.repeat(64)}],
    startup: {url: `${npm('2.0.0')}example.startup-flags.js`}};

for (const loaderEnabled of [true, false]) {
    test(`the build that was chosen is the one that loads (Loader ${loaderEnabled ? 'on' : 'off'})`, async () => {
        const seen = [];
        const {view} = fixture({loaderEnabled,
            applySettings: async (_vm, {entries}) => {seen.push(entries[0]); return [entry.id];},
            loadExtensions: async (_vm, entries, modes) => {
                seen.push(entries[0]);
                assert.equal(modes.get(entries[0].url), 'unsandboxed');
                return [entry.id];
            }});
        view.state.entries = [quiet];
        const decision = {execution: 'unsandboxed', loading: 'remote-cacheable'};
        await view.handleComplete(new Map([[entry.id, decision]]));
        await view.handleComplete(new Map([[entry.id, {...decision, startup: true}]]));
        assert.deepEqual(seen.map(({url, sha256}) => [url, sha256]),
            [[quiet.url, quiet.sha256], [quiet.startup.url, 'b'.repeat(64)]]);
    });
}

test('a project that has the build with its blocks on starts from it, whatever its version', () => {
    const start = url => startingDecisions([quiet], new Map([[entry.id, {execution: 'unsandboxed', url}]])).get(entry.id);
    assert.deepEqual(start(`${npm('1.4.0')}example.startup-flags.js`), {execution: 'unsandboxed', startup: true});
    assert.deepEqual(start(`${npm('1.4.0')}example.js`), {execution: 'unsandboxed'});
    assert.deepEqual(start(undefined), {execution: 'unsandboxed'});
    assert.deepEqual(startingDecisions([entry], new Map([[entry.id, {execution: 'unsandboxed', url: quiet.startup.url}]])).get(entry.id),
        {execution: 'unsandboxed'});
});

test('only a build changed from the one the project has replaces its code', async () => {
    const seen = [];
    const {view} = fixture({applySettings: async (_vm, {decisions}) => {seen.push(decisions.get(entry.id)); return [entry.id];}});
    view.state.entries = [quiet];
    const base = {execution: 'unsandboxed', loading: 'remote-cacheable'};
    const complete = async (starting, answer) => {
        view.state.decisions = new Map(starting ? [[entry.id, starting]] : []);
        await view.handleComplete(new Map([[entry.id, answer]]));
        return seen.at(-1);
    };
    const on = {...base, startup: true};
    assert.deepEqual(await complete(undefined, on), on);
    assert.deepEqual(await complete(on, on), on);
    assert.deepEqual(await complete(base, base), base);
    assert.deepEqual(await complete(base, on), {...on, replace: true});
    assert.deepEqual(await complete(on, base), {...base, replace: true});
});
