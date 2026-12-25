// Vite plugin: once the game has a public URL (src/config.ts `publicUrl`), add the Open Graph and Twitter image tags
// to the built index.html and copy docs/media/social-preview.png next to it. While `publicUrl` is empty (before
// publishing) it does nothing, because an image tag needs an absolute URL. Build only; the dev server is untouched.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const IMAGE = 'social-preview.png';

/**
 * @param {string} publicUrl absolute URL of the published game, with or without a trailing slash (empty = not published)
 * @returns {import('vite').Plugin}
 */
export function socialMeta(publicUrl) {
  const base = publicUrl.trim().replace(/\/+$/, '');
  let root = process.cwd();
  return {
    name: 'btr-social-meta',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    transformIndexHtml(html) {
      if (!base) return html;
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
    },
    generateBundle() {
      if (!base) return;
      this.emitFile({ type: 'asset', fileName: IMAGE, source: readFileSync(resolve(root, 'docs/media', IMAGE)) });
    },
  };
}
