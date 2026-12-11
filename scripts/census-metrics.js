/* global hexo */

'use strict';

/**
 * census-metrics.js —— 网站统计页 `/site/census/` 的构建期站点概览数据
 *
 * 为什么需要：
 *   访客 PV/UV、地域、来源都依赖第三方统计；在 51LA / 百度统计未配置时，页面不能只剩
 *   一排 `--` 和空图表。这里在 Hexo 构建期从文章元数据计算本站概览：
 *   文章数、总字数、篇均字数、分类数、标签数、本年发文、最近文章、近 12 个月发文。
 *
 * 数据口径：
 *   字数统计复用 scripts/archive-index.js 的口径（中文字 + 英文词），避免归档页和统计页
 *   显示两套字数。JSON 只注入 /site/census/，其它页面不增加任何数据节点。
 *
 * 降级：
 *   本脚本异常时只警告，不影响 Hexo 构建；前端读不到 #census-site-data 会整块隐藏概览。
 */

const stripHTML = require('hexo-util').stripHTML;

const DATA_ID = 'census-site-data';
const CN_RE = /[\u4E00-\u9FA5]/g;
const WORD_RE = /[a-zA-Z0-9_\u0392-\u03c9\u0400-\u04FF]+|[\u4E00-\u9FFF\u3400-\u4dbf\uf900-\ufaff\u3040-\u309f\uac00-\ud7af\u0400-\u04FF]+|[\u00E4\u00C4\u00E5\u00C5\u00F6\u00D6]+|\w+/g;

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function wordCount(content) {
  const text = stripHTML(String(content || ''));
  const cn = (text.match(CN_RE) || []).length;
  const en = (text.replace(CN_RE, '').match(WORD_RE) || []).length;
  return cn + en;
}

function numericLength(list) {
  if (!list) return 0;
  if (typeof list.length === 'number') return list.length;
  if (typeof list.toArray === 'function') return list.toArray().length;
  return 0;
}

hexo.extend.filter.register('after_render:html', function (html, data) {
  try {
    const page = data && data.page;
    if (!page) return html;

    const permalink = String(page.permalink || '');
    const path = String(page.path || '');
    const isCensus = /\/site\/census\/?$/.test(permalink) || path === 'site/census/index.html';
    if (!isCensus) return html;
    if (html.indexOf('id="' + DATA_ID + '"') !== -1) return html;

    const posts = hexo.locals.get('posts').sort('-date');
    const now = new Date();
    const buckets = [];

    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = d.getFullYear() + '-' + pad(d.getMonth() + 1);
      buckets.push({ key: key, label: (d.getMonth() + 1) + '月', count: 0 });
    }

    const byKey = new Map(buckets.map((item) => [item.key, item]));
    let postCount = 0;
    let words = 0;
    let yearPosts = 0;
    let latest = null;

    posts.each((post) => {
      if (!post || !post.path) return;

      postCount += 1;
      words += wordCount(post.content);

      if (post.date) {
        const monthKey = post.date.format('YYYY-MM');
        const bucket = byKey.get(monthKey);
        if (bucket) bucket.count += 1;
        if (post.date.format('YYYY') === String(now.getFullYear())) yearPosts += 1;
      }

      if (!latest) {
        latest = {
          title: String(post.title || ''),
          url: '/' + String(post.path).replace(/^\//, ''),
          date: post.date ? post.date.format('YYYY-MM-DD') : ''
        };
      }
    });

    const payload = {
      v: 1,
      posts: postCount,
      words: words,
      avgWords: postCount ? Math.round(words / postCount) : 0,
      categories: numericLength(hexo.locals.get('categories')),
      tags: numericLength(hexo.locals.get('tags')),
      yearPosts: yearPosts,
      latest: latest,
      monthly: buckets
    };

    const json = JSON.stringify(payload).replace(/<\//g, '<\\/');
    const tag = '<script type="application/json" id="' + DATA_ID + '">' + json + '</script>';
    const match = /<div[^>]*\bclass=["'][^"']*census[^"']*["'][^>]*>/.exec(html);

    if (match) {
      const at = match.index + match[0].length;
      return html.slice(0, at) + tag + html.slice(at);
    }

    return html.indexOf('</head>') !== -1
      ? html.replace('</head>', tag + '</head>')
      : html + tag;
  } catch (error) {
    hexo.log.warn('[census-metrics] 生成统计页概览数据失败：' + (error && error.message));
    return html;
  }
});
