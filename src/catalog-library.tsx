// SPDX-License-Identifier: MPL-2.0
import {ExtensionReview} from '@kubohiroya/turbowarp-extension-security-dialog/react';
import {CatalogPicker, type LocalItem, type Pick} from './catalog-picker.js';
import {catalogDisplay, type CatalogDisplay} from './display.js';
import {parseExtensionCatalog} from './index.js';
import type {CatalogEntry, ReviewDecision, ReviewEntry, ReviewFailure} from './index.js';
import React from 'react';
import {PublishedExtension, type PublishedExtensionPorts} from './published-extension.js';


const text = {
    en: {
        loading: 'Loading TurboWarp Plus extensions…',
        failed: 'The extension catalog could not be loaded.',
        denied: 'No extensions were loaded. Review the selected extensions and their permissions.',
        retry: 'Retry'
    },
    ja: {
        loading: 'TurboWarp Plusの機能拡張を取得しています…',
        failed: '機能拡張の一覧を取得できませんでした。',
        denied: '機能拡張は読み込まれませんでした。選択と読み込み許可を確認してください。',
        retry: '再試行'
    }
};

/**
 * The catalog as rows of the review screen.
 *
 * With the Loader switched off there is nothing to write a form into — the extension loads by its
 * address, as a custom extension does — so the rows say so and the screen offers no form.
 * @param {Array<object>} entries Parsed catalog entries.
 * @param {object} vm The VM, to say which are already running.
 * @param {boolean} [loader] Whether the Loader writes the chosen form into the project.
 * @returns {Array<object>} One `ReviewEntry` per catalog entry, keyed by its extension ID.
 */
interface LibraryVM {
    extensionManager: {
        isExtensionLoaded(id: string): boolean;
        securityManager: object;
        loadExtensionURL(url: string): Promise<unknown>;
        _loadedExtensions: ReadonlyMap<string, string>;
    };
}
type Decisions = Map<string, ReviewDecision>;
/** What the host reads back about an extension the project already has. */
type RecordedDecision = ReviewDecision & {
    version?: string;
    sha256?: string;
    /** The address the project recorded for it, whichever form holds the code. */
    url?: string;
};
interface LibraryProps {
    vm: LibraryVM;
    locale: string;
    filterQuery?: string;
    permissions: unknown;
    onBusyChange(busy: boolean): void;
    onCategorySelected(id: string): void;
    onRequestClose(): void;
}
interface LibraryState {
    display?: CatalogDisplay;
    recorded?: ReadonlyMap<string, RecordedDecision>;
    pick?: Pick;
    entries: CatalogEntry[] | null;
    fetchError: boolean;
    denied: boolean;
    failure: ReviewFailure | null;
    busy: boolean;
    publishedBusy: boolean;
    decisions: Decisions;
}
export const reviewRows = (entries: CatalogEntry[], vm: LibraryVM,
    loader = true): ReviewEntry[] => entries.map(entry => ({
    key: entry.id,
    ids: [entry.id],
    metadata: entry.metadata,
    source: {kind: loader ? 'catalog' : 'legacy', url: entry.url},
    dependencies: [...(entry.dependencies || [])],
    ...(entry.startup ? {startup: entry.startup} : {}),
    state: {trusted: true, plusFamily: true, loaded: vm.extensionManager.isExtensionLoaded(entry.id)}
}));

/** An npm address without its version, so that one build is recognised across releases. */
const buildPath = (url: string) => url.replace(/(\/npm\/(?:@[^/@]+\/)?[^/@]+)@[^/]+(?=\/)/, '$1');

/**
 * The starting decisions, with the build each extension already runs.
 *
 * The host applies every loaded row again when anything is added, so a project that has the build
 * with the blocks on must start from that build, or adding something else would take its blocks away.
 */
export const startingDecisions = (entries: readonly CatalogEntry[], recorded: ReadonlyMap<string, RecordedDecision>): Decisions =>
    new Map([...recorded].map(([id, {url, version: _version, sha256: _sha256, ...decision}]) => {
        const build = entries.find(entry => entry.id === id)?.startup?.url;
        return [id, url !== undefined && build !== undefined && buildPath(url) === buildPath(build) ?
            {...decision, startup: true as const} : decision];
    }));

/** The decisions, marking each extension whose build was changed from the one the project started with. */
export const markReplacedBuilds = (starting: Decisions, decisions: Decisions): Decisions =>
    new Map([...decisions].map(([id, decision]) => {
        const recorded = starting.get(id);
        return [id, recorded && Boolean(recorded.startup) !== Boolean(decision.startup) ?
            {...decision, replace: true as const} : decision];
    }));

/** The entries to load: each at the address of the build that was chosen for it. */
export const chosenBuilds = (entries: readonly CatalogEntry[], decisions: Decisions): CatalogEntry[] => entries
    .filter(entry => decisions.has(entry.id))
    .map(entry => {
        const url = decisions.get(entry.id)?.startup ? entry.startup?.url : undefined;
        const variant = url === undefined ? undefined : entry.variants?.find(build => build.url === url);
        return variant ? {...entry, url: variant.url, sha256: variant.sha256} : entry;
    });

export interface CatalogLibraryPorts {
    localItems?(vm: LibraryVM, locale:string): LocalItem[];
    initialCategory?(vm: LibraryVM): string | undefined;
    catalog: {read(signal: AbortSignal): Promise<{catalog?: unknown; icons?: Record<string, string>}>};
    readSettings(vm: LibraryVM, entries: CatalogEntry[]): Promise<{decisions: ReadonlyMap<string, RecordedDecision>}>;
    applySettings(vm: LibraryVM, selection: {entries: CatalogEntry[]; decisions: Decisions}, options: {signal: AbortSignal}): Promise<string[]>;
    loadExtensions(vm: LibraryVM, entries: CatalogEntry[], modes: Map<string, string>, permissions: any): Promise<string[]>;
    published?: {
        allowReferenceAliases?: boolean;
        resolve: PublishedExtensionPorts['resolve'];
        add(vm: LibraryVM, ...args: Parameters<PublishedExtensionPorts['add']>): Promise<void>;
    };
    loaderEnabled: boolean;
    isRetryable(error: unknown): boolean;
    styles: Record<string, string>;
}

/** The host supplies its trusted catalog and loading ports, never GUI components. */
export function createCatalogLibrary({catalog: plusCatalog, localItems, initialCategory, readSettings: readPlusCatalogSettings,
    applySettings: applyPlusCatalogSettings, loadExtensions: loadPlusExtensions,
    published, loaderEnabled: PLUS_EXTENSION_LOADER_ENABLED, isRetryable: isWorthAskingAgain, styles}: CatalogLibraryPorts) {
    class PlusLibrary extends React.PureComponent<LibraryProps, LibraryState> {
        declare controller?: AbortController;
        declare answered: Decisions | null;
        declare alive: boolean;


        constructor (props: LibraryProps) {
            super(props);
            this.handleFetchCatalog = this.handleFetchCatalog.bind(this);
            this.handleComplete = this.handleComplete.bind(this);
            this.handleRetry = this.handleRetry.bind(this);
            this.state = {entries: null,
                fetchError: false,
                denied: false,
                failure: null,
                busy: false,
                publishedBusy: false,
                decisions: new Map()};
            // The last answer the screen gave, which "Try again" repeats unchanged.
            this.answered = null;
        }
        componentDidMount () {
            this.alive = true;
            this.handleFetchCatalog();
        }
        componentWillUnmount () {
            this.alive = false;
            if (this.controller) this.controller.abort();
        }
        async handleFetchCatalog () {
            if (this.controller) this.controller.abort();
            this.controller = new AbortController();
            this.setState({fetchError: false});
            const timeout = setTimeout(() => this.controller?.abort(), 15000);
            try {
                const read = await plusCatalog.read(this.controller?.signal ?? new AbortController().signal);
                const parsed = read.catalog ? parseExtensionCatalog(read.catalog) : [];
                // Display images come from the trusted build, not from a project or remote metadata,
                // and the side that owns them has already checked them.
                const icons = read.icons || {};
                const entries = parsed.map(entry => Object.hasOwn(icons, entry.id) ?
                    {...entry, metadata: {...entry.metadata, banner: icons[entry.id]}} : entry);
                const {decisions} = await readPlusCatalogSettings(this.props.vm, entries);
                const display = read.catalog && 'display' in Object(read.catalog) ? catalogDisplay(read.catalog, entries) : undefined;
                if (this.alive) this.setState({entries, display, recorded: decisions, decisions: startingDecisions(entries, decisions)});
            } catch (error) {
                if (this.alive) {
                    console.error(error);
                    this.setState({fetchError: true});
                }
            } finally {
                clearTimeout(timeout);
            }
        }
        /**
         * Act on the screen's answer: every chosen row, with how it runs and how it loads.
         * @param {Map<string, object>|null} decisions The answer by extension ID, or null for no.
         */
        async handleComplete (decisions: Decisions | null) {
            if (this.state.busy || this.state.publishedBusy) return;
            if (decisions === null) {
                if (this.state.pick) this.setState({pick: undefined, failure: null});
                else this.props.onRequestClose();
                return;
            }
            this.answered = markReplacedBuilds(this.state.decisions, decisions);
            await this.apply(this.answered);
        }
        /**
         * Ask again with the answer that just failed, as the screen's "Try again" requests.
         */
        async handleRetry () {
            if (this.answered && !this.state.busy) await this.apply(this.answered);
        }
        /**
         * Load the chosen rows as answered, and keep how it failed for the screen to state.
         * @param {Map<string, object>} decisions The answer by extension ID.
         */
        async apply (decisions: Decisions) {
            if (this.state.busy || this.state.publishedBusy) return;
            const chosen = chosenBuilds(this.state.pick?.entries ?? this.state.entries ?? [], decisions);
            this.setState({busy: true, denied: false, failure: null});
            this.props.onBusyChange(true);
            try {
                const loaded = !chosen.length ? [] : PLUS_EXTENSION_LOADER_ENABLED ?
                    await applyPlusCatalogSettings(this.props.vm, {entries: chosen, decisions},
                        {signal: this.controller?.signal ?? new AbortController().signal}) :
                    await loadPlusExtensions(this.props.vm, chosen,
                        new Map(chosen.map(entry => [entry.url, decisions.get(entry.id)?.execution ?? 'deny'])),
                        this.props.permissions);
                if (!this.alive) return;
                for (const item of this.state.pick?.local || []) {
                    item.activate();
                    loaded.push(item.extensionId);
                }
                if (loaded.length) {
                    this.props.onCategorySelected(loaded[loaded.length - 1]);
                    this.props.onRequestClose();
                } else this.setState({denied: true});
            } catch (error) {
                console.error(error);
                if (this.alive) {
                    const failure = error as {code?: string; message?: string} | null;
                    this.setState({failure: {code: failure?.code || 'LOAD_FAILED', message: failure?.message || String(error),
                        retryable: isWorthAskingAgain(error)}});
                }
            } finally {
                if (this.alive) {
                    this.setState({busy: false});
                    this.props.onBusyChange(false);
                }
            }
        }
        renderPublished () {
            if (!published || !PLUS_EXTENSION_LOADER_ENABLED) return null;
            return <PublishedExtension locale={this.props.locale} resolve={published.resolve}
                add={(candidate, options) => published.add(this.props.vm, candidate, options)}
                blocked={this.state.busy} allowReferenceAliases={published.allowReferenceAliases}
                onBusyChange={publishedBusy => {
                    this.setState({publishedBusy});
                    this.props.onBusyChange(publishedBusy);
                }}
                onAdded={id => {
                    this.props.onCategorySelected(id);
                    this.props.onRequestClose();
                }} />;
        }
        render () {
            const t = text[this.props.locale.startsWith('ja') ? 'ja' : 'en'];
            const {entries, busy, publishedBusy, denied, failure, fetchError, decisions, display, pick} = this.state;
            return (<div className={styles.root}>
                {this.renderPublished()}
                {!entries ? <div className={styles.message} role={fetchError ? 'alert' : 'status'}>
                    <p>{fetchError ? t.failed : t.loading}</p>
                    {fetchError && <button type="button" onClick={this.handleFetchCatalog}>{t.retry}</button>}
                </div> : <>
                {denied && <p
                    className={styles.error}
                    role="alert"
                >{t.denied}</p>}
                {display && <div hidden={busy || publishedBusy || !!pick}>
                    <CatalogPicker recorded={this.state.recorded} display={display} entries={entries} local={localItems?.(this.props.vm,this.props.locale) || []}
                        locale={this.props.locale} query={this.props.filterQuery || ''} initialCategory={initialCategory?.(this.props.vm)}
                        loaded={id=>this.props.vm.extensionManager.isExtensionLoaded(id)}
                        onReview={pick=>this.setState({pick,denied:false,failure:null})}/>
                </div>}
                {(!display || pick) && <div hidden={busy || publishedBusy}>
                    {pick && <div className="twextsec-selection-summary">
                        <button type="button" onClick={()=>this.handleComplete(null)}>{this.props.locale.startsWith('ja')?'選択に戻る':'Back to selection'}</button>
                        <span>{this.props.locale.startsWith('ja')?'重複を除いた合計':'Unique extensions'} {pick.entries.length+pick.local.length}</span>
                        <details>
                            <summary>{this.props.locale.startsWith('ja')?'収録内容と依存先':'Members and dependencies'} ({pick.entries.length+pick.local.length})</summary>
                            {pick.entries.map(entry=><div key={entry.id}>
                                {pick.direct.has(entry.id) ? (this.props.locale.startsWith('ja')?'直接収録':'Direct') :
                                    (this.props.locale.startsWith('ja')?'依存先':'Dependency')}　{entry.id}　{this.state.recorded?.get(entry.id)?.version ?? entry.metadata.version}
                            </div>)}
                        </details>
                        {pick.local.map(item=><span key={item.extensionId}>{item.name}</span>)}
                    </div>}
                    <ExtensionReview confirmSelection={!!pick}
                        mode="add"
                        entries={reviewRows(pick?.entries || entries, this.props.vm, PLUS_EXTENSION_LOADER_ENABLED)}
                        initialDecisions={decisions}
                        locale={this.props.locale}
                        failure={failure}
                        onRetry={this.handleRetry}
                        onComplete={this.handleComplete}
                    />
                </div>}
                {busy && <p role="status">{t.loading}</p>}
                </>}
            </div>);
        }
    }

    return PlusLibrary;
}
