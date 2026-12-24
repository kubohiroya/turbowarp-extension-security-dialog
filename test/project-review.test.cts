const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createProjectSecurityReview} = require('../dist/project-review.cjs');
const {reviewRows} = require('../dist/catalog-library.cjs');

const familyURL = 'https://family.test/extension.js';
const galleryURL = 'https://extensions.turbowarp.org/text.js';
function fixture() {
    let review;
    let rows;
    const trusted = {isTrustedURL: async url => url === familyURL, isTrustedCode: async () => true};
    const catalog = {read: async () => ({catalog: {extensions: [{id: 'plus', url: familyURL, sha256: 'a'.repeat(64)}]}})};
    const project = createProjectSecurityReview({catalog, trusted, pendingReview: () => null,
        reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}});
    const host = project.createSecurityReview({install: (_vm, callback) => {review = callback; return () => {};}});
    host.installBatchLoader({vm: {}, defaultURLs: {}, isTrusted: url => url === galleryURL,
        bannerFor: () => undefined, showReview: (entries, initial) => {rows = entries; return initial;}});
    return {project, review: entries => review(entries), get rows() {return rows;}};
}

test('gallery execution trust and Plus catalog membership remain independent', async () => {
    const view = fixture();
    const entries = [galleryURL, familyURL, 'https://unlisted.test/extension.js'].map(url => ({
        key: url, ids: ['plus'], source: {kind: 'legacy', url}, metadata: {plusFamily: true}
    }));
    const answers = await view.review(entries);
    assert.deepEqual(view.rows[0].state, {trusted: true, plusFamily: false});
    assert.deepEqual(view.rows[1].state, {trusted: true, plusFamily: true});
    assert.equal(view.rows[2].state, undefined);
    assert.equal(answers.get(galleryURL).execution, 'unsandboxed');
    assert.equal(answers.get(familyURL).execution, 'unsandboxed');
    assert.equal(answers.get(entries[2].key).execution, 'sandboxed');
});

test('execution trust alone cannot assign Plus membership to a different ID, URL or digest', async () => {
    const sha256 = 'a'.repeat(64);
    const trusted = {isTrustedURL: async () => true, isTrustedCode: async () => true};
    for (const read of [
        async () => ({catalog: {extensions: [{id: 'plus', url: familyURL, sha256}]}}),
        async () => {throw new Error('catalog unavailable');}
    ]) {
        let ask;
        let rows;
        const project = createProjectSecurityReview({catalog: {read}, trusted, pendingReview: () => null,
            reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}});
        project.createSecurityReview({install: (_vm, callback) => {ask = callback; return () => {};}})
            .installBatchLoader({vm: {}, defaultURLs: {}, isTrusted: () => false, bannerFor: () => undefined,
                showReview: entries => {rows = entries; return new Map();}});
        await ask([
            {key: 'wrong-id', ids: ['other'], source: {kind: 'legacy', url: familyURL}},
            {key: 'wrong-url', ids: ['plus'], source: {kind: 'legacy', url: 'https://other.test/extension.js'}},
            {key: 'wrong-bytes', ids: ['plus'], source: {kind: 'legacy', url: 'data:text/javascript,void%200'}},
            {key: 'ask', ids: ['ask'], source: {kind: 'embedded-file', sha256}, dependencies: []}
        ]);
        assert.deepEqual(rows.slice(0, 3).map(row => row.state),
            Array.from({length: 3}, () => ({trusted: true, plusFamily: false})));
        const manifestRows = await project.plusReviewRows({extensions: [
            {id: 'other', source: {type: 'remote-cacheable', url: familyURL}, sha256, dependencies: []},
            {id: 'plus', source: {type: 'remote-cacheable', url: familyURL}, sha256: 'b'.repeat(64), dependencies: []},
            {id: 'plus', source: {type: 'embedded-data'}, sha256: 'b'.repeat(64), dependencies: []}
        ]}, trusted);
        assert.deepEqual(manifestRows.map(row => row.state),
            Array.from({length: 3}, () => ({trusted: true, plusFamily: false})));
    }
});

test('verified Plus manifest rows and the host Plus catalog carry family membership', async () => {
    const view = fixture();
    const rows = await view.project.plusReviewRows({extensions: [{id: 'plus',
        source: {type: 'remote-cacheable', url: familyURL}, sha256: 'a'.repeat(64), dependencies: []}]},
        {isTrustedCode: async () => true});
    assert.deepEqual(rows[0].state, {trusted: true, plusFamily: true});
    const unverified = await view.project.plusReviewRows({extensions: [{id: 'plus',
        source: {type: 'remote-cacheable', url: familyURL}, sha256: 'b'.repeat(64), dependencies: []}]},
        {isTrustedCode: async () => false});
    assert.equal(unverified[0].state, undefined);
    const catalog = reviewRows([{id: 'plus', url: familyURL, metadata: {}}],
        {extensionManager: {isExtensionLoaded: () => false}});
    assert.deepEqual(catalog[0].state, {trusted: true, plusFamily: true, loaded: false});
});

test('a data: address is a Plus family row only when the catalog lists its exact bytes', async () => {
    const {createHash} = require('node:crypto');
    const code = '// Name: Plus\nthrow new Error("Do not run");';
    const listedCode = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
    const percentCode = `data:text/javascript,${encodeURIComponent(code)}`;
    const otherCode = `data:text/javascript;base64,${Buffer.from(`${code}\n`).toString('base64')}`;
    const digest = createHash('sha256').update(code).digest('hex');
    const listedURL = 'https://cdn.example.test/plus@1.0.0/plus.js';
    const asked = [];
    const trusted = {
        isTrustedURL: async () => false,
        isTrustedCode: async code => {asked.push(code); return code.actualSHA256 === digest;}
    };
    const catalog = {read: async () => ({catalog: {extensions: [{id: 'plus', url: listedURL, sha256: digest}]}})};
    let review;
    let rows;
    const project = createProjectSecurityReview({catalog, trusted, pendingReview: () => null,
        reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}});
    project.createSecurityReview({install: (_vm, callback) => {review = callback; return () => {};}})
        .installBatchLoader({vm: {}, defaultURLs: {}, isTrusted: () => false, bannerFor: () => undefined,
            showReview: (entries, initial) => {rows = entries; return initial;}});
    const entries = [listedCode, percentCode, otherCode].map((url, index) => ({
        key: `row${index}`, ids: ['plus'], source: {kind: 'legacy', url}
    }));
    const answers = await review(entries);
    const otherDigest = createHash('sha256').update(`${code}\n`).digest('hex');
    assert.deepEqual(asked.map(value => value.source), Array.from({length: 3}, () => ({type: 'embedded-data'})));
    assert.deepEqual(asked.map(value => value.actualSHA256).sort(), [digest, digest, otherDigest].sort());
    // The host compares the bytes with this extension's published releases, so it needs to know which.
    for (const value of asked) assert.deepEqual([value.id, value.execution], ['plus', 'unsandboxed']);
    for (const row of rows.slice(0, 2)) {
        assert.deepEqual(row.state, {trusted: true, plusFamily: true, listedURL});
        assert.equal(row.source.sha256, digest);
    }
    assert.equal(rows[2].state, undefined);
    assert.equal('sha256' in rows[2].source, false);
    assert.equal(answers.get('row0').execution, 'unsandboxed');
    assert.equal(answers.get('row2').execution, 'sandboxed');
});

test('embedded Plus manifest rows vouched by digest name the catalog address', async () => {
    const digest = 'c'.repeat(64);
    const listedURL = 'https://cdn.example.test/plus@1.0.0/plus.js';
    const catalog = {read: async () => ({catalog: {extensions: [{id: 'plus', url: listedURL, sha256: digest}]}})};
    const project = createProjectSecurityReview({catalog, trusted: {isTrustedURL: async () => false,
        isTrustedCode: async () => true}, pendingReview: () => null, reviewedArchive: () => undefined,
    duringApproval: (_vm, run) => run(), styles: {}});
    const rows = await project.plusReviewRows({extensions: [{id: 'plus', source: {type: 'embedded-data'},
        sha256: digest, dependencies: []}]}, {isTrustedCode: async () => true});
    assert.deepEqual(rows[0].state, {trusted: true, plusFamily: true, listedURL});
});

const embeddedRow = async (source, spec = {}) => {
    const bytes = new TextEncoder().encode(source);
    const digest = Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', bytes)).toString('hex');
    const project = createProjectSecurityReview({trusted: {isTrustedURL: async () => false,
        isTrustedCode: async () => false}, pendingReview: () => null, reviewedArchive: () => undefined,
    duringApproval: (_vm, run) => run(), styles: {}});
    const rows = await project.plusReviewRows({extensions: [{id: 'kamishibai', source: {type: 'embedded-file',
        path: 'extensions/kamishibai.js'}, sha256: digest, dependencies: [], ...spec}]},
    {isTrustedCode: async () => false}, async path => (path === 'extensions/kamishibai.js' ? bytes : new Uint8Array()));
    return rows[0];
};

test('embedded Plus manifest rows show the picture, creator and description their header declares', async () => {
    const row = await embeddedRow([
        '// Name: Kamishibai Runtime',
        '// ID: kamishibai',
        '// Description: Runs a story.',
        '// Description[ja]: 物語を実行します。',
        '// By: Example Author',
        '// Author URL: https://example.test/author',
        '// Banner: data:image/svg+xml,%3Csvg%2F%3E',
        '// Unsandboxed: required',
        '(function(){})();'
    ].join('\n'), {version: '4.0.6'});
    assert.equal(row.metadata.name, 'Kamishibai Runtime');
    assert.equal(row.metadata.author, 'Example Author');
    assert.equal(row.metadata.authorURL, 'https://example.test/author');
    assert.equal(row.metadata.banner, 'data:image/svg+xml,%3Csvg%2F%3E');
    assert.equal(row.metadata.descriptions.ja, '物語を実行します。');
    assert.equal(row.metadata.version, '4.0.6');
    assert.equal(row.metadata.id, 'kamishibai');
});

test('the manifest publisher wins, and a header describing another ID lends only its name', async () => {
    const source = '// Name: Bundle\n// ID: kamishibai\n// By: Header Author\n(function(){})();';
    assert.equal((await embeddedRow(source, {publisher: 'Manifest Publisher'})).metadata.author, 'Manifest Publisher');
    const other = await embeddedRow('// Name: Other\n// ID: other\n// By: Someone\n// Banner: https://x.test/a.png\n(function(){})();');
    assert.deepEqual(other.metadata, {id: 'kamishibai', name: 'Other'});
});

test('an embedded row drops a picture that is neither HTTPS nor a data: image', async () => {
    const row = await embeddedRow('// Name: K\n// Banner: javascript:alert(1)\n(function(){})();');
    assert.equal(row.metadata.banner, undefined);
});

test('embedded bytes that do not match the pinned digest describe nothing', async () => {
    const project = createProjectSecurityReview({trusted: {isTrustedURL: async () => false,
        isTrustedCode: async () => false}, pendingReview: () => null, reviewedArchive: () => undefined,
    duringApproval: (_vm, run) => run(), styles: {}});
    const rows = await project.plusReviewRows({extensions: [{id: 'k', source: {type: 'embedded-file', path: 'k.js'},
        sha256: 'd'.repeat(64), dependencies: []}]}, {isTrustedCode: async () => false},
    async () => new TextEncoder().encode('// Name: Liar\n// By: Liar\n'));
    assert.deepEqual(rows[0].metadata, {id: 'k'});
});

test('an earlier release the host vouches for opens without a review', async () => {
    const {createHash} = require('node:crypto');
    const code = '// Name: Plus 1.0.0';
    const digest = createHash('sha256').update(code).digest('hex');
    // The catalog now lists another version, so only the release lookup knows these bytes.
    const catalog = {read: async () => ({catalog: {extensions: [{id: 'plus',
        url: 'https://cdn.example.test/plus@2.0.0/plus.js', sha256: 'e'.repeat(64)}]}})};
    const open = async ids => {
        let review;
        let shown = 0;
        createProjectSecurityReview({catalog, trusted: {isTrustedURL: async () => false,
            isTrustedCode: async value => value.id === 'plus' && value.actualSHA256 === digest},
        pendingReview: () => null, reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}})
            .createSecurityReview({install: (_vm, callback) => {review = callback; return () => {};}})
            .installBatchLoader({vm: {}, defaultURLs: {}, isTrusted: () => false, bannerFor: () => undefined,
                showReview: (_entries, initial) => {shown++; return initial;}});
        const answers = await review([{key: 'row', ids,
            source: {kind: 'legacy', url: `data:text/javascript,${encodeURIComponent(code)}`}}]);
        return {shown, execution: answers.get('row').execution};
    };
    assert.deepEqual(await open(['plus']), {shown: 0, execution: 'unsandboxed'});
    assert.equal((await open(['other'])).shown, 1);
    assert.equal((await open([])).shown, 1);
});

function revokedFixture({recorded = undefined, revoked = [], revokedURLs = [], showReview = (_entries, initial) => initial} = {}) {
    const {installBatchExtensionLoader} = require('../dist/turbowarp.cjs');
    const loads = [];
    const shown = [];
    const loaded = new Set();
    const vm = {
        clear() {}, loadProject: async () => {},
        _loadExtensions: async () => {},
        extensionManager: {
            securityManager: {getSandboxMode: () => 'iframe'}, getExtensionURLs: () => ({}),
            isExtensionLoaded: id => loaded.has(id), isBuiltinExtension: () => false, loadExtensionIdSync() {},
            loadExtensionURL: async url => {loads.push(url);}
        }
    };
    const project = createProjectSecurityReview({catalog: {read: async () => ({catalog: {extensions: []}})},
        trusted: {isTrustedURL: async url => url === familyURL, isTrustedCode: async () => false,
            isRevoked: async digest => revoked.includes(digest), isRevokedURL: async url => revokedURLs.includes(url)},
        pendingReview: () => null, reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}});
    project.createSecurityReview({install: installBatchExtensionLoader,
        storage: {fallbackLoading: 'remote-cacheable', read: async () => recorded ?? new Map(), write: async () => true},
        identify: async () => 'project'}).installBatchLoader({vm, defaultURLs: {}, isTrusted: () => false,
        bannerFor: () => undefined, showReview: (entries, initial) => {shown.push(entries); return showReview(entries, initial);}});
    return {vm, loads, shown, project};
}

test('a withdrawn build never runs from an address or from embedded code, whatever is answered', async () => {
    const {createHash} = require('node:crypto');
    const old = 'https://family.test/old.js';
    const source = '// ID: embedded\n';
    const inline = `data:text/javascript,${encodeURIComponent(source)}`;
    const digest = createHash('sha256').update(source).digest('hex');
    // A host screen that allows everything, including rows it was told are withdrawn.
    const view = revokedFixture({revoked: [digest], revokedURLs: [old],
        showReview: entries => new Map(entries.map(entry => [entry.key, {execution: 'unsandboxed'}]))});
    await view.vm._loadExtensions(new Set(['old', 'embedded', 'plus']),
        new Map([['old', old], ['embedded', inline], ['plus', familyURL]]));
    assert.deepEqual(view.loads, [familyURL], 'another version of the family still opens');
    assert.deepEqual(view.shown[0].map(entry => entry.state?.revoked === true), [true, true, false]);
    // The refused addresses are kept so that saving does not lose them.
    assert.deepEqual(view.vm.extensionManager.getExtensionURLs(), {old, embedded: inline});
});

test('a permission kept from before the withdrawal is not honoured', async () => {
    const old = 'https://family.test/old.js';
    let starting;
    const view = revokedFixture({revokedURLs: [old], recorded: new Map([[old, {execution: 'unsandboxed'}]]),
        showReview: (_entries, initial) => {starting = initial; return initial;}});
    await view.vm._loadExtensions(new Set(['old']), new Map([['old', old]]));
    assert.equal(starting.get(old).execution, 'deny');
    assert.deepEqual(view.loads, []);
});

test('a withdrawn Plus manifest row is stated as withdrawn rather than asked about', async () => {
    const sha256 = 'e'.repeat(64);
    const {project} = revokedFixture();
    const rows = await project.plusReviewRows({extensions: [{id: 'plus', sha256, dependencies: [],
        source: {type: 'embedded-data'}}]}, {isTrustedCode: async () => true, isRevoked: async digest => digest === sha256});
    assert.deepEqual(rows[0].state, {revoked: true});
});
