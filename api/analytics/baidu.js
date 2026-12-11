'use strict';

/**
 * api/analytics/baidu.js —— 百度统计同源代理（Vercel Serverless Function）
 *
 * 浏览器只请求本站 /api/analytics/baidu?method=...&start_date=...&end_date=...&metrics=...
 * access_token 与 site_id 留在服务端环境变量：
 *   BAIDU_ACCESS_TOKEN  百度统计 access_token
 *   BAIDU_SITE_ID       百度统计站点 ID
 *
 * 不把 Token 写进 source/js/census.js，避免 F12 直接看到。
 */

const UPSTREAM = 'https://api.baidu.com/json/tongji/v1/ReportService/getData';
const ALLOWED_METHODS = new Set([
  'overview/getDistrictRpt',
  'visit/district/a',
  'trend/time/a',
  'source/all/a'
]);
const ALLOWED_METRICS = new Set(['pv_count', 'visitor_count']);

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readParams(req) {
  const url = new URL(req.url || '/', 'http://localhost');
  return {
    method: String(url.searchParams.get('method') || '').trim(),
    startDate: String(url.searchParams.get('start_date') || '').trim(),
    endDate: String(url.searchParams.get('end_date') || '').trim(),
    metrics: String(url.searchParams.get('metrics') || '').trim()
  };
}

function validate(params) {
  if (!ALLOWED_METHODS.has(params.method)) return 'method 不允许：' + params.method;
  if (!ALLOWED_METRICS.has(params.metrics)) return 'metrics 不允许：' + params.metrics;
  if (!/^\d{8}$/.test(params.startDate) || !/^\d{8}$/.test(params.endDate)) return '日期格式必须为 YYYYMMDD';
  return '';
}

function normalizeBaidu(json) {
  if (!json || typeof json !== 'object') return { error_code: 'UPSTREAM', error_msg: '百度统计返回格式异常' };
  if (json.result && Array.isArray(json.result.items)) return json;

  const record = Array.isArray(json.body && json.body.data) ? json.body.data[0] : null;
  if (record && record.result && Array.isArray(record.result.items)) {
    return { result: record.result, upstream: { status: record.status, msg: record.msg || record.errmsg || '' } };
  }
  return json;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error_code: 'METHOD', error_msg: '只接受 GET。' });
    return;
  }

  const token = String(process.env.BAIDU_ACCESS_TOKEN || '').trim();
  const siteId = String(process.env.BAIDU_SITE_ID || '').trim();
  if (!token || !siteId) {
    sendJson(res, 503, {
      error_code: 'NOT_CONFIGURED',
      error_msg: '百度统计未配置：服务端缺少 BAIDU_ACCESS_TOKEN / BAIDU_SITE_ID'
    });
    return;
  }

  const params = readParams(req);
  const invalid = validate(params);
  if (invalid) {
    sendJson(res, 400, { error_code: 'BAD_REQUEST', error_msg: invalid });
    return;
  }

  const payload = {
    header: { accessToken: token, account_type: 1 },
    body: {
      site_id: siteId,
      start_date: params.startDate,
      end_date: params.endDate,
      metrics: params.metrics,
      method: params.method
    }
  };

  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store'
    });
  } catch (error) {
    sendJson(res, 502, { error_code: 'UPSTREAM_NETWORK', error_msg: '连接百度统计失败：' + String(error && error.message || error).slice(0, 160) });
    return;
  }

  const text = await upstream.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    res.statusCode = upstream.ok ? 502 : upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(text || JSON.stringify({ error_code: 'UPSTREAM', error_msg: '百度统计返回非 JSON' }));
    return;
  }

  res.statusCode = upstream.ok ? 200 : upstream.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(normalizeBaidu(json)));
};

module.exports.config = { maxDuration: 30 };
