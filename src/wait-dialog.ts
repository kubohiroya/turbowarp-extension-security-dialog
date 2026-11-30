export interface ExtensionWaitDialog {
    show(info: {url?: string; attempt?: number; attempts?: number}): void;
    hide(): void;
    dispose(): void;
}

import {createPlusDialog} from '@kubohiroya/turbowarp-plus-editor-windows';
import {formatMessage} from './messages.js';

// The frame, its colours and its backdrop are the shared Plus dialog's
// (`@kubohiroya/turbowarp-plus-editor-windows/styles.css`); this file adds no styles of its own.

const text = (document: Document, tag: string, value: string, className?: string) => {
    const element = document.createElement(tag);
    element.textContent = value;
    if (className) element.className = className;
    return element;
};

/**
 * A centred dialog for a wait the person cannot act on.
 *
 * Fetching one extension can stall for seconds while the transport asks again, and the whole
 * operation is blocked while it does: every entry has to be verified and approved before any of
 * them is registered. A notice in a corner understates that. This takes the middle of the
 * screen, where the approval dialog that follows appears too, so attention does not have to move.
 *
 * It carries no close and no cancel button, on purpose. Closing would not stop the fetch, and
 * stopping one halfway has no rollback behind it yet, so either button would offer control that
 * does not exist and could leave the project in a state nothing restores.
 *
 * Showing is delayed, because the shortest wait is one backoff. A dialog that appears and
 * disappears inside half a second reads as a flicker and steals focus for nothing; one that
 * stays for a second or more is the case worth interrupting for.
 * @param {Document} document The host document.
 * @param {string} locale Host locale; only the language is used.
 * @param {object} options How long a wait has to look like before it is worth a dialog.
 * @returns {object} The show, hide and dispose ends of one dialog.
 */
export function createExtensionWaitDialog(document: Document, locale = 'en', {delayMs = 300} = {}): ExtensionWaitDialog {
    let dialog: HTMLDialogElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latest: Parameters<ExtensionWaitDialog['show']>[0] | null = null;
    let disposed = false;
    const label = (key: string) => formatMessage(locale, key, latest || {});

    const render = () => {
        if (!dialog) return;
        dialog.querySelector('[data-twextsec-wait="attempt"]')!.textContent = label('fetchWaitRetry');
        dialog.querySelector('[data-twextsec-wait="source"]')!.textContent = latest?.url || '';
    };
    const open = () => {
        timer = null;
        if (disposed || dialog || !document || !document.body) return;
        const frame = createPlusDialog(document, {
            title: formatMessage(locale, 'fetchWaitTitle'),
            size: 'small',
            // Escape would close it without stopping anything, so the frame offers no × and ignores Esc.
            dismissible: false,
            className: 'twextsec-wait'
        });
        dialog = frame.dialog;
        dialog.setAttribute('data-testid', 'twextsec-wait');
        dialog.setAttribute('aria-live', 'polite');
        const attempt = text(document, 'p', '');
        attempt.setAttribute('data-twextsec-wait', 'attempt');
        const source = text(document, 'p', '', 'twextsec-wait-source');
        source.setAttribute('data-twextsec-wait', 'source');
        frame.body.append(attempt, source,
            text(document, 'p', formatMessage(locale, 'fetchWaitNote'), 'twextsec-wait-note'));
        document.body.appendChild(dialog);
        render();
        try {
            if (typeof dialog.showModal === 'function') dialog.showModal();
        } catch (error) {
            // A host that cannot open a modal still gets the panel's running log.
        }
    };

    return Object.freeze({
        /**
         * Report the attempt now being waited for, opening the dialog once the wait looks real.
         * @param {object} info The url, the attempt it leads to, and how many there are in all.
         * @returns {void}
         */
        show(info: Parameters<ExtensionWaitDialog['show']>[0]) {
            if (disposed) return;
            latest = info || {};
            if (dialog) render();
            else if (timer === null) timer = setTimeout(open, delayMs);
        },
        /**
         * Take it down: the fetch resolved, one way or the other.
         * @returns {void}
         */
        hide() {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            latest = null;
            if (!dialog) return;
            try {
                dialog.close();
            } catch (error) {
                // Removing it below is what actually ends the wait.
            }
            dialog.remove();
            dialog = null;
        },
        dispose() {
            disposed = true;
            this.hide();
        }
    });
}
