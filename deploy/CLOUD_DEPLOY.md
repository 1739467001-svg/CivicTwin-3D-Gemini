# 数图 · CivicTwin 3D 云部署指南

项目已配置全平台云原生静态部署文件（`vercel.json`、`netlify.toml`、`Dockerfile`、`docker-compose.yml`、`nginx.conf`、`.github/workflows/deploy-pages.yml`），所有 3D 沙盘、23,476 张表实测数据与 SHA-256 确定性复跑均在浏览器侧毫秒级运行，零后端运维故障点。

## 1. Vercel 一键部署（推荐）
- 导入仓库 `1739467001-svg/CivicTwin-3D-Gemini`。
- 根目录 `vercel.json` 已自动锁定 `buildCommand: "npm run build"` 与 `outputDirectory: "frontend"`，无需手动改配置，直接点 `Deploy` 即可上线。

## 2. GitHub Pages 自动部署
- 打开仓库 `Settings → Pages`，将 **Source** 改为 **`GitHub Actions`**。
- 每次推送 `main` 分支，`.github/workflows/deploy-pages.yml` 会自动执行 `npm ci && npm run build` 并将 `./frontend` 发布上线。

## 3. Netlify / Cloudflare Pages
- Netlify 自动读取 `netlify.toml`（`command = "npm run build"`, `publish = "frontend"`）。
- Cloudflare Pages 在控制台填写 Build command 为 `npm run build`，Build output directory 为 `frontend`。

## 4. 自有云服务器（阿里云 ECS）部署
- **Docker 方式**：拉取仓库后使用根目录 `docker-compose.yml` 启动容器（默认映射主机 `8088` 端口到容器 `80` 端口，内置 Gzip 压缩，`bundle.js` 传输体积约 600 KB）。
- **已有 Nginx 子路径挂载（如 `/civictwin/`）**：将 `frontend/` 目录放到服务器后，在 Nginx 配置中增加 `location /civictwin/ { alias <路径>/frontend/; index index.html; gzip on; }` 即可直接访问（前端全部资源均采用相对路径，完美支持子路径部署）。
