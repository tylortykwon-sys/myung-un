(() => {
  'use strict';

  const STORAGE_KEY = 'hanmunjang_bookmarks_v1';

  let metaPromise = null;
  let quotesPromise = null;
  let essaysPromise = null;

  let META = null;
  let AUTHOR_MAP = new Map(); // authorId -> name
  let CAT_MAP = new Map(); // catId -> node
  let C3_PATH_MAP = new Map(); // c3Id -> { c1Id, c1Name, c2Id, c2Name, c3Id, c3Name, keywords }
  let QUOTES = [];
  let ESSAYS = [];
  let ALL_BY_ID = new Map();
  let ESSAYS_LOADED = false;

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
    const check = new Date(utcMs);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
      return null;
    }
    return Math.floor(utcMs / 86400000);
  }

  function hydrateQuote(tuple, isEssay) {
    // 명언 tuple: [id, quote, quoteEn, explanation, originalTopics, authorId, c3Id]
    // 좋은글 tuple: [id, title, quote, originalTopics, authorId, c3Id]
    const id = tuple[0];
    let title = null;
    let quote = '';
    let quoteEn = null;
    let explanation = null;
    let rawTopics = '';
    let authorId = 0;
    let c3Id = 0;

    if (!isEssay) {
      quote = tuple[1];
      quoteEn = tuple[2] || null;
      explanation = tuple[3] || null;
      rawTopics = tuple[4] || '';
      authorId = tuple[5];
      c3Id = tuple[6];
    } else {
      title = tuple[1] || null;
      quote = tuple[2];
      rawTopics = tuple[3] || '';
      authorId = tuple[4];
      c3Id = tuple[5];
    }

    const author = AUTHOR_MAP.get(authorId) || '작자 미상';
    const cat = C3_PATH_MAP.get(c3Id) || {
      c1Id: 0,
      c1Name: '',
      c2Id: 0,
      c2Name: '',
      c3Id: c3Id,
      c3Name: '',
      keywords: '',
    };
    const tags = rawTopics
      ? rawTopics.split(',').map((t) => t.trim()).filter(Boolean)
      : [];

    const searchHaystack = (
      `${quote}\n${quoteEn || ''}\n${title || ''}\n${explanation || ''}\n${rawTopics}\n${author}\n${cat.c1Name} ${cat.c2Name} ${cat.c3Name}`
    ).toLowerCase();

    return {
      id,
      quote,
      quoteEn,
      title,
      explanation,
      contentType: isEssay ? '좋은 글' : '명언',
      tags,
      rawTopicsLower: `${rawTopics} ${cat.c3Name} ${cat.keywords || ''}`.toLowerCase(),
      authorId,
      author,
      authorLower: author.toLowerCase(),
      c1Id: cat.c1Id,
      c1Name: cat.c1Name,
      c2Id: cat.c2Id,
      c2Name: cat.c2Name,
      c3Id: cat.c3Id,
      c3Name: cat.c3Name,
      _search: searchHaystack,
    };
  }

  function stripInternal(q) {
    if (!q) return null;
    return {
      id: q.id,
      quote: q.quote,
      quoteEn: q.quoteEn,
      title: q.title,
      explanation: q.explanation,
      contentType: q.contentType,
      tags: q.tags,
      authorId: q.authorId,
      author: q.author,
      c1Id: q.c1Id,
      c1Name: q.c1Name,
      c2Id: q.c2Id,
      c2Name: q.c2Name,
      c3Id: q.c3Id,
      c3Name: q.c3Name,
    };
  }

  function ensureMeta() {
    if (!metaPromise) {
      metaPromise = fetch('./data/meta.json')
        .then((r) => {
          if (!r.ok) throw new Error('메타데이터를 불러올 수 없습니다.');
          return r.json();
        })
        .then((data) => {
          META = data;
          AUTHOR_MAP = new Map(data.authors);
          CAT_MAP = new Map();
          C3_PATH_MAP = new Map();
          for (const c1 of data.categories) {
            CAT_MAP.set(c1.id, c1);
            for (const c2 of c1.children) {
              CAT_MAP.set(c2.id, c2);
              for (const c3 of c2.children) {
                CAT_MAP.set(c3.id, c3);
                C3_PATH_MAP.set(c3.id, {
                  c1Id: c1.id,
                  c1Name: c1.name,
                  c2Id: c2.id,
                  c2Name: c2.name,
                  c3Id: c3.id,
                  c3Name: c3.name,
                  keywords: c3.keywords || '',
                });
              }
            }
          }
          // Preload quotes & essays in background
          ensureQuotes().then(() => ensureEssays());
          return META;
        });
    }
    return metaPromise;
  }

  function ensureQuotes() {
    if (!quotesPromise) {
      quotesPromise = ensureMeta()
        .then(() => fetch('./data/quotes.json'))
        .then((r) => {
          if (!r.ok) throw new Error('명언 데이터를 불러올 수 없습니다.');
          return r.json();
        })
        .then((arr) => {
          QUOTES = arr.map((t) => {
            const obj = hydrateQuote(t, false);
            ALL_BY_ID.set(obj.id, obj);
            return obj;
          });
          return QUOTES;
        });
    }
    return quotesPromise;
  }

  function ensureEssays() {
    if (!essaysPromise) {
      essaysPromise = ensureMeta()
        .then(() => fetch('./data/essays.json'))
        .then((r) => {
          if (!r.ok) throw new Error('좋은 글 데이터를 불러올 수 없습니다.');
          return r.json();
        })
        .then((arr) => {
          ESSAYS = arr.map((t) => {
            const obj = hydrateQuote(t, true);
            ALL_BY_ID.set(obj.id, obj);
            return obj;
          });
          ESSAYS_LOADED = true;
          return ESSAYS;
        });
    }
    return essaysPromise;
  }

  async function ensureAll() {
    await Promise.all([ensureQuotes(), ensureEssays()]);
  }

  // LocalStorage Bookmarks
  function loadBookmarkMap() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  }

  function saveBookmarkMap(map) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch {
      // ignore quota errors
    }
  }

  function getDailyQuoteSync(dateStr, c1Id) {
    const dayNum = dateToDayNumber(dateStr);
    if (dayNum === null) return null;

    if (c1Id) {
      const ids = [];
      for (const q of QUOTES) {
        if (q.c1Id === c1Id && q.quote.length >= 12 && q.quote.length <= 220) {
          ids.push(q.id);
        }
      }
      if (ids.length === 0) return null;
      const idx = (((dayNum * 2654435761) >>> 0) % ids.length);
      return ALL_BY_ID.get(ids[idx]) || null;
    }

    const pool = META.dailyPool;
    const idx = ((dayNum % pool.length) + pool.length) % pool.length;
    return ALL_BY_ID.get(pool[idx]) || null;
  }

  function filterList(list, params) {
    const c1 = params.c1 ? Number(params.c1) : 0;
    const c2 = params.c2 ? Number(params.c2) : 0;
    const c3 = params.c3 ? Number(params.c3) : 0;
    const type = params.type && params.type !== 'all' ? params.type : '';
    const hasEn = params.hasEn === '1' || params.hasEn === 'true';
    const hasExpl = params.hasExpl === '1' || params.hasExpl === 'true';
    const author = (params.author || '').trim().toLowerCase();
    const authorExact = (params.authorExact || '').trim();
    const tag = (params.tag || '').trim().toLowerCase();
    const terms = (params.q || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6);

    const results = [];
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      if (c3) {
        if (q.c3Id !== c3) continue;
      } else if (c2) {
        if (q.c2Id !== c2) continue;
      } else if (c1) {
        if (q.c1Id !== c1) continue;
      }
      if (type && q.contentType !== type) continue;
      if (hasEn && !q.quoteEn) continue;
      if (hasExpl && !q.explanation) continue;
      if (author && !q.authorLower.includes(author)) continue;
      if (authorExact && q.author !== authorExact) continue;
      if (tag && !q.rawTopicsLower.includes(tag)) continue;

      if (terms.length > 0) {
        let matched = true;
        for (let t = 0; t < terms.length; t++) {
          if (!q._search.includes(terms[t])) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;
      }
      results.push(q);
    }
    return results;
  }

  async function request(urlStr, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const url = new URL(urlStr, 'http://local.static');
    const pathname = decodeURIComponent(url.pathname);
    const params = Object.fromEntries(url.searchParams.entries());

    // GET /api/meta
    if (method === 'GET' && pathname === '/api/meta') {
      const meta = await ensureMeta();
      return {
        stats: meta.stats,
        categories: meta.categories,
        topTags: meta.topTags,
        topAuthors: meta.topAuthors,
        today: getLocalDateString(),
        isStaticBuild: true,
      };
    }

    // GET /api/daily
    if (method === 'GET' && pathname === '/api/daily') {
      await ensureQuotes();
      const dateStr = params.date || getLocalDateString();
      const c1 = params.c1 ? Number(params.c1) : null;
      const quote = getDailyQuoteSync(dateStr, c1);
      if (!quote) throw new Error('유효하지 않은 날짜이거나 해당하는 명언이 없습니다.');

      const baseDay = dateToDayNumber(dateStr);
      const recentDays = [];
      for (let offset = -3; offset <= 3; offset++) {
        const d = new Date((baseDay + offset) * 86400000);
        const ds = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        const q = getDailyQuoteSync(ds, c1);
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
      return {
        date: dateStr,
        today: getLocalDateString(),
        quote: stripInternal(quote),
        recentDays,
      };
    }

    // GET /api/random
    if (method === 'GET' && pathname === '/api/random') {
      if (params.type === '명언' || !params.type) {
        await ensureQuotes();
      } else {
        await ensureAll();
      }
      const p = { ...params };
      if (!p.type) p.type = '명언';
      if (p.type === 'all') delete p.type;
      const pool = p.type === '명언' ? QUOTES : p.type === '좋은 글' ? ESSAYS : QUOTES.concat(ESSAYS);
      const matched = filterList(pool, p);
      if (matched.length === 0) throw new Error('조건에 맞는 명언이 없습니다.');
      const chosen = matched[Math.floor(Math.random() * matched.length)];
      return { quote: stripInternal(chosen), poolSize: matched.length };
    }

    // GET /api/quotes
    if (method === 'GET' && pathname === '/api/quotes') {
      if (params.type === '명언') {
        await ensureQuotes();
      } else {
        await ensureAll();
      }
      const page = Math.max(1, Number(params.page) || 1);
      const limit = Math.min(60, Math.max(1, Number(params.limit) || 24));
      const pool =
        params.type === '명언'
          ? QUOTES
          : params.type === '좋은 글'
            ? ESSAYS
            : QUOTES.concat(ESSAYS);

      const matched = filterList(pool, params);

      switch (params.sort) {
        case 'short':
          matched.sort((a, b) => a.quote.length - b.quote.length || a.id - b.id);
          break;
        case 'long':
          matched.sort((a, b) => b.quote.length - a.quote.length || a.id - b.id);
          break;
        case 'author':
          matched.sort((a, b) => a.author.localeCompare(b.author, 'ko') || a.id - b.id);
          break;
        case 'random':
          for (let i = matched.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [matched[i], matched[j]] = [matched[j], matched[i]];
          }
          break;
        default:
          matched.sort((a, b) => a.id - b.id);
      }

      const total = matched.length;
      const start = (page - 1) * limit;
      const slice = matched.slice(start, start + limit).map(stripInternal);
      return {
        items: slice,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    // GET /api/quotes/:id
    const detailMatch = /^\/api\/quotes\/(\d+)$/.exec(pathname);
    if (method === 'GET' && detailMatch) {
      await ensureQuotes();
      const id = Number(detailMatch[1]);
      if (!ALL_BY_ID.has(id) && !ESSAYS_LOADED) {
        await ensureEssays();
      }
      const quote = ALL_BY_ID.get(id);
      if (!quote) throw new Error('명언을 찾을 수 없습니다.');

      const sameCat = [];
      const sameAuthor = [];
      const pool = ESSAYS_LOADED ? QUOTES.concat(ESSAYS) : QUOTES;
      for (const q of pool) {
        if (q.id === id) continue;
        if (q.c3Id === quote.c3Id) sameCat.push(q);
        else if (q.authorId === quote.authorId && q.author !== '작자 미상') sameAuthor.push(q);
      }
      const pickRandom = (arr, n) => {
        const copy = arr.slice();
        const out = [];
        while (out.length < n && copy.length > 0) {
          const idx = Math.floor(Math.random() * copy.length);
          out.push(copy.splice(idx, 1)[0]);
        }
        return out;
      };
      const related = pickRandom(sameCat, 4);
      if (related.length < 4) {
        related.push(...pickRandom(sameAuthor, 4 - related.length));
      }

      return {
        quote: stripInternal(quote),
        related: related.map(stripInternal),
      };
    }

    // GET /api/authors
    if (method === 'GET' && pathname === '/api/authors') {
      await ensureAll();
      const q = (params.q || '').trim().toLowerCase();
      if (!q) {
        return { authors: META.topAuthors };
      }
      const counts = new Map();
      const all = QUOTES.concat(ESSAYS);
      for (const item of all) {
        if (item.authorLower.includes(q)) {
          const entry = counts.get(item.authorId);
          if (entry) entry.count++;
          else counts.set(item.authorId, { id: item.authorId, name: item.author, count: 1 });
        }
      }
      const list = [...counts.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'))
        .slice(0, 25);
      return { authors: list };
    }

    // Bookmarks (localStorage)
    if (pathname === '/api/bookmarks') {
      const map = loadBookmarkMap();
      if (method === 'GET') {
        const ids = Object.keys(map);
        if (ids.length > 0) await ensureAll();
        const items = [];
        for (const idStr of ids) {
          const q = ALL_BY_ID.get(Number(idStr));
          if (q) {
            items.push({
              ...stripInternal(q),
              savedAt: map[idStr].savedAt,
              memo: map[idStr].memo || '',
            });
          }
        }
        items.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
        return { items, map };
      }
      if (method === 'POST') {
        const body = typeof options.body === 'string' ? JSON.parse(options.body) : (options.body || {});
        const id = Number(body.id);
        const existing = map[String(id)];
        map[String(id)] = {
          savedAt: existing?.savedAt || new Date().toISOString(),
          memo: typeof body.memo === 'string' ? body.memo.slice(0, 1000) : (existing?.memo || ''),
        };
        saveBookmarkMap(map);
        return { ok: true, id, entry: map[String(id)] };
      }
    }

    const delMatch = /^\/api\/bookmarks\/(\d+)$/.exec(pathname);
    if (method === 'DELETE' && delMatch) {
      const map = loadBookmarkMap();
      delete map[delMatch[1]];
      saveBookmarkMap(map);
      return { ok: true, id: Number(delMatch[1]) };
    }

    throw new Error(`Unsupported static route: ${method} ${pathname}`);
  }

  window.__STATIC_API__ = { request };
})();
