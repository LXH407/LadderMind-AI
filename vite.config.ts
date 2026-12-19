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
    // entry 原始体积约 617KB（gzip 187KB）属于预期：react/react-dom 与编译器留在首屏，
    // 真正的体积门禁是 `npm run qa` 的 QA-B3（首屏 JS gzip < 200KB），不是 rollup 的原始字节告警。
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // 第三方依赖单独成 chunk，方便长缓存与体积审计：
        // - mqtt / qrcode 只被动态 import 引用，因此仍是「按需」chunk，不进首屏；
        // - react / react-dom 刻意留在 entry：它们是首屏渲染的硬依赖，
        //   拆出去只是把同样的字节换个文件名，并不减少首屏必须下载的字节。
        manualChunks(id: string) {
          if (id.includes('node_modules/mqtt') || id.includes('node_modules/ws') || id.includes('node_modules/@types/ws')) {
            return 'vendor-mqtt';
          }
          if (id.includes('node_modules/qrcode') || id.includes('node_modules/dijkstrajs')) {
            return 'vendor-qrcode';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
