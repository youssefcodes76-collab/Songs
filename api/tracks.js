// Cache بسيط في الذاكرة لمدة 6 ساعات
let cache = {
  data: null,
  expiresAt: 0
};
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

// رابط إعلان صوتي تجريبي (بدّله برابط ملف صوتي MP3/OGG عندك)
const SAMPLE_AD = {
  type: "ad",
  id: "ad_audio_01",
  title: "إعلان صوتي تجريبي",
  duration_sec: 10,
  audio_url: "https://actions.google.com/sounds/v1/alarms/beep_short.ogg"
};

// قائمة كلمات/وسوم مستبعدة (عدّلها وزوّد عليها براحتك)
const BLOCKED_WORDS = [
  "explicit",
  "nsfw",
  "18+",
  "xxx",
  "سافل",
  "اباحي",
  "إباحي"
];

// كلمات دالة لتصنيف المصري والعربي
const EGYPTIAN_WORDS = ["egypt", "egyptian", "cairo", "مصر", "مصري", "مهرجانات", "شعبي"];
const ARABIC_WORDS = ["arabic", "arab", "عربي", "عرب", "خليجي", "طرب", "شامي"];

// توحيد وتنظيف النص العربي والإنجليزي للبحث والمقارنة
function normalizeText(str = "") {
  return str
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "") // إزالة التشكيل
    .replace(/[أإآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// فحص إذا كان المحتوى غير لائق
function isBlocked(track) {
  const combined = normalizeText(
    `${track.title || ""} ${track.user?.name || ""} ${track.genre || ""} ${track.tags || ""}`
  );
  return BLOCKED_WORDS.some((word) => combined.includes(normalizeText(word)));
}

// تحديد تصنيف الأغنية: egyptian / arabic / foreign
function detectCategory(track) {
  const rawCombined = `${track.title || ""} ${track.user?.name || ""} ${track.genre || ""} ${track.tags || ""}`;
  const norm = normalizeText(rawCombined);

  if (EGYPTIAN_WORDS.some((w) => norm.includes(normalizeText(w)))) {
    return "egyptian";
  }
  if (ARABIC_WORDS.some((w) => norm.includes(normalizeText(w))) || /[\u0600-\u06FF]/.test(rawCombined)) {
    return "arabic";
  }
  return "foreign";
}

// جلب الأغاني من Audius مع Cache
async function getTracksCached() {
  const now = Date.now();
  if (cache.data && now < cache.expiresAt) {
    return cache.data;
  }

  // جلب قائمة تريند/أحدث من Audius
  const res = await fetch("https://discoveryprovider.audius.co/v1/tracks/trending?app_name=FreeSpotifyApp");
  if (!res.ok) {
    throw new Error(`Audius API error: ${res.status}`);
  }

  const json = await res.json();
  const rawList = Array.isArray(json.data) ? json.data : [];

  const cleanedTracks = rawList
    .filter((item) => item && item.id && item.title && !isBlocked(item))
    .map((item) => ({
      type: "track",
      id: String(item.id),
      title: item.title,
      artist: item.user?.name || "Unknown Artist",
      category: detectCategory(item),
      genre: item.genre || "General",
      duration_sec: item.duration || 0,
      artwork_url: item.artwork?.["480x480"] || item.artwork?.["150x150"] || null,
      stream_url: `https://discoveryprovider.audius.co/v1/tracks/${item.id}/stream?app_name=FreeSpotifyApp`
    }));

  cache = {
    data: cleanedTracks,
    expiresAt: now + CACHE_TTL_MS
  };

  return cleanedTracks;
}

// دمج إعلان صوتي كل 3 أغاني
function injectAdsEvery(items, everyCount = 3) {
  const result = [];
  let trackCounter = 0;

  for (const item of items) {
    result.push(item);
    if (item.type === "track") {
      trackCounter++;
      if (trackCounter % everyCount === 0) {
        result.push({ ...SAMPLE_AD });
      }
    }
  }
  return result;
}

export default async function handler(req, res) {
  // السماح للتطبيق بالوصول للـ API (CORS)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const query = normalizeText(req.query.q || "");
    const categoryFilter = (req.query.category || "all").toLowerCase();

    let tracks = await getTracksCached();

    // فلترة حسب التصنيف لو تم تحديده (egyptian / arabic / foreign)
    if (categoryFilter !== "all") {
      tracks = tracks.filter((t) => t.category === categoryFilter);
    }

    // بحث وترتيب حسب الأولوية لو المستخدم كتب كلمة بحث
    if (query) {
      tracks = tracks
        .map((t) => {
          const normTitle = normalizeText(t.title);
          const normArtist = normalizeText(t.artist);
          let score = 0;

          if (normTitle === query || normArtist === query) score = 100;
          else if (normTitle.startsWith(query) || normArtist.startsWith(query)) score = 75;
          else if (normTitle.includes(query) || normArtist.includes(query)) score = 50;
          else if (normalizeText(t.genre).includes(query)) score = 20;

          return { track: t, score };
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.track);
    }

    const feed = injectAdsEvery(tracks, 3);

    return res.status(200).json({
      count: tracks.length,
      feed
    });
  } catch (err) {
    return res.status(500).json({
      error: "Failed to load tracks",
      details: err.message
    });
  }
    }
      
