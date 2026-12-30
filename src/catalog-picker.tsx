// SPDX-License-Identifier: MPL-2.0
import React from 'react';
import {compareVersions, expandSets, type CatalogDisplay} from './display.js';
import type {CatalogEntry} from './catalog.js';
import {resolveExtensionSelection} from './selection.js';

export type LocalItem = {extensionId: string; name: string; description: string; activate(): void};
export interface Pick {
    entries: CatalogEntry[];
    local: LocalItem[];
    direct: Set<string>;
    duplicates: number;
}
export function plan(display: CatalogDisplay, entries: CatalogEntry[], local: LocalItem[], chosen: Set<string>): Pick {
    const direct = expandSets(display, chosen);
    const selected = resolveExtensionSelection(entries, direct).ordered as CatalogEntry[];
    const count = [...chosen].reduce(
        (n, key) => n + resolveExtensionSelection(entries, expandSets(display, [key])).selected.size,
        0
    );
    return {
        entries: selected,
        local: local.filter((e) => direct.has(e.extensionId)),
        direct,
        duplicates: count - selected.length
    };
}

const favoriteKey = 'tw-plus.favorite-extensions.v1';
function favorites(): Set<string> {
    try {
        const saved = JSON.parse(localStorage.getItem(favoriteKey) || '[]');
        if (Array.isArray(saved)) return new Set(saved.filter((x) => typeof x === 'string'));
    } catch {
        /* Private browsing may disallow local storage. */
    }
    return new Set();
}

const normalize = (s: string) =>
    s
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s_-]+/g, '');
export function CatalogPicker({
    recorded,
    display,
    entries,
    local,
    loaded,
    locale,
    query,
    initialCategory,
    onReview
}: {
    recorded?: ReadonlyMap<string, {version?: string; sha256?: string}>;
    display: CatalogDisplay;
    entries: CatalogEntry[];
    local: LocalItem[];
    loaded: (id: string) => boolean;
    locale: string;
    query: string;
    initialCategory?: string;
    onReview: (pick: Pick) => void;
}) {
    const ja = locale.startsWith('ja');
    const t = (a: string, b: string) => (ja ? a : b);
    const [chosen, choose] = React.useState(new Set<string>());
    const [stars, saveStars] = React.useState(favorites);
    const [only, favoriteOnly] = React.useState(false);
    const [group, category] = React.useState(initialCategory || '');
    const [kind, type] = React.useState('');
    const [status, filter] = React.useState('');
    const [order, sort] = React.useState('');
    const flip = (set: Set<string>, key: string) => {
        const next = new Set(set);
        if (!next.delete(key)) next.add(key);
        return next;
    };
    const pick = plan(display, entries, local, chosen);
    const included = new Set([...pick.entries.map((e) => e.id), ...pick.local.map((e) => e.extensionId)]);
    const existing = [...included].filter(loaded).length;
    const names = new Map(entries.map((e) => [e.id, e.metadata.name || e.id]));
    for (const set of display.meta) names.set(set.id, t(set.nameJa, set.name));
    const words = query.trim().split(/\s+/).map(normalize);
    const rows = display.categories
        .flatMap((c) => {
            const title = t(c.titleJa, c.title);
            const sets = display.meta
                .filter((set) => set.category === c.id)
                .map((set) => {
                    const members = resolveExtensionSelection(entries, expandSets(display, [set.id])).ordered.map(
                        (x) => x.id
                    );
                    return {
                        id: set.id,
                        name: t(set.nameJa, set.name),
                        version: set.version,
                        desc: t(set.descriptionJa, set.description),
                        more: [set.name, set.nameJa, set.description, set.descriptionJa, set.author, ...members],
                        members,
                        meta: true,
                        done: members.every(loaded),
                        category: c.id,
                        title
                    };
                });
            const singles = c.extensions.flatMap((id) => {
                const e = entries.find((e) => e.id === id),
                    host = local.find((x) => x.extensionId === id);
                if (!e && !host) return [];
                const m = e?.metadata;
                return [
                    {
                        id,
                        name: host?.name || m?.name || id,
                        version: m?.version || '',
                        desc: host?.description || (ja ? m?.descriptions?.ja : '') || m?.description || '',
                        more: [m?.package || '', m?.description || '', ...Object.values(m?.descriptions || {})],
                        members: [] as string[],
                        meta: false,
                        done: loaded(id),
                        category: c.id,
                        title
                    }
                ];
            });
            return [...sets, ...singles];
        })
        .filter(
            (row) =>
                (!only || stars.has(row.id)) &&
                (!kind || row.meta === (kind === 'meta')) &&
                (!status ||
                    (status === 'picked'
                        ? chosen.has(row.id) || included.has(row.id)
                        : row.done === (status === 'loaded'))) &&
                words.every((w) =>
                    [row.name, row.title, row.id, row.desc, ...row.more].some((s) => normalize(s).includes(w))
                )
        );
    const ordinary = new Set(display.categories.filter((c) => c.palette).map((c) => c.id));
    const general = rows.filter(
        (row) => !ordinary.size || ordinary.has(row.category) || query.trim() || only || status || kind
    );
    const visible = group ? rows.filter((row) => row.category === group) : general;
    if (order === 'name') visible.sort((a, b) => a.name.localeCompare(b.name));
    if (order === 'asc' || order === 'desc')
        visible.sort((a, b) =>
            !a.version || !b.version
                ? Number(!a.version) - Number(!b.version)
                : (order === 'asc' ? 1 : -1) * compareVersions(a.version, b.version)
        );
    const total = included.size;
    const conflicts = pick.entries.filter((e) => {
        const saved = recorded?.get(e.id);
        if (!saved?.version || !e.metadata.version) return false;
        if (saved.version === e.metadata.version)
            return !!(
                saved.sha256 &&
                e.sha256 &&
                saved.sha256 !== e.sha256 &&
                !e.variants?.some((v) => v.sha256 === saved.sha256)
            );
        // Keep compatible pinned builds. Do not infer compatibility across a breaking version.
        const series = (v: string) =>
            v
                .split('.')
                .slice(0, v.startsWith('0.') ? 2 : 1)
                .join('.');
        return series(saved.version) !== series(e.metadata.version);
    });
    return (
        <div className="twextsec-browser">
            <div className="twextsec-filters">
                <select aria-label={t('分類', 'Category')} value={group} onChange={(e) => category(e.target.value)}>
                    <option value="">
                        {t('通常の分類・検索結果', 'Main categories and matches')} ({general.length})
                    </option>
                    {display.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                            {t(c.titleJa, c.title)} ({rows.filter((r) => r.category === c.id).length})
                        </option>
                    ))}
                </select>
                <select aria-label={t('種類', 'Type')} value={kind} onChange={(e) => type(e.target.value)}>
                    <option value="">{t('すべての種類', 'All types')}</option>
                    <option value="single">{t('通常', 'Individual')}</option>
                    <option value="meta">{t('メタ機能拡張', 'Meta extensions')}</option>
                </select>
                <select aria-label={t('追加状況', 'Status')} value={status} onChange={(e) => filter(e.target.value)}>
                    <option value="">{t('すべての状態', 'All states')}</option>
                    <option value="new">{t('未追加', 'Available')}</option>
                    <option value="loaded">{t('追加済み', 'Added')}</option>
                    <option value="picked">{t('選択中', 'Selected')}</option>
                </select>
                <select aria-label={t('並べ替え', 'Sort')} value={order} onChange={(e) => sort(e.target.value)}>
                    <option value="">{t('ダッシュボード順', 'Dashboard order')}</option>
                    <option value="name">{t('名前順', 'Name')}</option>
                    <option value="asc">{t('バージョン昇順', 'Version ↑')}</option>
                    <option value="desc">{t('バージョン降順', 'Version ↓')}</option>
                </select>
                <button type="button" aria-pressed={only} onClick={() => favoriteOnly(!only)}>
                    {only ? '★' : '☆'} {t('お気に入り', 'Favorites')} ({stars.size})
                </button>
            </div>
            <div className="twextsec-results">
                {!visible.length && (
                    <p role="status">{t('条件に一致する機能拡張がありません。', 'No matching extensions.')}</p>
                )}
                {visible.map((row, i) => {
                    const active = chosen.has(row.id),
                        required = !active && included.has(row.id);
                    return (
                        <React.Fragment key={row.id}>
                            {!order && row.category !== visible[i - 1]?.category && <h3>{row.title}</h3>}
                            <div className="twextsec-choice-row" data-id={row.id} data-meta={row.meta}>
                                <label>
                                    <input
                                        type="checkbox"
                                        checked={active || required}
                                        disabled={required}
                                        onChange={() => choose(flip(chosen, row.id))}
                                    />
                                    <span>
                                        <strong>{row.name}</strong>　
                                        {row.version ? 'v' + row.version : t('同梱', 'Included')}
                                        {row.meta && (
                                            <b>
                                                ❐ {t('メタ機能拡張', 'Meta extension')} ({row.members.length})
                                            </b>
                                        )}
                                        {row.done
                                            ? t('　追加済み', '　Added')
                                            : required
                                              ? t('　選択に必要', '　Required')
                                              : ''}
                                        <small>
                                            {row.title}　{row.id}
                                        </small>
                                        {row.desc}
                                        {entries.find((e) => e.id === row.id)?.startup && (
                                            <small>
                                                {t(
                                                    'ブロックの表示には起動設定が必要です。',
                                                    'A startup setting is required to show blocks.'
                                                )}
                                            </small>
                                        )}
                                        {row.meta && (
                                            <small>
                                                {display.meta.find((set) => set.id === row.id)?.author} ·{' '}
                                                {row.members.map((id) => names.get(id)).join(', ')}
                                            </small>
                                        )}
                                    </span>
                                </label>
                                <button
                                    type="button"
                                    aria-label={t('お気に入り ', 'Favorite ') + row.name}
                                    aria-pressed={stars.has(row.id)}
                                    onClick={() => {
                                        const next = flip(stars, row.id);
                                        saveStars(next);
                                        try {
                                            localStorage.setItem(favoriteKey, JSON.stringify([...next]));
                                        } catch {
                                            /* Session only. */
                                        }
                                    }}
                                >
                                    {stars.has(row.id) ? '★' : '☆'}
                                </button>
                            </div>
                        </React.Fragment>
                    );
                })}
            </div>
            <div className="twextsec-filters">
                {!!conflicts.length && (
                    <span role="alert">
                        {t('作品の版または配布物と競合しています。', 'Conflicting project version or build. ')}
                        {conflicts
                            .map((e) => e.id + ' (' + recorded?.get(e.id)?.version + ' / ' + e.metadata.version + ')')
                            .join(', ')}
                    </span>
                )}
                <span role="status">
                    {t('延べ', 'Total')} {total + pick.duplicates}　{t('直接', 'Direct')} {pick.direct.size}　
                    {t('依存', 'Dependencies')} {total - pick.direct.size}
                    {'　'}
                    {t('重複', 'Duplicates')} {pick.duplicates}　{t('追加済み', 'Added')} {existing}　{t('新規', 'New')}{' '}
                    {total - existing}
                </span>
                <button
                    type="button"
                    data-dialog-action="confirm"
                    disabled={!chosen.size || !!conflicts.length}
                    onClick={() => onReview(pick)}
                >
                    {t('追加内容を確認', 'Review selection')}
                </button>
            </div>
        </div>
    );
}
