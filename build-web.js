'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT_DIR = __dirname;
const DB_PATH = path.join(ROOT_DIR, 'quotes.db');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DIST_DIR = path.join(ROOT_DIR, 'web-dist');
const DATA_DIR = path.join(DIST_DIR, 'data');
const ZIP_NAME = '한문장서재_웹배포용.zip';
const ZIP_PATH = path.join(ROOT_DIR, ZIP_NAME);

if (!fs.existsSync(DB_PATH)) {
  console.error('[ERROR] quotes.db not found');
  process.exit(1);
}

console.log('1) quotes.db에서 웹 배포용 경량 JSON 데이터를 추출합니다...');
const db = new DatabaseSync(DB_PATH, { readOnly: true });

const statsRow = db.prepare(`
  SELECT
    COUNT(*) AS total,
    SUM(CASE WHEN content_type = '명언' THEN 1 ELSE 0 END) AS quote_count,
    SUM(CASE WHEN content_type = '좋은 글' THEN 1 ELSE 0 END) AS essay_count,
    SUM(CASE WHEN quote_en IS NOT NULL AND quote_en != '' THEN 1 ELSE 0 END) AS en_count,
    SUM(CASE WHEN explanation IS NOT NULL AND explanation != '' THEN 1 ELSE 0 END) AS expl_count
  FROM quotes
`).get();

const authors = db.prepare('SELECT id, name FROM authors ORDER BY id ASC').all();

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
  if (node.level === 1) level1.push(node);
  else if (byId.has(node.parent_id)) byId.get(node.parent_id).children.push(node);
}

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

const topAuthors = db.prepare(`
  SELECT a.id, a.name, COUNT(q.id) AS count
  FROM authors a
  JOIN quotes q ON q.author_id = a.id
  WHERE a.name != '작자 미상'
  GROUP BY a.id
  ORDER BY count DESC
  LIMIT 30
`).all();

// Deterministic daily pool identical to server.js
const poolRows = db.prepare(`
  SELECT id FROM quotes
  WHERE content_type = '명언'
    AND length(quote) BETWEEN 12 AND 220
  ORDER BY id ASC
`).all();
const dailyPool = poolRows.map((r) => r.id);
let seed = 20261221;
function nextRand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
}
for (let i = dailyPool.length - 1; i > 0; i--) {
  const j = Math.floor(nextRand() * (i + 1));
  [dailyPool[i], dailyPool[j]] = [dailyPool[j], dailyPool[i]];
}

const quotesRows = db.prepare(`
  SELECT id, quote, quote_en, explanation, original_topics, author_id, category_id
  FROM quotes
  WHERE content_type = '명언'
  ORDER BY id ASC
`).all();

const essaysRows = db.prepare(`
  SELECT id, title, quote, original_topics, author_id, category_id
  FROM quotes
  WHERE content_type = '좋은 글'
  ORDER BY id ASC
`).all();

const metaPayload = {
  stats: {
    total: statsRow.total,
    quoteCount: statsRow.quote_count,
    essayCount: statsRow.essay_count,
    enCount: statsRow.en_count,
    explCount: statsRow.expl_count,
    authorCount: authors.length,
    c1Count: level1.length,
    c2Count: level1.reduce((acc, c) => acc + c.children.length, 0),
    c3Count: level1.reduce((acc, c) => acc + c.children.reduce((a, b) => a + b.children.length, 0), 0),
  },
  categories: level1,
  topTags,
  topAuthors,
  dailyPool,
  authors: authors.map((a) => [a.id, a.name]),
};

const quotesPayload = quotesRows.map((r) => [
  r.id,
  r.quote,
  r.quote_en || '',
  r.explanation || '',
  r.original_topics || '',
  r.author_id,
  r.category_id,
]);

const essaysPayload = essaysRows.map((r) => [
  r.id,
  r.title || '',
  r.quote,
  r.original_topics || '',
  r.author_id,
  r.category_id,
]);

// Prepare clean dist directory
fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

fs.writeFileSync(path.join(DATA_DIR, 'meta.json'), JSON.stringify(metaPayload), 'utf8');
fs.writeFileSync(path.join(DATA_DIR, 'quotes.json'), JSON.stringify(quotesPayload), 'utf8');
fs.writeFileSync(path.join(DATA_DIR, 'essays.json'), JSON.stringify(essaysPayload), 'utf8');

console.log('2) 정적 웹 파일(HTML/CSS/JS)을 패키징합니다...');
// Build static index.html with relative paths + static-api.js injected before app.js
let indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
indexHtml = indexHtml
  .replace('href="/styles.css"', 'href="./styles.css"')
  .replace('<script src="/app.js"></script>', '<script src="./static-api.js"></script>\n  <script src="./app.js"></script>');
fs.writeFileSync(path.join(DIST_DIR, 'index.html'), indexHtml, 'utf8');

fs.copyFileSync(path.join(PUBLIC_DIR, 'styles.css'), path.join(DIST_DIR, 'styles.css'));
fs.copyFileSync(path.join(PUBLIC_DIR, 'app.js'), path.join(DIST_DIR, 'app.js'));
fs.copyFileSync(path.join(ROOT_DIR, 'static-api.js'), path.join(DIST_DIR, 'static-api.js'));

const readmeText = `============================================================
  한 문장 서재 · 웹 배포 패키지 안내
============================================================

이 폴더(ZIP 파일)는 별도 서버나 DB 설치 없이 그대로 업로드하여
웹에 배포할 수 있는 100% 정적 웹 앱입니다.

[가장 쉬운 무료 배포 방법 3가지]

1. Netlify Drop (가장 빠름 · 10초 완성)
   - https://app.netlify.com/drop 접속
   - 이 ZIP 파일(또는 압축 해제한 폴더)을 화면에 드래그 앤 드롭하면
     즉시 https://... 주소로 배포됩니다.

2. Cloudflare Pages (무료 · 무제한 트래픽)
   - Cloudflare 대시보드 -> Workers & Pages -> Create -> Pages -> Direct Upload
   - 이 ZIP 파일을 그대로 업로드하면 배포 완료!

3. GitHub Pages / Vercel / 일반 웹호스팅(카페24 등)
   - ZIP 압축을 푼 내용물(index.html, styles.css, app.js, static-api.js, data/)을
     웹 루트 폴더에 그대로 업로드하세요.

[참고]
- 총 ${statsRow.total.toLocaleString()}편의 명언/좋은 글이 data/ 폴더에 경량 JSON으로 내장되어 있습니다.
- 방문자의 '내 서재(즐겨찾기 및 한 줄 메모)'는 각 사용자의 브라우저(localStorage)에 안전하게 저장됩니다.
- 주의: 파일 탐색기에서 index.html을 직접 더블클릭(file://)하면 브라우저 보안 정책(CORS)으로
  data/*.json 로드가 차단되므로 반드시 웹 호스팅 또는 로컬 웹서버를 통해 열어주세요.
`;
fs.writeFileSync(path.join(DIST_DIR, 'README_배포안내.txt'), readmeText, 'utf8');

console.log(`3) ${ZIP_NAME} 압축 파일을 생성합니다...`);
if (fs.existsSync(ZIP_PATH)) fs.unlinkSync(ZIP_PATH);

// Build ZIP with POSIX forward-slash entry paths so Linux/macOS/Netlify/Cloudflare unzip cleanly
const psZipScript = `
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dist = [System.IO.Path]::GetFullPath('${DIST_DIR.replace(/'/g, "''")}')
$zipPath = [System.IO.Path]::GetFullPath('${ZIP_PATH.replace(/'/g, "''")}')
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -Path $dist -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($dist.Length).TrimStart('\\', '/').Replace('\\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $zip.Dispose()
}
`;
execFileSync('powershell.exe', ['-NoProfile', '-Command', psZipScript], { stdio: 'inherit' });

const zipSizeMb = (fs.statSync(ZIP_PATH).size / 1024 / 1024).toFixed(2);
console.log(`\n✅ 완료! ${ZIP_PATH} (${zipSizeMb} MB)\n`);
