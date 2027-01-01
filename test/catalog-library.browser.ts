// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';

let server, browser, base;
before(async () => {
    const review = await readFile('src/review.css', 'utf8');
    // The host compiles this file as a CSS module. Plain class names show the same layout.
    const library = (await readFile('src/catalog-library.css', 'utf8')).replace(/:global\(([^)]+)\)/g, '$1');
    const bundle = await build({stdin: {contents: `
        import React from 'react';
        import ReactDOM from 'react-dom';
        import {createCatalogLibrary} from './src/catalog-library.tsx';
        const extensions = Array.from({length: 30}, (_, i) => ({id: 'sample' + i, name: 'Sample ' + i, version: '1.0.0',
            url: 'https://example.test/' + i + '.js', sha256: 'a'.repeat(64), unsandboxed: 'optional', dependencies: []}));
        const Library = createCatalogLibrary({
            catalog: {read: async () => ({catalog: {schemaVersion: 1, extensions, display: {
                categories: [{id: 'tools', title: 'Tools', titleJa: '道具', palette: true, extensions: extensions.map(({id}) => id)}],
                meta: []}}})},
            readSettings: async () => ({decisions: new Map()}), applySettings: async () => [], loadExtensions: async () => [],
            loaderEnabled: true, isRetryable: () => true,
            ...(location.search.includes('unpublished') ? {} : {published: {resolve: async () => {}, add: async () => {}}}),
            styles: {root: 'root', message: 'message', error: 'error'}});
        ReactDOM.render(React.createElement(Library, {locale: 'ja', permissions: {},
            vm: {extensionManager: {isExtensionLoaded: () => false, _loadedExtensions: new Map()}},
            onBusyChange () {}, onCategorySelected () {}, onRequestClose () {}}), document.querySelector('main'));
    `, resolveDir: process.cwd()}, bundle: true, write: false, platform: 'browser',
        define: {__SECURITY_COMMON_BANNER__: '"data:,"', __SECURITY_TRUSTED_BADGE__: '"data:,"',
            __SECURITY_HOST_TRUSTED_BADGE__: '"data:,"'},
        alias: {'@kubohiroya/turbowarp-extension-security-dialog/react': './src/react.tsx'}});
    server = createServer((request, response) => {
        if (request.url === '/fixture.js') response.writeHead(200, {'Content-Type': 'text/javascript'}).end(bundle.outputFiles[0].text);
        // The GUI puts its header and filter bar above a scrolling area with this padding.
        else response.writeHead(200, {'Content-Type': 'text/html'}).end(
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<style>*{box-sizing:border-box}' + review + library + 'body{font:16px Arial;margin:0}header{height:122px}' +
            'main{height:calc(100vh - 122px);overflow:auto;padding:16px}</style>' +
            '<header></header><main></main><script src="/fixture.js"></script>');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => {
    await browser?.close();
    if (server?.listening) await new Promise<void>(resolve => server.close(resolve));
});

const visible = async (page, locator, name) => {
    const box = await locator.boundingBox();
    const {height} = page.viewportSize();
    assert.ok(box && box.y >= 122 && box.y + box.height <= height, `${name} is outside the window: ${JSON.stringify(box)}`);
};
const hostScroll = page => page.evaluate(() => {
    const main = document.querySelector('main');
    return main.scrollHeight - main.clientHeight;
});

for (const [width, height, query] of [[1440, 1000, ''], [1280, 720, ''], [390, 844, ''], [1280, 720, '?unpublished']] as const)
    test(`the actions of both steps stay in view at ${width}x${height}${query}`, async () => {
        const page = await browser.newPage({viewport: {width, height}});
        page.setDefaultTimeout(5000);
        try {
            await page.goto(`${base}/${query}`);
            const next = page.getByRole('button', {name: '追加内容を確認'});
            await next.waitFor();
            await visible(page, next, 'The review button');
            assert.equal(await hostScroll(page), 0);
            // The list itself scrolls to its last row.
            await page.locator('.twextsec-choice-row').last().getByRole('checkbox').check();
            await visible(page, next, 'The review button after scrolling');
            await page.locator('.twextsec-choice-row input').evaluateAll(all => all.slice(0, 6).forEach(input => input.click()));
            await next.click();
            const add = page.getByRole('button', {name: '追加', exact: true});
            await visible(page, add, 'The add button');
            await page.locator('.twextsec-selection-summary summary').click();
            await visible(page, add, 'The add button beside the opened list');
            assert.equal(await hostScroll(page), 0);
        } finally {
            await page.close();
        }
    });

test('a short window keeps a usable list and lets the host scroll to the actions', async () => {
    const page = await browser.newPage({viewport: {width: 844, height: 390}});
    page.setDefaultTimeout(5000);
    try {
        await page.goto(base);
        const next = page.getByRole('button', {name: '追加内容を確認'});
        await next.waitFor();
        assert.ok((await page.locator('.twextsec-results').boundingBox()).height >= 100);
        await next.scrollIntoViewIfNeeded();
        await visible(page, next, 'The review button');
    } finally {
        await page.close();
    }
});
