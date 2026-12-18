import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯前端静态站点：默认按根路径部署（自有服务器 Nginx 静态托管 / Vercel）。
// GitHub Actions 构建时自动取仓库名作为子路径，适配 https://<user>.github.io/<repo>/。
// 也可用 VITE_BASE 显式覆盖（需自带首尾斜杠，如 VITE_BASE=/LadderMind-AI/）。
const pagesBase = process.env.GITHUB_REPOSITORY
  ? `/${process.env.GITHUB_REPOSITORY.split('/')[1]}/`
  : '/';

export default defineConfig({
  base: process.env.VITE_BASE || pagesBase,
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2020',
  },
  server: {
    port: 5173,
    host: true,
  },
});
