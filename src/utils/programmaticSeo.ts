export interface ProgrammaticFaqItem {
  q: string;
  a: string;
}

export interface ProgrammaticLandingConfig {
  slug: string;
  label: string;
  basePath: 'genre' | 'tag' | 'category';
  canonicalPath: string;
  routeKindLabel: string;
  h1: string;
  title: string;
  description: string;
  keywords: string;
  intro: string;
  longDescription: string;
  filter: {
    genre?: string;
    status?: 'all' | 'Ongoing' | 'Completed';
    sort?: 'popular' | 'rating' | 'newest';
    q?: string;
  };
  searchFallbackQuery: string;
  relatedSlugs: Array<{ path: string; label: string }>;
  faqs: ProgrammaticFaqItem[];
}

export interface ProviderSeoLandingConfig {
  provider: string;
  displayName: string;
  h1: string;
  intro: string;
  longDescription: string;
  faqs: ProgrammaticFaqItem[];
  relatedGenres: Array<{ path: string; label: string }>;
}

export interface CuratedLandingPreset {
  slug: string;
  label: string;
  h1: string;
  title: string;
  description: string;
  intro: string;
  genre?: string;
  status?: 'all' | 'Ongoing' | 'Completed';
  sort?: 'popular' | 'rating' | 'newest';
  q?: string;
  searchFallbackQuery: string;
  keywords: string[];
}

export const CURATED_PROGRAMMATIC_PAGES: CuratedLandingPreset[] = [
  {
    slug: 'ceo',
    label: 'CEO Dramas',
    h1: 'Best CEO Vertical Short Dramas Online in HD',
    title: 'Genre CEO Dramas — Watch Free Best Short Series HD | KanoDrama',
    description:
      'Explore the CEO genre catalog: trending boss romances, secret tycoons, and office power-couple vertical short dramas in HD on KanoDrama.',
    intro:
      'Discover binge-worthy CEO short dramas featuring dominant tech moguls, contract marriages, hidden identities, and unforgettable boardroom twists across 82+ global platforms.',
    genre: 'CEO',
    sort: 'popular',
    searchFallbackQuery: 'CEO',
    keywords: ['CEO short drama', 'watch free CEO series online', 'dominating boss romance', 'vertical CEO drama'],
  },
  {
    slug: 'romance',
    label: 'Romance',
    h1: 'Top Romance Vertical Short Dramas & Love Stories',
    title: 'Genre Romance — Watch Free Top Love Stories HD | KanoDrama',
    description:
      'Browse the Romance genre directory featuring second-chance love stories, sweet crushes, and flash marriage vertical dramas in HD on KanoDrama.',
    intro:
      'Explore heartwarming first loves, whirlwind flash marriages, and passionate reunion mini-series crafted in crisp 9:16 vertical cinema quality with English and Indonesian subtitles.',
    genre: 'Romance',
    sort: 'popular',
    searchFallbackQuery: 'Romance',
    keywords: ['romance short drama', 'watch free love stories online', 'Asian romance mini series', 'sweet vertical drama'],
  },
  {
    slug: 'billionaire',
    label: 'Billionaire',
    h1: 'Trending Billionaire Short Dramas & Secret Heir Series',
    title: 'Genre Billionaire — Watch Free Secret Heir Dramas HD | KanoDrama',
    description:
      'Explore the Billionaire genre hub for undercover tycoon sagas, luxury heiress twists, and secret empire short dramas in HD on KanoDrama.',
    intro:
      'Watch underdog heroes reveal secret multi-billion empires and humble brides marry into the world’s wealthiest families—updated daily with fast episode streaming.',
    genre: 'Billionaire',
    sort: 'popular',
    searchFallbackQuery: 'Billionaire',
    keywords: ['billionaire short drama', 'secret billionaire series', 'tycoon romance drama', 'wealthy heir mini series'],
  },
  {
    slug: 'revenge',
    label: 'Revenge',
    h1: 'Best Revenge & Rebirth Short Dramas Online',
    title: 'Genre Revenge & Rebirth — Watch Free Short Dramas HD | KanoDrama',
    description:
      'Stream the Revenge genre catalog packed with betrayal payback arcs, reborn heiresses, and high-stakes time-loop thrillers in HD on KanoDrama.',
    intro:
      'Experience gripping payback plots, reborn heiresses reclaiming their destiny, and poetic justice delivered minute-by-minute in sharp HD vertical episodes.',
    genre: 'Revenge',
    sort: 'popular',
    searchFallbackQuery: 'Revenge',
    keywords: ['revenge short drama', 'rebirth drama series', 'betrayal payback drama', 'watch free revenge mini series'],
  },
  {
    slug: 'fantasy',
    label: 'Fantasy',
    h1: 'Fantasy, Cultivation & Supernatural Short Dramas',
    title: 'Genre Fantasy & Cultivation — Watch Free Dramas HD | KanoDrama',
    description:
      'Dive into the Fantasy genre catalog with immortal cultivation, dragon gods, time travel, and supernatural romance mini-series on KanoDrama.',
    intro:
      'Step into worlds of immortal masters, hidden dragon kings, mythical systems, and supernatural romance with seamless multi-provider HD playback.',
    genre: 'Fantasy',
    sort: 'popular',
    searchFallbackQuery: 'Fantasy',
    keywords: ['fantasy short drama', 'immortal cultivation series', 'dragon king drama', 'supernatural vertical drama'],
  },
  {
    slug: 'historical',
    label: 'Historical',
    h1: 'Historical Palace & Royal Dynasty Short Dramas',
    title: 'Genre Historical Palace — Watch Free Costume Dramas | KanoDrama',
    description:
      'Explore the Historical genre collection of royal palace intrigue, emperor romance, and ancient dynasty costume short dramas in HD on KanoDrama.',
    intro:
      'Immerse yourself in royal court rivalries, noble generals, and forbidden palace love stories rendered with rich period costumes and dramatic cliffhangers.',
    genre: 'Historical',
    sort: 'popular',
    searchFallbackQuery: 'Historical',
    keywords: ['historical short drama', 'palace intrigue series', 'ancient costume mini drama', 'empress romance'],
  },
  {
    slug: 'action',
    label: 'Action',
    h1: 'Action, Martial Arts & Undercover Agent Short Dramas',
    title: 'Genre Action & Martial Arts — Watch Free Series HD | KanoDrama',
    description:
      'Watch the Action genre lineup of martial arts masters, special forces heroes, and undercover bodyguard vertical short dramas in HD on KanoDrama.',
    intro:
      'High-impact choreography, fearless lone warriors, and covert protectors defending those they love across explosive short-form episodes.',
    genre: 'Action',
    sort: 'popular',
    searchFallbackQuery: 'Action',
    keywords: ['action short drama', 'martial arts mini series', 'undercover hero drama', 'bodyguard short drama'],
  },
  {
    slug: 'dubbed',
    label: 'Dubbed Series',
    h1: 'English & Multi-Language Dubbed Short Dramas',
    title: 'Genre Dubbed Series — Watch Free Voiceover Dramas HD | KanoDrama',
    description:
      'Browse the Dubbed genre catalog featuring clear voiceovers and synchronized subtitles across top Asian short-drama platforms on KanoDrama.',
    intro:
      'Prefer hands-free bingeing? Browse full-season dubbed short dramas ready for instant vertical playback without missing a single line of dialogue.',
    genre: 'Dubbed',
    sort: 'popular',
    searchFallbackQuery: 'Dubbed',
    keywords: ['dubbed short drama', 'English dubbed mini series', 'voiceover vertical drama'],
  },
  {
    slug: 'ceo-romance',
    label: 'CEO Romance',
    h1: 'Best CEO Romance Short Dramas & Contract Marriage Hits',
    title: 'Genre CEO Romance — Watch Free Boss Love Series HD | KanoDrama',
    description:
      'Watch top-rated CEO Romance genre vertical short dramas, cold boss falls first tropes, and secret office love stories in HD on KanoDrama.',
    intro:
      'From icy billionaires falling head-over-heels to whirlwind contract marriages turned real love, stream the most popular CEO romance short dramas in one curated hub.',
    genre: 'CEO',
    q: 'Romance',
    sort: 'popular',
    searchFallbackQuery: 'CEO Romance',
    keywords: ['CEO romance drama', 'cold boss love story', 'contract marriage short drama'],
  },
  {
    slug: 'billionaire-revenge',
    label: 'Billionaire Revenge',
    h1: 'Billionaire Revenge & Hidden Identity Payback Dramas',
    title: 'Genre Billionaire Revenge — Watch Free Payback Hits | KanoDrama',
    description:
      'Watch explosive Billionaire Revenge genre short dramas where underestimated heirs expose traitors and reclaim their empire in HD on KanoDrama.',
    intro:
      'Nothing beats the moment a disguised tycoon drops the mask. Explore top billionaire revenge mini-series packed with high-society karma and fast-paced cliffhangers.',
    genre: 'Revenge',
    q: 'Billionaire',
    sort: 'popular',
    searchFallbackQuery: 'Billionaire Revenge',
    keywords: ['billionaire revenge drama', 'hidden identity tycoon', 'payback short series'],
  },
  {
    slug: 'hidden-identity-ceo',
    label: 'Hidden Identity CEO',
    h1: 'Hidden Identity CEO & Undercover Tycoon Short Dramas',
    title: 'Genre Hidden Identity CEO — Undercover Tycoon HD | KanoDrama',
    description:
      'Watch undercover billionaire and Hidden Identity CEO genre vertical short dramas in HD with instant episode streaming on KanoDrama.',
    intro:
      'Disguised as delivery drivers, interns, or humble spouses—discover fan-favorite hidden identity CEO dramas that deliver unforgettable reveal scenes.',
    genre: 'CEO',
    q: 'Secret',
    sort: 'popular',
    searchFallbackQuery: 'Secret CEO',
    keywords: ['hidden identity CEO', 'undercover billionaire drama', 'secret boss short series'],
  },
  {
    slug: 'flash-marriage-romance',
    label: 'Flash Marriage Romance',
    h1: 'Flash Marriage & Instant Husband Romance Short Dramas',
    title: 'Genre Flash Marriage — Instant Husband Romance HD | KanoDrama',
    description:
      'Watch trending Flash Marriage Romance genre short dramas where strangers wed overnight and discover unexpected love and wealth on KanoDrama.',
    intro:
      'Spontaneous courthouse weddings, secret billionaire grooms, and heartwarming slow-burn affection—binge complete flash marriage short dramas in HD.',
    genre: 'Romance',
    q: 'Marriage',
    sort: 'popular',
    searchFallbackQuery: 'Marriage',
    keywords: ['flash marriage drama', 'contract wife romance', 'secret husband short drama'],
  },
  {
    slug: 'completed-ceo-romance',
    label: 'Completed CEO Romance',
    h1: 'Completed CEO Romance Short Dramas (Full Seasons)',
    title: 'Genre Completed CEO Romance — Watch Full Seasons | KanoDrama',
    description:
      'Watch completed CEO Romance genre short dramas from Episode 1 to the finale with zero waiting on KanoDrama.',
    intro:
      'Binge finished CEO romance seasons start-to-finish without cliffhanger delays. Every series here includes full completed episode arcs ready to stream.',
    genre: 'CEO',
    status: 'Completed',
    sort: 'rating',
    searchFallbackQuery: 'CEO',
    keywords: ['completed CEO drama', 'finished romance mini series', 'binge full short drama'],
  },
  {
    slug: 'completed-short-dramas',
    label: 'Completed Full Series',
    h1: 'Completed Vertical Short Dramas — Watch Free Full Seasons',
    title: 'Genre Completed Series — Watch Free Full Seasons | KanoDrama',
    description:
      'Watch 100% completed vertical short drama series from premiere to finale in crisp HD across 82+ platforms on KanoDrama.',
    intro:
      'Skip the wait for weekly updates. Browse full-length completed short drama seasons sorted by top viewer ratings and ready for marathon streaming.',
    status: 'Completed',
    sort: 'popular',
    searchFallbackQuery: 'Complete',
    keywords: ['completed short dramas', 'full season vertical series', 'watch free finished mini drama'],
  },
  {
    slug: 'top-rated-romance',
    label: 'Top Rated Romance',
    h1: 'Highest Rated Romance Short Dramas of 2026',
    title: 'Genre Top Rated Romance — Best Love Mini-Series | KanoDrama',
    description:
      'Watch the highest-rated Romance genre short dramas loved by global viewers—handpicked emotional hits in crisp HD on KanoDrama.',
    intro:
      'Curated by viewer ratings and repeat replays, these top-rated romance short dramas deliver unforgettable chemistry, sharp pacing, and high production value.',
    genre: 'Romance',
    sort: 'rating',
    searchFallbackQuery: 'Love',
    keywords: ['top rated romance drama', 'best love mini series', 'highest rated short drama'],
  },
  {
    slug: 'rebirth-revenge',
    label: 'Rebirth & Time-Loop',
    h1: 'Rebirth & Second-Chance Revenge Short Dramas',
    title: 'Genre Rebirth & Time-Loop — Second-Chance Dramas | KanoDrama',
    description:
      'Watch reborn heiress and second-chance time-travel Rebirth genre short dramas where heroes rewrite fate in HD on KanoDrama.',
    intro:
      'Sent back in time after a tragic betrayal, watch fierce protagonists outsmart schemers, protect loved ones, and rise to the top.',
    genre: 'Revenge',
    q: 'Rebirth',
    sort: 'popular',
    searchFallbackQuery: 'Rebirth',
    keywords: ['rebirth short drama', 'reborn heiress revenge', 'time travel payback series'],
  },
  {
    slug: 'royal-palace-drama',
    label: 'Royal Palace & Empress',
    h1: 'Royal Palace, Empress & Court Intrigue Short Dramas',
    title: 'Genre Royal Palace & Empress — Watch Free Dramas HD | KanoDrama',
    description:
      'Watch imperial palace intrigue, strong empress comebacks, and royal romance vertical short dramas in HD on KanoDrama.',
    intro:
      'Enter opulent imperial courts filled with strategic alliances, forbidden royal love, and dramatic throne room reversals.',
    genre: 'Historical',
    q: 'Royal',
    sort: 'popular',
    searchFallbackQuery: 'Queen',
    keywords: ['royal palace drama', 'empress short drama', 'imperial court mini series'],
  },
  {
    slug: 'best-vertical-short-dramas',
    label: 'Best Vertical Dramas',
    h1: 'Best Vertical Short Dramas & Viral Mini-Series Worldwide',
    title: 'Genre Best Vertical Dramas — Viral Short Series HD | KanoDrama',
    description:
      'Watch the most-watched vertical 9:16 short dramas trending globally across DramaBox V2, NetShort, ReelShort V2, and 79+ platforms on KanoDrama.',
    intro:
      'Your global gateway to the top vertical micro-dramas taking over mobile screens—ranked by real-time views, completion rates, and audience ratings.',
    sort: 'popular',
    searchFallbackQuery: 'Love',
    keywords: ['best vertical dramas', 'viral short dramas', 'micro drama streaming', 'top mini series'],
  },
];

const CURATED_MAP = new Map<string, CuratedLandingPreset>(
  CURATED_PROGRAMMATIC_PAGES.map((p) => [p.slug, p])
);

const KNOWN_GENRES = [
  'CEO',
  'Romance',
  'Billionaire',
  'Revenge',
  'Fantasy',
  'Historical',
  'Action',
  'Dubbed',
  'Comedy',
  'Thriller',
  'Mystery',
  'Family',
  'Campus',
  'Medical',
];

function toTitleCase(input: string): string {
  return input
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function cleanSlugSegment(raw: string): string {
  return decodeURIComponent(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function clampMeta(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, Math.max(0, maxLen - 3));
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  );
  if (lastSentenceEnd >= Math.floor(maxLen * 0.68)) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  const boundary =
    lastSpace >= Math.floor((maxLen - 3) * 0.55)
      ? slice.slice(0, lastSpace)
      : slice;
  return `${boundary.replace(/[,:;.\-–—\s]+$/, '').trim()}...`;
}

function buildGenreKeywords(
  label: string,
  subject: string,
  isId: boolean,
  extraSeed: string[] = []
): string {
  const candidates = isId
    ? [
        `genre ${label}`,
        `katalog utama genre ${label}`,
        `nonton online drama pendek genre ${label}`,
        `short drama ${label} full episode`,
        `watch ${subject} genre drama online`,
        `katalog ${label} sub Indo HD`,
        `serial ${subject} terpopuler`,
        `drama China ${subject} sub Indo`,
        'KanoDrama',
        'kano-drama.live',
      ]
    : [
        `${label} genre`,
        `${label} genre directory`,
        `watch ${label} genre short dramas online`,
        `drama pendek genre ${label} sub Indo`,
        `${subject} full episode catalog HD`,
        `best ${subject} vertical dramas`,
        `completed ${subject} mini series`,
        ...extraSeed,
        'KanoDrama',
        'kano-drama.live',
      ];
  return Array.from(new Set(candidates.map((c) => c.trim()).filter(Boolean))).join(', ');
}

function buildTagKeywords(
  label: string,
  subject: string,
  isId: boolean
): string {
  const candidates = isId
    ? [
        `tag #${label}`,
        `topik drama ${label}`,
        `trope ${subject} sub Indo`,
        `tema cerita ${label}`,
        `nonton online trope ${label} full episode`,
        `${label} short drama trope playlist`,
        `update episode ${label} terbaru`,
        `kompilasi drama pendek ${subject}`,
        'KanoDrama',
        'kano-drama.live',
      ]
    : [
        `#${label} tag`,
        `${label} drama trope`,
        `${subject} story theme playlist`,
        `watch ${label} trope short drama online`,
        `tema drama pendek ${label} sub Indo`,
        `cross-genre ${subject} mini series`,
        `fresh ${label} episode drops`,
        'KanoDrama',
        'kano-drama.live',
      ];
  return Array.from(new Set(candidates.map((c) => c.trim()).filter(Boolean))).join(', ');
}

function buildTopicLongDescription(
  topicTitle: string,
  basePath: 'genre' | 'tag' | 'category',
  lang: string = 'id'
): string {
  const isId = lang === 'id';
  if (isId) {
    if (basePath === 'tag') {
      return `Koleksi tema #${topicTitle} di KanoDrama mengumpulkan serial drama pendek vertikal dengan fokus trope dan konflik cerita yang paling dicari penonton Indonesia. Setiap judul disusun rapi bersama informasi penyedia resmi, jumlah episode, status rilis bila tersedia, serta tautan langsung ke halaman detail dan pemutar episode agar Anda mudah memilih tontonan berikutnya. Anda juga dapat membandingkan rilis terbaru dengan serial berperingkat tinggi melalui filter status maupun urutan popularitas. Untuk judul yang mendukung subtitle Indonesia (Sub Indo) atau bahasa lain, opsi subtitle dapat dipilih langsung di pemutar tanpa langkah rumit, sambil menelusuri topik terkait seperti CEO Romance, Flash Marriage, dan Revenge.`;
    }
    if (basePath === 'category') {
      return `Direktori kategori ${topicTitle} di KanoDrama membantu penonton Indonesia menemukan pilihan drama pendek China, Korea, dan Asia vertikal dari beragam penyedia dalam satu halaman terstruktur. Daftar serial di kategori ini mencakup ringkasan cerita, penyedia sumber, serta navigasi episode yang jelas di komputer maupun ponsel. Jika ingin mempersempit pencarian, gunakan filter status Completed untuk serial yang sudah tamat atau Ongoing bagi judul yang masih berjalan, lalu urutkan berdasarkan populer atau terbaru. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) dan kualitas HD mengikuti dukungan masing-masing penyedia pada setiap judul yang ditampilkan.`;
    }
    return `Halaman genre ${topicTitle} di KanoDrama merangkum pilihan drama pendek vertikal bertema ${topicTitle} dari berbagai penyedia populer agar penonton Indonesia tidak perlu berpindah-pindah platform. Setiap kartu serial terhubung langsung ke halaman detail resmi yang memuat ringkasan cerita, penyedia, jumlah episode, serta daftar episode yang mudah diikuti dari awal hingga akhir. Penonton dapat menyaring katalog genre ${topicTitle} berdasarkan status penayangan seperti tamat (Completed) atau masih berlangsung (Ongoing), maupun mengurutkan berdasarkan popularitas, rating penonton, dan rilis terbaru. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) dapat diaktifkan langsung di pemutar pada judul yang menyediakan trek terjemahan tersebut.`;
  }

  return `The ${topicTitle} ${basePath} directory on KanoDrama brings together vertical short dramas and serialized mini-hits from multiple streaming providers into one organized hub. Each listed title links directly to its detail page featuring clean story synopses, provider attribution, episode counts, and playback navigation tailored for both mobile portrait and desktop viewing. You can refine the ${topicTitle} lineup using status filters (Completed or Ongoing where reported by the provider) and sorting options including Most Popular, Highest Rated, and Newest Releases. Available subtitles—including English and Indonesian (Sub Indo) where supplied by the source catalog—load cleanly inside the player alongside quick links to adjacent genres and providers.`;
}

function buildDynamicFaqs(
  topicTitle: string,
  basePath: 'genre' | 'tag' | 'category',
  lang: string = 'id'
): ProgrammaticFaqItem[] {
  const isId = lang === 'id';
  if (basePath === 'tag') {
    return isId
      ? [
          {
            q: `Apa keunggulan koleksi topik & trope #${topicTitle} di KanoDrama?`,
            a: `Halaman tag #${topicTitle} menghimpun serial pendek berfokus alur cerita dan trope spesifik dari berbagai platform di KanoDrama, diurutkan dari update episode terbaru.`,
          },
          {
            q: `Apakah daftar drama pada tema #${topicTitle} tersedia dengan Sub Indo?`,
            a: `Ya. KanoDrama menyediakan subtitle Bahasa Indonesia (Sub Indo) serta pilihan subtitle multibahasa di pemutar HD untuk setiap judul tema #${topicTitle} yang menyertakan trek terjemahan tersebut.`,
          },
          {
            q: `Apa perbedaan halaman Topik / Tag #${topicTitle} dengan halaman Genre?`,
            a: `Halaman Genre mengelompokkan katalog utama berdasarkan kategori besar, sedangkan halaman Topik / Tag #${topicTitle} menyaring trope spesifik dan episode terbaru lintas genre.`,
          },
          {
            q: `Genre apa saja yang berhubungan dengan #${topicTitle}?`,
            a: `Penonton tema #${topicTitle} umumnya juga menyukai genre CEO Romance, Billionaire Revenge, Flash Marriage Romance, Drama Romantis, dan Hidden Identity CEO yang tersedia melalui tautan kategori di halaman ini.`,
          },
        ]
      : [
          {
            q: `What makes the #${topicTitle} trope & tag playlist unique on KanoDrama?`,
            a: `The #${topicTitle} tag hub curates trope-focused vertical short dramas ranked by newest episode drops and cross-genre storylines across KanoDrama's connected platforms.`,
          },
          {
            q: `Do #${topicTitle} tagged mini-series include English and Indonesian subtitles?`,
            a: `Episodes in the #${topicTitle} topic playlist automatically load available subtitles—including English, Indonesian (Sub Indo), and Mandarin—whenever provided by the source feed.`,
          },
          {
            q: `How does this #${topicTitle} tag hub differ from a Genre directory?`,
            a: `Genre directories index flagship catalogs by overall category popularity, whereas Topic & Tag hubs surface fresh updates and cross-genre tropes matching #${topicTitle}.`,
          },
          {
            q: `What genres are related to #${topicTitle}?`,
            a: `Viewers who enjoy #${topicTitle} often browse related hubs including CEO Romance, Billionaire Revenge, Flash Marriage Romance, Hidden Identity CEO, and Rebirth Revenge.`,
          },
        ];
  }

  return isId
    ? [
        {
          q: `Di mana nonton drama pendek genre ${topicTitle} sub Indo HD gratis?`,
          a: `Anda dapat menonton katalog lengkap genre ${topicTitle} secara gratis di KanoDrama dalam mode layar vertikal 9:16 maupun sinema penuh sesuai ketersediaan penyedia.`,
        },
        {
          q: `Apakah serial genre ${topicTitle} dilengkapi subtitle Indonesia?`,
          a: `Ya. KanoDrama menyediakan subtitle Bahasa Indonesia (Sub Indo) serta pilihan subtitle multibahasa di pemutar sesuai ketersediaan trek pada setiap judul genre ${topicTitle}.`,
        },
        {
          q: `Bisakah menyaring genre ${topicTitle} berdasarkan status Tamat atau Rating?`,
          a: `Bisa. Gunakan filter Status (Completed / Ongoing) dan Urutan (Popular / Top Rated / Newest) di bagian atas katalog genre ${topicTitle}.`,
        },
        {
          q: `Genre apa saja yang berhubungan dengan ${topicTitle}?`,
          a: `Selain ${topicTitle}, Anda dapat menjelajahi genre terkait seperti Romance, CEO Romance, Billionaire, Revenge, Flash Marriage Romance, dan Hidden Identity CEO langsung dari daftar tautan terkait di KanoDrama.`,
        },
      ]
    : [
        {
          q: `Where can I watch free ${topicTitle} genre short dramas online in HD?`,
          a: `You can watch the ${topicTitle} genre catalog directly on KanoDrama in crisp 9:16 vertical theater or cinema mode across connected platforms.`,
        },
        {
          q: `Are ${topicTitle} genre series updated with English and Indonesian subtitles?`,
          a: `Yes. KanoDrama supports multi-language subtitles (including English, Indonesian, Mandarin, and Vietnamese) whenever supplied by the source release for ${topicTitle} titles.`,
        },
        {
          q: `Can I filter ${topicTitle} genre titles by completed seasons or top ratings?`,
          a: `Yes. Use the status and sort toggles at the top of this genre hub to filter between Completed full-season binges, Ongoing updates, Most Popular hits, and Highest Rated series.`,
        },
        {
          q: `What genres are related to ${topicTitle}?`,
          a: `Related collections on KanoDrama include CEO Romance, Billionaire Revenge, Flash Marriage Romance, Hidden Identity CEO, Romance, and Rebirth Revenge.`,
        },
      ];
}

export function buildProviderSeoLanding(
  provider: string,
  lang: string = 'id'
): ProviderSeoLandingConfig {
  const cleanName = String(provider || 'DramaBoxV2').trim() || 'DramaBoxV2';
  const displayName =
    cleanName === 'AnimeX'
      ? 'AnimeX (Anime & Donghua)'
      : cleanName.replace(/v2$/i, ' V2').replace(/\s+/g, ' ').trim();
  const isId = lang === 'id';

  const h1 = isId
    ? `${displayName} — Katalog Drama Pendek & Rilis Terbaru di KanoDrama`
    : `${displayName} — Short Drama Catalog & Latest Releases on KanoDrama`;

  const intro = isId
    ? `Telusuri katalog resmi ${displayName} di KanoDrama melalui berbagai tab feed seperti For You, Trending, Terbaru, hingga kategori tematik dalam satu halaman yang mudah dijelajahi.`
    : `Explore the ${displayName} catalog on KanoDrama across curated discovery tabs including For You, Trending, Latest Releases, and themed collections in one fast directory.`;

  const longDescription = isId
    ? `Halaman penyedia ${displayName} di KanoDrama menyajikan daftar serial pendek pilihan yang disinkronkan secara berkala untuk memudahkan penonton Indonesia menemukan tontonan favorit tanpa harus berpindah aplikasi. Setiap tab kategori menampilkan judul dengan poster resmi, jumlah episode, serta tautan langsung ke halaman detail dan pemutar episode. Anda dapat berpindah antara feed populer, peringkat teratas, maupun rilis terbaru dari ${displayName}, lalu melanjutkan tontonan kapan saja melalui riwayat pemutaran. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) atau bahasa lain serta status penayangan tamat atau berlangsung mengikuti data aktual pada masing-masing judul dari ${displayName}.`
    : `The ${displayName} provider hub on KanoDrama organizes short drama and serialized releases into quick discovery tabs so viewers can browse trending hits, curated feeds, and new arrivals without switching apps. Every listed title opens a dedicated detail page with cleaned story synopses, episode counts, and direct episode watch links optimized for vertical portrait and desktop screens. Available subtitles—including Indonesian (Sub Indo) and English—and release status follow the actual metadata provided per title by ${displayName}.`;

  const faqs: ProgrammaticFaqItem[] = isId
    ? [
        {
          q: `Bagaimana cara menonton drama ${displayName} di KanoDrama?`,
          a: `Pilih tab kategori di atas atau klik salah satu poster serial ${displayName} untuk membuka halaman detail, membaca sinopsis, lalu memulai pemutaran dari episode pertama maupun episode pilihan Anda.`,
        },
        {
          q: `Apakah judul dari ${displayName} mendukung subtitle Indonesia (Sub Indo)?`,
          a: `Setiap judul ${displayName} yang menyertakan trek terjemahan Bahasa Indonesia (Sub Indo) atau bahasa lain dapat diaktifkan langsung melalui pengaturan subtitle di pemutar KanoDrama.`,
        },
        {
          q: `Apakah katalog ${displayName} di KanoDrama selalu diperbarui?`,
          a: `Ya. Feed penyedia ${displayName} memuat kategori populer, pilihan editor, dan rilis terbaru secara dinamis, serta dapat dikombinasikan dengan penelusuran genre seperti CEO Romance maupun halaman Terbaru.`,
        },
      ]
    : [
        {
          q: `How can I watch ${displayName} series on KanoDrama?`,
          a: `Select any discovery tab above or open a ${displayName} drama card to read the synopsis, inspect available episodes, and start streaming directly in the KanoDrama player.`,
        },
        {
          q: `Do ${displayName} titles include Indonesian or English subtitles?`,
          a: `Subtitles—including Indonesian (Sub Indo), English, and other supported tracks—are available inside the player whenever supplied by the source release for that ${displayName} title.`,
        },
        {
          q: `How do I find the newest releases from ${displayName}?`,
          a: `Switch across the category tabs at the top of this page or visit the KanoDrama Latest Releases hub to see newly indexed episodes and series.`,
        },
      ];

  const relatedGenres = [
    { path: '/genre/ceo-romance', label: isId ? 'CEO Romance' : 'CEO Romance' },
    { path: '/genre/billionaire-revenge', label: isId ? 'Billionaire Revenge' : 'Billionaire Revenge' },
    { path: '/genre/flash-marriage-romance', label: isId ? 'Flash Marriage' : 'Flash Marriage' },
    { path: '/latest', label: isId ? 'Rilis Terbaru' : 'Latest Releases' },
    { path: '/trending', label: isId ? 'Sedang Trending' : 'Trending' },
  ];

  return {
    provider: cleanName,
    displayName,
    h1,
    intro,
    longDescription,
    faqs,
    relatedGenres,
  };
}

export function resolveProgrammaticLanding(
  rawSlug: string,
  basePath: 'genre' | 'tag' | 'category' = 'genre',
  rawModifier?: string,
  lang: string = 'id'
): ProgrammaticLandingConfig {
  const s1 = cleanSlugSegment(rawSlug) || 'romance';
  const s2 = rawModifier ? cleanSlugSegment(rawModifier) : '';
  const combinedSlug = s2 ? `${s1}-${s2}` : s1;
  const canonicalPath = s2 ? `/${basePath}/${s1}/${s2}` : `/${basePath}/${s1}`;
  const isId = lang === 'id';

  const exactPreset = CURATED_MAP.get(combinedSlug) || (!s2 ? CURATED_MAP.get(s1) : undefined);

  const related = CURATED_PROGRAMMATIC_PAGES.filter(
    (p) => p.slug !== (exactPreset?.slug || combinedSlug)
  )
    .slice(0, 8)
    .map((p) => ({
      path: `/${basePath}/${p.slug}`,
      label: basePath === 'tag' ? `#${p.label}` : p.label,
    }));

  if (exactPreset) {
    if (basePath === 'tag') {
      const tagSort: 'popular' | 'rating' | 'newest' =
        exactPreset.sort === 'newest' ? 'rating' : 'newest';
      const title = isId
        ? clampMeta(`Tema #${exactPreset.label}: Trope & Episode Terbaru | KanoDrama`, 72)
        : clampMeta(`#${exactPreset.label} Tag: Trope Playlist & Fresh Dramas | KanoDrama`, 72);
      const description = isId
        ? clampMeta(
            `Kurasi tema & trope #${exactPreset.label} lintas genre dengan update episode drama pendek sub Indo & short drama terbaru di KanoDrama.`,
            160
          )
        : clampMeta(
            `Curated #${exactPreset.label} trope & story theme playlist featuring fresh vertical short drama episodes to watch online on KanoDrama.`,
            160
          );
      return {
        slug: combinedSlug,
        label: exactPreset.label,
        basePath,
        canonicalPath,
        routeKindLabel: isId ? 'Tema & Trope Pilihan' : 'Topic & Trope Playlist',
        h1: isId
          ? `Tema & Trope #${exactPreset.label} — Episode Drama Pendek Terbaru`
          : `#${exactPreset.label} Trope & Story Theme Short Dramas`,
        title,
        description,
        keywords: buildTagKeywords(
          exactPreset.label,
          exactPreset.genre || exactPreset.label,
          isId
        ),
        intro: isId
          ? `Jelajahi kurasi tema cerita & trope #${exactPreset.label} lintas genre yang disusun dari update episode terbaru di 82+ platform resmi—lengkap dengan Sub Indo dan sinkronisasi riwayat tontonan.`
          : `Curated specifically around the #${exactPreset.label} tag and cross-genre story tropes, this topic feed prioritizes fresh episode updates and viewer-favorite twists across 82+ platforms.`,
        longDescription: buildTopicLongDescription(exactPreset.label, 'tag', lang),
        filter: {
          genre: exactPreset.genre,
          status: exactPreset.status || 'all',
          sort: tagSort,
          q: exactPreset.q || exactPreset.searchFallbackQuery,
        },
        searchFallbackQuery: exactPreset.searchFallbackQuery,
        relatedSlugs: related,
        faqs: buildDynamicFaqs(exactPreset.label, 'tag', lang),
      };
    }

    if (basePath === 'category') {
      const title = isId
        ? clampMeta(`Kategori ${exactPreset.label}: Koleksi Serial Pendek HD | KanoDrama`, 72)
        : clampMeta(`Category ${exactPreset.label}: Curated Drama Series HD | KanoDrama`, 72);
      const description = isId
        ? clampMeta(
            `Katalog kategori ${exactPreset.label} sub Indo full episode HD. Streaming drama pendek vertikal gratis lintas 82+ platform hanya di KanoDrama.`,
            160
          )
        : clampMeta(
            `Browse the ${exactPreset.label} category hub with curated full-season short dramas and multi-language subtitles on KanoDrama.`,
            160
          );
      return {
        slug: combinedSlug,
        label: exactPreset.label,
        basePath,
        canonicalPath,
        routeKindLabel: isId ? 'Kategori Pilihan' : 'Curated Category',
        h1: isId
          ? `Kategori ${exactPreset.label} — Serial Drama Pendek HD`
          : `${exactPreset.label} Category — Vertical Short Dramas`,
        title,
        description,
        keywords: buildGenreKeywords(
          exactPreset.label,
          exactPreset.genre || exactPreset.label,
          isId,
          exactPreset.keywords
        ),
        intro: isId
          ? `Telusuri koleksi kategori ${exactPreset.label} dengan episode penuh Sub Indo HD, sinkronisasi progres tontonan, dan peringkat popularitas lintas 82+ platform resmi.`
          : exactPreset.intro,
        longDescription: buildTopicLongDescription(exactPreset.label, 'category', lang),
        filter: {
          genre: exactPreset.genre,
          status: exactPreset.status || 'all',
          sort: exactPreset.sort || 'popular',
          q: exactPreset.q,
        },
        searchFallbackQuery: exactPreset.searchFallbackQuery,
        relatedSlugs: related,
        faqs: buildDynamicFaqs(exactPreset.label, 'category', lang),
      };
    }

    // Default: 'genre'
    const genreTitle = isId
      ? clampMeta(`Genre ${exactPreset.label}: Katalog Drama Pendek Sub Indo HD | KanoDrama`, 72)
      : clampMeta(exactPreset.title, 72);
    const genreDesc = isId
      ? clampMeta(
          `Jelajahi katalog utama genre ${exactPreset.label} terpopuler sub Indo HD. Nonton online full episode & rating tertinggi di KanoDrama.`,
          160
        )
      : clampMeta(exactPreset.description, 160);
    return {
      slug: combinedSlug,
      label: exactPreset.label,
      basePath,
      canonicalPath,
      routeKindLabel: isId ? 'Direktori Genre' : 'Curated Genre Directory',
      h1: isId
        ? `Genre ${exactPreset.label} — Katalog Drama Pendek Sub Indo HD`
        : exactPreset.h1,
      title: genreTitle,
      description: genreDesc,
      keywords: buildGenreKeywords(
        exactPreset.label,
        exactPreset.genre || exactPreset.label,
        isId,
        exactPreset.keywords
      ),
      intro: isId
        ? `Jelajahi katalog utama genre ${exactPreset.label} terpopuler di KanoDrama dalam kualitas HD vertikal 9:16, dilengkapi filter status tamat dan peringkat rating penonton.`
        : exactPreset.intro,
      longDescription: buildTopicLongDescription(exactPreset.label, 'genre', lang),
      filter: {
        genre: exactPreset.genre,
        status: exactPreset.status || 'all',
        sort: exactPreset.sort || 'popular',
        q: exactPreset.q,
      },
      searchFallbackQuery: exactPreset.searchFallbackQuery,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(exactPreset.label, 'genre', lang),
    };
  }

  // Dynamic programmatic parsing for arbitrary /genre/:genre/:modifier or /tag/:slug
  const tokens = combinedSlug.split('-').filter(Boolean);
  let status: 'all' | 'Ongoing' | 'Completed' = 'all';
  let sort: 'popular' | 'rating' | 'newest' = basePath === 'tag' ? 'newest' : 'popular';
  let matchedGenre: string | undefined;
  const extraQueryTokens: string[] = [];

  for (const tok of tokens) {
    if (tok === 'completed' || tok === 'complete' || tok === 'finished' || tok === 'full') {
      status = 'Completed';
      continue;
    }
    if (tok === 'ongoing' || tok === 'updating') {
      status = 'Ongoing';
      continue;
    }
    if (tok === 'top' || tok === 'rated' || tok === 'best' || tok === 'highest') {
      sort = 'rating';
      continue;
    }
    if (tok === 'new' || tok === 'newest' || tok === 'latest' || tok === 'recent') {
      sort = 'newest';
      continue;
    }
    if (tok === 'popular' || tok === 'trending' || tok === 'hot' || tok === 'series' || tok === 'dramas' || tok === 'drama' || tok === 'short') {
      continue;
    }
    const gMatch = KNOWN_GENRES.find((g) => g.toLowerCase() === tok);
    if (gMatch && !matchedGenre) {
      matchedGenre = gMatch;
    } else {
      extraQueryTokens.push(tok);
    }
  }

  const readableLabel = toTitleCase(combinedSlug.replace(/-/g, ' '));
  const primarySubject =
    matchedGenre || (extraQueryTokens.length > 0 ? toTitleCase(extraQueryTokens.join(' ')) : readableLabel);
  const queryTerm = extraQueryTokens.length > 0 ? toTitleCase(extraQueryTokens.join(' ')) : undefined;

  if (basePath === 'tag') {
    const title = isId
      ? clampMeta(`Tema #${readableLabel} — Trope & Episode Terbaru | KanoDrama`, 72)
      : clampMeta(`#${readableLabel} Tag — Trope Playlist & Short Dramas | KanoDrama`, 72);
    const description = isId
      ? clampMeta(
          `Kurasi tema & trope #${readableLabel} dengan update episode drama pendek sub Indo & short drama terbaru di KanoDrama.`,
          160
        )
      : clampMeta(
          `Curated #${readableLabel} trope & story theme playlist sorted by latest episode updates to watch online in HD on KanoDrama.`,
          160
        );
    return {
      slug: combinedSlug,
      label: readableLabel,
      basePath,
      canonicalPath,
      routeKindLabel: isId ? 'Tema & Trope Pilihan' : 'Topic & Trope Collection',
      h1: isId
        ? `Tema & Trope #${readableLabel} — Episode Drama Pendek Terbaru`
        : `#${readableLabel} Trope & Story Theme Short Dramas`,
      title,
      description,
      keywords: buildTagKeywords(readableLabel, primarySubject, isId),
      intro: isId
        ? `Kumpulan serial pendek bertema & trope #${readableLabel} lintas genre dengan update episode terbaru, alur cerita seru, dan dukungan subtitle Indonesia di KanoDrama.`
        : `Discover vertical mini-series tagged #${readableLabel} featuring recent episode updates, cross-genre trope highlights, and instant HD streaming on KanoDrama.`,
      longDescription: buildTopicLongDescription(readableLabel, 'tag', lang),
      filter: {
        genre: matchedGenre,
        status,
        sort: sort === 'popular' ? 'newest' : sort,
        q: matchedGenre ? queryTerm || primarySubject : queryTerm || readableLabel,
      },
      searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(readableLabel, 'tag', lang),
    };
  }

  if (basePath === 'category') {
    const title = isId
      ? clampMeta(`Kategori ${readableLabel} — Koleksi Drama Pendek HD | KanoDrama`, 72)
      : clampMeta(`Category ${readableLabel} — Vertical Short Dramas HD | KanoDrama`, 72);
    const description = isId
      ? clampMeta(
          `Katalog kategori ${readableLabel} sub Indo HD di KanoDrama. Tonton serial pendek gratis dari 82+ platform resmi tanpa iklan.`,
          160
        )
      : clampMeta(
          `Explore the ${readableLabel} category catalog of vertical short dramas and Asian mini-series in HD on KanoDrama.`,
          160
        );
    return {
      slug: combinedSlug,
      label: readableLabel,
      basePath,
      canonicalPath,
      routeKindLabel: isId ? 'Kategori Katalog' : 'Curated Category',
      h1: isId
        ? `Kategori ${readableLabel} — Serial Drama Pendek HD`
        : `${readableLabel} Category — Vertical Short Dramas`,
      title,
      description,
      keywords: buildGenreKeywords(readableLabel, primarySubject, isId),
      intro: isId
        ? `Telusuri katalog kategori ${readableLabel} di KanoDrama dengan pemutaran HD vertikal, dukungan subtitle Indonesia, dan peringkat popularitas langsung.`
        : `Browse our curated ${readableLabel} category featuring crisp vertical HD playback, episode-by-episode cloud progress sync, and live popularity rankings across top global streaming providers.`,
      longDescription: buildTopicLongDescription(readableLabel, 'category', lang),
      filter: {
        genre: matchedGenre,
        status,
        sort,
        q: matchedGenre ? queryTerm : queryTerm || readableLabel,
      },
      searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(`${readableLabel}`, 'category', lang),
    };
  }

  const genreTitle = isId
    ? clampMeta(`Genre ${readableLabel} — Katalog Drama Pendek Sub Indo HD | KanoDrama`, 72)
    : clampMeta(`${readableLabel} Genre — Best Vertical Short Dramas HD | KanoDrama`, 72);
  const genreDesc = isId
    ? clampMeta(
        `Nonton online katalog utama genre ${readableLabel} sub Indo full episode HD. Serial lengkap & rating tertinggi di KanoDrama.`,
        160
      )
    : clampMeta(
        `Explore the ${readableLabel} genre catalog featuring top-ranked short dramas, full episodes & completed mini-series in HD on KanoDrama.`,
        160
      );

  return {
    slug: combinedSlug,
    label: readableLabel,
    basePath,
    canonicalPath,
    routeKindLabel: isId ? 'Direktori Genre' : 'Programmatic Genre Directory',
    h1: isId
      ? `Genre ${readableLabel} — Katalog Drama Pendek & Serial Vertikal HD`
      : `${readableLabel} Genre Directory — Short Dramas & Mini-Series`,
    title: genreTitle,
    description: genreDesc,
    keywords: buildGenreKeywords(readableLabel, primarySubject, isId),
    intro: isId
      ? `Jelajahi direktori genre ${readableLabel} terpopuler di KanoDrama dengan pemutaran HD vertikal, sinkronisasi riwayat tontonan, dan peringkat popularitas langsung.`
      : `Browse our curated ${readableLabel} genre catalog featuring crisp vertical HD playback, episode-by-episode cloud progress sync, and live popularity rankings across top global streaming providers.`,
    longDescription: buildTopicLongDescription(readableLabel, 'genre', lang),
    filter: {
      genre: matchedGenre,
      status,
      sort,
      q: matchedGenre ? queryTerm : queryTerm || readableLabel,
    },
    searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
    relatedSlugs: related,
    faqs: buildDynamicFaqs(readableLabel, 'genre', lang),
  };
}
