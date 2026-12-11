/* Cloudflare Pages Function —— /api/analytics/baidu 的同源百度统计代理 */

const UPSTREAM = 'https://api.baidu.com/json/tongji/v1/ReportService/getData';
const ALLOWED_METHODS = new Set([
  'overview/getDistrictRpt',
  'visit/district/a',
  'trend/time/a',
  'source/all/a'
]);
const ALLOWED_METRICS = new Set(['pv_count', 'visitor_count']);

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function paramsOf(request) {
  const url = new URL(request.url);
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

function normalizeBaidu(data) {
  if (!data || typeof data !== 'object') return { error_code: 'UPSTREAM', error_msg: '百度统计返回格式异常' };
  if (data.result && Array.isArray(data.result.items)) return data;

  const record = Array.isArray(data.body && data.body.data) ? data.body.data[0] : null;
  if (record && record.result && Array.isArray(record.result.items)) {
    return { result: record.result, upstream: { status: record.status, msg: record.msg || record.errmsg || '' } };
  }
  return data;
}

async function proxy(request, env) {
  const token = String((env && env.BAIDU_ACCESS_TOKEN) || '').trim();
  const siteId = String((env && env.BAIDU_SITE_ID) || '').trim();
  if (!token || !siteId) {
    return json({
      error_code: 'NOT_CONFIGURED',
      error_msg: '百度统计未配置：服务端缺少 BAIDU_ACCESS_TOKEN / BAIDU_SITE_ID'
    }, 503);
  }

  const params = paramsOf(request);
  const invalid = validate(params);
  if (invalid) return json({ error_code: 'BAD_REQUEST', error_msg: invalid }, 400);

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
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: request.signal
    });
  } catch (error) {
    return json({ error_code: 'UPSTREAM_NETWORK', error_msg: '连接百度统计失败：' + String(error && error.message || error).slice(0, 160) }, 502);
  }

  const text = await upstream.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return new Response(text || JSON.stringify({ error_code: 'UPSTREAM', error_msg: '百度统计返回非 JSON' }), {
      status: upstream.ok ? 502 : upstream.status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  return json(normalizeBaidu(data), upstream.ok ? 200 : upstream.status);
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: { allow: 'GET, HEAD, OPTIONS' } });
}

export async function onRequestGet(ctx) { return proxy(ctx.request, ctx.env); }
export async function onRequestHead(ctx) { return proxy(ctx.request, ctx.env); }
export function onRequest(ctx) {
  if (ctx.request.method === 'OPTIONS') return onRequestOptions();
  if (ctx.request.method === 'GET' || ctx.request.method === 'HEAD') return onRequestGet(ctx);
  return json({ error_code: 'METHOD', error_msg: '只接受 GET。' }, 405);
}
