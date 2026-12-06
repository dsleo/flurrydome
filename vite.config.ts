import { defineConfig } from 'vite';

// Relative asset paths, so the same build works at the root of a domain and at
// a sub-path such as https://<user>.github.io/<repo>/ (GitHub Pages project site).
export default defineConfig({
  base: './',
});
