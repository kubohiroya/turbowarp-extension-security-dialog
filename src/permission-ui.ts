// SPDX-License-Identifier: MPL-2.0
/**
 * What this distribution shows while an extension is being verified, and when one asks to run.
 *
 * Moved from the fork's `src/lib/tw-plus-permission-ui.js`. Every string and both languages are this
 * distribution's: the GUI only needs something that can ask. The approval dialog sits in the shared Plus
 * dialog frame (`@kubohiroya/turbowarp-plus-editor-windows`), whose stylesheet the host loads; the
 * field list is styled by this package's `styles.css`.
 */

import type {DiagnosticEvent} from '@kubohiroya/turbowarp-extension-loader';
import {createPlusDialog} from '@kubohiroya/turbowarp-plus-editor-windows';
import {createExtensionWaitDialog} from './index.js';

const text = <T extends keyof HTMLElementTagNameMap>(document: Document, tag: T, value: string, attributes: Record<string, string> = {}) => {
    const element = document.createElement(tag);
    element.textContent = value;
    for (const [name, content] of Object.entries(attributes)) element.setAttribute(name, content);
    return element;
};

/** Display host permission requests without treating any project strings as markup. */
export interface HostDiagnostic extends DiagnosticEvent {
    message?: string;
    delayMs?: number;
    attempt?: number;
    attempts?: number;
    execution?: string;
    source?: {url?: string; path?: string};
}
export function createPlusPermissionUI (document: Document, locale = 'ja', {showDiagnostics = true, onDiagnostic}: {
    showDiagnostics?: boolean; onDiagnostic?: (event: HostDiagnostic) => void;
} = {}) {
    const japanese = locale.startsWith('ja');
    const label = (ja: string, en: string) => japanese ? ja : en;
    // A retry blocks the whole operation, so the package says so in the middle of the screen,
    // where the approval dialog appears too. The log below keeps the running record.
    const waiting = createExtensionWaitDialog(document, locale);
    const pending = new Set<() => void>();
    let disposed = false;
    let status: HTMLDetailsElement | undefined;
    let log: HTMLElement | undefined;
    if (document && document.body) {
        const style = document.createElement('style');
        style.setAttribute('data-tw-plus-permission-style', '');
        style.textContent = '.tw-plus-diagnostics{position:fixed;right:12px;top:4px;z-index:10000;max-width:min(600px,90vw);max-height:45vh;overflow:auto;border:1px solid var(--ui-black-transparent,transparent);border-radius:7px;background:var(--ui-modal-background,#fff);color:var(--ui-modal-foreground,#172033);box-shadow:0 2px 12px #0004;font:12px/1.5 system-ui,sans-serif}.tw-plus-diagnostics summary{padding:6px 10px;cursor:pointer}.tw-plus-diagnostics ol{padding:0 20px 10px 30px;overflow-wrap:anywhere}.tw-plus-diagnostics li[data-error="true"]{color:var(--block-editor-error-text,#b91c1c)}';
        // Keep the full accessible name while avoiding narrow editor header overlap.
        style.textContent += '@media(max-width:580px){.tw-plus-diagnostics:not([open]) summary{font-size:0}.tw-plus-diagnostics:not([open]) summary::after{content:"ⓘ";font-size:18px;line-height:1}}';
        if (!document.querySelector('[data-tw-plus-permission-style]')) document.head.appendChild(style);
        if (showDiagnostics) {
            status = document.createElement('details');
            status.className = 'tw-plus-diagnostics';
            status.setAttribute('data-testid', 'tw-plus-extension-status');
            status.appendChild(text(document, 'summary', label('拡張の検証・許可', 'Extension verification and permission')));
            log = document.createElement('ol');
            log.setAttribute('aria-live', 'polite');
            status.appendChild(log);
            document.body.appendChild(status);
        }
    }
    const diagnostics = (event: HostDiagnostic) => {
        if (disposed) return;
        if (onDiagnostic) onDiagnostic(event);
        // Any other event means the fetch resolved, one way or the other.
        if (event.type === 'retry') {
            waiting.show({url: event.message, attempt: event.attempt, attempts: event.attempts});
        } else waiting.hide();
        if (!log) return;
        const states: Record<string, string> = {
            verified: label('内容を検証済み', 'Content verified'),
            authorized: label('実行を許可済み', 'Execution approved'),
            loaded: label('拡張を読み込みました', 'Extensions loaded'),
            review: label('実行許可を確認中', 'Reviewing execution permission'),
            retry: label('接続できませんでした。再試行しています', 'Could not connect. Retrying'),
            error: label('読み込みを拒否', 'Loading rejected'),
            'project-error': label('作品を開けませんでした', 'Could not open project')
        };
        const attempts = typeof event.attempts === 'number' ? `(${event.attempt}/${event.attempts})` : null;
        const item = text(document, 'li', [states[event.type] || event.type, event.id,
            event.ids && event.ids.join(', '), attempts, event.code, event.sha256, event.message]
            .filter(Boolean)
            .join(' · '));
        item.setAttribute('data-event', event.type);
        if (event.type === 'error' || event.type === 'project-error') {
            item.setAttribute('data-error', 'true');
            status!.open = true;
        }
        log.appendChild(item);
        while (log.children.length > 50) log.removeChild(log.firstChild!);
    };
    return Object.freeze({
        diagnostics,
        requestApproval (code: any, {signal}: {signal?: AbortSignal} = {}) {
            if (disposed || !document || !document.body || (signal && signal.aborted)) return Promise.resolve(false);
            diagnostics({type: 'review', id: code.id, sha256: code.sha256,
                source: code.source, execution: code.execution});
            return new Promise<boolean>(resolve => {
                let settled = false;
                const frame = createPlusDialog(document, {
                    title: label('拡張機能の実行を許可しますか？', 'Allow this extension to run?'),
                    // Closing is refusing: the × and Esc do what “Deny” does, and say so.
                    closeLabel: label('閉じる（許可しない）', 'Close (deny)'),
                    size: 'medium',
                    className: 'twextsec-permission',
                    onRequestClose: () => cancel()
                });
                const dialog = frame.dialog;
                dialog.setAttribute('data-testid', 'tw-plus-permission');
                frame.body.appendChild(text(document, 'p', code.execution === 'sandboxed' ? label(
                    'この拡張は分離されたiframe内で実行され、Scratch.vmへ直接アクセスできません。取得元と内容を確認して許可してください。',
                    'This extension runs in an isolated iframe without direct access to Scratch.vm. Review its source and content before approving.') : label(
                    'この拡張はサンドボックス外で実行され、作品・エディター・このサイトのデータにアクセスできます。信頼できるコードだけを許可してください。',
                    'This extension runs unsandboxed and can access the project, editor and this site’s data. Only approve code you trust.')));
                const rows = [
                    [label('拡張ID', 'Extension ID'), code.id, 'id'],
                    [label('取得元', 'Source'), code.source.url || code.source.path, 'source'],
                    [label('発行者の申告', 'Claimed publisher'), `${code.publisher || label('記載なし', 'Not provided')} (${label('本人性は未検証', 'identity unverified')})`, 'publisher'],
                    [label('バージョン', 'Version'), code.version || label('記載なし', 'Not provided'), 'version'],
                    ['SHA-256', code.sha256, 'sha256'],
                    [label('実行モード', 'Execution'), code.execution, 'execution'],
                    [label('要求権限', 'Requested capabilities'), code.capabilities.length ? code.capabilities.join(', ') :
                        code.execution === 'sandboxed' ? label('個別申告なし（iframe内で実行）', 'Not declared (runs inside an iframe)') :
                            label('個別申告なし（権限は制限されません）', 'Not declared (permissions are unrestricted)'), 'capabilities']
                ];
                const list = document.createElement('dl');
                for (const [name, value, key] of rows) {
                    list.appendChild(text(document, 'dt', name));
                    list.appendChild(text(document, 'dd', value, {'data-field': key}));
                }
                frame.body.appendChild(list);
                frame.body.appendChild(text(document, 'p', label('同じ内容・取得元への許可は、このエディターを閉じるまで保持されます。',
                    'Approval for this exact content and source lasts until this editor is closed.')));
                const deny = text(document, 'button', label('許可しない', 'Deny'), {type: 'button', 'data-testid': 'tw-plus-deny', 'data-dialog-action': 'cancel'});
                const allow = text(document, 'button', label('許可して実行', 'Allow and run'), {type: 'button', 'data-testid': 'tw-plus-allow', 'data-dialog-action': 'confirm'});
                frame.actions(deny, allow);
                const finish = (approved: boolean) => {
                    if (settled) return;
                    settled = true;
                    pending.delete(cancel);
                    if (signal) signal.removeEventListener('abort', cancel);
                    frame.close();
                    dialog.remove();
                    resolve(approved === true);
                };
                const cancel = () => finish(false);
                pending.add(cancel);
                deny.addEventListener('click', cancel);
                allow.addEventListener('click', () => finish(true));
                dialog.addEventListener('close', cancel);
                if (signal) signal.addEventListener('abort', cancel, {once: true});
                document.body.appendChild(dialog);
                try {
                    if (typeof dialog.showModal !== 'function') return cancel();
                    dialog.showModal();
                    deny.focus();
                } catch (error) {
                    cancel();
                }
            });
        },
        dispose () {
            disposed = true;
            waiting.dispose();
            for (const cancel of pending) cancel();
            if (status) status.remove();
        }
    });
}
