'use strict';

/**
 * 构建期把 source/fonts、source/my/img、source/assets 同步到 Bitiful S3 桶。
 *
 * 性能策略：
 * - 桶内维护 _static-manifest.json，记录上次同步对象的 MD5、大小和元数据；
 *   未变化对象不再逐个 HEAD/PUT Bitiful，避免每次构建都串行打几十个远程请求。
 * - 仅变更对象才 HEAD 校验，必要时 PUT；变更对象用小并发处理。
 * - 删除候选来自清单中“上次同步存在、本次本地缺失”的 key，不再每次 List 整个桶。
 * - 远程删除仍只作用于 fonts/、my/img/、assets/ 三个前缀。
 *
 * Vercel 环境变量：
 *   BITIFUL_ACCESS_KEY    Bitiful 子账户 AccessKey
 *   BITIFUL_SECRET_KEY     Bitiful 子账户 SecretKey
 *   BITIFUL_BUCKET         可选，默认 hshz-blog-static
 *   BITIFUL_ENDPOINT       可选，默认 https://s3.bitiful.net
 *   BITIFUL_REGION         可选，默认 cn-east-1
 *   BITIFUL_PRUNE          可选，默认开启；0/false/no/off 时保留桶内多余对象
 *   BITIFUL_CONCURRENCY    可选，HEAD/PUT 并发数，默认 5，最大 10
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
} = require('@aws-sdk/client-s3');

const BASE = path.join(__dirname, '..');
const BUCKET = process.env.BITIFUL_BUCKET || 'hshz-blog-static';
const ENDPOINT = process.env.BITIFUL_ENDPOINT || 'https://s3.bitiful.net';
const REGION = process.env.BITIFUL_REGION || 'cn-east-1';
const PRUNE = !['0', 'false', 'no', 'off'].includes(String(process.env.BITIFUL_PRUNE || '1').toLowerCase());
const SYNC_CONCURRENCY = Math.max(1, Math.min(10, Number(process.env.BITIFUL_CONCURRENCY) || 5));
const MANIFEST_KEY = '_static-manifest.json';
const MANIFEST_CONTENT_TYPE = 'application/json; charset=utf-8';
const MANIFEST_CACHE_CONTROL = 'no-cache';

const SYNC_PREFIXES = [
  {
    local: path.join(BASE, 'source', 'fonts'),
    key: 'fonts',
    cacheControl: 'public, max-age=31536000, immutable',
  },
  {
    local: path.join(BASE, 'source', 'my', 'img'),
    key: 'my/img',
    cacheControl: 'public, max-age=2592000, stale-while-revalidate=604800',
  },
  {
    local: path.join(BASE, 'source', 'assets'),
    key: 'assets',
    cacheControl: 'public, max-age=2592000, stale-while-revalidate=604800',
  },
];

const MIME_TYPES = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.cur': 'image/x-icon',
  '.ico': 'image/x-icon',
};

function isConfigured() {
  return Boolean(process.env.BITIFUL_ACCESS_KEY && process.env.BITIFUL_SECRET_KEY);
}

function walkFiles(dir, rootDir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(fullPath, rootDir));
    } else {
      out.push({
        fullPath,
        relative: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
      });
    }
  }
  return out;
}

function md5Hex(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

function md5Base64(buffer) {
  return crypto.createHash('md5').update(buffer).digest('base64');
}

function objectMetadata(file, key, cacheControl) {
  const ext = path.extname(file.relative).toLowerCase();
  return {
    Key: key,
    ContentType: MIME_TYPES[ext] || 'application/octet-stream',
    CacheControl: cacheControl,
    ContentDisposition: 'inline',
  };
}

function metadataFields(metadata) {
  return {
    CacheControl: metadata.CacheControl,
    ContentType: metadata.ContentType,
    ContentDisposition: metadata.ContentDisposition,
  };
}

function sameMetadata(localMeta, remoteMeta) {
  return Object.keys(localMeta).every(
    (name) => String(localMeta[name] || '') === String(remoteMeta[name] || '')
  );
}

function manifestRecord(asset) {
  return {
    md5: asset.md5,
    size: asset.size,
    contentType: asset.metadata.ContentType,
    cacheControl: asset.metadata.CacheControl,
    contentDisposition: asset.metadata.ContentDisposition,
  };
}

function sortedObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.keys(value).sort().reduce((acc, key) => {
    acc[key] = value[key];
    return acc;
  }, {});
}

function readResponseBody(body) {
  if (!body) return Promise.resolve(Buffer.alloc(0));
  if (Buffer.isBuffer(body)) return Promise.resolve(body);
  if (typeof body.transformToByteArray === 'function') {
    return body.transformToByteArray().then((bytes) => Buffer.from(bytes));
  }
  if (typeof body.on === 'function' && typeof body.pipe === 'function') {
    return new Promise((resolve, reject) => {
      const chunks = [];
      body.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      body.on('end', () => resolve(Buffer.concat(chunks)));
      body.on('error', reject);
    });
  }
  return Promise.reject(new Error('Unsupported S3 response body'));
}

async function fetchManifest(client) {
  try {
    const response = await client.send(
      new GetObjectCommand({ Bucket: BUCKET, Key: MANIFEST_KEY })
    );
    const body = await readResponseBody(response.Body);
    const parsed = JSON.parse(body.toString('utf8') || '{}');
    return parsed && parsed.objects && typeof parsed.objects === 'object' ? parsed : { objects: {} };
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    return { objects: {} };
  }
}

async function runLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) break;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function syncStaticAssets(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const configured = isConfigured();
  const client = configured
    ? new S3Client({
        endpoint: ENDPOINT,
        region: REGION,
        credentials: {
          accessKeyId: process.env.BITIFUL_ACCESS_KEY,
          secretAccessKey: process.env.BITIFUL_SECRET_KEY,
        },
      })
    : null;

  if (!configured && !dryRun) {
    return {
      configured: false,
      dryRun,
      bucket: BUCKET,
      files: 0,
      uploaded: 0,
      skipped: 0,
      deleted: 0,
      planned: [],
      deleteCandidates: [],
      prune: PRUNE,
      timing: {},
      manifestKeys: 0,
    };
  }

  const startedAt = Date.now();
  const timing = {
    collect: 0,
    manifest: 0,
    remote: 0,
    prune: 0,
    manifestPut: 0,
    total: 0,
  };

  let uploaded = 0;
  let skipped = 0;
  let deleted = 0;
  let files = 0;
  const planned = [];
  const localAssets = [];
  const localKeys = new Set();

  const collectStartedAt = Date.now();
  for (const prefix of SYNC_PREFIXES) {
    const localFiles = walkFiles(prefix.local, prefix.local);

    for (const file of localFiles) {
      const key = `${prefix.key}/${file.relative}`;
      const body = fs.readFileSync(file.fullPath);
      const metadata = objectMetadata(file, key, prefix.cacheControl);
      const asset = {
        file,
        key,
        body,
        metadata,
        md5: md5Hex(body),
        size: body.length,
      };

      files += 1;
      localKeys.add(key);
      planned.push({ key, bytes: asset.size, ...metadata });
      localAssets.push(asset);
    }
  }
  timing.collect = Date.now() - collectStartedAt;

  if (dryRun) {
    timing.total = Date.now() - startedAt;
    return {
      configured,
      dryRun,
      bucket: BUCKET,
      files,
      uploaded,
      skipped,
      deleted,
      planned,
      deleteCandidates: [],
      prune: PRUNE,
      timing,
      manifestKeys: 0,
    };
  }

  let manifest = { objects: {} };
  const manifestStartedAt = Date.now();
  manifest = await fetchManifest(client);
  timing.manifest = Date.now() - manifestStartedAt;

  const manifestObjects = {};
  const remoteStartedAt = Date.now();
  await runLimit(localAssets, SYNC_CONCURRENCY, async (asset) => {
    const record = manifestRecord(asset);
    const previous = manifest.objects[asset.key];
    const cached =
      previous &&
      previous.md5 === record.md5 &&
      previous.size === record.size &&
      previous.contentType === record.contentType &&
      previous.cacheControl === record.cacheControl &&
      previous.contentDisposition === record.contentDisposition;

    if (cached) {
      skipped += 1;
      manifestObjects[asset.key] = record;
      return;
    }

    let remoteEtag = '';
    let remoteMeta = {};
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: BUCKET, Key: asset.key })
      );
      remoteEtag = String(head.ETag || '').replace(/^"|"$/g, '');
      remoteMeta = {
        CacheControl: head.CacheControl || '',
        ContentType: head.ContentType || '',
        ContentDisposition: head.ContentDisposition || '',
      };
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 404) throw error;
    }

    const localMeta = metadataFields(asset.metadata);
    if (remoteEtag === asset.md5 && sameMetadata(localMeta, remoteMeta)) {
      skipped += 1;
    } else {
      await client.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Body: asset.body,
          ContentMD5: md5Base64(asset.body),
          ...asset.metadata,
        })
      );
      uploaded += 1;
    }

    manifestObjects[asset.key] = record;
  });
  timing.remote = Date.now() - remoteStartedAt;

  const deleteCandidates = [];
  const pruneStartedAt = Date.now();
  if (PRUNE) {
    for (const key of Object.keys(manifest.objects || {})) {
      const isManagedPrefix = SYNC_PREFIXES.some((prefix) => key.startsWith(`${prefix.key}/`));
      if (!localKeys.has(key) && isManagedPrefix) deleteCandidates.push(key);
    }

    if (deleteCandidates.length) {
      for (let i = 0; i < deleteCandidates.length; i += 1000) {
        const batch = deleteCandidates.slice(i, i + 1000);
        await client.send(
          new DeleteObjectsCommand({
            Bucket: BUCKET,
            Delete: {
              Quiet: true,
              Objects: batch.map((Key) => ({ Key })),
            },
          })
        );
        deleted += batch.length;
      }
    }
  }
  timing.prune = Date.now() - pruneStartedAt;

  const previousObjects = manifest.objects || {};
  const manifestChanged =
    JSON.stringify(sortedObject(manifestObjects)) !== JSON.stringify(sortedObject(previousObjects));
  const manifestPutStartedAt = Date.now();
  if (manifestChanged) {
    const manifestBody = Buffer.from(
      JSON.stringify(
        {
          version: 1,
          bucket: BUCKET,
          updatedAt: new Date().toISOString(),
          objects: manifestObjects,
        },
        null,
        2
      ),
      'utf8'
    );
    await client.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: MANIFEST_KEY,
        Body: manifestBody,
        ContentType: MANIFEST_CONTENT_TYPE,
        CacheControl: MANIFEST_CACHE_CONTROL,
        ContentDisposition: 'inline',
        ContentMD5: md5Base64(manifestBody),
      })
    );
  }
  timing.manifestPut = Date.now() - manifestPutStartedAt;
  timing.total = Date.now() - startedAt;

  return {
    configured,
    dryRun,
    bucket: BUCKET,
    files,
    uploaded,
    skipped,
    deleted,
    planned,
    deleteCandidates,
    prune: PRUNE,
    timing,
    manifestChanged,
    manifestKeys: Object.keys(manifestObjects).length,
  };
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  syncStaticAssets({ dryRun })
    .then((result) => {
      if (!result.configured) {
        console.warn('[sync-bitiful] 未配置 BITIFUL_ACCESS_KEY / BITIFUL_SECRET_KEY，仅在本地 dry-run 列出计划文件，不会连接 Bitiful。');
        if (!dryRun) return;
      }

      if (dryRun) {
        console.log(`[sync-bitiful] dry-run：计划 ${result.files} 个文件，bucket=${result.bucket}，prune=${result.prune}`);
        for (const item of result.planned) {
          console.log(`  ${item.key} (${item.bytes} bytes, ${item.ContentType})`);
        }
        if (result.deleteCandidates.length) {
          console.log(`  将删除 ${result.deleteCandidates.length} 个远程对象：`);
          for (const key of result.deleteCandidates) console.log(`    - ${key}`);
        }
        return;
      }

      const t = result.timing || {};
      console.log(
        `[sync-bitiful] 完成：上传 ${result.uploaded}，跳过 ${result.skipped}，删除 ${result.deleted}，共 ${result.files}；` +
        `清单 ${result.manifestKeys} 项${result.manifestChanged ? '，已更新' : '，未变更'}；耗时 ${t.total || 0}ms（收集 ${t.collect || 0}，远程 ${t.remote || 0}，清理 ${t.prune || 0}，清单 ${t.manifestPut || 0}）。` +
        (result.deleteCandidates.length && !result.prune ? ` 待删除 ${result.deleteCandidates.length} 个（BITIFUL_PRUNE 未启用）。` : '')
      );
    })
    .catch((error) => {
      console.error('[sync-bitiful] 失败：', error.message);
      process.exit(1);
    });
}

module.exports = { isConfigured, syncStaticAssets };
