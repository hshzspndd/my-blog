'use strict';

/**
 * 从 GitHub 公开贡献页抓取近一年提交数，生成 hexo-filter-gitcalendar 需要的 JSON。
 *
 * 输出：source/data/gitcalendar.json
 * 前端读取路径：/data/gitcalendar.json
 *
 * 为什么不依赖插件默认 API：默认 Akilar 公共服务当前 DNS 不可用；本脚本只抓取
 * 公开 profile，不需要 GitHub Token。GitHub Action 每天定时提交一次 JSON 即可。
 */

const fs = require('fs');
const path = require('path');

const user = process.env.GITHUB_USER || 'hshzspndd';
const outDir = path.join(__dirname, '..', 'source', 'data');
const outFile = path.join(outDir, 'gitcalendar.json');

async function main() {
  const htmlFile = process.env.CONTRIB_HTML_FILE;
  let html;

  if (htmlFile) {
    html = fs.readFileSync(htmlFile, 'utf8');
  } else {
    const url = `https://github.com/users/${encodeURIComponent(user)}/contributions`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'blog-gitcalendar-data/1.0',
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html'
      }
    });

    if (!response.ok) {
      throw new Error(`GitHub 贡献页请求失败：HTTP ${response.status}`);
    }

    html = await response.text();
  }
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
  const weeks = new Map();
  let total = 0;
  let dayIndex = 0;

  const cellPattern = new RegExp(
    [
      '<td[^>]*\\bdata-ix="(?<week>\\d+)"',
      '[^>]*\\bdata-date="(?<date>\\d{4}-\\d{2}-\\d{2})"',
      '[^>]*>\\s*</td>\\s*<tool-tip[^>]*>(?<tip>.*?)</tool-tip>'
    ].join(''),
    'g'
  );

  for (const row of rows) {
    const cells = [...row[1].matchAll(cellPattern)];
    if (!cells.length) continue;

    cells.forEach((match) => {
      const { week, date, tip } = match.groups;
      const count = parseContributionCount(tip);
      const weekIndex = Number(week);

      if (!weeks.has(weekIndex)) weeks.set(weekIndex, []);
      weeks.get(weekIndex)[dayIndex] = { date, count };
      total += count;
    });

    dayIndex += 1;
  }

  const contributions = [...weeks.keys()]
    .sort((a, b) => a - b)
    .map((weekIndex) => (weeks.get(weekIndex) || []).filter(Boolean));

  if (contributions.length < 50 || contributions.some((week) => !week.length)) {
    throw new Error(`解析到的贡献周数异常：${contributions.length}，请检查 GitHub 页面结构是否变化`);
  }

  const payload = { total, contributions, generatedAt: new Date().toISOString(), user };

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`✓ 已生成 ${path.relative(process.cwd(), outFile)}：${total} 次贡献，${contributions.length} 周`);
}

function parseContributionCount(tip) {
  const text = String(tip).replace(/&nbsp;/g, ' ').trim();
  const match = text.match(/(\d+)\s+contributions?/i);
  if (match) return Number(match[1]);
  if (/no contributions/i.test(text)) return 0;
  return 0;
}

main().catch((error) => {
  console.error('✗ GitHub 贡献日历数据生成失败：', error.message);
  process.exit(1);
});
