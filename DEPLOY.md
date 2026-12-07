# 「先别签」公网部署与上线指南

「先别签（知乎踩坑红线审阅台）」采用 **React 18 + Vite 6 + TypeScript（静态产物 `dist/`）+ Node.js Express（单进程 `dist-server/index.js`）** 架构，**零数据库、零本地合同落盘、内存缓存带 6 小时 TTL 与上限控制、`0.0.0.0` + `PORT` 自适应**，支持 **知乎 AI Works** 与 **自有 HTTPS 服务器** 两种部署路径。

---

## 环境变量说明

| 变量名 | 是否必填 | 说明 |
| :--- | :---: | :--- |
| `ZHIHU_ACCESS_SECRET` | **必填** | 在 [developer.zhihu.com/profile](https://developer.zhihu.com/profile) 申请的知乎开放平台 Access Secret |
| `PORT` | 可选 | 运行端口，默认 `3001`（若部署到知乎 AI Works / CloudBase，需按平台规范设为 `9000` 或由平台自动注入） |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | 推荐 | OpenAI 兼容推理接口（建议配一个高额度备用 Key 防止直答日额度打满）；留空时默认走知乎官方 `zhida-fast-1p5`（每份文档仅耗 1 次）及高精度规则排雷兜底 |
| `ZHIHU_OAUTH_APP_ID` / `ZHIHU_OAUTH_APP_KEY` / `ZHIHU_OAUTH_REDIRECT_URI` | 可选 | 若启用知乎 OAuth 登录，回调地址须与审核登记值逐字符一致；HTTPS 下 Cookie 自动启用 `SameSite=None; Secure` 兼容 iframe |

---

## 方式一：知乎 AI Works（项目广场）部署

- **安装依赖**：`npm ci`
- **构建命令**：`npm run build`
- **启动命令**：`npm start`（执行 `node dist-server/index.js`）
- **健康检查**：`GET /api/health`（返回 `{"ok":true,"service":"xianbieqian","zhihuApiConfigured":true,...}`）
- **打包提醒**：压缩上传前务必排除 `node_modules/`、`dist/`、`dist-server/`、`.git/` 与本地 `.env`；刘看山官方透明动图已内置在 `public/assets/kanshan/`，构建后自动打入 `dist/assets/kanshan/`。

---

## 方式二：自有 VPS / 云主机独立 HTTPS 部署

```bash
npm ci
npm run build
# 上传 package.json、package-lock.json、dist/、dist-server/ 到 /opt/xianbieqian
cd /opt/xianbieqian
npm ci --omit=dev
# 在 /opt/xianbieqian/.env 配置 ZHIHU_ACCESS_SECRET 与可选的 LLM_API_KEY
pm2 start dist-server/index.js --name xianbieqian
pm2 save
```

Caddy 自动 HTTPS 反代模板见 [deploy/Caddyfile.example](deploy/Caddyfile.example)。

---

## 上线后验收清单

1. **接口核验**：
   ```bash
   curl -fsS https://<你的域名>/api/health
   curl -fsS https://<你的域名>/api/samples | head -c 300
   ```
2. **核心体验核验**：
   - 首页输入含手机号/身份证测试文本，点击「一键本地脱敏」确认浏览器端直接替换；
   - 点击「深圳互联网大厂应届生录用通知书」与「深港双城租房合同」，确认左侧原文红线高亮与右侧知乎原答、刘看山法规/深港规则核验卡片联动正常；
   - 切换「温和试探 / 底线书面版」话术、勾选「标记已处理」观察红线变绿划掉与顶部结论实时更新；
   - 测试「看原答」抽屉、「针对这条追问」联网查证、「一键复制谈判清单」与「保存长图」；
   - 测试深链 `/?sample=hk-study-agency` 在手机端 390px 视图下的「逐条看实证 / 原文划红线」切换。
