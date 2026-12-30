// SPDX-License-Identifier: MPL-2.0
import type {CatalogEntry} from './catalog.js';

export interface DisplayCategory {
    id: string;
    title: string;
    titleJa: string;
    palette: boolean;
    extensions: string[];
}
export interface MetaExtension {
    id: string;
    name: string;
    nameJa: string;
    category: string;
    version: string;
    description: string;
    descriptionJa: string;
    author: string;
    icon: string;
    members: string[];
    runtime?: string;
}
export interface CatalogDisplay {
    categories: DisplayCategory[];
    meta: MetaExtension[];
}
const localIds = new Set(['plusstage', 'twplusactorstate', 'kubohiroyaeditorguide']);
const label = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 1024;
const identifier = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);

/** Presentation never creates executable URLs. Only validated catalog entries may run. */
export function catalogDisplay(doc: unknown, entries: CatalogEntry[]): CatalogDisplay {
    const raw = (doc as {display?: CatalogDisplay}).display;
    if (raw === undefined) {
        const categories = new Map<string, DisplayCategory>();
        for (const entry of entries) {
            const c = entry.category;
            const id = c?.id || 'other';
            if (!categories.has(id))
                categories.set(id, {
                    id,
                    title: c?.title || 'Other',
                    titleJa: c?.titleJa || c?.title || 'その他',
                    palette: false,
                    extensions: []
                });
            categories.get(id)!.extensions.push(entry.id);
        }
        return {categories: [...categories.values()], meta: []};
    }
    if (!raw || !Array.isArray(raw.categories) || !Array.isArray(raw.meta)) throw new Error('Invalid catalog display');
    const known = new Set(entries.map((e) => e.id));
    const assigned = new Set<string>(),
        categories = new Set<string>();
    for (const group of raw.categories) {
        if (
            !group ||
            !identifier(group.id) ||
            categories.has(group.id) ||
            !label(group.title) ||
            !label(group.titleJa) ||
            typeof group.palette !== 'boolean' ||
            !Array.isArray(group.extensions)
        )
            throw new Error('Invalid display category');
        categories.add(group.id);
        for (const id of group.extensions) {
            if (assigned.has(id) || !(group.id === 'local' ? localIds.has(id) && !known.has(id) : known.has(id))) {
                throw new Error('Unknown or duplicate display entry: ' + id);
            }
            assigned.add(id);
        }
    }
    if (entries.some((e) => !assigned.has(e.id))) throw new Error('Incomplete catalog display');
    const sets = new Map<string, MetaExtension>();
    for (const set of raw.meta) {
        if (
            !set ||
            !identifier(set.id) ||
            assigned.has(set.id) ||
            sets.has(set.id) ||
            !categories.has(set.category) ||
            ![set.name, set.nameJa, set.version, set.author, set.icon, set.description, set.descriptionJa].every(label) ||
            !Array.isArray(set.members) ||
            !set.members.length ||
            set.members.some((id) => !identifier(id)) ||
            (set.runtime !== undefined && !known.has(set.runtime))
        )
            throw new Error('Invalid meta extension');
        sets.set(set.id, set);
    }
    const done = new Set<string>(),
        active = new Set<string>();
    const walk = (id: string) => {
        if (known.has(id) || done.has(id)) return;
        if (active.has(id)) throw new Error('Cyclic meta extension: ' + id);
        const set = sets.get(id);
        if (!set) throw new Error('Missing meta extension member: ' + id);
        active.add(id);
        set.members.forEach(walk);
        active.delete(id);
        done.add(id);
    };
    sets.forEach((set) => walk(set.id));
    return raw;
}

export function expandSets(display: CatalogDisplay, chosen: Iterable<string>) {
    const sets = new Map(display.meta.map((s) => [s.id, s]));
    const direct = new Set<string>();
    const expanded = new Set<string>();
    const visit = (id: string) => {
        const set = sets.get(id);
        if (!set) {
            direct.add(id);
            return;
        }
        if (expanded.has(id)) return;
        expanded.add(id);
        if (set.runtime) direct.add(set.runtime);
        set.members.forEach(visit);
    };
    for (const id of chosen) visit(id);
    return direct;
}

/** Display labels for palette candidates. No code or URL is loaded here. */
export function paletteCategories(doc: unknown, entries: CatalogEntry[]) {
    const names = Object.fromEntries(entries.map((entry) => [entry.id, entry.metadata.name || entry.id]));
    return catalogDisplay(doc, entries).categories.map((group) => ({...group, names}));
}

/** Compare the numeric release components and then SemVer prerelease identifiers. */
export function compareVersions(a: string, b: string): number {
    const split = (v: string) => v.split('+')[0].replace(/^v/, '').replace('-', '.').split('.');
    const x = split(a),
        y = split(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const u = x[i],
            v = y[i];
        if (u === v) continue;
        if (u === undefined || v === undefined) return (u === undefined ? 1 : -1) * (i === 3 ? 1 : -1);
        const num = (s: string) => /^[0-9]+$/.test(s);
        if (num(u) !== num(v)) return num(u) ? -1 : 1;
        return num(u) && u.length !== v.length ? u.length - v.length : u < v ? -1 : 1;
    }
    return 0;
}
