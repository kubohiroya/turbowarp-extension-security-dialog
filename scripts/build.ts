import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readBuildSource} from './build-source.ts';
import {createRequire} from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The windows package's root also exports its React components and declares no `sideEffects`, so
// bundling it would pull `react` into entries that run without React (the permission UI and the
// wait dialog in the single-HTML runtime). Only its DOM dialog is used here, so resolve the root
// straight to that module.
const windowsPackage = path.dirname(createRequire(path.join(root, 'package.json'))
    .resolve('@kubohiroya/turbowarp-plus-editor-windows/styles.css'));
const plusDialogOnly = {
    name: 'plus-dialog-only',
    setup (plugin: any) {
        plugin.onResolve({filter: /^@kubohiroya\/turbowarp-plus-editor-windows$/}, () =>
            ({path: path.join(windowsPackage, '..', 'dist', 'dialog.js')}));
    }
};
await fs.mkdir(path.join(root, 'dist'), {recursive: true});
const {name, version} = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const {revision, sourceState} = readBuildSource(root);
await fs.writeFile(path.join(root, 'dist/build-info.json'),
    JSON.stringify({name, version, revision, sourceState}, null, 2) + '\n');
const dataURI = async (file: string) => `data:image/svg+xml;base64,${(await fs.readFile(path.join(root, file))).toString('base64')}`;
const banner = await dataURI('assets/common.svg');
const trustedBadge = await dataURI('assets/trusted.svg');
const hostTrustedBadge = await dataURI('assets/host-trusted.svg');
for (const [format, extension] of [['esm','mjs'], ['cjs','cjs']] as const) {
    await build({
        absWorkingDir: root,
        entryPoints: ['src/index.ts','src/react.tsx','src/turbowarp.ts','src/catalog-library.tsx','src/project-review.tsx','src/project-review-channel.ts','src/permission-ui.ts','src/load-errors.ts','src/gui-security-manager.tsx'],
        outdir: 'dist', outExtension: {'.js': `.${extension}`}, bundle: true,
        format, platform: 'browser', target: ['es2017'], external: ['react','react-dom','@kubohiroya/turbowarp-extension-security-dialog','@kubohiroya/turbowarp-extension-security-dialog/react','@kubohiroya/turbowarp-extension-security-dialog/turbowarp','@kubohiroya/turbowarp-extension-loader','@turbowarp/jszip'],
        define: {__SECURITY_COMMON_BANNER__: JSON.stringify(banner),
            __SECURITY_TRUSTED_BADGE__: JSON.stringify(trustedBadge),
            __SECURITY_HOST_TRUSTED_BADGE__: JSON.stringify(hostTrustedBadge)}, sourcemap: false, plugins: [plusDialogOnly]
    });
}
const css = await fs.readFile(path.join(root, 'src/review.css'), 'utf8');
await fs.writeFile(path.join(root, 'styles.css'), css);
await fs.writeFile(path.join(root, 'webpack4.css'), css.replace(/\.twextsec-[\w-]+/g, value => `:global(${value})`));
await fs.writeFile(path.join(root, 'react.js'), "module.exports = require('./dist/react.cjs');\n");
await fs.writeFile(path.join(root, 'turbowarp.js'), "module.exports = require('./dist/turbowarp.cjs');\n");
execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'),
    '--project', path.join(root, 'tsconfig.json'), '--noEmit', 'false', '--declaration', '--emitDeclarationOnly',
    '--outDir', path.join(root, 'dist'), '--rootDir', path.join(root, 'src')], {stdio: 'inherit'});
