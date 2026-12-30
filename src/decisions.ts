import type {ExecutionDecision, LoadingMode, ReviewDecision, ReviewEntry} from './review-types.js';

export type ReviewMode = 'add' | 'open';
import {unsandboxedRequirement} from './metadata.js';

/** A row whose bytes the host's catalog withdrew. Nobody can allow it, whatever they answered before. */
export const isRevoked = (entry: ReviewEntry) => Boolean(entry?.state?.revoked);

/** The answer with every withdrawn row refused, whatever it said about one. */
export const refuseRevoked = (entries: ReviewEntry[], decisions: ReadonlyMap<string, ReviewDecision>) => {
    const revoked = new Set(entries.filter(isRevoked).map(entry => entry.key));
    return new Map([...decisions].map(([key, decision]): [string, ReviewDecision] =>
        [key, revoked.has(key) ? {...decision, execution: 'deny'} : decision]));
};

/** A row listed in the catalog is trusted like the host's own gallery and is never asked about. */
export const isTrusted = (entry: ReviewEntry) => !isRevoked(entry) && Boolean(entry && entry.state && entry.state.trusted);

/** A complete, non-empty opening batch may preset the only required execution mode. */
export const allRequireUnsandboxed = (entries: ReviewEntry[]) => {
    const runnable = entries.filter(entry => !isRevoked(entry));
    return runnable.length > 0 && runnable.every(entry =>
        !(entry.state && entry.state.error) &&
        unsandboxedRequirement(entry.metadata || {}) === 'required');
};

/** The four forms, in the order someone adding an extension is offered them. */
export const loadingModes: readonly LoadingMode[] = Object.freeze([
    'remote-cacheable', 'remote-non-cacheable', 'embedded-file', 'embedded-data'
]);

/**
 * Where a row may load from, which its own source already says.
 *
 * All four forms are the author's decision, so there is only one place a choice is left to make.
 * A `catalog` row is in no project yet: whoever is looking at it is about to be its author and
 * picks any of the four. A row a project already names has its form fixed, and the one thing the
 * person opening it still decides is whether a `remote-cacheable` row may keep its copy in this
 * browser — which is the same as choosing `remote-non-cacheable` for that row. Nothing else has a
 * second form it could take: `remote-non-cacheable` is the author forbidding the copy and there
 * is no way to write permission back over it, embedded bytes travel with the project and have
 * nowhere else to come from, and a `legacy` URL predates the whole idea.
 * @param {object} entry The row.
 * @returns {Array<string>} The loading choices to offer, empty when there is nothing to choose.
 */
export const loadingChoices = (entry: ReviewEntry): LoadingMode[] => (
    entry.source.kind === 'catalog' ? [...loadingModes] :
        entry.source.kind === 'remote-cacheable' ? ['remote-cacheable', 'remote-non-cacheable'] : []
);

/** Whether the row offers a second build, the one with its blocks on. Only a row being added does. */
export const offersStartupBuild = (entry: ReviewEntry) =>
    entry.source.kind === 'catalog' && !isRevoked(entry) && Boolean(entry.startup?.url);

/**
 * What a row may be allowed to do.
 *
 * A trusted row has no choice to make, and neither has a withdrawn one. Adding has no `deny`
 * because not adding is what refusing looks like there; opening does, because the project already
 * names the extension and the person still has to be able to say no to it.
 * @param {object} entry The row.
 * @param {string} mode Either add or open.
 * @returns {Array<string>} The execution choices to offer, empty when there is nothing to choose.
 */
export const executionChoices = (entry: ReviewEntry, mode: ReviewMode): ExecutionDecision[] => (
    isTrusted(entry) || isRevoked(entry) ? [] :
        mode === 'add' ? ['sandboxed', 'unsandboxed'] : ['deny', 'sandboxed', 'unsandboxed']
);

/**
 * Where a row starts before anyone touches it.
 *
 * A trusted row runs without the sandbox, as the gallery's own do. Everything else starts in the
 * sandbox, including an extension that says it needs to be outside: that claim is the extension's
 * own and must not pre-approve itself. What the project recorded is honoured only as far as the
 * sandbox, for the same reason.
 * @param {object} entry The row.
 * @param {string} mode Either add or open.
 * @param {string} fallbackLoading Which form is preferred where there is still a choice.
 * @returns {object} The decision to start from.
 */
export function defaultDecision(entry: ReviewEntry, _mode: ReviewMode, fallbackLoading: LoadingMode = 'remote-cacheable'): ReviewDecision {
    const execution = isRevoked(entry) ? 'deny' : isTrusted(entry) ? 'unsandboxed' : 'sandboxed';
    const choices = loadingChoices(entry);
    // A row with nothing to choose is already loading the way its source is named, so the source
    // kind is the answer. Only `legacy` and `catalog` are not forms, and `catalog` has choices.
    if (choices.length === 0) {
        return entry.source.kind === 'legacy' || entry.source.kind === 'catalog' ? {execution} : {execution, loading: entry.source.kind};
    }
    return {execution, loading: choices.includes(fallbackLoading) ? fallbackLoading : choices[0]};
}

/**
 * The decisions a screen opens with: what was recorded last time, else the defaults.
 *
 * A recorded choice is only honoured where it is still one of the choices. A project that moved
 * from a reference to embedded bytes, or a row that has since become trusted, must not carry a
 * stale answer into a screen that no longer offers it. A complete opening batch that requires
 * unsandboxed execution presets that mode even over an incompatible recorded execution choice;
 * running the batch still requires the screen's OK.
 * @param {Array<object>} entries The rows.
 * @param {string} mode Either add or open.
 * @param {object} options Previously recorded decisions and the fallback loading mode.
 * @returns {Map<string, object>} The starting decisions, by row key.
 */
export function initialDecisions(entries: ReviewEntry[], mode: ReviewMode, {
    recorded = new Map(), fallbackLoading = 'remote-cacheable'
}: {recorded?: ReadonlyMap<string, ReviewDecision>; fallbackLoading?: LoadingMode} = {}): Map<string, ReviewDecision> {
    const allRequired = mode === 'open' && allRequireUnsandboxed(entries);
    return new Map(entries.map(entry => {
        const base = defaultDecision(entry, mode, fallbackLoading);
        if (allRequired && !isRevoked(entry)) base.execution = 'unsandboxed';
        const previous = recorded.get(entry.key);
        if (!previous) return [entry.key, base];
        // A withdrawn row offers no choices, so an earlier permission never survives here.
        const execution = !allRequired && executionChoices(entry, mode).includes(previous.execution) ?
            previous.execution : base.execution;
        const loading = previous.loading !== undefined && loadingChoices(entry).includes(previous.loading) ? previous.loading : base.loading;
        return [entry.key, {execution, ...(loading === undefined ? {} : {loading}),
            ...(previous.startup && offersStartupBuild(entry) ? {startup: true as const} : {})}];
    }));
}

/**
 * Whether opening this project has anything to ask about.
 *
 * With nothing but trusted rows there is no question to put, and a dialog that only reports would
 * be a toll gate on opening a project. The host skips the screen and uses the defaults.
 * @param {Array<object>} entries The rows.
 * @returns {boolean} True when at least one row needs a person.
 */
export const requiresReview = (entries: ReviewEntry[]) => entries.some(entry => !isTrusted(entry));

/**
 * Whether the sandbox is likely to break this row, by its own account.
 *
 * This is a warning, never a permission: the extension said it needs to be outside the sandbox,
 * and choosing the sandbox anyway usually ends with the extension refusing to start.
 * @param {object} entry The row.
 * @param {object} decision The decision being made about it.
 * @returns {boolean} True when the choice contradicts what the extension declared.
 */
export const contradictsDeclaration = (entry: ReviewEntry, decision: ReviewDecision) => (
    decision.execution === 'sandboxed' &&
    unsandboxedRequirement(entry.metadata || {}) === 'required'
);
