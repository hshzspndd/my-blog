/* ============================================================================
 * source/js/census-site.js —— 网站统计页「本站概览」渲染
 *
 * 只读构建期注入的 #census-site-data（由 scripts/census-metrics.js 生成）：
 *   - 文章数 / 总字数 / 篇均字数 / 分类 / 标签 / 本年发文；
 *   - 最近一篇文章；
 *   - 近 12 个月发文数量 CSS 横条，不加载 ECharts。
 *
 * 数据缺失时整块隐藏，不渲染空卡片；pjax 换页后重新初始化。
 * ========================================================================== */

(function () {
  'use strict';

  var DATA_ID = 'census-site-data';

  function readData() {
    var el = document.getElementById(DATA_ID);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || 'null');
    } catch (error) {
      console.log('[census-site] 站点概览数据解析失败：', error);
      return null;
    }
  }

  function fmt(n) {
    n = Number(n) || 0;
    return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function node(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== null && text !== undefined) el.textContent = text;
    return el;
  }

  function renderKpis(root, data) {
    var cards = [
      ['📝', '文章数', fmt(data.posts)],
      ['✍️', '总字数', fmt(data.words)],
      ['📏', '篇均字数', fmt(data.avgWords)],
      ['🗂️', '分类', fmt(data.categories)],
      ['🏷️', '标签', fmt(data.tags)],
      ['📅', '本年发文', fmt(data.yearPosts)]
    ];

    root.textContent = '';
    cards.forEach(function (item) {
      var card = node('div', 'census-kpi');
      card.appendChild(node('span', 'census-kpi__icon', item[0]));
      card.appendChild(node('span', 'census-kpi__label', item[1]));
      card.appendChild(node('span', 'census-kpi__num', item[2]));
      root.appendChild(card);
    });
  }

  function renderLatest(data) {
    var box = document.getElementById('census-site-latest');
    if (!box) return;

    if (!data || !data.latest || !data.latest.url) {
      box.hidden = true;
      return;
    }

    box.hidden = false;
    box.textContent = '';

    var link = node('a', 'census-site-latest__link', data.latest.title || data.latest.url);
    link.href = data.latest.url;
    if (data.latest.title) {
      link.setAttribute('title', data.latest.title);
    }

    var date = node('span', 'census-site-latest__date', data.latest.date || '');
    box.appendChild(link);
    box.appendChild(date);
  }

  function renderTrend(data) {
    var box = document.getElementById('census-site-trend');
    var rows = document.getElementById('census-site-trend-rows');
    if (!box || !rows) return;

    var monthly = data && Array.isArray(data.monthly) ? data.monthly : [];
    if (!monthly.length) {
      box.hidden = true;
      return;
    }

    var max = 1;
    monthly.forEach(function (item) {
      if (Number(item.count) > max) max = Number(item.count);
    });

    box.hidden = false;
    rows.textContent = '';

    monthly.forEach(function (item) {
      var count = Number(item.count) || 0;
      var row = node('div', 'census-trend-row');
      var label = node('span', 'census-trend-label', item.label);
      var track = node('div', 'census-trend-track');
      var bar = node('div', 'census-trend-bar');
      var countEl = node('span', 'census-trend-count', String(count));

      bar.style.width = count > 0 ? Math.round(count / max * 100) + '%' : '0';
      track.appendChild(bar);
      row.appendChild(label);
      row.appendChild(track);
      row.appendChild(countEl);
      rows.appendChild(row);
    });
  }

  function render() {
    var root = document.getElementById('census-site-kpis');
    if (!root) return;

    var data = readData();
    if (!data || typeof data !== 'object') {
      root.textContent = '';
      renderLatest(null);
      renderTrend(null);
      return;
    }

    renderKpis(root, data);
    renderLatest(data);
    renderTrend(data);
  }

  function init() {
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  document.addEventListener('pjax:complete', init);
})();
