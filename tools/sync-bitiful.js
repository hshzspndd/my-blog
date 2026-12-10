'use strict';

/**
 * 构建期把 source/fonts、source/my/img、source/assets 同步到 Bitiful S3 桶。
 * Vercel 环境变量：
 *   BITIFUL_ACCESS_KEY    Bitiful 子账户 AccessKey
 *   BITIFUL_SECRET_KEY     Bitiful 子账户 SecretKey
 *   BITIFUL_BUCKET         可选，默认 hshz-blog-static
 *   BITIFUL_ENDPOINT       可选，默认 https://s3.bitiful.net
 *   BITIFUL_REGION         可选，默认 cn-east-1
 *   BITIFUL_PRUNE          可选，默认开启；0/false/no/off 时保留桶内多余对象
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} = require('@aws-sdk/client-s3');

const BASE = path.join(__dirname, '..');
const BUCKET = process.env.BITIFUL_BUCKET || 'hshz-blog-static';
const ENDPOINT = process.env.BITIFUL_ENDPOINT || 'https://s3.bitiful.net';
const REGION = process.env.BITIFUL_REGION || 'cn-east-1';
const PRUNE = !['0', 'false', 'no', 'off'].includes(String(process.env.BITIFUL_PRUNE || '1').toLowerCase());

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
    };
  }

  let uploaded = 0;
  let skipped = 0;
  let deleted = 0;
  let files = 0;
  const planned = [];
  const localKeysByPrefix = new Map();

  for (const prefix of SYNC_PREFIXES) {
    const localFiles = walkFiles(prefix.local, prefix.local);
    const localKeys = new Set(localFiles.map((file) => `${prefix.key}/${file.relative}`));
    localKeysByPrefix.set(prefix.key, localKeys);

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

  const deleteCandidates = [];
  if (configured) {
    for (const prefix of SYNC_PREFIXES) {
      const localKeys = localKeysByPrefix.get(prefix.key);
      let continuationToken;
      do {
        const list = await client.send(
          new ListObjectsV2Command({
            Bucket: BUCKET,
            Prefix: `${prefix.key}/`,
            ContinuationToken: continuationToken,
          })
        );
        for (const object of list.Contents || []) {
          if (!localKeys.has(object.Key)) deleteCandidates.push(object.Key);
        }
        continuationToken = list.NextContinuationToken;
      } while (continuationToken);
    }
  }

  if (deleteCandidates.length && PRUNE) {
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

  return { configured, dryRun, bucket: BUCKET, files, uploaded, skipped, deleted, planned, deleteCandidates, prune: PRUNE };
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
      console.log(
        `[sync-bitiful] 完成：上传 ${result.uploaded}，未变化跳过 ${result.skipped}，远程删除 ${result.deleted}，共 ${result.files}。` +
        (result.deleteCandidates.length && !result.prune ? ` 待删除 ${result.deleteCandidates.length} 个（BITIFUL_PRUNE 未启用）。` : '')
      );
    })
    .catch((error) => {
      console.error('[sync-bitiful] 失败：', error.message);
      process.exit(1);
    });
}

module.exports = { isConfigured, syncStaticAssets };
