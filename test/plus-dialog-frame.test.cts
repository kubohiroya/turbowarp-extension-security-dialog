// SPDX-License-Identifier: MPL-2.0
// The approval dialog in the shared Plus dialog frame: one × in the header, Esc and × refuse.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {createPlusPermissionUI} = require('../dist/permission-ui.cjs');

const code = {id: 'sample', source: {type: 'remote-cacheable', url: 'https://example.org/sample.js'},
    sha256: 'a'.repeat(64), capabilities: [], execution: 'unsandboxed'};
const fixture = locale => {
    const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>');
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    return {dom, document: dom.window.document, ui: createPlusPermissionUI(dom.window.document, locale, {showDiagnostics: false})};
};

for (const [locale, title, close, deny, allow] of [
    ['ja', '拡張機能の実行を許可しますか？', '閉じる（許可しない）', '許可しない', '許可して実行'],
    ['en', 'Allow this extension to run?', 'Close (deny)', 'Deny', 'Allow and run']
]) {
    test(`${locale}: the approval dialog uses the shared frame and its action row`, async () => {
        const {dom, document, ui} = fixture(locale);
        const review = ui.requestApproval(code);
        const dialog = document.querySelector('[data-testid="tw-plus-permission"]');
        assert.equal(dialog.classList.contains('tw-plus-dialog'), true);
        const heading = dialog.querySelector('.tw-plus-dialog__title');
        assert.equal(heading.textContent, title);
        assert.equal(dialog.getAttribute('aria-labelledby'), heading.id);
        // The × has no text; its translated name says that closing refuses.
        const closeButton = dialog.querySelector('.tw-plus-dialog__close');
        assert.equal(closeButton.textContent, '');
        assert.equal(closeButton.getAttribute('aria-label'), close);
        const actions = dialog.querySelector('.tw-plus-dialog__body > .tw-plus-dialog-actions');
        assert.deepEqual([...actions.querySelectorAll('button')].map(button => [button.textContent, button.dataset.dialogAction]),
            [[deny, 'cancel'], [allow, 'confirm']]);
        assert.equal(dialog.querySelectorAll('button').length, 3);
        // The frame's look is the shared stylesheet's; nothing is injected for the dialog.
        assert.equal(document.querySelector('[data-tw-plus-permission-style]')?.textContent.includes('tw-plus-permission'), false);
        closeButton.click();
        assert.equal(await review, false);
        assert.equal(document.querySelector('dialog'), null);
        ui.dispose(); dom.window.close();
    });
}
