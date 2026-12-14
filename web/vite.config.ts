import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

function inlineCssPlugin(): Plugin {
  return {
    name: 'inline-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') {
        return;
      }
      const inlinedKeys: string[] = [];
      const nextHtml = htmlAsset.source.replace(
        /<link\s+rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/g,
        (tag, href: string) => {
          const cssKey = href.replace(/^\//, '');
          const cssAsset = bundle[cssKey];
          if (!cssAsset || cssAsset.type !== 'asset') return tag;
          const cssText =
            typeof cssAsset.source === 'string'
              ? cssAsset.source
              : Buffer.from(cssAsset.source).toString('utf8');
          inlinedKeys.push(cssKey);
          return `<style>${cssText}</style>`;
        }
      );
      htmlAsset.source = nextHtml;
      for (const key of inlinedKeys) {
        delete bundle[key];
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), inlineCssPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, '../internal/web/dist'),
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'tanstack',
              test: /node_modules[\\/]@tanstack[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor',
              test: /node_modules/,
              priority: 0,
            },
          ],
        },
      },
    },
  },
});
