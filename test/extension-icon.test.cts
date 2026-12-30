const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {loadExtensionInfo} = require('../dist/index.cjs');
const {createProjectSecurityReview} = require('../dist/project-review.cjs');

const svg = name => `data:image/svg+xml;base64,${Buffer.from(`<svg id="${name}"/>`).toString('base64')}`;
const data = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const iconOf = async code => (await loadExtensionInfo(data(code))).metadata.icon;

test('an extension is pictured by the block icon in its own code, read without running it', async () => {
    const header = '// ID: own\n// Name: Own\nthrow new Error("Do not run");\n';
    assert.equal(await iconOf(`${header}({getInfo() {return {id: 'own', blockIconURI: '${svg('a')}'};}})`), svg('a'));
    assert.equal(await iconOf(`${header}const ICON$1 = "${svg('b')}"; ({id: "own", blockIconURI: ICON$1})`), svg('b'));
    assert.equal(await iconOf(`${header}var c={id:"own",menuIconURI:"${svg('c')}"};({blockIconURI:c.blockIconURI})`), svg('c'));
    const drawn = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    assert.equal(await iconOf(`${header}var c={id:"own",blockIconURI: \`data:image/svg+xml,\${encodeURIComponent(${JSON.stringify(drawn)})}\`};`),
        `data:image/svg+xml,${encodeURIComponent(drawn)}`);
});

test('a bundle is pictured by its own icon, never by a guess among the others', async () => {
    const other = `({id: 'other', blockIconURI: '${svg('other')}'});`;
    assert.equal(await iconOf(`// ID: own\n${other}({id: 'own', blockIconURI: '${svg('own')}'})`), svg('own'));
    assert.equal(await iconOf(`// ID: own\n${other}({id: 'third', blockIconURI: '${svg('third')}'})`), undefined);
    assert.equal(await iconOf('// ID: own\n({id: "own", blockIconURI: "https://track.example.test/icon.svg"})'), undefined);
});

const address = version => `https://cdn.jsdelivr.net/npm/@example/own@${version}/dist/own.js`;
const digestOf = code => createHash('sha256').update(code).digest('hex');
const old = '// ID: own\nold';
const catalog = {read: async () => ({catalog: {extensions: [
    {id: 'own', package: '@example/own', version: '0.28.0', url: address('0.28.0'), sha256: 'a'.repeat(64)}]}})};

async function statesFor(trusted, entries) {
    let ask;
    let rows;
    const project = createProjectSecurityReview({catalog, trusted, pendingReview: () => null,
        reviewedArchive: () => undefined, duringApproval: (_vm, run) => run(), styles: {}});
    project.createSecurityReview({install: (_vm, callback) => {ask = callback; return () => {};}})
        .installBatchLoader({vm: {}, defaultURLs: {}, isTrusted: () => false, bannerFor: () => undefined,
            showReview: shown => {rows = shown; return new Map();}});
    await ask([...entries, {key: 'ask', ids: ['ask'], source: {kind: 'embedded-file', sha256: 'c'.repeat(64)}}]);
    return {project, states: rows.slice(0, -1).map(row => row.state)};
}

test('a row that is not the build the catalog offers carries the current version', async () => {
    const row = url => ({key: url, ids: ['own'], source: {kind: 'legacy', url}});
    const {project, states} = await statesFor({isTrustedURL: async () => false, isTrustedCode: async () => false}, [
        row(address('0.27.0')), row(address('0.28.0')), row(data(old)),
        // Another package claiming the same ID is not an older version of this one.
        row('https://cdn.jsdelivr.net/npm/@someone/own@0.1.0/dist/own.js'), row('https://example.test/own.js'),
        {...row(data(old)), ids: ['unlisted']}
    ]);
    assert.deepEqual(states, [{latestVersion: '0.28.0'}, undefined, {latestVersion: '0.28.0'}, undefined, undefined, undefined]);
    const manifest = await project.plusReviewRows({extensions: [
        {id: 'own', source: {type: 'remote-cacheable', url: address('0.27.0')}, sha256: 'b'.repeat(64), dependencies: []},
        {id: 'own', source: {type: 'embedded-file', path: 'own.js'}, sha256: 'a'.repeat(64), dependencies: []}
    ]}, {isTrustedCode: async () => false});
    assert.deepEqual(manifest.map(item => item.state), [{latestVersion: '0.28.0'}, undefined]);
});

test('vouched code inside a project names the release it was published as', async () => {
    const asked = [];
    const trusted = {isTrustedURL: async () => false, isTrustedCode: async () => true, publishedURL: async code => {
        asked.push(code);
        return code.sha256 === digestOf(old) ? address('0.27.0') : undefined;
    }};
    const entries = [{key: 'old', ids: ['own'], source: {kind: 'legacy', url: data(old)}}];
    const {project, states} = await statesFor(trusted, entries);
    const expected = {trusted: true, plusFamily: false, listedURL: address('0.27.0'), latestVersion: '0.28.0'};
    assert.deepEqual(states, [expected]);
    assert.deepEqual(asked, [{id: 'own', sha256: digestOf(old)}]);
    const [row] = await project.plusReviewRows({extensions: [{id: 'own', source: {type: 'embedded-data'},
        sha256: digestOf(old), dependencies: []}]}, trusted);
    assert.deepEqual(row.state, expected);
    // Neither a failed search nor a refusal to vouch may name a release.
    const failing = await statesFor({...trusted, publishedURL: async () => {throw new Error('offline');}}, entries);
    assert.equal(failing.states[0].listedURL, undefined);
    const refused = await statesFor({...trusted, isTrustedCode: async () => false}, entries);
    assert.deepEqual(refused.states, [{latestVersion: '0.28.0'}]);
});
