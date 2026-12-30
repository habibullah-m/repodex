// Source for https://atsu.moe
const BASE = 'https://atsu.moe';
const CDN = 'https://cdn.atsu.moe';
const LIMIT = 24;
const requests = App.createRequestManager({ rateLimit: { requestsPerSecond: 4 } });

const FEEDS = [
  { id: 'popular', name: 'Popular', path: '/api/home2/popular', timeframe: 'daily' },
  { id: 'hot', name: 'Hot Updates', path: '/api/home2/hotUpdates' },
  { id: 'recent', name: 'Recently Updated', path: '/api/home2/recentlyUpdated' },
  { id: 'new', name: 'Recently Added', path: '/api/home2/recentlyAdded' },
  { id: 'top', name: 'Top Rated', path: '/api/home2/topRated' },
  { id: 'rising', name: 'Rising', path: '/api/home2/rising' },
  { id: 'arrivals', name: 'Hot Arrivals', path: '/api/home2/hotArrivals' },
  { id: 'hidden', name: 'Hidden Gems', path: '/api/home2/hiddenGems' },
];

const FEED_BY_ID = {};
for (var fi = 0; fi < FEEDS.length; fi++) FEED_BY_ID[FEEDS[fi].id] = FEEDS[fi];

const pageCache = {};

function query(params) {
  var parts = [];
  for (var key in params) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
    var value = params[key];
    if (value === undefined || value === null || value === '') continue;
    parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
  }
  return parts.length ? '?' + parts.join('&') : '';
}

async function getJson(path) {
  var url = /^https?:\/\//i.test(path) ? path : BASE + path;
  var response = await requests.schedule(App.createRequest({
    url: url,
    method: 'GET',
    headers: { Accept: 'application/json' },
  }));
  if (!response || response.status >= 400) {
    throw new Error('Atsumaru request failed' + (response && response.status ? ' (HTTP ' + response.status + ')' : '') + ': ' + path);
  }
  try {
    return JSON.parse(response.data);
  } catch (e) {
    throw new Error('Atsumaru returned invalid JSON for ' + path);
  }
}

function cleanText(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDesc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .trim();
}

function imageUrl(value) {
  var raw = value;
  if (raw && typeof raw === 'object') {
    raw = raw.mediumImage || raw.largeImage || raw.smallImage || raw.image || raw.poster || '';
  }
  var text = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (text.indexOf('//') === 0) return 'https:' + text;
  text = text.replace(/^\/+/, '');
  if (text.indexOf('static/') === 0) return CDN + '/' + text;
  return CDN + '/static/' + text;
}

function listImage(item) {
  if (!item) return '';
  return imageUrl(item.posterSmall || item.smallImage || item.posterMedium || item.mediumImage || item.poster || item.image || item.largeImage || '');
}

function toResults(items) {
  var results = [];
  if (!Array.isArray(items)) return results;
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item || item.id === undefined || item.id === null) continue;
    results.push({
      mangaId: String(item.id),
      title: cleanText(item.title) || 'Untitled',
      image: listImage(item),
    });
  }
  return results;
}

function mapStatus(value) {
  var text = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (text === 'ongoing') return 'ONGOING';
  if (text === 'completed') return 'COMPLETED';
  if (text === 'hiatus') return 'HIATUS';
  if (text === 'canceled' || text === 'cancelled') return 'CANCELLED';
  return 'UNKNOWN';
}

async function getMangaPage(mangaId) {
  var id = String(mangaId === undefined || mangaId === null ? '' : mangaId).trim();
  if (!id) throw new Error('mangaId is required');
  if (pageCache[id]) return pageCache[id];
  var data = await getJson('/api/manga/page' + query({ id: id }));
  if (!data || !data.mangaPage) throw new Error('Manga not found: ' + id);
  pageCache[id] = data.mangaPage;
  return data.mangaPage;
}

async function readNovelChapter(mangaId, chapterId) {
  var data = await getJson('/api/read/novelChapter' + query({ mangaId: mangaId, chapterId: chapterId }));
  var chapter = data && data.readNovelChapter;
  if (!chapter) throw new Error('Novel chapter not found: ' + chapterId);
  var paragraphs = Array.isArray(chapter.paragraphs) ? chapter.paragraphs : [];
  var chunks = [];
  for (var i = 0; i < paragraphs.length; i++) {
    var paragraph = paragraphs[i];
    if (paragraph === undefined || paragraph === null) continue;
    var text = typeof paragraph === 'string' ? paragraph : String(paragraph);
    if (text.trim()) chunks.push(text);
  }
  return {
    id: String(chapterId),
    mangaId: String(mangaId),
    pages: [],
    text: chunks.join('\n\n'),
  };
}

async function readComicChapter(mangaId, chapterId) {
  var data = await getJson('/api/read/chapter' + query({ mangaId: mangaId, chapterId: chapterId }));
  var chapter = data && data.readChapter;
  if (!chapter) throw new Error('Chapter not found: ' + chapterId);
  var pages = [];
  var rawPages = Array.isArray(chapter.pages) ? chapter.pages : [];
  for (var i = 0; i < rawPages.length; i++) {
    var page = rawPages[i];
    var address = imageUrl(page && typeof page === 'object' ? page.image : page);
    if (address) pages.push(address);
  }
  if (!pages.length) {
    try {
      return await readNovelChapter(mangaId, chapterId);
    } catch (e) {
      // Fall through to the clear error below.
    }
    throw new Error('No pages found for chapter ' + chapterId + ' of ' + mangaId);
  }
  return { id: String(chapterId), mangaId: String(mangaId), pages: pages };
}

class Source {
  getSourceFeeds() {
    var feeds = [];
    for (var i = 0; i < FEEDS.length; i++) feeds.push({ id: FEEDS[i].id, name: FEEDS[i].name });
    return feeds;
  }

  async getSearchResults(request, metadata) {
    request = request || {};
    var pageNumber = metadata && Number(metadata.page) > 0 ? Math.floor(Number(metadata.page)) : 1;
    var title = cleanText(request.title || '');
    var tags = [];
    if (Array.isArray(request.tags)) {
      for (var i = 0; i < request.tags.length; i++) {
        var tag = request.tags[i];
        var tagId = tag && typeof tag === 'object' ? tag.id : tag;
        if (tagId !== undefined && tagId !== null && String(tagId).trim()) tags.push(String(tagId).trim());
      }
    }
    var items = [];
    if (title || tags.length) {
      var params = { limit: LIMIT, page: pageNumber - 1, sort: 'popularity' };
      if (title) params.q = title;
      if (tags.length) params.genres = tags.join(',');
      var data = await getJson('/api/rs/search/series' + query(params));
      items = data && Array.isArray(data.items) ? data.items : [];
    } else {
      var feedId = request.feed ? String(request.feed) : FEEDS[0].id;
      var feed = FEED_BY_ID[feedId];
      if (!feed) throw new Error('Unknown feed: ' + feedId);
      var feedParams = { offset: (pageNumber - 1) * LIMIT, limit: LIMIT };
      if (feed.timeframe) feedParams.timeframe = feed.timeframe;
      var feedData = await getJson(feed.path + query(feedParams));
      items = feedData && Array.isArray(feedData.items) ? feedData.items : [];
    }
    var results = toResults(items);
    return {
      results: results,
      metadata: results.length >= LIMIT ? { page: pageNumber + 1 } : undefined,
    };
  }

  async getMangaDetails(mangaId) {
    var manga = await getMangaPage(mangaId);
    var tags = [];
    var genres = Array.isArray(manga.genres) ? manga.genres : [];
    for (var i = 0; i < genres.length; i++) {
      var name = cleanText(genres[i] && genres[i].name);
      if (name && tags.indexOf(name) < 0) tags.push(name);
    }
    if (!tags.length && Array.isArray(manga.tags)) {
      for (var j = 0; j < manga.tags.length; j++) {
        var extra = cleanText(manga.tags[j] && manga.tags[j].name);
        if (extra && tags.indexOf(extra) < 0) tags.push(extra);
      }
    }
    var authors = [];
    var rawAuthors = Array.isArray(manga.authors) ? manga.authors : [];
    for (var k = 0; k < rawAuthors.length; k++) {
      var authorName = cleanText(rawAuthors[k] && rawAuthors[k].name);
      if (authorName) authors.push(authorName);
    }
    return {
      mangaInfo: {
        title: cleanText(manga.title || manga.englishTitle) || 'Untitled',
        image: imageUrl(manga.poster),
        desc: cleanDesc(manga.synopsis),
        status: mapStatus(manga.status),
        author: authors.join(', '),
        tags: tags,
      },
    };
  }

  async getChapters(mangaId) {
    var manga = await getMangaPage(mangaId);
    var data = await getJson('/api/manga/allChapters' + query({ mangaId: String(mangaId) }));
    if (!data || !Array.isArray(data.chapters)) throw new Error('Could not load chapters for ' + mangaId);
    var groupMap = {};
    var scanlators = Array.isArray(manga.scanlators) ? manga.scanlators : [];
    for (var s = 0; s < scanlators.length; s++) {
      var scanlator = scanlators[s];
      if (scanlator && scanlator.id !== undefined && scanlator.id !== null) {
        groupMap[String(scanlator.id)] = cleanText(scanlator.name);
      }
    }
    var isNovel = String(manga.medium || '').trim().toLowerCase() === 'novel';
    var chapters = [];
    for (var i = 0; i < data.chapters.length; i++) {
      var chapter = data.chapters[i];
      if (!chapter || chapter.id === undefined || chapter.id === null) continue;
      if (!isNovel && Number(chapter.pageCount) === 0) continue;
      var title = cleanText(chapter.title);
      var number = Number(chapter.number);
      if (!isFinite(number)) {
        var match = title.match(/(\d+(?:\.\d+)?)/);
        number = match ? Number(match[1]) : 0;
      }
      var time = Number(chapter.createdAt);
      if (!isFinite(time)) time = 0;
      var displayName = (title || ('Chapter ' + number)).replace(/\bpaid\b\s*/ig, '').replace(/\s{2,}/g, ' ').trim();
      if (!displayName) displayName = title || ('Chapter ' + number);
      var item = {
        id: String(chapter.id),
        name: displayName,
        number: number,
        time: time,
      };
      var group = groupMap[String(chapter.scanlationMangaId)];
      if (group) item.group = group;
      chapters.push(item);
    }
    chapters.sort(function (a, b) {
      if (b.time !== a.time) return b.time - a.time;
      if (b.number !== a.number) return b.number - a.number;
      return 0;
    });
    return chapters;
  }

  async getChapterDetails(mangaId, chapterId) {
    if (mangaId === undefined || mangaId === null || !String(mangaId).trim()) throw new Error('mangaId is required');
    if (chapterId === undefined || chapterId === null || !String(chapterId).trim()) throw new Error('chapterId is required');
    var manga = await getMangaPage(mangaId);
    var isNovel = String(manga.medium || '').trim().toLowerCase() === 'novel';
    if (isNovel) return readNovelChapter(String(mangaId), String(chapterId));
    return readComicChapter(String(mangaId), String(chapterId));
  }

  async getSearchTags() {
    var data = await getJson('/api/explore/availableFilters');
    var genres = data && Array.isArray(data.genres) ? data.genres : [];
    var tags = [];
    for (var i = 0; i < genres.length; i++) {
      var genre = genres[i];
      if (!genre || genre.id === undefined || genre.id === null) continue;
      var label = cleanText(genre.name);
      if (!label) continue;
      tags.push({ id: String(genre.id), label: label });
    }
    if (!tags.length) throw new Error('No genres returned by Atsumaru');
    return tags;
  }
}

module.exports = { Source };
