'use strict';

/**
 * 构建期把 source/fonts、source/my/img、source/assets 同步到 Bitiful S3 桶。
 * Vercel 环境变量：
 *   BITIFUL_ACCESS_KEY    Bitiful 子账户 AccessKey
 *   BITIFUL_SECRET_KEY     Bitiful 子账户 SecretKey
 *   BITIFUL_BUCKET         可选，默认 hshz-blog-static
 *   BITIFUL_ENDPOINT       可选，默认 https://s3.bitiful.net
 *   BITIFUL_REGION         可选，默认 cn-east-1
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');

const BASE = path.join(__dirname, '..');
const BUCKET = process.env.BITIFUL_BUCKET || 'hshz-blog-static';
const ENDPOINT = process.env.BITIFUL_ENDPOINT || 'https://s3.bitiful.net';
const REGION = process.env.BITIFUL_REGION || 'cn-east-1';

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
    return { configured: false, dryRun, bucket: BUCKET, files: 0, uploaded: 0, skipped: 0, planned: [] };
  }

  let uploaded = 0;
  let skipped = 0;
  let files = 0;
  const planned = [];

  for (const prefix of SYNC_PREFIXES) {
    const localFiles = walkFiles(prefix.local, prefix.local);
    for (const file of localFiles) {
      const key = `${prefix.key}/${file.relative}`;
      const body = fs.readFileSync(file.fullPath);
      const metadata = objectMetadata(file, key, prefix.cacheControl);
      files += 1;
      planned.push({ key, bytes: body.length, ...metadata });

      if (dryRun) continue;

      let remoteEtag = '';
      let remoteMeta = {};
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
        remoteEtag = String(head.ETag || '').replace(/^"|"$/g, '');
        remoteMeta = {
          CacheControl: head.CacheControl || '',
          ContentType: head.ContentType || '',
          ContentDisposition: head.ContentDisposition || '',
        };
      } catch (error) {
        if (error.$metadata?.httpStatusCode !== 404) throw error;
      }

      const localMeta = {
        CacheControl: metadata.CacheControl,
        ContentType: metadata.ContentType,
        ContentDisposition: metadata.ContentDisposition,
      };
      const metadataMatch = Object.keys(localMeta).every(
        (name) => String(remoteMeta[name] || '') === String(localMeta[name] || '')
      );

      if (remoteEtag === md5Hex(body) && metadataMatch) {
        skipped += 1;
        continue;
      }

      await client.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Body: body,
          ContentMD5: md5Base64(body),
          ...metadata,
        })
      );
      uploaded += 1;
    }
  }

  return { configured, dryRun, bucket: BUCKET, files, uploaded, skipped, planned };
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
        console.log(`[sync-bitiful] dry-run：计划 ${result.files} 个文件，bucket=${result.bucket}`);
        for (const item of result.planned) {
          console.log(`  ${item.key} (${item.bytes} bytes, ${item.ContentType})`);
        }
        return;
      }
      console.log(`[sync-bitiful] 完成：上传 ${result.uploaded}，未变化跳过 ${result.skipped}，共 ${result.files}。`);
    })
    .catch((error) => {
      console.error('[sync-bitiful] 失败：', error.message);
      process.exit(1);
    });
}

module.exports = { isConfigured, syncStaticAssets };
