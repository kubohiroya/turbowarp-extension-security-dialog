// SPDX-License-Identifier: MPL-2.0
import React from 'react';
import type {ResourceDeclaration} from '@kubohiroya/turbowarp-extension-manifest/resources';
import {ResourceDisclosure} from './resources.js';

type ExecutionMode = 'sandboxed' | 'unsandboxed';

export interface PublishedCandidate {
    readonly distribution: {
        readonly id: string;
        readonly package: string;
        readonly version: string;
        readonly name: string;
        readonly description: string;
        readonly license: string;
        /** `optional` runs either way; the person chooses the mode before adding it. */
        readonly execution: ExecutionMode | 'optional';
        readonly resources: ResourceDeclaration;
        readonly bundle?: {readonly sha256: string};
    };
    readonly source?: {readonly provider: 'npm'} | {
        readonly provider: 'github'; readonly repository: string; readonly tag: string; readonly commit: string;
    };
    readonly bytes: Uint8Array<ArrayBuffer>;
    readonly sourceURL?: string;
}

/** What is added: the mode is always decided by then. */
export interface AddedCandidate extends PublishedCandidate {
    readonly distribution: PublishedCandidate['distribution'] & {readonly execution: ExecutionMode};
}

export interface PublishedExtensionPorts {
    resolve(reference: string, options: {signal: AbortSignal}): Promise<PublishedCandidate>;
    add(candidate: AddedCandidate, options: {signal: AbortSignal}): Promise<void>;
}

interface Props extends PublishedExtensionPorts {
    locale: string;
    blocked: boolean;
    allowReferenceAliases?: boolean;
    onBusyChange(busy: boolean): void;
    onAdded(id: string): void;
}

const selectedVersion = (candidate: PublishedCandidate) => candidate.source?.provider === 'github' ?
    candidate.source.tag : candidate.distribution.version;

/** Build another exact reference on the inspected provider; the host still verifies every byte. */
function versionReference(candidate: PublishedCandidate, value: string) {
    const version = value.trim();
    const exact = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
    if (candidate.source?.provider === 'npm' && exact.test(version) &&
        /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(candidate.distribution.package)) {
        return `${candidate.distribution.package}@${version}`;
    }
    if (candidate.source?.provider === 'github' && exact.test(version.replace(/^v/, '')) &&
        /^[\w-]+\/[\w.-]+$/.test(candidate.source.repository) &&
        !['.', '..'].includes(candidate.source.repository.split('/')[1])) {
        return `https://github.com/${candidate.source.repository}/releases/tag/${version}`;
    }
}

export function PublishedExtension({locale, resolve, add, blocked, allowReferenceAliases = false, onBusyChange, onAdded}: Props) {
    const t = (english: string, japanese: string) => locale.startsWith('ja') ? japanese : english;
    const [reference, setReference] = React.useState('');
    const [candidate, setCandidate] = React.useState<PublishedCandidate>();
    const [version, setVersion] = React.useState('');
    const [chosenMode, setChosenMode] = React.useState<ExecutionMode>();
    const [error, setError] = React.useState('');
    const [phase, setPhase] = React.useState<'idle' | 'working' | 'cancelling'>('idle');
    const operation = React.useRef<AbortController | null>(null);
    const mounted = React.useRef(true);
    const sourceInput = React.useRef<HTMLInputElement>(null);
    const returning = React.useRef(false);
    React.useLayoutEffect(() => {
        if (!candidate && returning.current) {
            returning.current = false;
            sourceInput.current?.focus();
        }
    }, [candidate]);
    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            operation.current?.abort();
        };
    }, []);
    const pending = phase !== 'idle';
    const versionChanged = Boolean(candidate?.source && version.trim() !== selectedVersion(candidate));
    const declared = candidate?.distribution.execution;
    const execution = declared === 'optional' ? chosenMode : declared;
    const nextReference = candidate && versionReference(candidate, version);

    function cancel() {
        if (!operation.current || operation.current.signal.aborted) return;
        setPhase('cancelling');
        operation.current.abort();
    }

    async function run(task: (signal: AbortSignal) => Promise<void>, authoring = false) {
        if (operation.current || blocked) return false;
        const controller = operation.current = new AbortController();
        setPhase('working');
        setError('');
        onBusyChange(true);
        try {
            await task(controller.signal);
            return mounted.current && !controller.signal.aborted;
        } catch (failure) {
            if (mounted.current && !controller.signal.aborted) {
                const code = (failure as {code?: string} | null)?.code;
                const invalid = allowReferenceAliases ?
                    t('Enter an npm package or a GitHub repository or Release URL.',
                        'npm パッケージ、GitHub リポジトリ、または Release の URL を入力してください。') :
                    t('Enter an exact npm version or a GitHub Release tag URL.',
                        'npm の正確な版、または GitHub Release のタグ URL を入力してください。');
                const failed = authoring ? t('The extension was not added.', '拡張機能を追加できませんでした。') :
                    t('The published files could not be verified.', '公開ファイルを検証できませんでした。');
                setError(code === 'INVALID_REFERENCE' ? invalid : code ? failed + ' (' + code + ')' : failed);
            }
            return false;
        } finally {
            operation.current = null;
            if (mounted.current) {
                setPhase('idle');
                onBusyChange(false);
            }
        }
    }

    function inspect(value: string) {
        return run(async signal => {
            const resolved = await resolve(value, {signal});
            if (mounted.current && !signal.aborted) {
                setCandidate(resolved);
                // Another version is another decision.
                setChosenMode(undefined);
                setVersion(selectedVersion(resolved));
                setReference(value);
            }
        });
    }

    return <section className="twextsec-published" aria-label={t('Published extension', '公開済みの拡張機能')}>
        <form hidden={Boolean(candidate)} onSubmit={event => {
            event.preventDefault();
            void inspect(reference);
        }}>
            <label>
                {allowReferenceAliases ?
                    t('npm package or GitHub repository / Release', 'npm パッケージまたは GitHub リポジトリ・Release') :
                    t('npm package or GitHub Release', 'npm パッケージまたは GitHub Release')}
                <input ref={sourceInput} type="text" placeholder="@scope/package@1.2.3" value={reference} maxLength={512}
                    disabled={pending || blocked} onChange={event => {
                        setReference(event.target.value);
                        setCandidate(undefined);
                        setError('');
                    }} />
            </label>
            <button type="submit" disabled={pending || blocked || !reference.trim()}>{t('Inspect', '確認')}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {candidate && <div>
            <button type="button" disabled={pending || blocked} onClick={() => {
                returning.current = true;
                setCandidate(undefined);
                setError('');
            }}>{t('Back to source', '配布元の入力に戻る')}</button>
            <p><strong>{candidate.distribution.name}</strong> · {candidate.distribution.package}@{candidate.distribution.version}</p>
            {candidate.source?.provider === 'github' && <p>GitHub: {candidate.source.repository} · {candidate.source.tag}</p>}
            {candidate.source?.provider === 'npm' && <p>npm: {candidate.distribution.package}@{candidate.distribution.version}</p>}
            {candidate.source && <form onSubmit={event => {
                event.preventDefault();
                if (nextReference && versionChanged) void inspect(nextReference);
            }}>
                <label>{candidate.source.provider === 'github' ?
                    t('Release tag', 'Release タグ') : t('Exact npm version', 'npm の正確な版')}
                    <input type="text" value={version} maxLength={128} disabled={pending || blocked}
                        onChange={event => {setVersion(event.target.value); setError('');}} />
                </label>
                <button type="submit" disabled={pending || blocked || !nextReference || !versionChanged}>
                    {t('Inspect version', 'この版を確認')}
                </button>
                {versionChanged && <p>{t('Inspect this version before adding the extension.',
                    '追加する前に、選び直した版を確認してください。')}</p>}
            </form>}
            <p>{candidate.distribution.description}</p>
            <p>{candidate.distribution.license} · {declared === 'optional' ?
                t('Runs in or outside the sandbox', 'サンドボックスの内外どちらでも動作') : declared === 'sandboxed' ?
                    t('Sandboxed', 'サンドボックス内') : t('Runs outside the sandbox', 'サンドボックス外で実行')}</p>
            {declared === 'optional' && <fieldset disabled={pending || blocked}>
                <legend>{t('Execution mode', '実行モード')}</legend>
                {([['sandboxed', t('In the sandbox', 'サンドボックス内')],
                    ['unsandboxed', t('Outside the sandbox', 'サンドボックス外')]] as const).map(([mode, label]) =>
                    <label key={mode}><input type="radio" name="twextsec-published-execution" value={mode} checked={chosenMode === mode}
                        onChange={() => setChosenMode(mode)} />{label}</label>)}
                <p>{t('Outside the sandbox, it can reach the project, the editor and this site’s data.',
                    'サンドボックス外では、作品・エディター・このサイトのデータに触れられます。')}</p>
            </fieldset>}
            <ResourceDisclosure declaration={candidate.distribution.resources} locale={locale} />
            {(candidate.distribution.bundle || candidate.source?.provider === 'github') && <details>
                <summary>{t('Verified artifact details', '検証済み成果物の詳細')}</summary>
                {candidate.source?.provider === 'github' && <p>Commit: <code>{candidate.source.commit}</code></p>}
                {candidate.distribution.bundle && <p>SHA-256: <code>{candidate.distribution.bundle.sha256}</code></p>}
            </details>}
            <button type="button" disabled={pending || blocked || versionChanged || !execution} onClick={() => {
                if (!execution) return;
                void run(signal => add({...candidate, distribution: {...candidate.distribution, execution}}, {signal}), true).then(added => {
                    if (added) onAdded(candidate.distribution.id);
                });
            }}>{t('Add published extension', '公開拡張を追加')}</button>
        </div>}
        {pending && <>
            <p role="status">{phase === 'cancelling' ?
                t('Cancelling…', 'キャンセル中…') : t('Working…', '処理中…')}</p>
            <button type="button" disabled={phase === 'cancelling'} onClick={cancel}>{t('Cancel', 'キャンセル')}</button>
        </>}
    </section>;
}
