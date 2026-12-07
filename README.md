# 先别签 · 知乎踩坑红线审阅台

> 知乎黑客松 S3 · 湾区共创季（2026）参赛作品｜赛道 01：社区 × 知识发现（AI × 知识与探索）
>
> 在线体验：https://xianbieqian.kyledev.me

落笔签字前，把 Offer 录用书、租房合同、留学中介协议或消费报价单粘进来（或直接拖入 `.docx` / `.txt`），**先别签**在原文上逐句划出红线暗坑，每一条同时给出：

- **原文红线批注 & 改写 Diff**：左侧支持选字复制的 `<mark>` 红线高亮 + 遗漏条款预警，右侧给出红删绿增改写对照；
- **知乎过来人真实踩坑实证**：实时检索知乎高赞踩坑回答（重度降权机构软广、展示答主领域认证与评论区提醒，支持侧滑抽屉回站读原答）；
- **2025–2026 现行法规 & 深港双城规则对照**：内置 2025.9 最高法《劳动争议司法解释（二）》、人社部《企业实施竞业限制合规指引》、深圳水电加价条例、香港《印花税条例》（30 日打厘印 / 10 倍罚则）及 2026.1 香港《雇佣条例》468 新规，涉港深条款自动展开双栏对照卡；
- **三档沟通锦囊 & 履约闭环**：按「我的谈判筹码」一键切换温和试探 / 底线书面版话术、对方拒改防身清单、正式确认邮件、关键节点 `.ics` 日历提醒与摘要长图；
- **本地隐私脱敏 & 诚实绿灯**：浏览器本地自动检测并打码内地与香港电话/证件/姓名/房号，服务端零数据库不存合同；对公平合规合同老实亮绿灯、绝不硬挑刺。

## 技术栈

- **前端**：React 18 + Vite 6 + TypeScript + Tailwind CSS（零依赖纯浏览器 `DecompressionStream` 解析 `.docx` 与 GBK/UTF-8 文本）
- **后端**：Node.js + Express + TypeScript 单进程服务，零数据库依赖
- **知乎开放能力**：`zhihu_search`、`global_search`、`zhida-fast-1p5`（每份新文档仅耗 1 次直答调用）、`hot_list`、`question_recommendations`、知乎 OAuth 2.0 及官方刘看山 IP 素材

## 本地运行

```bash
cp .env.example .env
# 在 .env 中填入 ZHIHU_ACCESS_SECRET
npm ci
npm run build
npm test
npm start
```

## Docker 部署

```bash
docker build -t xianbieqian:latest .
docker run -d --name xianbieqian --restart unless-stopped \
  -p 127.0.0.1:3012:3012 --env-file .env -e PORT=3012 xianbieqian:latest
```

详细产品设计与评审演示脚本见 [PRODUCT_PROPOSAL.md](./PRODUCT_PROPOSAL.md)，部署说明见 [DEPLOY.md](./DEPLOY.md)。
