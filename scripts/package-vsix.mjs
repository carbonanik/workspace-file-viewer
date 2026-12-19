import {readFile, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Extension details cannot load relative image paths. Keep the source README
// useful locally, and prepare a separate README for the VSIX.
const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const logoUrl = process.env.WORKSPACE_VIEWER_LOGO_URL;
let readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
if (logoUrl) {
  const url = new URL(logoUrl);
  if (url.protocol !== 'https:') throw new Error('WORKSPACE_VIEWER_LOGO_URL must use HTTPS.');
  const escaped = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  readme = readme.replace('src="resources/logo.png"', `src="${escaped}"`);
} else {
  // A public image host has not been configured for this local-only project.
  // Omit the banner rather than shipping an image that VS Code cannot display.
  readme = readme.replace(/<p align="center">\s*<img src="resources\/logo\.png"[^>]*>\s*<\/p>\s*/, '');
  console.warn('README logo omitted: set WORKSPACE_VIEWER_LOGO_URL to a public HTTPS image URL to include it in extension details.');
}
if (!pkg.repository) {
  // Without a repository URL in package.json, relative links break in Marketplace/vsce checks.
  readme = readme.replace(/\[([^\]]+)\]\((docs\/pptx-viewer-analysis\.md|CONTRIBUTING\.md|CHANGELOG\.md|LICENSE)\)/g, '$1 (`$2` in source checkout)');
}
await writeFile(new URL('../dist/README.vsix.md', import.meta.url), readme);
const args = ['package', '--no-dependencies', '--readme-path', 'dist/README.vsix.md', ...process.argv.slice(2)];
if (!pkg.repository) args.splice(1, 0, '--allow-missing-repository');
const result = spawnSync(process.execPath, [
  fileURLToPath(new URL('../node_modules/@vscode/vsce/vsce', import.meta.url)),
  ...args,
], {cwd: root, stdio: 'inherit'});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
