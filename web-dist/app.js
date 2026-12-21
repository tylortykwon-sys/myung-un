(() => {
  'use strict';

  // Category Icons for the 11 Level-1 categories
  const C1_ICONS = {
    '사랑과 관계': '🤝',
    '인생과 삶': '🌿',
    '성공과 성장': '⛰️',
    '지혜와 배움': '📚',
    '마음과 감정': '🌙',
    '예술과 자연': '🎨',
    '사회와 세상': '🌍',
    '덕성과 윤리': '⚖️',
    '일과 경제': '💼',
    '신앙과 영성': '✨',
    '인간 이해': '🪞',
  };

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  // ---------------------------------------------------------------------------
  // Application State
  // ---------------------------------------------------------------------------
  const state = {
    meta: null,
    activeTab: 'daily',
    today: '',
    daily: {
      date: '',
      c1: '',
      quote: null,
      recentDays: [],
      isRandomOverride: false,
    },
    explore: {
      q: '',
      c1: '',
      c2: '',
      c3: '',
      tag: '',
      author: '',
      type: '',
      hasEn: false,
      hasExpl: false,
      sort: 'default',
      page: 1,
      limit: 24,
      total: 0,
      totalPages: 1,
      items: [],
    },
    taxonomy: {
      selectedC1Id: null,
      filterText: '',
    },
    bookmarks: {
      map: {}, // id -> { savedAt, memo }
      items: [],
    },
    modalQuote: null,
  };

  // ---------------------------------------------------------------------------
  // DOM Helpers
  // ---------------------------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text || '');
    if (!query || !query.trim()) return safe;
    const terms = query
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (terms.length === 0) return safe;
    const re = new RegExp(`(${terms.join('|')})`, 'gi');
    return safe.replace(re, '<mark>$1</mark>');
  }

  function showToast(message) {
    const container = $('#toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2200);
  }

  async function apiGet(url) {
    if (window.__STATIC_API__) {
      return window.__STATIC_API__.request(url, { method: 'GET' });
    }
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '요청 처리 중 오류가 발생했습니다.');
    return data;
  }

  async function apiRequest(url, options) {
    if (window.__STATIC_API__) {
      return window.__STATIC_API__.request(url, options);
    }
    const res = await fetch(url, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '요청 처리 중 오류가 발생했습니다.');
    return data;
  }

  function formatKoreanDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = WEEKDAYS[dt.getDay()];
    return `${y}년 ${m}월 ${d}일 ${dow}요일`;
  }

  function formatShortDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return `${m}/${d} (${WEEKDAYS[dt.getDay()]})`;
  }

  function shiftDate(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  function getClientToday() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function isBookmarked(id) {
    return Boolean(state.bookmarks.map[String(id)]);
  }

  // ---------------------------------------------------------------------------
  // Theme Handling
  // ---------------------------------------------------------------------------
  function initTheme() {
    const saved = localStorage.getItem('quotes_theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('quotes_theme', next);
  }

  // ---------------------------------------------------------------------------
  // Navigation Tabs
  // ---------------------------------------------------------------------------
  function switchTab(tabName) {
    state.activeTab = tabName;
    $$('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    $$('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${tabName}`);
    });
    if (tabName === 'explore' && state.explore.items.length === 0) {
      fetchExploreQuotes();
    }
    if (tabName === 'bookmarks') {
      renderBookmarksView();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------------------------------------------------------------------------
  // Copy & Canvas PNG Card Generator
  // ---------------------------------------------------------------------------
  async function copyQuoteText(q) {
    if (!q) return;
    let text = `“${q.quote}”\n— ${q.author}`;
    if (q.quoteEn) text += `\n(${q.quoteEn})`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('명언이 클립보드에 복사되었습니다.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('명언이 복사되었습니다.');
    }
  }

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    const paragraphs = text.split(/\n+/);
    const lines = [];
    for (const para of paragraphs) {
      let current = '';
      for (const ch of para) {
        const test = current + ch;
        if (ctx.measureText(test).width > maxWidth && current.length > 0) {
          lines.push(current.trim());
          current = ch;
          if (lines.length >= maxLines) break;
        } else {
          current = test;
        }
      }
      if (lines.length >= maxLines) break;
      if (current.trim()) lines.push(current.trim());
    }
    if (lines.length === maxLines && text.length > lines.join('').length + 5) {
      lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
    }
    return lines;
  }

  function downloadQuoteCardImage(q) {
    if (!q) return;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const canvas = document.createElement('canvas');
    const W = 1080;
    const H = 1080;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = isDark ? '#181715' : '#F6F3EC';
    ctx.fillRect(0, 0, W, H);

    // Inner Card Frame
    const pad = 64;
    ctx.fillStyle = isDark ? '#22211E' : '#FFFFFF';
    ctx.strokeStyle = isDark ? '#38352F' : '#E2DACB';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(pad, pad, W - pad * 2, H - pad * 2, 28);
    ctx.fill();
    ctx.stroke();

    // Top Accent Bar
    const grad = ctx.createLinearGradient(pad, pad, W - pad, pad);
    grad.addColorStop(0, isDark ? '#6DA996' : '#2C5E4F');
    grad.addColorStop(1, isDark ? '#DE8A68' : '#B55A3C');
    ctx.fillStyle = grad;
    ctx.fillRect(pad + 60, pad + 64, 96, 6);

    // Category Breadcrumb
    ctx.fillStyle = isDark ? '#9B9488' : '#7E776B';
    ctx.font = '500 24px "Noto Sans KR", "Malgun Gothic", sans-serif';
    ctx.fillText(`${q.c1Name}  ·  ${q.c2Name}  ·  ${q.c3Name}`, pad + 60, pad + 124);

    // Quote Text
    const bodyText = q.quote.length > 260 ? q.quote.slice(0, 258) + '…' : q.quote;
    const fontSize = bodyText.length > 140 ? 34 : bodyText.length > 75 ? 40 : 48;
    ctx.fillStyle = isDark ? '#F1EEE8' : '#1D1C19';
    ctx.font = `600 ${fontSize}px "Noto Serif KR", "Batang", Georgia, serif`;
    const lines = wrapCanvasLines(ctx, bodyText, W - (pad + 60) * 2, 9);
    const lineHeight = fontSize * 1.65;
    const totalTextH = lines.length * lineHeight;
    let startY = Math.max(pad + 230, (H - totalTextH) / 2 - 20);

    // Large subtle quotation mark
    ctx.fillStyle = isDark ? 'rgba(109, 169, 150, 0.14)' : 'rgba(44, 94, 79, 0.1)';
    ctx.font = '700 180px Georgia, serif';
    ctx.fillText('“', pad + 44, startY + 25);

    ctx.fillStyle = isDark ? '#F1EEE8' : '#1D1C19';
    ctx.font = `600 ${fontSize}px "Noto Serif KR", "Batang", Georgia, serif`;
    for (const line of lines) {
      ctx.fillText(line, pad + 60, startY);
      startY += lineHeight;
    }

    // English original if fits
    if (q.quoteEn && startY < H - pad - 200) {
      ctx.fillStyle = isDark ? '#ACA599' : '#666057';
      ctx.font = 'italic 26px Georgia, serif';
      const enLines = wrapCanvasLines(ctx, q.quoteEn, W - (pad + 60) * 2, 3);
      startY += 16;
      for (const eline of enLines) {
        ctx.fillText(eline, pad + 60, startY);
        startY += 38;
      }
    }

    // Author
    ctx.fillStyle = isDark ? '#6DA996' : '#2C5E4F';
    ctx.font = '700 32px "Noto Sans KR", "Malgun Gothic", sans-serif';
    ctx.fillText(`—  ${q.author}`, pad + 60, H - pad - 110);

    // Footer Signature
    ctx.fillStyle = isDark ? '#7E786E' : '#9B9488';
    ctx.font = '500 22px "Noto Sans KR", "Malgun Gothic", sans-serif';
    ctx.fillText('한 문장 서재  ·  오늘의 명언', pad + 60, H - pad - 54);
    const dateLabel = state.daily.date || state.today;
    const wDate = ctx.measureText(dateLabel).width;
    ctx.fillText(dateLabel, W - pad - 60 - wDate, H - pad - 54);

    const link = document.createElement('a');
    link.download = `명언카드_${q.author.replace(/[^\w가-힣]/g, '')}_${q.id}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('명언 이미지 카드가 저장되었습니다.');
  }

  // ---------------------------------------------------------------------------
  // Bookmarks API Sync
  // ---------------------------------------------------------------------------
  async function loadBookmarks() {
    try {
      const data = await apiGet('/api/bookmarks');
      state.bookmarks.map = data.map || {};
      state.bookmarks.items = data.items || [];
      updateBookmarkIndicators();
    } catch (err) {
      console.error(err);
    }
  }

  async function toggleBookmark(quoteId, memoOverride) {
    const idStr = String(quoteId);
    const currentlySaved = isBookmarked(quoteId);
    try {
      if (currentlySaved && memoOverride === undefined) {
        await apiRequest(`/api/bookmarks/${quoteId}`, { method: 'DELETE' });
        delete state.bookmarks.map[idStr];
        state.bookmarks.items = state.bookmarks.items.filter((item) => item.id !== quoteId);
        showToast('내 서재에서 제거했습니다.');
      } else {
        const data = await apiRequest('/api/bookmarks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: quoteId, memo: memoOverride }),
        });
        state.bookmarks.map[idStr] = data.entry;
        await loadBookmarks();
        showToast(memoOverride !== undefined ? '메모와 함께 내 서재에 저장되었습니다.' : '내 서재에 저장되었습니다.');
      }
      updateBookmarkIndicators();
    } catch (err) {
      showToast(err.message || '저장 처리 중 오류가 발생했습니다.');
    }
  }

  function updateBookmarkIndicators() {
    const count = Object.keys(state.bookmarks.map).length;
    $('#bookmarkBadge').textContent = count;

    // Update hero button
    if (state.daily.quote) {
      const saved = isBookmarked(state.daily.quote.id);
      const btn = $('#heroBookmarkBtn');
      btn.classList.toggle('saved', saved);
      btn.textContent = saved ? '★ 저장됨' : '☆ 저장';
    }

    // Update modal button
    if (state.modalQuote) {
      const saved = isBookmarked(state.modalQuote.id);
      const btn = $('#modalBookmarkBtn');
      btn.classList.toggle('saved', saved);
      btn.textContent = saved ? '★ 저장됨' : '☆ 저장';
    }

    // Update card buttons currently in DOM
    $$('[data-bookmark-id]').forEach((btn) => {
      const id = Number(btn.dataset.bookmarkId);
      const saved = isBookmarked(id);
      btn.classList.toggle('saved', saved);
      btn.textContent = saved ? '★ 저장됨' : '☆ 저장';
    });

    if (state.activeTab === 'bookmarks') {
      renderBookmarksView();
    }
  }

  // ---------------------------------------------------------------------------
  // VIEW 1: Daily Quote Logic
  // ---------------------------------------------------------------------------
  async function loadDailyQuote(dateStr, c1Id) {
    state.daily.isRandomOverride = false;
    const targetDate = dateStr || state.today || getClientToday();
    state.daily.date = targetDate;
    if (c1Id !== undefined) state.daily.c1 = c1Id;

    const qs = new URLSearchParams({ date: targetDate });
    if (state.daily.c1) qs.set('c1', state.daily.c1);

    try {
      const data = await apiGet(`/api/daily?${qs.toString()}`);
      state.today = data.today || getClientToday();
      state.daily.quote = data.quote;
      state.daily.recentDays = data.recentDays || [];
      renderDailyHero();
      renderCalendarStrip();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadRandomIntoHero() {
    const qs = new URLSearchParams({ type: '명언' });
    if (state.daily.c1) qs.set('c1', state.daily.c1);
    try {
      const data = await apiGet(`/api/random?${qs.toString()}`);
      state.daily.quote = data.quote;
      state.daily.isRandomOverride = true;
      renderDailyHero();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderDailyHero() {
    const q = state.daily.quote;
    if (!q) return;

    const pill = $('#dailyLabelPill');
    const isToday = state.daily.date === state.today;
    if (state.daily.isRandomOverride) {
      pill.textContent = '랜덤 추천 명언';
      pill.classList.add('past');
    } else if (isToday) {
      pill.textContent = '오늘의 명언';
      pill.classList.remove('past');
    } else {
      pill.textContent = '날짜별 명언';
      pill.classList.add('past');
    }

    $('#dailyDateHeading').textContent = formatKoreanDate(state.daily.date);
    $('#dailyDateInput').value = state.daily.date;

    // Breadcrumb
    $('#heroBreadcrumb').innerHTML = `
      <button class="crumb-btn" data-jump-c1="${q.c1Id}" type="button">${escapeHtml(q.c1Name)}</button>
      <span>›</span>
      <button class="crumb-btn" data-jump-c1="${q.c1Id}" data-jump-c2="${q.c2Id}" type="button">${escapeHtml(q.c2Name)}</button>
      <span>›</span>
      <button class="crumb-btn" data-jump-c1="${q.c1Id}" data-jump-c2="${q.c2Id}" data-jump-c3="${q.c3Id}" type="button">${escapeHtml(q.c3Name)}</button>
    `;

    $('#heroQuoteText').textContent = q.quote;

    const enEl = $('#heroQuoteEn');
    if (q.quoteEn) {
      enEl.textContent = q.quoteEn;
      enEl.classList.remove('hidden');
    } else {
      enEl.classList.add('hidden');
    }

    const authorBtn = $('#heroAuthorBtn');
    authorBtn.textContent = q.author;
    authorBtn.onclick = () => jumpToAuthor(q.author);

    const explEl = $('#heroExplanation');
    if (q.explanation) {
      explEl.textContent = q.explanation;
      explEl.classList.remove('hidden');
    } else {
      explEl.classList.add('hidden');
    }

    const tagsEl = $('#heroTags');
    tagsEl.innerHTML = q.tags
      .map((t) => `<button class="tag-chip" data-jump-tag="${escapeHtml(t)}" type="button">#${escapeHtml(t)}</button>`)
      .join('');

    updateBookmarkIndicators();
  }

  function renderCalendarStrip() {
    const strip = $('#dailyCalendarStrip');
    strip.innerHTML = state.daily.recentDays
      .map((d) => {
        const isSelected = d.date === state.daily.date && !state.daily.isRandomOverride;
        const isToday = d.date === state.today;
        return `
          <button class="cal-day-card ${isSelected ? 'selected' : ''}" data-cal-date="${d.date}" type="button">
            <div class="cal-day-top">
              <span>${formatShortDate(d.date)}</span>
              ${isToday ? '<span class="cal-today-dot">오늘</span>' : ''}
            </div>
            <div class="cal-day-preview">${escapeHtml(d.preview)}</div>
            <div class="cal-day-author">${escapeHtml(d.author)}</div>
          </button>
        `;
      })
      .join('');
  }

  function startMidnightCountdown() {
    function tick() {
      const now = new Date();
      const currentDayStr = getClientToday();
      // Auto-rollover at midnight if user kept the app open overnight!
      if (state.today && currentDayStr !== state.today) {
        const wasOnToday = state.daily.date === state.today;
        state.today = currentDayStr;
        if (wasOnToday) {
          loadDailyQuote(currentDayStr);
          showToast('자정이 지나 오늘의 새로운 명언으로 업데이트되었습니다!');
        }
      }
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const diffSec = Math.max(0, Math.floor((tomorrow - now) / 1000));
      const h = String(Math.floor(diffSec / 3600)).padStart(2, '0');
      const m = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
      const s = String(diffSec % 60).padStart(2, '0');
      $('#dailyCountdown').textContent = `다음 명언까지 ${h}:${m}:${s}`;
    }
    tick();
    setInterval(tick, 1000);
  }

  function renderHomeOverview() {
    const { categories, topTags } = state.meta;

    // Daily theme dropdown
    const dailySel = $('#dailyCategorySelect');
    dailySel.innerHTML =
      '<option value="">전체 주제 · 오늘의 명언</option>' +
      categories.map((c1) => `<option value="${c1.id}">${escapeHtml(c1.name)} (${c1.count.toLocaleString()})</option>`).join('');

    // Home 11 C1 cards
    $('#homeCategoryGrid').innerHTML = categories
      .map((c1) => {
        const icon = C1_ICONS[c1.name] || '✦';
        const subPreview = c1.children.slice(0, 3).map((c2) => c2.name).join(' · ');
        return `
          <button class="c1-card" data-jump-c1="${c1.id}" type="button">
            <div class="c1-card-top">
              <span class="c1-icon" aria-hidden="true">${icon}</span>
              <span class="c1-count">${c1.count.toLocaleString()}</span>
            </div>
            <div class="c1-name">${escapeHtml(c1.name)}</div>
            <div class="c1-sub">${escapeHtml(subPreview)}</div>
          </button>
        `;
      })
      .join('');

    // Popular tags on Home & Explore
    $('#homeTagCloud').innerHTML = topTags
      .slice(0, 28)
      .map(
        (t) =>
          `<button class="tag-chip" data-jump-tag="${escapeHtml(t.name)}" type="button">#${escapeHtml(t.name)} <span class="tag-cnt">${t.count}</span></button>`
      )
      .join('');

    $('#exploreQuickTags').innerHTML = topTags
      .slice(0, 8)
      .map((t) => `<button class="tag-chip" data-jump-tag="${escapeHtml(t.name)}" type="button">#${escapeHtml(t.name)}</button>`)
      .join('');
  }

  // ---------------------------------------------------------------------------
  // VIEW 2: Explore & Search Logic
  // ---------------------------------------------------------------------------
  function populateC1Select() {
    const sel = $('#filterC1');
    sel.innerHTML =
      '<option value="">전체 대분류</option>' +
      state.meta.categories
        .map((c1) => `<option value="${c1.id}">${escapeHtml(c1.name)} (${c1.count.toLocaleString()})</option>`)
        .join('');
  }

  function populateC2Select(c1Id) {
    const sel = $('#filterC2');
    const c3Sel = $('#filterC3');
    if (!c1Id) {
      sel.innerHTML = '<option value="">전체 중분류</option>';
      sel.disabled = true;
      c3Sel.innerHTML = '<option value="">전체 소분류</option>';
      c3Sel.disabled = true;
      return;
    }
    const c1 = state.meta.categories.find((c) => String(c.id) === String(c1Id));
    const list = c1 ? c1.children : [];
    sel.innerHTML =
      '<option value="">전체 중분류</option>' +
      list.map((c2) => `<option value="${c2.id}">${escapeHtml(c2.name)} (${c2.count.toLocaleString()})</option>`).join('');
    sel.disabled = false;
    c3Sel.innerHTML = '<option value="">전체 소분류</option>';
    c3Sel.disabled = true;
  }

  function populateC3Select(c1Id, c2Id) {
    const sel = $('#filterC3');
    if (!c1Id || !c2Id) {
      sel.innerHTML = '<option value="">전체 소분류</option>';
      sel.disabled = true;
      return;
    }
    const c1 = state.meta.categories.find((c) => String(c.id) === String(c1Id));
    const c2 = c1 ? c1.children.find((c) => String(c.id) === String(c2Id)) : null;
    const list = c2 ? c2.children : [];
    sel.innerHTML =
      '<option value="">전체 소분류</option>' +
      list.map((c3) => `<option value="${c3.id}">${escapeHtml(c3.name)} (${c3.count.toLocaleString()})</option>`).join('');
    sel.disabled = false;
  }

  function syncExploreInputsFromState() {
    const e = state.explore;
    $('#searchInput').value = e.q;
    $('#clearSearchBtn').classList.toggle('hidden', !e.q);

    $('#filterC1').value = e.c1 || '';
    populateC2Select(e.c1);
    $('#filterC2').value = e.c2 || '';
    populateC3Select(e.c1, e.c2);
    $('#filterC3').value = e.c3 || '';

    $('#filterSort').value = e.sort;
    $('#filterHasEn').checked = e.hasEn;
    $('#filterHasExpl').checked = e.hasExpl;

    $$('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.type === e.type);
    });
  }

  function findCategoryNames(c1Id, c2Id, c3Id) {
    const names = {};
    if (!state.meta) return names;
    const c1 = state.meta.categories.find((c) => String(c.id) === String(c1Id));
    if (c1) {
      names.c1 = c1.name;
      const c2 = c1.children.find((c) => String(c.id) === String(c2Id));
      if (c2) {
        names.c2 = c2.name;
        const c3 = c2.children.find((c) => String(c.id) === String(c3Id));
        if (c3) names.c3 = c3.name;
      }
    }
    return names;
  }

  function renderActiveFilterChips() {
    const e = state.explore;
    const chips = [];
    const catNames = findCategoryNames(e.c1, e.c2, e.c3);

    if (e.q) chips.push({ key: 'q', label: `키워드: "${e.q}"` });
    if (catNames.c1) chips.push({ key: 'c1', label: `대분류: ${catNames.c1}` });
    if (catNames.c2) chips.push({ key: 'c2', label: `중분류: ${catNames.c2}` });
    if (catNames.c3) chips.push({ key: 'c3', label: `소분류: ${catNames.c3}` });
    if (e.tag) chips.push({ key: 'tag', label: `태그: #${e.tag}` });
    if (e.author) chips.push({ key: 'author', label: `저자: ${e.author}` });
    if (e.type) chips.push({ key: 'type', label: `유형: ${e.type}` });
    if (e.hasEn) chips.push({ key: 'hasEn', label: '영문 포함' });
    if (e.hasExpl) chips.push({ key: 'hasExpl', label: '해설 포함' });

    const bar = $('#activeFiltersBar');
    if (chips.length === 0) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = chips
      .map(
        (c) => `
          <span class="active-chip">
            ${escapeHtml(c.label)}
            <button type="button" data-remove-filter="${c.key}" aria-label="${escapeHtml(c.label)} 해제">×</button>
          </span>
        `
      )
      .join('');
  }

  async function fetchExploreQuotes() {
    const e = state.explore;
    const qs = new URLSearchParams({
      page: String(e.page),
      limit: String(e.limit),
      sort: e.sort,
    });
    if (e.q) qs.set('q', e.q);
    if (e.c1) qs.set('c1', e.c1);
    if (e.c2) qs.set('c2', e.c2);
    if (e.c3) qs.set('c3', e.c3);
    if (e.tag) qs.set('tag', e.tag);
    if (e.author) qs.set('author', e.author);
    if (e.type) qs.set('type', e.type);
    if (e.hasEn) qs.set('hasEn', '1');
    if (e.hasExpl) qs.set('hasExpl', '1');

    renderActiveFilterChips();
    $('#resultsCountText').textContent = '검색 중…';

    try {
      const data = await apiGet(`/api/quotes?${qs.toString()}`);
      e.items = data.items;
      e.total = data.total;
      e.totalPages = data.totalPages;
      renderExploreResults();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderQuoteCardHtml(q, queryForHighlight = '', extraMemo = '') {
    const saved = isBookmarked(q.id);
    const isEssay = q.contentType === '좋은 글';
    return `
      <article class="quote-card" data-open-id="${q.id}">
        <div class="card-top">
          <span class="card-cat-path">${escapeHtml(q.c1Name)} › ${escapeHtml(q.c2Name)} › ${escapeHtml(q.c3Name)}</span>
          <span class="type-badge ${isEssay ? 'essay' : ''}">${escapeHtml(q.contentType)}</span>
        </div>
        ${q.title ? `<h3 class="card-essay-title">${highlightText(q.title, queryForHighlight)}</h3>` : ''}
        <p class="card-quote">${highlightText(q.quote, queryForHighlight)}</p>
        ${q.quoteEn ? `<p class="card-quote-en">${highlightText(q.quoteEn, queryForHighlight)}</p>` : ''}
        ${extraMemo ? `<div class="bookmark-memo-preview">📝 ${escapeHtml(extraMemo)}</div>` : ''}
        <div class="card-footer">
          <button class="card-author" data-jump-author="${escapeHtml(q.author)}" type="button">— ${highlightText(q.author, queryForHighlight)}</button>
          <div class="card-actions">
            <button class="card-action-btn" data-copy-id="${q.id}" type="button">복사</button>
            <button class="card-action-btn ${saved ? 'saved' : ''}" data-bookmark-id="${q.id}" type="button">${saved ? '★ 저장됨' : '☆ 저장'}</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderExploreResults() {
    const e = state.explore;
    const grid = $('#quotesGrid');
    const empty = $('#exploreEmptyState');

    $('#resultsCountText').innerHTML = `총 <strong>${e.total.toLocaleString()}</strong>개의 결과를 찾았습니다 (${e.page} / ${e.totalPages} 페이지)`;

    if (e.items.length === 0) {
      grid.innerHTML = '';
      empty.classList.remove('hidden');
      $('#paginationBar').innerHTML = '';
      return;
    }

    empty.classList.add('hidden');
    grid.innerHTML = e.items.map((q) => renderQuoteCardHtml(q, e.q)).join('');
    renderPagination();
  }

  function renderPagination() {
    const { page, totalPages } = state.explore;
    const bar = $('#paginationBar');
    if (totalPages <= 1) {
      bar.innerHTML = '';
      return;
    }

    const buttons = [];
    buttons.push(`<button class="page-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>이전</button>`);

    const windowSize = 2;
    const start = Math.max(1, page - windowSize);
    const end = Math.min(totalPages, page + windowSize);

    if (start > 1) {
      buttons.push(`<button class="page-btn" data-page="1">1</button>`);
      if (start > 2) buttons.push(`<span class="page-ellipsis">…</span>`);
    }
    for (let p = start; p <= end; p++) {
      buttons.push(`<button class="page-btn ${p === page ? 'active' : ''}" data-page="${p}">${p}</button>`);
    }
    if (end < totalPages) {
      if (end < totalPages - 1) buttons.push(`<span class="page-ellipsis">…</span>`);
      buttons.push(`<button class="page-btn" data-page="${totalPages}">${totalPages}</button>`);
    }

    buttons.push(`<button class="page-btn" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>다음</button>`);
    bar.innerHTML = buttons.join('');
  }

  function resetExploreFilters() {
    Object.assign(state.explore, {
      q: '',
      c1: '',
      c2: '',
      c3: '',
      tag: '',
      author: '',
      type: '',
      hasEn: false,
      hasExpl: false,
      sort: 'default',
      page: 1,
    });
    syncExploreInputsFromState();
    fetchExploreQuotes();
  }

  function jumpToCategory(c1Id, c2Id = '', c3Id = '') {
    Object.assign(state.explore, {
      q: '',
      c1: c1Id ? String(c1Id) : '',
      c2: c2Id ? String(c2Id) : '',
      c3: c3Id ? String(c3Id) : '',
      tag: '',
      author: '',
      page: 1,
    });
    closeModal();
    syncExploreInputsFromState();
    switchTab('explore');
    fetchExploreQuotes();
  }

  function jumpToTag(tagName) {
    Object.assign(state.explore, {
      q: '',
      c1: '',
      c2: '',
      c3: '',
      tag: tagName,
      author: '',
      page: 1,
    });
    closeModal();
    syncExploreInputsFromState();
    switchTab('explore');
    fetchExploreQuotes();
  }

  function jumpToAuthor(authorName) {
    Object.assign(state.explore, {
      q: '',
      c1: '',
      c2: '',
      c3: '',
      tag: '',
      author: authorName,
      page: 1,
    });
    closeModal();
    syncExploreInputsFromState();
    switchTab('explore');
    fetchExploreQuotes();
  }

  // ---------------------------------------------------------------------------
  // VIEW 3: Categories & Authors Browser
  // ---------------------------------------------------------------------------
  function renderTaxonomyView() {
    const categories = state.meta.categories;
    const filter = state.taxonomy.filterText.trim().toLowerCase();

    if (!state.taxonomy.selectedC1Id && categories.length > 0) {
      state.taxonomy.selectedC1Id = categories[0].id;
    }

    // If user typed a filter in taxonomy view, show matching results across ALL categories
    if (filter) {
      const matchedGroups = [];
      for (const c1 of categories) {
        for (const c2 of c1.children) {
          const c3Matches = c2.children.filter(
            (c3) =>
              c3.name.toLowerCase().includes(filter) ||
              c2.name.toLowerCase().includes(filter) ||
              c1.name.toLowerCase().includes(filter) ||
              (c3.keywords && c3.keywords.toLowerCase().includes(filter))
          );
          if (c3Matches.length > 0) {
            matchedGroups.push({ c1, c2, c3List: c3Matches });
          }
        }
      }

      $('#taxonomySidebar').innerHTML = categories
        .map(
          (c1) => `
            <button class="tax-c1-btn" data-tax-c1="${c1.id}" type="button">
              <span>${C1_ICONS[c1.name] || '✦'} ${escapeHtml(c1.name)}</span>
              <span class="tax-c3-cnt">${c1.count.toLocaleString()}</span>
            </button>
          `
        )
        .join('');

      if (matchedGroups.length === 0) {
        $('#taxonomyDetail').innerHTML = `<p class="page-desc">“${escapeHtml(state.taxonomy.filterText)}”에 해당하는 분류가 없습니다.</p>`;
        return;
      }

      $('#taxonomyDetail').innerHTML = `
        <div class="tax-detail-header">
          <h2 class="tax-detail-title">분류 검색 결과 (${matchedGroups.reduce((a, g) => a + g.c3List.length, 0)}개 소분류)</h2>
        </div>
        ${matchedGroups
          .map(
            ({ c1, c2, c3List }) => `
              <div class="tax-c2-group">
                <div class="tax-c2-header">
                  <button class="tax-c2-btn" data-jump-c1="${c1.id}" data-jump-c2="${c2.id}" type="button">
                    ${escapeHtml(c1.name)} › ${escapeHtml(c2.name)}
                    <span class="tax-c3-cnt">${c2.count.toLocaleString()}개</span>
                  </button>
                </div>
                <div class="tax-c3-list">
                  ${c3List
                    .map(
                      (c3) => `
                        <button class="tax-c3-chip" data-jump-c1="${c1.id}" data-jump-c2="${c2.id}" data-jump-c3="${c3.id}" type="button">
                          ${escapeHtml(c3.name)} <span class="tax-c3-cnt">${c3.count.toLocaleString()}</span>
                        </button>
                      `
                    )
                    .join('')}
                </div>
              </div>
            `
          )
          .join('')}
      `;
      return;
    }

    // Normal 3-level explorer
    $('#taxonomySidebar').innerHTML = categories
      .map(
        (c1) => `
          <button class="tax-c1-btn ${c1.id === state.taxonomy.selectedC1Id ? 'active' : ''}" data-tax-c1="${c1.id}" type="button">
            <span>${C1_ICONS[c1.name] || '✦'} ${escapeHtml(c1.name)}</span>
            <span class="tax-c3-cnt">${c1.count.toLocaleString()}</span>
          </button>
        `
      )
      .join('');

    const currentC1 = categories.find((c) => c.id === state.taxonomy.selectedC1Id) || categories[0];
    if (!currentC1) return;

    $('#taxonomyDetail').innerHTML = `
      <div class="tax-detail-header">
        <h2 class="tax-detail-title">${C1_ICONS[currentC1.name] || '✦'} ${escapeHtml(currentC1.name)}</h2>
        <button class="btn btn-primary btn-sm" data-jump-c1="${currentC1.id}" type="button">
          이 대분류 전체 보기 (${currentC1.count.toLocaleString()}개)
        </button>
      </div>
      ${currentC1.children
        .map(
          (c2) => `
            <div class="tax-c2-group">
              <div class="tax-c2-header">
                <button class="tax-c2-btn" data-jump-c1="${currentC1.id}" data-jump-c2="${c2.id}" type="button">
                  ${escapeHtml(c2.name)}
                  <span class="tax-c3-cnt">${c2.count.toLocaleString()}개 →</span>
                </button>
              </div>
              <div class="tax-c3-list">
                ${c2.children
                  .map(
                    (c3) => `
                      <button class="tax-c3-chip" data-jump-c1="${currentC1.id}" data-jump-c2="${c2.id}" data-jump-c3="${c3.id}" type="button">
                        ${escapeHtml(c3.name)} <span class="tax-c3-cnt">${c3.count.toLocaleString()}</span>
                      </button>
                    `
                  )
                  .join('')}
              </div>
            </div>
          `
        )
        .join('')}
    `;
  }

  async function renderAuthorsList(query = '') {
    try {
      const data = await apiGet(`/api/authors?q=${encodeURIComponent(query)}`);
      const list = data.authors || [];
      if (list.length === 0) {
        $('#authorsGrid').innerHTML = `<p class="page-desc">일치하는 저자가 없습니다.</p>`;
        return;
      }
      $('#authorsGrid').innerHTML = list
        .map(
          (a) => `
            <button class="author-card" data-jump-author="${escapeHtml(a.name)}" type="button">
              <span>${escapeHtml(a.name)}</span>
              <span class="author-card-cnt">${a.count.toLocaleString()}편</span>
            </button>
          `
        )
        .join('');
    } catch (err) {
      console.error(err);
    }
  }

  // ---------------------------------------------------------------------------
  // VIEW 4: My Library (Bookmarks)
  // ---------------------------------------------------------------------------
  function renderBookmarksView() {
    const list = state.bookmarks.items;
    const container = $('#bookmarksList');
    const empty = $('#bookmarksEmptyState');

    if (list.length === 0) {
      container.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');
    container.innerHTML = list.map((item) => renderQuoteCardHtml(item, '', item.memo)).join('');
  }

  function exportBookmarksTxt() {
    const list = state.bookmarks.items;
    if (list.length === 0) {
      showToast('내보낼 저장된 명언이 없습니다.');
      return;
    }
    const lines = [
      `한 문장 서재 - 내 저장 명언 모음 (${list.length}편)`,
      `내보낸 날짜: ${getClientToday()}`,
      '============================================================\n',
    ];
    list.forEach((q, idx) => {
      lines.push(`[${idx + 1}] ${q.c1Name} > ${q.c2Name} > ${q.c3Name}`);
      if (q.title) lines.push(`제목: ${q.title}`);
      lines.push(`“${q.quote}”`);
      if (q.quoteEn) lines.push(q.quoteEn);
      lines.push(`— ${q.author}`);
      if (q.memo) lines.push(`나의 메모: ${q.memo}`);
      lines.push('');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `내서재_명언모음_${getClientToday()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('내 서재 명언을 텍스트 파일로 내보냈습니다.');
  }

  // ---------------------------------------------------------------------------
  // Detail Modal
  // ---------------------------------------------------------------------------
  async function openQuoteModal(quoteId) {
    try {
      const data = await apiGet(`/api/quotes/${quoteId}`);
      const q = data.quote;
      state.modalQuote = q;

      $('#modalBreadcrumb').innerHTML = `
        <button class="crumb-btn" data-jump-c1="${q.c1Id}" type="button">${escapeHtml(q.c1Name)}</button>
        <span>›</span>
        <button class="crumb-btn" data-jump-c1="${q.c1Id}" data-jump-c2="${q.c2Id}" type="button">${escapeHtml(q.c2Name)}</button>
        <span>›</span>
        <button class="crumb-btn" data-jump-c1="${q.c1Id}" data-jump-c2="${q.c2Id}" data-jump-c3="${q.c3Id}" type="button">${escapeHtml(q.c3Name)}</button>
      `;

      const titleEl = $('#modalTitle');
      if (q.title) {
        titleEl.textContent = q.title;
        titleEl.classList.remove('hidden');
      } else {
        titleEl.classList.add('hidden');
      }

      const quoteEl = $('#modalQuoteText');
      quoteEl.textContent = q.quote;
      quoteEl.classList.toggle('long-essay', q.quote.length > 260);

      const enEl = $('#modalQuoteEn');
      if (q.quoteEn) {
        enEl.textContent = q.quoteEn;
        enEl.classList.remove('hidden');
      } else {
        enEl.classList.add('hidden');
      }

      const authorBtn = $('#modalAuthorBtn');
      authorBtn.textContent = q.author;
      authorBtn.onclick = () => jumpToAuthor(q.author);

      const typeBadge = $('#modalTypeBadge');
      typeBadge.textContent = q.contentType;
      typeBadge.className = `type-badge ${q.contentType === '좋은 글' ? 'essay' : ''}`;

      const explEl = $('#modalExplanation');
      if (q.explanation) {
        explEl.textContent = q.explanation;
        explEl.classList.remove('hidden');
      } else {
        explEl.classList.add('hidden');
      }

      $('#modalTags').innerHTML = q.tags
        .map((t) => `<button class="tag-chip" data-jump-tag="${escapeHtml(t)}" type="button">#${escapeHtml(t)}</button>`)
        .join('');

      const savedEntry = state.bookmarks.map[String(q.id)];
      $('#modalMemoInput').value = savedEntry?.memo || '';
      updateBookmarkIndicators();

      // Related quotes
      const relatedSec = $('#modalRelatedSection');
      const related = data.related || [];
      if (related.length > 0) {
        relatedSec.classList.remove('hidden');
        $('#modalRelatedList').innerHTML = related
          .map(
            (r) => `
              <button class="related-item" data-open-id="${r.id}" type="button">
                <div class="related-item-quote">${escapeHtml(r.quote)}</div>
                <div class="related-item-author">— ${escapeHtml(r.author)}</div>
              </button>
            `
          )
          .join('');
      } else {
        relatedSec.classList.add('hidden');
      }

      $('#quoteModal').classList.remove('hidden');
      document.body.style.overflow = 'hidden';
    } catch (err) {
      showToast(err.message);
    }
  }

  function closeModal() {
    $('#quoteModal').classList.add('hidden');
    document.body.style.overflow = '';
    state.modalQuote = null;
  }

  // ---------------------------------------------------------------------------
  // Event Binding
  // ---------------------------------------------------------------------------
  function bindEvents() {
    // Header Navigation
    $('#brandHomeBtn').addEventListener('click', () => switchTab('daily'));
    $$('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('#themeToggleBtn').addEventListener('click', toggleTheme);
    $('#quickSearchBtn').addEventListener('click', () => {
      switchTab('explore');
      setTimeout(() => $('#searchInput').focus(), 60);
    });

    // Keyboard shortcuts: '/' for search, 'Escape' to close modal
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !$('#quoteModal').classList.contains('hidden')) {
        closeModal();
        return;
      }
      if (
        ev.key === '/' &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
      ) {
        ev.preventDefault();
        switchTab('explore');
        setTimeout(() => $('#searchInput').focus(), 40);
      }
    });

    // Daily Hero Controls
    $('#dailyCategorySelect').addEventListener('change', (ev) => {
      loadDailyQuote(state.daily.date, ev.target.value);
    });
    $('#prevDayBtn').addEventListener('click', () => loadDailyQuote(shiftDate(state.daily.date, -1)));
    $('#nextDayBtn').addEventListener('click', () => loadDailyQuote(shiftDate(state.daily.date, 1)));
    $('#todayDayBtn').addEventListener('click', () => loadDailyQuote(state.today || getClientToday()));
    $('#dailyDateInput').addEventListener('change', (ev) => {
      if (ev.target.value) loadDailyQuote(ev.target.value);
    });
    $('#heroRandomBtn').addEventListener('click', loadRandomIntoHero);
    $('#heroCopyBtn').addEventListener('click', () => copyQuoteText(state.daily.quote));
    $('#heroImageBtn').addEventListener('click', () => downloadQuoteCardImage(state.daily.quote));
    $('#heroBookmarkBtn').addEventListener('click', () => {
      if (state.daily.quote) toggleBookmark(state.daily.quote.id);
    });

    $('#seeAllCategoriesBtn').addEventListener('click', () => switchTab('categories'));
    $('#goExploreBtn').addEventListener('click', () => switchTab('explore'));
    $('#bookmarksGoExploreBtn').addEventListener('click', () => switchTab('explore'));
    $('#exportBookmarksBtn').addEventListener('click', exportBookmarksTxt);

    // Search & Filters
    let searchTimer = null;
    $('#searchInput').addEventListener('input', (ev) => {
      const val = ev.target.value;
      $('#clearSearchBtn').classList.toggle('hidden', !val);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.explore.q = val.trim();
        state.explore.page = 1;
        fetchExploreQuotes();
      }, 240);
    });

    $('#searchInput').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        clearTimeout(searchTimer);
        state.explore.q = ev.target.value.trim();
        state.explore.page = 1;
        fetchExploreQuotes();
      }
    });

    $('#clearSearchBtn').addEventListener('click', () => {
      $('#searchInput').value = '';
      $('#clearSearchBtn').classList.add('hidden');
      state.explore.q = '';
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $('#searchSubmitBtn').addEventListener('click', () => {
      state.explore.q = $('#searchInput').value.trim();
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $('#exploreRandomBtn').addEventListener('click', async () => {
      const e = state.explore;
      const qs = new URLSearchParams();
      if (e.c1) qs.set('c1', e.c1);
      if (e.c2) qs.set('c2', e.c2);
      if (e.c3) qs.set('c3', e.c3);
      if (e.q) qs.set('q', e.q);
      if (e.tag) qs.set('tag', e.tag);
      if (e.author) qs.set('author', e.author);
      if (e.type) qs.set('type', e.type);
      else qs.set('type', 'all');
      if (e.hasEn) qs.set('hasEn', '1');
      if (e.hasExpl) qs.set('hasExpl', '1');
      try {
        const data = await apiGet(`/api/random?${qs.toString()}`);
        openQuoteModal(data.quote.id);
      } catch (err) {
        showToast(err.message);
      }
    });

    $('#filterC1').addEventListener('change', (ev) => {
      state.explore.c1 = ev.target.value;
      state.explore.c2 = '';
      state.explore.c3 = '';
      state.explore.page = 1;
      populateC2Select(state.explore.c1);
      fetchExploreQuotes();
    });

    $('#filterC2').addEventListener('change', (ev) => {
      state.explore.c2 = ev.target.value;
      state.explore.c3 = '';
      state.explore.page = 1;
      populateC3Select(state.explore.c1, state.explore.c2);
      fetchExploreQuotes();
    });

    $('#filterC3').addEventListener('change', (ev) => {
      state.explore.c3 = ev.target.value;
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $('#filterSort').addEventListener('change', (ev) => {
      state.explore.sort = ev.target.value;
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $$('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.explore.type = btn.dataset.type;
        state.explore.page = 1;
        $$('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        fetchExploreQuotes();
      });
    });

    $('#filterHasEn').addEventListener('change', (ev) => {
      state.explore.hasEn = ev.target.checked;
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $('#filterHasExpl').addEventListener('change', (ev) => {
      state.explore.hasExpl = ev.target.checked;
      state.explore.page = 1;
      fetchExploreQuotes();
    });

    $('#resetFiltersBtn').addEventListener('click', resetExploreFilters);
    $('#emptyResetBtn').addEventListener('click', resetExploreFilters);

    // Taxonomy & Author Filter Inputs
    $('#categoryFilterInput').addEventListener('input', (ev) => {
      state.taxonomy.filterText = ev.target.value;
      renderTaxonomyView();
    });

    let authorTimer = null;
    $('#authorSearchInput').addEventListener('input', (ev) => {
      clearTimeout(authorTimer);
      authorTimer = setTimeout(() => renderAuthorsList(ev.target.value.trim()), 200);
    });

    // Modal Controls
    $('#closeModalBtn').addEventListener('click', closeModal);
    $('#quoteModal').addEventListener('click', (ev) => {
      if (ev.target === $('#quoteModal')) closeModal();
    });
    $('#modalCopyBtn').addEventListener('click', () => copyQuoteText(state.modalQuote));
    $('#modalImageBtn').addEventListener('click', () => downloadQuoteCardImage(state.modalQuote));
    $('#modalBookmarkBtn').addEventListener('click', () => {
      if (state.modalQuote) toggleBookmark(state.modalQuote.id);
    });
    $('#modalSaveMemoBtn').addEventListener('click', () => {
      if (!state.modalQuote) return;
      const memo = $('#modalMemoInput').value.trim();
      toggleBookmark(state.modalQuote.id, memo);
    });

    // Delegated clicks across the entire document
    document.addEventListener('click', (ev) => {
      // Calendar strip day click
      const calBtn = ev.target.closest('[data-cal-date]');
      if (calBtn) {
        loadDailyQuote(calBtn.dataset.calDate);
        return;
      }

      // Taxonomy sidebar C1 switch
      const taxC1 = ev.target.closest('[data-tax-c1]');
      if (taxC1) {
        state.taxonomy.selectedC1Id = Number(taxC1.dataset.taxC1);
        state.taxonomy.filterText = '';
        $('#categoryFilterInput').value = '';
        renderTaxonomyView();
        return;
      }

      // Remove active filter chip
      const remBtn = ev.target.closest('[data-remove-filter]');
      if (remBtn) {
        const key = remBtn.dataset.removeFilter;
        if (key === 'c1') {
          state.explore.c1 = '';
          state.explore.c2 = '';
          state.explore.c3 = '';
        } else if (key === 'c2') {
          state.explore.c2 = '';
          state.explore.c3 = '';
        } else if (key === 'hasEn' || key === 'hasExpl') {
          state.explore[key] = false;
        } else {
          state.explore[key] = '';
        }
        state.explore.page = 1;
        syncExploreInputsFromState();
        fetchExploreQuotes();
        return;
      }

      // Pagination button
      const pageBtn = ev.target.closest('[data-page]');
      if (pageBtn && !pageBtn.disabled) {
        state.explore.page = Number(pageBtn.dataset.page);
        fetchExploreQuotes();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Jump by Tag
      const tagBtn = ev.target.closest('[data-jump-tag]');
      if (tagBtn) {
        ev.stopPropagation();
        jumpToTag(tagBtn.dataset.jumpTag);
        return;
      }

      // Jump by Author
      const authorBtn = ev.target.closest('[data-jump-author]');
      if (authorBtn) {
        ev.stopPropagation();
        jumpToAuthor(authorBtn.dataset.jumpAuthor);
        return;
      }

      // Jump by Category
      const catBtn = ev.target.closest('[data-jump-c1]');
      if (catBtn) {
        ev.stopPropagation();
        jumpToCategory(catBtn.dataset.jumpC1, catBtn.dataset.jumpC2 || '', catBtn.dataset.jumpC3 || '');
        return;
      }

      // Card Quick Copy
      const copyBtn = ev.target.closest('[data-copy-id]');
      if (copyBtn) {
        ev.stopPropagation();
        const id = Number(copyBtn.dataset.copyId);
        const found =
          state.explore.items.find((x) => x.id === id) ||
          state.bookmarks.items.find((x) => x.id === id);
        if (found) copyQuoteText(found);
        return;
      }

      // Card Quick Bookmark
      const bmBtn = ev.target.closest('[data-bookmark-id]');
      if (bmBtn) {
        ev.stopPropagation();
        toggleBookmark(Number(bmBtn.dataset.bookmarkId));
        return;
      }

      // Open Quote Detail Modal
      const card = ev.target.closest('[data-open-id]');
      if (card) {
        openQuoteModal(Number(card.dataset.openId));
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------------
  async function init() {
    initTheme();
    bindEvents();

    try {
      const [meta] = await Promise.all([apiGet('/api/meta'), loadBookmarks()]);
      state.meta = meta;
      state.today = meta.today || getClientToday();

      const s = meta.stats;
      $('#headerStats').textContent = `${s.total.toLocaleString()}편의 명언 · ${s.c3Count}개 분류`;
      $('#footerStats').textContent = `명언 ${s.quoteCount.toLocaleString()} · 좋은 글 ${s.essayCount.toLocaleString()} · 영문 포함 ${s.enCount.toLocaleString()} · 저자 ${s.authorCount.toLocaleString()}명`;
      $('#taxonomyDesc').textContent = `${s.c1Count}개 대분류 · ${s.c2Count}개 중분류 · ${s.c3Count}개 소분류 체계로 총 ${s.total.toLocaleString()}편의 글을 탐색할 수 있습니다.`;

      // Show web deploy ZIP download button only when running on local Node server
      const zipBtn = $('#downloadWebZipBtn');
      if (zipBtn && !meta.isStaticBuild) {
        zipBtn.classList.remove('hidden');
      }

      renderHomeOverview();
      populateC1Select();
      renderTaxonomyView();
      renderAuthorsList();

      await loadDailyQuote(state.today);
      startMidnightCountdown();
    } catch (err) {
      console.error(err);
      showToast('데이터를 불러오지 못했습니다. 서버 실행 상태를 확인해 주세요.');
    }
  }

  init();
})();
