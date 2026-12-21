'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3456;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const ROOT_DIR = __dirname;
const DB_PATH = path.join(ROOT_DIR, 'quotes.db');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const USER_DATA_PATH = path.join(ROOT_DIR, 'user_data.json');
const WEB_ZIP_NAME = '한문장서재_웹배포용.zip';
const WEB_ZIP_PATH = path.join(ROOT_DIR, WEB_ZIP_NAME);

if (!fs.existsSync(DB_PATH)) {
  console.error(`[ERROR] quotes.db not found at ${DB_PATH}`);
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });

// ---------------------------------------------------------------------------
// Precompute taxonomy, popular tags, stats, and daily quote pool at startup
// ---------------------------------------------------------------------------
function buildMetadata() {
  const stats = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN content_type = '명언' THEN 1 ELSE 0 END) AS quote_count,
      SUM(CASE WHEN content_type = '좋은 글' THEN 1 ELSE 0 END) AS essay_count,
      SUM(CASE WHEN quote_en IS NOT NULL AND quote_en != '' THEN 1 ELSE 0 END) AS en_count,
      SUM(CASE WHEN explanation IS NOT NULL AND explanation != '' THEN 1 ELSE 0 END) AS expl_count
    FROM quotes
  `).get();

  const authorCount = db.prepare('SELECT COUNT(*) AS c FROM authors').get().c;

  // Build 3-level category tree with accurate counts
  const rawCats = db.prepare(`
    SELECT c.id, c.level, c.name, c.parent_id, c.keywords,
           CASE WHEN c.level = 3 THEN (SELECT COUNT(*) FROM quotes q WHERE q.category_id = c.id) ELSE 0 END AS direct_count
    FROM categories c
    ORDER BY c.level ASC, c.id ASC
  `).all();

  const byId = new Map();
  for (const row of rawCats) {
    byId.set(row.id, {
      id: row.id,
      level: row.level,
      name: row.name,
      parent_id: row.parent_id,
      keywords: row.keywords || '',
      count: row.direct_count,
      children: [],
    });
  }

  const level1 = [];
  for (const node of byId.values()) {
    if (node.level === 1) {
      level1.push(node);
    } else if (byId.has(node.parent_id)) {
      byId.get(node.parent_id).children.push(node);
    }
  }

  // Roll up counts from level 3 -> level 2 -> level 1 and sort by count desc
  for (const c1 of level1) {
    let sum1 = 0;
    for (const c2 of c1.children) {
      c2.children.sort((a, b) => b.count - a.count);
      const sum2 = c2.children.reduce((acc, c3) => acc + c3.count, 0);
      c2.count = sum2;
      sum1 += sum2;
    }
    c1.children.sort((a, b) => b.count - a.count);
    c1.count = sum1;
  }
  level1.sort((a, b) => b.count - a.count);

  // Compute top tags from original_topics
  const topicRows = db.prepare(`SELECT original_topics FROM quotes WHERE original_topics IS NOT NULL AND original_topics != ''`).all();
  const tagCounts = new Map();
  for (const r of topicRows) {
    for (const part of r.original_topics.split(',')) {
      const t = part.trim();
      if (t) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([name, count]) => ({ name, count }));

  // Top authors (excluding '작자 미상' from top-featured list, though searchable)
  const topAuthors = db.prepare(`
    SELECT a.id, a.name, COUNT(q.id) AS count
    FROM authors a
    JOIN quotes q ON q.author_id = a.id
    WHERE a.name != '작자 미상'
    GROUP BY a.id
    ORDER BY count DESC
    LIMIT 30
  `).all();

  // Daily quote pool: crisp, high-impact quotes (명언, 15~220 chars) shuffled deterministically
  const poolRows = db.prepare(`
    SELECT id FROM quotes
    WHERE content_type = '명언'
      AND length(quote) BETWEEN 12 AND 220
    ORDER BY id ASC
  `).all();
  const dailyPool = poolRows.map((r) => r.id);

  // Deterministic Fisher-Yates shuffle with fixed seed so every day gets a distinct, well-mixed quote
  let seed = 20261221;
  function nextRand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  }
  for (let i = dailyPool.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [dailyPool[i], dailyPool[j]] = [dailyPool[j], dailyPool[i]];
  }

  return {
    stats: {
      total: stats.total,
      quoteCount: stats.quote_count,
      essayCount: stats.essay_count,
      enCount: stats.en_count,
      explCount: stats.expl_count,
      authorCount,
      c1Count: level1.length,
      c2Count: level1.reduce((acc, c) => acc + c.children.length, 0),
      c3Count: level1.reduce((acc, c) => acc + c.children.reduce((a, b) => a + b.children.length, 0), 0),
    },
    categories: level1,
    topTags,
    topAuthors,
    dailyPool,
  };
}

const META = buildMetadata();

// ---------------------------------------------------------------------------
// User data persistence (bookmarks & memos in user_data.json)
// ---------------------------------------------------------------------------
function loadUserData() {
  try {
    if (fs.existsSync(USER_DATA_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(USER_DATA_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.bookmarks) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('[WARN] Failed to load user_data.json:', err.message);
  }
  return { bookmarks: {} };
}

function saveUserData(data) {
  fs.writeFileSync(USER_DATA_PATH, JSON.stringify(data, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------
const BASE_SELECT = `
  SELECT
    q.id,
    q.quote,
    q.quote_en,
    q.title,
    q.explanation,
    q.content_type,
    q.original_topics,
    q.classified_by,
    a.id AS author_id,
    a.name AS author,
    c1.id AS c1_id,
    c1.name AS c1_name,
    c2.id AS c2_id,
    c2.name AS c2_name,
    c3.id AS c3_id,
    c3.name AS c3_name,
    s.file_name AS source_file
  FROM quotes q
  JOIN categories c3 ON c3.id = q.category_id
  JOIN categories c2 ON c2.id = c3.parent_id
  JOIN categories c1 ON c1.id = c2.parent_id
  JOIN authors a ON a.id = q.author_id
  JOIN sources s ON s.id = q.source_id
`;

function formatQuoteRow(row) {
  if (!row) return null;
  const tags = row.original_topics
    ? row.original_topics.split(',').map((t) => t.trim()).filter(Boolean)
    : [];
  return {
    id: row.id,
    quote: row.quote,
    quoteEn: row.quote_en || null,
    title: row.title || null,
    explanation: row.explanation || null,
    contentType: row.content_type,
    tags,
    authorId: row.author_id,
    author: row.author,
    c1Id: row.c1_id,
    c1Name: row.c1_name,
    c2Id: row.c2_id,
    c2Name: row.c2_name,
    c3Id: row.c3_id,
    c3Name: row.c3_name,
    sourceFile: row.source_file,
  };
}

function getQuoteById(id) {
  const row = db.prepare(`${BASE_SELECT} WHERE q.id = ?`).get(id);
  return formatQuoteRow(row);
}

function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateToDayNumber(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utcMs = Date.UTC(y, m - 1, d);
  if (Number.isNaN(utcMs)) return null;
  // Verify valid calendar date (e.g., reject 2026-02-31)
  const check = new Date(utcMs);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return Math.floor(utcMs / 86400000);
}

function getDailyQuoteForDate(dateStr, c1Id) {
  const dayNum = dateToDayNumber(dateStr);
  if (dayNum === null) return null;

  if (c1Id) {
    const ids = db.prepare(`
      SELECT q.id FROM quotes q
      JOIN categories c3 ON c3.id = q.category_id
      JOIN categories c2 ON c2.id = c3.parent_id
      WHERE c2.parent_id = ? AND q.content_type = '명언' AND length(q.quote) BETWEEN 12 AND 220
      ORDER BY q.id ASC
    `).all(c1Id).map((r) => r.id);
    if (ids.length === 0) return null;
    // Spread index cleanly across the category
    const idx = (((dayNum * 2654435761) >>> 0) % ids.length);
    return getQuoteById(ids[idx]);
  }

  const pool = META.dailyPool;
  const idx = ((dayNum % pool.length) + pool.length) % pool.length;
  return getQuoteById(pool[idx]);
}

function buildWhereClause(params) {
  const conditions = [];
  const bindings = [];

  if (params.c3) {
    conditions.push('c3.id = ?');
    bindings.push(Number(params.c3));
  } else if (params.c2) {
    conditions.push('c2.id = ?');
    bindings.push(Number(params.c2));
  } else if (params.c1) {
    conditions.push('c1.id = ?');
    bindings.push(Number(params.c1));
  }

  if (params.type && (params.type === '명언' || params.type === '좋은 글')) {
    conditions.push('q.content_type = ?');
    bindings.push(params.type);
  }

  if (params.hasEn === '1' || params.hasEn === 'true') {
    conditions.push("(q.quote_en IS NOT NULL AND q.quote_en != '')");
  }

  if (params.hasExpl === '1' || params.hasExpl === 'true') {
    conditions.push("(q.explanation IS NOT NULL AND q.explanation != '')");
  }

  if (params.author) {
    conditions.push('a.name LIKE ?');
    bindings.push(`%${params.author.trim()}%`);
  }

  if (params.authorExact) {
    conditions.push('a.name = ?');
    bindings.push(params.authorExact.trim());
  }

  if (params.tag) {
    const t = params.tag.trim();
    if (t) {
      conditions.push("(q.original_topics LIKE ? OR c3.name LIKE ? OR c3.keywords LIKE ?)");
      bindings.push(`%${t}%`, `%${t}%`, `%${t}%`);
    }
  }

  if (params.q) {
    const terms = params.q.trim().split(/\s+/).filter(Boolean).slice(0, 6);
    for (const term of terms) {
      const like = `%${term}%`;
      conditions.push(`(
        q.quote LIKE ?
        OR IFNULL(q.quote_en, '') LIKE ?
        OR IFNULL(q.title, '') LIKE ?
        OR IFNULL(q.explanation, '') LIKE ?
        OR IFNULL(q.original_topics, '') LIKE ?
        OR a.name LIKE ?
        OR c1.name LIKE ?
        OR c2.name LIKE ?
        OR c3.name LIKE ?
      )`);
      bindings.push(like, like, like, like, like, like, like, like, like);
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, bindings };
}

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  let cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  cleanPath = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, cleanPath);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

// ---------------------------------------------------------------------------
// Route Handler
// ---------------------------------------------------------------------------
async function handleRequest(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = decodeURIComponent(urlObj.pathname);
  const method = req.method || 'GET';

  try {
    // API: Download static web deployment ZIP
    if (method === 'GET' && pathname === '/api/download-web-zip') {
      if (!fs.existsSync(WEB_ZIP_PATH)) {
        execFileSync(process.execPath, [path.join(ROOT_DIR, 'build-web.js')], { cwd: ROOT_DIR });
      }
      const stat = fs.statSync(WEB_ZIP_PATH);
      const encodedName = encodeURIComponent(WEB_ZIP_NAME);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="daily-quotes-web.zip"; filename*=UTF-8''${encodedName}`,
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(WEB_ZIP_PATH).pipe(res);
      return;
    }

    // API: Metadata (stats, 3-level taxonomy, top tags, top authors)
    if (method === 'GET' && pathname === '/api/meta') {
      return sendJson(res, 200, {
        stats: META.stats,
        categories: META.categories,
        topTags: META.topTags,
        topAuthors: META.topAuthors,
        today: getLocalDateString(),
      });
    }

    // API: Daily quote
    if (method === 'GET' && pathname === '/api/daily') {
      const dateStr = urlObj.searchParams.get('date') || getLocalDateString();
      const c1 = urlObj.searchParams.get('c1') ? Number(urlObj.searchParams.get('c1')) : null;
      const quote = getDailyQuoteForDate(dateStr, c1);
      if (!quote) {
        return sendJson(res, 400, { error: '유효하지 않은 날짜이거나 해당하는 명언이 없습니다.' });
      }

      // Also provide a 7-day strip centered/leading up to requested date
      const baseDay = dateToDayNumber(dateStr);
      const recentDays = [];
      for (let offset = -3; offset <= 3; offset++) {
        const d = new Date((baseDay + offset) * 86400000);
        const ds = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        const q = getDailyQuoteForDate(ds, c1);
        if (q) {
          recentDays.push({
            date: ds,
            id: q.id,
            preview: q.quote.length > 42 ? q.quote.slice(0, 42) + '…' : q.quote,
            author: q.author,
            c1Name: q.c1Name,
          });
        }
      }

      return sendJson(res, 200, {
        date: dateStr,
        today: getLocalDateString(),
        quote,
        recentDays,
      });
    }

    // API: Random quote (optionally filtered)
    if (method === 'GET' && pathname === '/api/random') {
      const params = Object.fromEntries(urlObj.searchParams.entries());
      // Default to 명언 unless user explicitly requests 좋은 글 or all
      if (!params.type) params.type = '명언';
      if (params.type === 'all') delete params.type;

      const { whereSql, bindings } = buildWhereClause(params);
      const countRow = db.prepare(`
        SELECT COUNT(*) AS c
        FROM quotes q
        JOIN categories c3 ON c3.id = q.category_id
        JOIN categories c2 ON c2.id = c3.parent_id
        JOIN categories c1 ON c1.id = c2.parent_id
        JOIN authors a ON a.id = q.author_id
        ${whereSql}
      `).get(...bindings);

      if (!countRow || countRow.c === 0) {
        return sendJson(res, 404, { error: '조건에 맞는 명언이 없습니다.' });
      }
      const offset = Math.floor(Math.random() * countRow.c);
      const row = db.prepare(`${BASE_SELECT} ${whereSql} LIMIT 1 OFFSET ?`).get(...bindings, offset);
      return sendJson(res, 200, { quote: formatQuoteRow(row), poolSize: countRow.c });
    }

    // API: Search & Filter quotes
    if (method === 'GET' && pathname === '/api/quotes') {
      const params = Object.fromEntries(urlObj.searchParams.entries());
      const page = Math.max(1, Number(params.page) || 1);
      const limit = Math.min(60, Math.max(1, Number(params.limit) || 24));
      const offset = (page - 1) * limit;

      const { whereSql, bindings } = buildWhereClause(params);

      const total = db.prepare(`
        SELECT COUNT(*) AS c
        FROM quotes q
        JOIN categories c3 ON c3.id = q.category_id
        JOIN categories c2 ON c2.id = c3.parent_id
        JOIN categories c1 ON c1.id = c2.parent_id
        JOIN authors a ON a.id = q.author_id
        ${whereSql}
      `).get(...bindings).c;

      let orderSql = 'ORDER BY q.id ASC';
      switch (params.sort) {
        case 'short':
          orderSql = 'ORDER BY length(q.quote) ASC, q.id ASC';
          break;
        case 'long':
          orderSql = 'ORDER BY length(q.quote) DESC, q.id ASC';
          break;
        case 'author':
          orderSql = 'ORDER BY a.name ASC, q.id ASC';
          break;
        case 'random':
          orderSql = 'ORDER BY RANDOM()';
          break;
        default:
          // Prioritize quotes with English or explanation slightly when searching, otherwise stable id order
          orderSql = 'ORDER BY q.id ASC';
      }

      const rows = db.prepare(`
        ${BASE_SELECT}
        ${whereSql}
        ${orderSql}
        LIMIT ? OFFSET ?
      `).all(...bindings, limit, offset);

      return sendJson(res, 200, {
        items: rows.map(formatQuoteRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    // API: Single quote detail + related quotes
    const detailMatch = /^\/api\/quotes\/(\d+)$/.exec(pathname);
    if (method === 'GET' && detailMatch) {
      const id = Number(detailMatch[1]);
      const quote = getQuoteById(id);
      if (!quote) {
        return sendJson(res, 404, { error: '명언을 찾을 수 없습니다.' });
      }
      const relatedRows = db.prepare(`
        ${BASE_SELECT}
        WHERE q.id != ? AND (q.category_id = ? OR (q.author_id = ? AND a.name != '작자 미상'))
        ORDER BY CASE WHEN q.category_id = ? THEN 0 ELSE 1 END, RANDOM()
        LIMIT 4
      `).all(id, quote.c3Id, quote.authorId, quote.c3Id);

      return sendJson(res, 200, {
        quote,
        related: relatedRows.map(formatQuoteRow),
      });
    }

    // API: Author search
    if (method === 'GET' && pathname === '/api/authors') {
      const q = (urlObj.searchParams.get('q') || '').trim();
      const rows = q
        ? db.prepare(`
            SELECT a.id, a.name, COUNT(q.id) AS count
            FROM authors a
            JOIN quotes q ON q.author_id = a.id
            WHERE a.name LIKE ?
            GROUP BY a.id
            ORDER BY count DESC, a.name ASC
            LIMIT 25
          `).all(`%${q}%`)
        : META.topAuthors;
      return sendJson(res, 200, { authors: rows });
    }

    // API: Bookmarks (GET / POST / DELETE)
    if (pathname === '/api/bookmarks') {
      if (method === 'GET') {
        const userData = loadUserData();
        const entries = Object.entries(userData.bookmarks);
        const items = [];
        for (const [idStr, meta] of entries) {
          const q = getQuoteById(Number(idStr));
          if (q) {
            items.push({
              ...q,
              savedAt: meta.savedAt,
              memo: meta.memo || '',
            });
          }
        }
        items.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
        return sendJson(res, 200, { items, map: userData.bookmarks });
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) {
          return sendJson(res, 400, { error: '올바른 명언 ID가 필요합니다.' });
        }
        const q = getQuoteById(id);
        if (!q) {
          return sendJson(res, 404, { error: '명언을 찾을 수 없습니다.' });
        }
        const userData = loadUserData();
        const existing = userData.bookmarks[String(id)];
        userData.bookmarks[String(id)] = {
          savedAt: existing?.savedAt || new Date().toISOString(),
          memo: typeof body.memo === 'string' ? body.memo.slice(0, 1000) : (existing?.memo || ''),
        };
        saveUserData(userData);
        return sendJson(res, 200, { ok: true, id, entry: userData.bookmarks[String(id)] });
      }
    }

    const bookmarkDeleteMatch = /^\/api\/bookmarks\/(\d+)$/.exec(pathname);
    if (method === 'DELETE' && bookmarkDeleteMatch) {
      const idStr = bookmarkDeleteMatch[1];
      const userData = loadUserData();
      delete userData.bookmarks[idStr];
      saveUserData(userData);
      return sendJson(res, 200, { ok: true, id: Number(idStr) });
    }

    // Static files
    if (method === 'GET') {
      return serveStatic(pathname, res);
    }

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
  } catch (err) {
    console.error('[ERROR]', err);
    sendJson(res, 500, { error: '서버 내부 오류가 발생했습니다.', detail: err.message });
  }
}

const server = http.createServer(handleRequest);
server.listen(PORT, HOST, () => {
  console.log(`\n✨ 한 문장 서재 (명언 앱) 서버가 실행되었습니다!`);
  console.log(`   주소: http://${HOST}:${PORT}`);
  console.log(`   DB  : ${META.stats.total.toLocaleString()}개의 명언/좋은 글 · ${META.stats.authorCount.toLocaleString()}명의 저자 · ${META.stats.c3Count}개 소분류\n`);
});
