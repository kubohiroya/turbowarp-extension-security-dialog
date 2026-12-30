// SPDX-License-Identifier: MPL-2.0
const maxIconLength = 256 * 1024;
const image = /^data:image\/(?:svg\+xml|png|jpeg|gif|webp)[;,]/i;
// A plain data URL, or an SVG string wrapped the way a build script writes it: `data:…,${encodeURIComponent("<svg…>")}`.
const literal = '(?:(["\'`])(data:image/[^"\'`\\\\$]+)\\1|`(data:image/svg\\+xml[^`$]*,)\\$\\{encodeURIComponent\\(("(?:[^"\\\\]|\\\\.)*")\\)\\}`)';
const field = new RegExp(`\\b(?:blockIconURI|menuIconURI)["']?\\s*:\\s*(?:${literal}|([A-Za-z_$][\\w$]*)(?![\\w$.([]))`, 'g');

const textOf = (match: RegExpMatchArray): string | undefined => {
    if (match[2]) return match[2];
    if (!match[3]) return undefined;
    try {
        return match[3] + encodeURIComponent(JSON.parse(match[4]));
    } catch {
        // An escape JSON does not have; the row falls back to the common picture.
        return undefined;
    }
};

/** The string a bundle assigns to this name, when it assigns exactly one. */
const assigned = (source: string, name: string) => {
    const assignment = new RegExp(`(?:^|[\\s,;])${name.replace(/\$/g, '\\$')}\\s*=\\s*${literal}`, 'g');
    const values = new Set(Array.from(source.matchAll(assignment), textOf));
    return values.size === 1 ? [...values][0] : undefined;
};

/**
 * The icon an extension's own code gives its blocks, read as text and never run.
 *
 * A picture must not depend on the catalog listing this very build: an older release or a copy
 * inside a project would otherwise lose the one thing people recognise an extension by. Like its
 * name, the icon is the code's own claim. A bundle can contain other extensions, so with several
 * icons only the one written beside this extension's ID counts, and in doubt there is none.
 * @param {string} source The extension's code.
 * @param {string} [id] The extension's ID.
 * @returns {string|undefined} An image data URL.
 */
export function readExtensionIcon(source: string, id?: string): string | undefined {
    const icons = new Set<string>();
    const own = new Set<string>();
    for (const match of source.matchAll(field)) {
        const icon = textOf(match) ?? (match[5] ? assigned(source, match[5]) : undefined);
        if (!icon || icon.length > maxIconLength || !image.test(icon)) continue;
        icons.add(icon);
        const before = source.slice(Math.max(0, match.index - 4096), match.index);
        const owner = Array.from(before.matchAll(/\bid["']?\s*:\s*(["'`])([A-Za-z0-9]+)\1/g)).pop()?.[2];
        if (id && owner === id) own.add(icon);
    }
    const [candidates] = [own, icons].filter(set => set.size > 0);
    return candidates?.size === 1 ? [...candidates][0] : undefined;
}
