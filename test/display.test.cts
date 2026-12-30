// SPDX-License-Identifier: MPL-2.0
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {
    parseExtensionCatalog,
    catalogDisplay,
    compareVersions,
    expandSets,
    resolveExtensionSelection
} = require('../dist/index.cjs');
const ids = ['camera', 'qr', 'scan', 'rtc', 'pair', 'runtime', 'common'];
const entries = parseExtensionCatalog({
    extensions: ids.map((id) => ({
        id,
        url: 'https://example.test/' + id,
        dependencies: id === 'runtime' || id === 'pair' ? ['common'] : []
    }))
});
const meta = (id, members) => ({
    id,
    members,
    name: id,
    nameJa: id,
    category: 'main',
    version: '1.0.0',
    icon: 'layers',
    author: 'Plus',
    description: 'Set',
    descriptionJa: 'セット'
});
const display = {
    categories: [{id: 'main', title: 'Main', titleJa: '主分類', palette: true, extensions: ids}],
    meta: [
        meta('M05', ['camera', 'qr', 'scan']),
        meta('M09', ['rtc', 'pair', 'camera', 'scan']),
        {...meta('both', ['M05', 'M09']), runtime: 'runtime'}
    ]
};
test('nested selection shares dependencies and preserves the remaining roots', () => {
    const checked = catalogDisplay({display}, entries);
    const all = resolveExtensionSelection(entries, expandSets(checked, ['both', 'M05', 'camera']));
    assert.equal(all.selected.size, 7);
    assert.deepEqual(all.requiredBy.get('common'), new Set(['runtime', 'pair']));
    assert.ok(all.ordered.findIndex((e) => e.id === 'common') < all.ordered.findIndex((e) => e.id === 'runtime'));
    assert.deepEqual(expandSets(checked, ['M09']), new Set(['rtc', 'pair', 'camera', 'scan']));
});
test('old documents, missing members, collisions and cycles', () => {
    assert.equal(catalogDisplay({}, entries).meta.length, 0);
    for (const extra of [meta('bad', ['absent']), meta('camera', ['qr']), meta('cycle', ['cycle'])]) {
        assert.throws(() => catalogDisplay({display: {...display, meta: [...display.meta, extra]}}, entries));
    }
});
test('SemVer precedence is numeric with prereleases before the release', () => {
    const versions = ['0.9.1', '0.10.0-a', '0.10.0-a.2', '0.10.0-a.12', '0.10.0', '1.0.0'];
    assert.deepEqual([...versions].reverse().sort(compareVersions), versions);
    assert.equal(compareVersions('1.0.0+a', '1.0.0+b'), 0);
});
