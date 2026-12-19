# LadderMind AI 部署指南（阶段 5）

> 纯前端静态站点：**不需要任何后端**即可运行。`npm run build` 产出 `dist/`，三种托管方式共用同一份产物。
> 本文与 `docs/design.md` §3.4 / §13.5 对齐；环境变量说明见根目录 [`.env.example`](../.env.example)。

---

## 1. 三种部署方式对照

| 方式 | 适用场景 | base | 关键配置 |
| --- | --- | --- | --- |
| **自有服务器 Nginx（主目标）** | 内网演示、比赛现场、完全可控 | `/` 或子目录 | `try_files $uri $uri/ /index.html` + 静态资源长缓存 |
| **Vercel** | 快速上线、公开访问 | `/` | `vercel.json` 的 SPA rewrite |
| **GitHub Pages** | 仓库内演示、免费托管 | `/<repo>/`（自动推导） | Actions 构建 + Pages artifact |

构建命令（三者相同）：

```bash
npm ci
npm run build      # tsc --noEmit && vite build → dist/
```

---

## 2. base 的自动推导规则

`vite.config.ts` 已内置，无需手工改代码：

```ts
// GitHub Actions 里 GITHUB_REPOSITORY=owner/repo → base='/repo/'
const pagesBase = process.env.GITHUB_REPOSITORY
  ? `/${process.env.GITHUB_REPOSITORY.split('/')[1]}/`
  : '/';

export default defineConfig({
  base: process.env.VITE_BASE || pagesBase,
  // ...
});
```

优先级：`VITE_BASE`（显式） > `GITHUB_REPOSITORY`（自动） > `/`（默认）。

> **二维码 / 分享链接**一律运行时拼接：`new URL(import.meta.env.BASE_URL, location.origin)`，
> 代码与文档里**不允许**硬编码域名。因此三种 base 下扫码都指向正确地址。

---

## 3. 自有服务器（Nginx 静态托管，主目标）

### 3.1 根目录部署（`https://demo.example.com/`）

```bash
rsync -av --delete dist/ user@server:/var/www/laddermind/
```

```nginx
server {
  listen 443 ssl http2;
  server_name demo.example.com;

  root /var/www/laddermind;
  index index.html;

  # SPA fallback：找不到文件时回到 index.html（避免刷新 404）
  location / {
    try_files $uri $uri/ /index.html;
  }

  # 带 hash 的静态资源：一年强缓存 + immutable
  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, max-age=31536000, immutable";
    access_log off;
  }

  # 入口与 Service Worker 必须每次校验，避免旧壳加载新资源
  location = /index.html {
    add_header Cache-Control "no-cache, must-revalidate";
  }
  location = /sw.js {
    add_header Cache-Control "no-cache, must-revalidate";
  }

  gzip on;
  gzip_types text/plain text/css application/javascript application/json image/svg+xml;
  gzip_min_length 1024;
  # 若已启用 brotli 模块：brotli on; brotli_types text/css application/javascript application/json;

  add_header X-Content-Type-Options "nosniff" always;
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;
}
```

### 3.2 子目录部署（比如 `https://example.com/tools/laddermind/`）

```bash
VITE_BASE=/tools/laddermind/ npm run build
rsync -av --delete dist/ user@server:/var/www/tools/laddermind/
```

```nginx
location /tools/laddermind/ {
  alias /var/www/tools/laddermind/;
  try_files $uri $uri/ /tools/laddermind/index.html;
}

location /tools/laddermind/assets/ {
  alias /var/www/tools/laddermind/assets/;
  expires 1y;
  add_header Cache-Control "public, max-age=31536000, immutable";
}
```

验证要点：打开 `…/tools/laddermind/` 后，DevTools → Network 中所有 `assets/*.js|css` 必须是 **200**（不是 404），
刷新任意路径不得 404，二维码内容以 `/tools/laddermind/` 开头。

### 3.3 自定义域名的 HTTPS

二维码 / Web Serial / MQTT over WSS 都要求安全上下文。**公网访问必须 HTTPS**；
局域网可用 `http://192.168.x.x:8080`（注意：非 HTTPS 下 Web Serial 不可用，浏览器会直接拒绝）。

---

## 4. Vercel

`vercel.json` 已包含构建命令、输出目录、SPA rewrite 与安全响应头：

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }],
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
      ]
    }
  ]
}
```

步骤：

1. 仓库导入 Vercel，Framework Preset 选 **Vite**；
2. 不需要配置 base（根路径部署，`VITE_BASE` 留空）；
3. 如需内置 AI 配置，在 Project → Settings → Environment Variables 里加 `VITE_AI_*`，
   并**务必阅读第 6 节的风险提示**；
4. 部署后用手机扫码验证一次远程配对（中继默认 `wss://broker.emqx.io:8084/mqtt`）。

---

## 5. GitHub Pages（含 Actions）

仓库已包含 `.github/workflows/deploy-pages.yml`：push 到 `main` 时自动 `npm ci && npm run build`，
并把 `dist/` 作为 Pages artifact 发布。

开启步骤：

1. 仓库 Settings → Pages → Source 选 **GitHub Actions**；
2. push 到 `main`（或手动 `workflow_dispatch`）；
3. 等待 Actions 绿勾，访问 `https://<user>.github.io/<repo>/`。

注意：

- **base 自动推导**：Actions 里 `GITHUB_REPOSITORY=owner/repo` → base=`/repo/`，无需改代码；
- 这是**项目页**（子路径）。如果使用 `https://<user>.github.io/` 用户页（仓库名 `<user>.github.io`），
  自动推导结果恰好是 `/`，同样正确；
- Pages 不支持自定义响应头，`index.html` 缓存由 GitHub 的 CDN 控制，属已知限制；
- 子路径下若出现资源 404，先检查构建日志里的 base 是否为 `/repo/`，
  再确认 `index.html` 内资源路径以 `/repo/assets/...` 开头。

---

## 6. 构建时环境变量与 AI Key 风险

完整清单与注释见 [`.env.example`](../.env.example)。

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `VITE_BASE` | `/` | 静态资源与路由前缀 |
| `VITE_AI_BASE_URL` | 空 | 内置 AI baseURL（OpenAI 兼容） |
| `VITE_AI_MODEL` | 空 | 内置模型名 |
| `VITE_AI_API_KEY` | 空 | **构建时内置 Key（高风险，见下）** |
| `VITE_AI_PROXY_URL` | 空 | 同源代理 endpoint，填写后优先走代理 |
| `VITE_MQTT_BROKER_URL` | `wss://broker.emqx.io:8084/mqtt` | 预置中继 |

> ⚠️ **内置 Key 会被访问者看到**
>
> `VITE_` 前缀的变量在构建时被**内联进 JS 产物**。任何人打开 DevTools → Sources/Network
> 都能直接读到明文 Key，等同于公开泄露，且无法通过「前端混淆」弥补。
>
> 公开部署时的正确做法（任选其一）：
> 1. **运行时填写**（推荐）：不配置 `VITE_AI_API_KEY`，让使用者在界面上填 Key，
>    项目只在内存中持有，刷新即失效；
> 2. **同源代理**：配置 `VITE_AI_PROXY_URL=/api/ai`，由服务器（Nginx `proxy_pass` 或
>    任意函数服务）持有真实 Key 并转发。本项目只约定「同源 POST」，不提供后端实现；
> 3. 仅本机演示时可以使用内置 Key，但**不要**部署到公网。
>
> 界面上会显示 Key 来源（构建内置 / 运行时填写 / 演示模式），内置来源会附带泄露风险提示。

Nginx 代理示例（仅示意，按需替换上游）：

```nginx
location /api/ai/ {
  proxy_pass https://api.openai.com/v1/;
  proxy_set_header Authorization "Bearer $OPENAI_API_KEY";  # 由服务器持有
  proxy_set_header Content-Type "application/json";
  proxy_ssl_server_name on;
}
```

---

## 7. 部署后验证清单

1. `npm run build`：0 error，`dist/` 生成；
2. 根目录与子目录（`VITE_BASE`）各打开一次，Network 无 404；
3. 刷新 `x` 级路径不 404（SPA fallback 生效）；
4. 手机扫码配对成功（二维码 URL 含正确的 base 前缀）；
5. 断网刷新后应用壳可打开（离线能力依赖阶段 5 的 Service Worker，若未启用则属已知限制）；
6. 设置页 → PLC 适配器：三种模式可切换，真实网关未启动时自动回退并显示原因；
7. 设置页 → 项目 JSON：导出后清空 localStorage 再导入，梯级与变量一致；
8. 移动端 375px 宽无横向滚动，设置页按钮命中高度 ≥44px。

---

## 8. 扩展指南：五个注册表各加一项的最小步骤

统一形态（`docs/design.md` §12）：**接口 + Map + register/list/get，主流程只遍历不判断**。
新增实现 = 新增文件 + 一行注册，不改主流程与 UI。

### 8.1 新增一条规则（`src/rules/registry.ts`）

```ts
// src/rules/coilWithoutOutput.ts
export const coilWithoutOutput: RuleDefinition = {
  id: 'coil-without-output', name: '线圈缺少输出变量', severity: 'warning',
  description: '线圈地址在变量表中不存在',
  check: (ctx) => ctx.project.rungs.flatMap((rung) => rung.elements
    .filter((el) => el.kind === 'COIL' && !ctx.variableByAddress?.has(el.address))
    .map((el) => ({ id: `coil-${el.id}`, ruleId: 'coil-without-output', severity: 'warning',
      title: '线圈缺少输出变量', description: `${el.address} 未在变量表中定义`, address: el.address }))),
};
// src/rules/index.ts
registerRule(coilWithoutOutput);
```

### 8.2 新增一个场景模板（`src/templates/registry.ts`）

```ts
// src/templates/starDelta.ts
export const starDelta: TemplateDefinition = { id: 'star-delta', name: '星三角启动', description: '…', category: '电机控制', highlights: ['延时切换'], build: () => buildProject({ /* … */ }) };
// src/templates/registry.ts
registerTemplate(starDelta);
```

### 8.3 新增一个 AI Provider（`src/ai/registry.ts`）

```ts
// src/ai/myProvider.ts
export const myProvider: AIProvider = { id: 'my-provider', label: '我的 Provider', requiresConfig: true, async send(req) { /* 返回 { reply, cards } */ } };
// src/ai/registry.ts
providerRegistry.register(myProvider);
```

### 8.4 新增一种 PLC 协议（`src/adapters/index.ts`）

```ts
// src/adapters/opcUaAdapter.ts：实现 PLCAdapter 的 6 个方法
export class OpcUaAdapter implements PLCAdapter { /* connect/readInputs/writeOutputs/getStatus/onStateChange/disconnect */ }
// src/adapters/index.ts
registerAdapter({ id: 'opcua', label: 'OPC UA（未连接）', capabilities: GATEWAY_CAPABILITIES, create: () => new OpcUaAdapter(), isSupported: () => true });
// 再在 src/types/adapter.ts 的 AdapterId 联合类型里加 'opcua'
```

> 连接失败无需自己处理：`activateAdapter` 会自动回退 `MockPLCAdapter` 并记录原因。
> 设置页的模式列表由 `listAdapters()` 驱动，新协议自动出现。

### 8.5 新增一种传输通道（`src/remote/transportRegistry.ts`）

```ts
registerTransport({ id: 'webrtc', label: 'WebRTC 直连', availability: 'planned', description: '同局域网 P2P 通道' });
// 若参与自动选择，还需在 resolveTransportPlan() 的优先级数组里插入 id
```

> 传输通道注册表位于 `src/remote/**`（阶段 4 维护），形态同样是 `register/list/get`。

---

## 9. 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 子目录部署白屏、`assets/*.js` 404 | 构建时 base 不对 | 设 `VITE_BASE=/子目录/` 后重新构建 |
| 刷新子路由 404 | 缺少 SPA fallback | 加 `try_files $uri $uri/ /index.html` |
| 网关连接报「未允许跨域」 | 网关未返回 CORS 头 | 网关加 `Access-Control-Allow-Origin: <站点 origin>` |
| Web Serial 不可用 | 非 Chromium / 非 HTTPS | 用 Chrome/Edge 桌面版 + HTTPS 或 localhost |
| 二维码指向错误地址 | 硬编码域名 / base 不对 | 确认使用 `new URL(import.meta.env.BASE_URL, location.origin)` |
| AI 卡片一直回「演示模式」 | 未配置 Key 或代理 | 运行时填写 Key，或配置 `VITE_AI_PROXY_URL` |

---

## 10. 网关适配器链路验证（不是厂商协议支持）

> **边界先说清楚**：仓库里的 `ModbusGatewayAdapter` 只对接「Modbus → HTTP/WebSocket」的**网关接口**
> （`/api/health`、`/api/coils`、`/api/inputs`、`/api/force` + WS 推送）。
> `tools/gateway-stub/` 是这条链路的**本地替身**，用来在没有硬件的环境里做端到端验收。
> 它**不解析 Modbus RTU/TCP 帧**，也**不支持西门子 / 三菱 / 欧姆龙等任何厂商协议**。
> 接真实 PLC 仍需要厂商网关或协议转换器（例如 Modbus TCP 网关、OPC UA 网关），
> 再把它的 HTTP/WS 接口按下面的契约暴露给前端。

### 10.1 启动本地 stub

```bash
# 零第三方依赖，只用 Node 内置模块
npm run gateway:stub                      # 默认 127.0.0.1:8080，WS 路径 /ws
node tools/gateway-stub/gateway-stub.mjs --port 18081 --ws-path /ws --token <可选 Bearer>
```

stub 会把每次连接 / 读写 / 断线打印成 JSON 日志（stdout），便于和前端状态条同屏取证。

### 10.2 接口契约

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查；返回 `{ ok, service, protocol, coils:{xBase,yBase,count} }`，供设置页连接测试判定「网关无响应 / 协议错误」 |
| GET | `/api/inputs` | 读输入映像 `X0..X17` → `{ values: boolean[18] }` |
| GET | `/api/coils?start=&count=` | 读统一线圈空间（`start=0` 读 X，`start=100` 回读 Y） |
| POST | `/api/coils` | 写线圈，前端下发输出时 `{ start: 100, values: boolean[18] }` |
| POST | `/api/force` | 强制输入：`{ address: "X0", value: true }` 或 `{ start, values }` |
| GET | `/api/memory` | 调试：I/Q/M 三张表全量快照 + 最近日志 |
| POST | `/api/admin/offline` | 模拟「网关断开」：`{ offline: true }` 关闭 WS 并对新请求返回 503 |
| POST | `/api/admin/shutdown` | 进程退出（等价于网关掉电） |
| WS | `/ws` | 服务端 100ms 推送 `{ type:'io', inputs, outputs, scanCount, ts }`；客户端可发 `{ type:'io', outputs }` 写输出 |

地址映射（与 `src/adapters/gatewayConfig.ts` 默认值一致）：

| 前端变量 | 网关线圈地址 | 说明 |
| --- | --- | --- |
| `X0..X17`（I0.0..I1.1） | `0..17` | 输入映像，`GET /api/coils?start=0&count=18` |
| `Y0..Y17`（Q0.0..Q1.1） | `100..117` | 输出映像，前端 `POST /api/coils { start: 100 }` |
| `M0..M31` | `200..231` | 中间继电器（stub 内保留，便于映射排障） |

### 10.3 端到端验收

```bash
npm run build
node scripts/gateway-e2e.mjs     # 等价 npm run gateway:e2e
```

脚本会自己起 stub + dist 静态服务 + 无头 Chrome，断言：

1. 设置页可填地址与端口，连接测试能区分 **网关无响应** 与 **协议错误**；
2. 连接后顶栏显示「真实 PLC 网关 · 已连接」；
3. stub 强制 `X0` → 前端变量表读到 1；前端扫描写 `Q0.0` → stub 的线圈 100 读到 1；
4. 杀掉 stub → 5s 内自动回退模拟 PLC、Toast 与设置页横幅给出原因、仿真继续扫描；
5. 重启 stub → 手动「重新连接」成功，I/O 继续可用；
6. 切到 WebSocket 传输后重连成功，WS 推送通道同样能读到输入（stub 日志出现 `ws:open` / `ws:write`）。

结果：`docs/screenshots/gateway-e2e-result.json`；截图 `gateway-settings-connected.png`、`gateway-fallback.png`、
`gateway-reconnect.png`、`gateway-stub-log-and-status.png`。

### 10.4 生产环境注意事项

- **CORS**：网关必须返回 `Access-Control-Allow-Origin`（stub 用 `*`；生产建议收敛到站点域名），
  否则浏览器只会报「网关无响应」，因为 fetch 被 CORS 拦下。
- **HTTPS 页面只能连 `wss://`**（或同源反代），`ws://` 会被浏览器按混合内容拦截。
- `/api/admin/*` 仅用于本地演示，**不要暴露到公网**；真实网关请用只读 + 白名单鉴权。
- 断线判定口径：连续 3 次 I/O 失败（默认 100ms 轮询、800ms 超时）后置为 `error`，
  上层 `adapterStore` 立即回退模拟 PLC 并保留原因；逻辑始终在浏览器内扫描，回退不中断演示。
