// import { createRequire } from 'module';
// const require = createRequire(import.meta.url);

//用到的各个插件
var gulp = require('gulp');
var syncBitiful = require('./tools/sync-bitiful');
var cleanCSS = require('gulp-clean-css');
var htmlmin = require('gulp-html-minifier-terser');
var htmlclean = require('gulp-htmlclean');
// gulp-tester
var terser = require('gulp-terser');
// 压缩js
gulp.task('compress', () => {
  // 必须 return 这条 stream：不 return 的话 gulp 会认为任务已结束，
  // 可能在 terser 还没写完 public 时就退出，导致 JS 压缩结果时有时无。
  // [2026-10-03 重构] 原写法漏了 return，且声明了 async 却没有 await。
  return gulp.src(['./public/**/*.js', '!./public/**/*.min.js'])
    .pipe(terser())
    .pipe(gulp.dest('./public'));
});
gulp.task('minify-css', () => {
  // 【2026-10-04 修复】排除含 @container 的两个文件。
  // 现象：本地 hexo server 正常，部署后公告栏样式差一点。
  // 原因：clean-css 0.x（compatibility:'ie11'）不认识 CSS 容器查询 —— 它会把
  //   @container 包裹整个剥掉，把里面「窄卡才生效」的降档规则摊平成无条件规则，
  //   还会连带吞掉紧随其后的规则（实测 .card-announcement .a-sect 整条消失，
  //   而那条正是按钮与「欢迎信息」之间的间距）。
  // 这几个文件本身不大，交给 Vercel 的 brotli 即可，压不压差别只有 1-2 KB。
  // 排查记录与备份：bak/perf-gulp-css-20261004/
  return gulp.src([
    './public/**/*.css',
    '!./public/css/site-inject.css',
    '!./public/css/twikoo.css'
  ])
    .pipe(cleanCSS({
      compatibility: 'ie11'
    }))
    .pipe(gulp.dest('./public'));
});
//压缩html
gulp.task('minify-html', () => {
  return gulp.src('./public/**/*.html')
    .pipe(htmlclean())
    .pipe(htmlmin({
      removeComments: true, //清除html注释
      collapseWhitespace: true, //压缩html
      collapseBooleanAttributes: true,
      //省略布尔属性的值，例如：<input checked="true"/> ==> <input />
      removeEmptyAttributes: true,
      //删除所有空格作属性值，例如：<input id="" /> ==> <input />
      removeScriptTypeAttributes: true,
      //删除<script>的type="text/javascript"
      removeStyleLinkTypeAttributes: true,
      //删除<style>和<link>的 type="text/css"
      minifyJS: true, //压缩页面 JS
      minifyCSS: true, //压缩页面 CSS
      minifyURLs: true  //压缩页面URL
    }))
    .pipe(gulp.dest('./public'))
});

gulp.task('sync-bitiful', async () => {
  if (!syncBitiful.isConfigured()) {
    console.warn('[sync-bitiful] 未配置 BITIFUL_ACCESS_KEY / BITIFUL_SECRET_KEY，跳过桶同步；本次不会新增或覆盖 Bitiful 对象。');
    return;
  }
  const result = await syncBitiful.syncStaticAssets();
  console.log(
    `[sync-bitiful] 上传 ${result.uploaded}，跳过 ${result.skipped}，删除 ${result.deleted}，共 ${result.files}。` +
    (result.deleteCandidates.length && !result.prune ? ` 待删除 ${result.deleteCandidates.length} 个（BITIFUL_PRUNE 未启用）。` : '')
  );
});

// 把构建产物里的 /fonts/、/my/img/、/assets/ 改写到 _config.yml 的 static_cdn。
// 必须放在 Hexo generate 之后、CSS/JS/HTML 压缩之前；after_generate 时 public 还没落盘。
gulp.task('rewrite-static-cdn', (done) => {
  const fs = require('fs');
  const path = require('path');

  const configPath = path.join(__dirname, '_config.yml');
  const config = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  const match = config.match(/^static_cdn:\s*(.+?)\s*$/m);
  const cdn = match
    ? match[1].trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '')
    : '';
  const siteMatch = config.match(/^url:\s*(.+?)\s*$/m);
  const siteUrl = siteMatch
    ? siteMatch[1].trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '')
    : '';

  if (!cdn) return done();

  const publicDir = path.join(__dirname, 'public');
  if (!fs.existsSync(publicDir)) return done();

  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixes = ['fonts', 'my/img', 'assets'];
  const prefixPattern = prefixes
    .map((prefix) => escapeRegExp(prefix))
    .join('|');
  const originPattern = siteUrl ? `(?:${escapeRegExp(siteUrl)})?` : '';
  const rootAssetRe = new RegExp(`(["'(])${originPattern}\\/(${prefixPattern})\\/`, 'g');
  const textExts = new Set(['.html', '.css', '.js']);

  function rewriteFile(filePath) {
    const source = fs.readFileSync(filePath, 'utf8');
    const next = source.replace(rootAssetRe, (_, quote, prefix) => `${quote}${cdn}/${prefix}/`);
    if (next !== source) fs.writeFileSync(filePath, next);
  }

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (textExts.has(path.extname(entry.name).toLowerCase())) rewriteFile(fullPath);
    }
  }

  walk(publicDir);
  done();
});

// 生成 public/deploy.json：小站资讯卡时间条第三项「更新」读同源 /deploy.json 的 at。
// 原方案由 .github/workflows/autodeploy.yml 在 gulp 之后写；本站改成 Vercel 构建，
// 那条工作流没跑，于是 /deploy.json 一直 404、卡片只能退回显示 MM-DD。
// 现在放在 gulp 最后一步写，Vercel 每次构建自动刷新。
gulp.task('deploy-json', (done) => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, 'public');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'deploy.json'),
      JSON.stringify({ at: new Date().toISOString(), by: 'gulp-deploy-json' }), 'utf8');
  } catch (e) {
    console.warn('[deploy-json] 写入失败：' + e.message);
  }
  done();
});

// 运行gulp命令时依次执行以下任务
gulp.task('default', gulp.series(
  'sync-bitiful',
  'rewrite-static-cdn',
  gulp.parallel('compress', 'minify-css', 'minify-html'),
  'deploy-json'
))