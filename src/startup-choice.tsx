// SPDX-License-Identifier: MPL-2.0
import React from 'react';
import {formatMessage} from './messages.js';
import type {StartupBuild} from './review-types.js';

/**
 * Says that an extension's usual build shows no blocks, and offers the build that does.
 *
 * The usual build stays the default: its author keeps the blocks off on purpose, so turning them
 * on is the person's choice.
 */
export const StartupChoice = ({name, startup, locale, chosen, onChange}: {
    name: string; startup: StartupBuild; locale?: string; chosen: boolean;
    /** Absent when there is no build to offer. */
    onChange?: (chosen: boolean) => void;
}) => {
    const t = (key: string) => formatMessage(locale, key);
    const note = locale?.startsWith('ja') ? startup.note?.ja ?? startup.note?.en : startup.note?.en;
    return (
        <div className="twextsec-startup">
            <p>{t('startupOff')}</p>
            {onChange && (
                <fieldset className="twextsec-choice">
                    <legend>{t('startupBuild')}</legend>
                    {[false, true].map(on => (
                        <label key={String(on)}>
                            <input
                                type="radio"
                                name={`startup-${name}`}
                                value={on ? 'on' : 'off'}
                                checked={chosen === on}
                                onChange={() => onChange(on)}
                            />
                            <span>{t(on ? 'startup-on' : 'startup-off')}</span>
                        </label>
                    ))}
                </fieldset>
            )}
            {onChange && note && <p className="twextsec-startup-note">{note}</p>}
        </div>
    );
};
