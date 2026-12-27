// Vite plugin. In dev and build: writes the colors of src/config.ts into index.html (custom properties, theme-color).
// In the build: once the game has a public URL (src/config.ts `publicUrl`), add the Open Graph and Twitter image tags
// to the built index.html and copy docs/media/social-preview.png next to it. While `publicUrl` is empty (before
// publishing) it skips that part, because an image tag needs an absolute URL.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const IMAGE = 'social-preview.png';

/**
 * @param {string} publicUrl absolute URL of the published game, with or without a trailing slash (empty = not published)
 * @param {Record<string, string>} colors `config.colors`
 * @returns {import('vite').Plugin}
 */
export function siteMeta(publicUrl, colors) {
  const tokens = Object.entries(colors).map(([k, v]) => `--${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}: ${v};`).join(' ');
  const base = publicUrl.trim().replace(/\/+$/, '');
  let root = process.cwd();
  let build = false;
  return {
    name: 'btr-site-meta',
    configResolved(config) {
      root = config.root;
      build = config.command === 'build';
    },
    // before Vite's own pass: it minifies the inline style, and the comment that marks the place would be gone
    transformIndexHtml: { order: 'pre', handler(source) {
      const html = source.replace('/*tokens*/', tokens).replace('%room%', colors.room);
      if (!base || !build) return html;
      const tags = [
        `<meta property="og:url" content="${base}/" />`,
        `<meta property="og:image" content="${base}/${IMAGE}" />`,
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        `<meta name="twitter:image" content="${base}/${IMAGE}" />`,
      ].join('\n    ');
      return html
        .replace('<meta name="twitter:card" content="summary" />', '<meta name="twitter:card" content="summary_large_image" />')
        .replace('</head>', `    ${tags}\n  </head>`);
    } },
    /** A page without its colors still runs, so nothing else would notice: stop the build. */
    writeBundle(options) {
      const html = readFileSync(resolve(options.dir, 'index.html'), 'utf8');
      for (const k of Object.keys(colors)) if (!html.includes(`--${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:`)) throw new Error(`the built page has no color "${k}"`);
    },
    generateBundle() {
      if (!base) return;
      this.emitFile({ type: 'asset', fileName: IMAGE, source: readFileSync(resolve(root, 'docs/media', IMAGE)) });
    },
  };
}
