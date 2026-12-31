import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: {
      resolveDependencies(_filename, deps) {
        return deps.filter((dep) => !dep.includes('tokenizer-cl100k'));
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('gpt-tokenizer') && id.includes('cl100k_base')) {
            return 'tokenizer-cl100k';
          }
          if (id.includes('gpt-tokenizer') && id.includes('o200k_base')) {
            return 'tokenizer-o200k';
          }
          if (id.includes('node_modules/gpt-tokenizer')) {
            return 'tokenizer-common';
          }
          return undefined;
        },
      },
    },
  },
});
