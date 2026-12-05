// 数图 · CivicTwin 3D —— 离线单文件打包
// 目标：产出一个 IIFE 经典脚本，index.html 用 <script> 直接加载，
//      双击 file:// 打开也能跑（不依赖 ES Module / fetch / CDN），路演现场断网可用。
//
// 额外动作：给 index.html 里的静态资源加版本戳，避免「重跑数据后浏览器仍用旧缓存」。
import { build, context } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes("--watch");
const stamp = process.argv.find((a) => a.startsWith("--stamp="))?.slice(8) || String(Date.now());

const options = {
  entryPoints: [join(root, "frontend/src/main.js")],
  bundle: true,
  format: "iife",
  target: ["es2020"],
  outfile: join(root, "frontend/dist/app.js"),
  minify: !watch,
  sourcemap: watch ? "inline" : false,
  legalComments: "none",
  loader: { ".glsl": "text" },
  logLevel: "info",
  define: { "process.env.NODE_ENV": '"production"' },
};

async function stampHtml() {
  const file = join(root, "frontend/index.html");
  let html = await readFile(file, "utf-8");
  const before = html;
  html = html.replace(/(src="\.\/data\/geo\.js)(\?v=[^"]*)?"/g, `$1?v=${stamp}"`);
  html = html.replace(/(src="\.\/data\/bundle\.js)(\?v=[^"]*)?"/g, `$1?v=${stamp}"`);
  html = html.replace(/(src="\.\/dist\/app\.js)(\?v=[^"]*)?"/g, `$1?v=${stamp}"`);
  html = html.replace(/(href="\.\/css\/app\.css)(\?v=[^"]*)?"/g, `$1?v=${stamp}"`);
  if (html !== before) {
    await writeFile(file, html, "utf-8");
    console.log(`[build] index.html 资源版本戳 → ${stamp}`);
  }
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  await stampHtml();
  console.log("[build] watch 模式已启动");
} else {
  await build(options);
  await stampHtml();
}
