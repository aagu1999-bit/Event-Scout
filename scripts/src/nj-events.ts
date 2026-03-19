/**
 * NJ Event Finder — Eventbrite + Posh + Patch + Meetup
 *
 * Searches for upcoming events in New Jersey and outputs a CSV file
 * with all the details you need for your newsletter.
 *
 * HOW TO RUN:
 *   pnpm --filter @workspace/scripts run nj-events
 *
 * OUTPUT:
 *   Creates output/nj-events.csv and output/nj-events-newsletter.txt
 *   Also saves every run to the database archive.
 *
 * VIEW HISTORY:
 *   pnpm --filter @workspace/scripts run view-archive
 *
 * SOURCES:
 *   Posh     — tRPC API, no auth needed. ~150 events per run.
 *   Eventbrite — Cookie-injected browser session (set EVENTBRITE_COOKIE secret).
 *               Cloudflare IP-binding means cookie injection yields 0 results from
 *               cloud servers. Documented here; use TicketMaster as future replacement.
 *   Patch.com — Next.js __NEXT_DATA__ JSON scraped from 20 NJ town calendar pages.
 *               No browser needed. Covers community, local, and grassroots events.
 *   Meetup   — Public GraphQL API (gql2 endpoint, no auth). Queries 15 NJ-relevant
 *               keywords and filters by venue.state === "NJ". 100-200 events per run.
 *
 * SOURCES INVESTIGATED BUT BLOCKED:
 *   NJ.com   — DataDome CAPTCHA on all HTTP requests. No public API.
 *   VisitNJ  — Imperva/Incapsula on both HTML and API endpoints.
 *   Eventbrite mobile API — Returns 405 on all GET endpoints; mobile app uses
 *               OAuth tokens obtained during login flow (not extractable without
 *               app reverse-engineering). Same Cloudflare wall as the web.
 */

import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { db, pool, eventArchiveTable } from "@workspace/db";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─────────────────────────────────────────────────────────────
// CONFIGURATION — edit these values as needed
// ─────────────────────────────────────────────────────────────

// How many pages of Eventbrite results to scrape (each page has ~20 events)
const EVENTBRITE_MAX_PAGES = 5;

// Where to save output files
const OUTPUT_DIR = join(__dirname, "../../output");

// ─────────────────────────────────────────────────────────────
// NJ REGION CLASSIFICATION
// ─────────────────────────────────────────────────────────────

const NORTH_NJ: Set<string> = new Set([
  // Hudson County
  "jersey city", "hoboken", "bayonne", "kearny", "secaucus", "weehawken",
  "union city", "north bergen", "guttenberg", "edgewater", "west new york", "harrison",
  // Essex County
  "newark", "east orange", "west orange", "montclair", "bloomfield", "nutley",
  "belleville", "irvington", "maplewood", "south orange", "glen ridge",
  "caldwell", "west caldwell", "verona", "cedar grove", "livingston",
  // Bergen County
  "hackensack", "paramus", "englewood", "fort lee", "teaneck", "ridgewood",
  "fair lawn", "garfield", "lodi", "lyndhurst", "rutherford", "wood-ridge",
  "bergenfield", "dumont", "cresskill", "leonia", "palisades park",
  "little ferry", "moonachie", "wallington", "east rutherford", "carlstadt",
  // Passaic County
  "paterson", "clifton", "passaic", "wayne", "totowa", "haledon",
  "north haledon", "prospect park", "little falls", "woodland park",
  // Union County
  "elizabeth", "linden", "union", "plainfield", "westfield", "cranford",
  "rahway", "summit", "scotch plains", "fanwood", "roselle", "roselle park",
  "kenilworth", "springfield", "new providence", "berkley heights", "hillside",
  // Morris County
  "morristown", "dover", "parsippany", "rockaway", "boonton", "wharton",
  "madison", "chatham", "florham park", "hanover", "east hanover", "denville",
  "randolph", "roxbury", "mount olive", "netcong", "chester",
  // Somerset County (northern)
  "somerville", "bound brook", "dunellen", "raritan",
  // Sussex County
  "newton", "sparta", "ogdensburg", "hamburg", "franklin", "sussex",
  // Warren County
  "hackettstown", "phillipsburg", "washington", "belvidere",
  // Hunterdon County (northern)
  "flemington", "clinton", "lebanon", "califon",
]);

const CENTRAL_NJ: Set<string> = new Set([
  // Mercer County
  "trenton", "princeton", "hamilton", "west windsor", "east windsor",
  "hightstown", "pennington", "hopewell", "ewing", "lawrenceville",
  "plainsboro", "robbinsville",
  // Middlesex County
  "new brunswick", "edison", "woodbridge", "piscataway", "sayreville",
  "perth amboy", "south amboy", "old bridge", "south brunswick",
  "north brunswick", "east brunswick", "milltown", "metuchen",
  "carteret", "highland park", "dunellen", "spotswood", "jamesburg",
  // Monmouth County
  "freehold", "howell", "asbury park", "long branch", "red bank",
  "neptune", "wall", "middletown", "holmdel", "manalapan", "marlboro",
  "colts neck", "tinton falls", "eatontown", "belmar", "spring lake",
  "sea girt", "manasquan", "bradley beach", "ocean grove", "allenhurst",
  "deal", "rumson", "fair haven", "little silver", "shrewsbury", "atlantic highlands",
  // Somerset County (central)
  "hillsborough", "hillsborough township", "green brook", "green brook township",
  "bridgewater", "warren", "north plainfield", "bernardsville", "basking ridge",
  // Ocean County (northern)
  "toms river", "brick", "lakewood", "point pleasant", "seaside heights",
  "seaside park", "lavallette", "bayville", "beachwood", "pine beach",
  "south toms river", "berkeley", "manchester", "jackson", "plumsted",
  // Hunterdon County (southern)
  "lambertville", "frenchtown",
  // Monmouth County additional
  "matawan", "cream ridge", "lake como", "upper freehold", "colts neck",
  "keansburg", "hazlet", "keyport", "union beach", "aberdeen", "marlboro",
  // Middlesex County additional
  "monroe township", "monroe", "south river", "milltown", "helmetta",
  // Somerset County additional
  "montgomery", "montgomery township", "rocky hill", "peapack",
]);

const SOUTH_NJ: Set<string> = new Set([
  // Camden County
  "camden", "cherry hill", "voorhees", "mount laurel", "moorestown",
  "haddonfield", "collingswood", "haddon heights", "barrington", "lawnside",
  "lindenwold", "pine hill", "winslow", "gloucester city", "woodlynne",
  "magnolia", "stratford", "blackwood", "turnersville",
  // Burlington County
  "burlington", "mount holly", "evesham", "marlton", "medford", "lumberton",
  "hainesport", "bordentown", "florence", "mansfield", "pemberton",
  "moorestown", "delran", "palmyra",
  // Gloucester County
  "glassboro", "washington township", "deptford", "sewell", "woodbury",
  "westville", "national park", "paulsboro", "pitman", "mullica hill",
  // Atlantic County
  "atlantic city", "absecon", "pleasantville", "galloway", "egg harbor",
  "mays landing", "hamilton", "hammonton", "linwood", "margate",
  "ventnor", "northfield", "somers point", "brigantine",
  // Cape May County
  "wildwood", "cape may", "ocean city", "sea isle city", "avalon",
  "stone harbor", "north wildwood", "west cape may", "cape may court house",
  // Cumberland County
  "vineland", "millville", "bridgeton", "fairfield",
  // Salem County
  "salem", "carneys point", "penns grove",
  // Ocean County (southern)
  "manahawkin", "stafford", "little egg harbor", "tuckerton",
  "barnegat", "ship bottom", "surf city", "long beach township",
  "harvey cedars", "beach haven", "forked river",
  // Burlington County
  "westampton", "eastampton", "eastampton township", "westampton township",
  "tabernacle", "southampton", "mount laurel", "willingboro", "edgewater park",
  "moorestown", "delran", "cinnaminson", "riverton", "palmyra", "burlington city",
  // Camden County (south)
  "westmont", "west berlin", "berlin", "somerdale", "clementon",
  "gibbsboro", "runnemede", "bellmawr", "gloucester city",
  // Ocean County misc
  "waretown", "forked river", "toms river",
]);

function getNJRegion(city: string): "North NJ" | "Central NJ" | "South NJ" | "Unknown" {
  const normalized = city.trim().toLowerCase();
  if (NORTH_NJ.has(normalized)) return "North NJ";
  if (CENTRAL_NJ.has(normalized)) return "Central NJ";
  if (SOUTH_NJ.has(normalized)) return "South NJ";

  // Partial match fallback
  for (const c of NORTH_NJ) {
    if (normalized.includes(c) || c.includes(normalized)) return "North NJ";
  }
  for (const c of CENTRAL_NJ) {
    if (normalized.includes(c) || c.includes(normalized)) return "Central NJ";
  }
  for (const c of SOUTH_NJ) {
    if (normalized.includes(c) || c.includes(normalized)) return "South NJ";
  }

  return "Unknown";
}

// ─────────────────────────────────────────────────────────────
// EVENT INTERFACE
// ─────────────────────────────────────────────────────────────

interface NJEvent {
  source: string;
  name: string;
  city: string;
  venue: string;
  region: "North NJ" | "Central NJ" | "South NJ" | "Unknown";
  date: string;
  time: string;
  eventType: string;
  link: string;
  newsletterLine: string;
}

// ─────────────────────────────────────────────────────────────
// NEWSLETTER DESCRIPTION GENERATOR
// ─────────────────────────────────────────────────────────────

function generateNewsletterLine(event: Omit<NJEvent, "newsletterLine">): string {
  const at = event.venue && event.venue !== "TBD" ? ` at ${event.venue}` : "";
  const inCity = event.city && event.city !== "New Jersey" ? ` in ${event.city}` : " in NJ";
  const when = event.date && event.date !== "TBD" ? ` on ${event.date}` : "";
  const time = event.time && event.time !== "TBD" ? ` at ${event.time}` : "";
  const type = event.eventType && event.eventType !== "Other" ? `${event.eventType} event` : "event";
  const article = /^[aeiou]/i.test(type) ? "An" : "A";
  return `${article} ${type}${at}${inCity}${when}${time} — don't miss it!`;
}

// ─────────────────────────────────────────────────────────────
// BROWSER MANAGEMENT (shared Puppeteer instance)
// ─────────────────────────────────────────────────────────────

let _browser: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (!_browser) {
    // Try the system Chromium first (Nix-installed, fully linked), then fall back
    // to Puppeteer's bundled binary.
    const systemChromium =
      process.env.PUPPETEER_EXECUTABLE_PATH ??
      "/nix/store/qa9cnw4v5xkxyip6mb9kxqfq1z4x2dx1-chromium-138.0.7204.100/bin/chromium";

    _browser = await puppeteer.launch({
      headless: true,
      executablePath: systemChromium,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--window-size=1280,900",
        "--disable-blink-features=AutomationControlled",
      ],
    });
  }
  return _browser;
}

async function closeBrowser(): Promise<void> {
  if (_browser) {
    await _browser.close();
    _browser = null;
  }
}

async function newStealthPage(): Promise<Page> {
  const browser = await getBrowser();
  const page = await browser.newPage();

  await page.setUserAgent(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
  );
  await page.setViewport({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({
    "Accept-Language": "en-US,en;q=0.9",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  });

  // Remove the webdriver flag that sites use to detect headless browsers
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });

  return page;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ─────────────────────────────────────────────────────────────
// DATE PARSER (shared)
// ─────────────────────────────────────────────────────────────

function parseDate(rawStr: string): { date: string; time: string } {
  if (!rawStr || rawStr === "TBD") return { date: "TBD", time: "TBD" };
  try {
    const dt = new Date(rawStr);
    if (isNaN(dt.getTime())) return { date: rawStr, time: "TBD" };
    return {
      date: dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }),
      time: dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }),
    };
  } catch {
    return { date: rawStr, time: "TBD" };
  }
}

// ─────────────────────────────────────────────────────────────
// EVENT TYPE CLASSIFIER (shared)
// ─────────────────────────────────────────────────────────────

function classifyEventType(text: string): string {
  const t = text.toLowerCase();
  if (t.match(/concert|live music|band|dj set|hip hop|r&b|reggae|jazz|rock|pop|rap|edm|rave|festival|album/)) return "Music";
  if (t.match(/comedy|stand.?up|open mic|improv/)) return "Comedy";
  if (t.match(/brunch|dinner|food|wine|cocktail|drink|bar crawl|tasting|chef|culinary/)) return "Food & Drink";
  if (t.match(/art|gallery|exhibit|paint|photography|mural/)) return "Arts & Culture";
  if (t.match(/networking|business|professional|conference|summit|career/)) return "Networking";
  if (t.match(/party|birthday|celebration|gala|mixer|social|lounge|nightclub|rooftop/)) return "Nightlife";
  if (t.match(/yoga|fitness|workout|5k|run|dance class|wellness|meditation/)) return "Sports & Fitness";
  if (t.match(/fashion|runway|style|beauty|makeup/)) return "Fashion";
  if (t.match(/family|kids|children|teen|youth/)) return "Family";
  if (t.match(/charity|benefit|fundrais|volunteer|community/)) return "Charity";
  if (t.match(/film|movie|screening|cinema/)) return "Film & Entertainment";
  if (t.match(/perform|theater|show|stage|play|musical|ballet|opera/)) return "Performing Arts";
  if (t.match(/market|fair|craft|vendor|pop.?up|expo|festival/)) return "Market/Fair";
  if (t.match(/holiday|halloween|christmas|new year|thanksgiving|pride/)) return "Holiday/Seasonal";
  return "Other";
}

// ─────────────────────────────────────────────────────────────
// EVENTBRITE — cookie-authenticated session scraper
// ─────────────────────────────────────────────────────────────

/**
 * Parse the raw Cookie header string (copied from browser DevTools) into the
 * array format that Puppeteer's page.setCookie() expects.
 */
function parseRawCookieHeader(raw: string): Array<{ name: string; value: string; domain: string; path: string }> {
  return raw
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const eqIdx = c.indexOf("=");
      if (eqIdx === -1) return null;
      return {
        name: c.slice(0, eqIdx).trim(),
        value: c.slice(eqIdx + 1).trim(),
        domain: ".eventbrite.com",
        path: "/",
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);
}

async function fetchEventbriteEvents(): Promise<NJEvent[]> {
  const events: NJEvent[] = [];
  const seen = new Set<string>();

  console.log("🎟️  Checking Eventbrite NJ events...");

  const rawCookie = process.env.EVENTBRITE_COOKIE;
  if (!rawCookie) {
    console.log("   ⚠️  EVENTBRITE_COOKIE is not set — skipping Eventbrite.");
    console.log("   ℹ️  To enable: copy your browser's Cookie header from Eventbrite DevTools");
    console.log("      and save it as the EVENTBRITE_COOKIE secret in Replit.");
    console.log("✅ Eventbrite: collected 0 NJ events (no cookie)");
    return [];
  }

  const cookies = parseRawCookieHeader(rawCookie);
  console.log(`   Injecting ${cookies.length} cookies into browser session...`);

  const page = await newStealthPage();

  // Collect Eventbrite's internal search API responses as the page loads —
  // this gives structured JSON rather than requiring fragile DOM scraping.
  const capturedApiEvents: unknown[] = [];
  page.on("response", async (response) => {
    const url = response.url();
    if (
      url.includes("eventbrite.com") &&
      (url.includes("/api/v3/destination/search") ||
       url.includes("/api/v3/destination/events") ||
       url.includes("search_exp") ||
       url.includes("events.json"))
    ) {
      try {
        const json = await response.json() as Record<string, unknown>;
        const items =
          (json["events"] as unknown[] | undefined) ??
          (json["data"] as unknown[] | undefined) ??
          ((json as Record<string, unknown[]>)["results"]) ??
          [];
        if (Array.isArray(items) && items.length > 0) {
          capturedApiEvents.push(...items);
        }
      } catch {
        // not a parseable JSON endpoint — skip
      }
    }
  });

  try {
    // Inject session cookies before any navigation so Cloudflare sees a
    // pre-authenticated browser and skips the bot-challenge page.
    await page.setCookie(...cookies);

    for (let pageNum = 1; pageNum <= EVENTBRITE_MAX_PAGES; pageNum++) {
      const url = `https://www.eventbrite.com/d/nj--new-jersey/events/?page=${pageNum}`;
      process.stdout.write(`   Page ${pageNum}/${EVENTBRITE_MAX_PAGES}...`);

      try {
        await page.goto(url, { waitUntil: "networkidle2", timeout: 35000 });
      } catch {
        process.stdout.write(" (load timeout)\n");
        break;
      }

      // Detect expired / invalid cookies — CAPTCHA page still shown
      const bodyText = await page.evaluate(() => document.body?.innerText ?? "");
      if (
        bodyText.includes("Human Verification") ||
        bodyText.includes("cf-challenge") ||
        bodyText.includes("Just a moment") ||
        bodyText.includes("Enable JavaScript and cookies")
      ) {
        console.log("\n   ⚠️  Eventbrite cookie has expired or is invalid.");
        console.log("   ℹ️  Re-extract your cookie from browser DevTools and update EVENTBRITE_COOKIE.");
        break;
      }

      // Give the React app time to fire its internal API calls
      await delay(3000);

      // Also try DOM scraping as a fallback
      const domEvents = await page.evaluate(() => {
        interface RawEv { name: string; venue: string; city: string; date: string; link: string; category: string }
        const results: RawEv[] = [];
        const selectors = [
          '[data-testid="event-card"]',
          ".eds-event-card-content__primary-content",
          "article[data-event-id]",
          ".search-event-card-wrapper",
          "[class*='EventCard']",
          "[class*='event-card']",
        ];
        let cards: NodeListOf<Element> | Element[] = [];
        for (const sel of selectors) {
          const found = document.querySelectorAll(sel);
          if (found.length > 0) { cards = found; break; }
        }
        cards.forEach((card) => {
          const name = card.querySelector("h2, h3, [class*='title'], [data-testid='event-title']")?.textContent?.trim() ?? "";
          if (!name || name.length < 3) return;
          const linkEl = card.querySelector("a");
          const href = linkEl?.getAttribute("href") ?? "";
          const link = href.startsWith("http") ? href : `https://www.eventbrite.com${href}`;
          const dateEl = card.querySelector("time, [class*='date'], [data-testid='event-date']");
          const date = dateEl?.getAttribute("datetime") ?? dateEl?.textContent?.trim() ?? "";
          const venueText = card.querySelector("[class*='venue'], [class*='location'], [data-testid='venue'], p")?.textContent?.trim() ?? "";
          const parts = venueText.split("·").map((s: string) => s.trim());
          const venue = parts[0] ?? venueText;
          const cityRaw = parts[1] ?? "";
          const category = card.querySelector("[class*='category'], [class*='tag']")?.textContent?.trim() ?? "";
          results.push({ name, venue, city: cityRaw, date, link, category });
        });
        return results;
      });

      // Prefer API-captured events (cleaner), fall back to DOM events
      interface EbApiEvent {
        name?: { text?: string } | string;
        venue?: { name?: string; address?: { city?: string; localized_address_display?: string } };
        start?: { local?: string; utc?: string };
        url?: string;
        category_id?: string;
      }
      const apiEventsBatch = capturedApiEvents.splice(0) as EbApiEvent[];
      const sourceEvents =
        apiEventsBatch.length > 0
          ? apiEventsBatch.map((ev) => ({
              name: typeof ev.name === "object" ? (ev.name?.text ?? "") : (ev.name ?? ""),
              venue: ev.venue?.name ?? "",
              city: ev.venue?.address?.city ?? ev.venue?.address?.localized_address_display ?? "",
              date: ev.start?.local ?? ev.start?.utc ?? "",
              link: ev.url ?? "",
              category: ev.category_id ?? "",
            }))
          : domEvents;

      let added = 0;
      for (const ev of sourceEvents) {
        const key = ev.link || ev.name;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const locationText = (ev.city + " " + ev.venue).toLowerCase();
        if (/,\s*(ny|pa|ct|de|md|va|dc)\b/i.test(locationText)) continue;
        const { date, time } = parseDate(ev.date);
        const city = ev.city.replace(/,?\s*(nj|new jersey)\s*/i, "").trim() || "New Jersey";
        const base: Omit<NJEvent, "newsletterLine"> = {
          source: "Eventbrite",
          name: ev.name,
          city,
          venue: ev.venue || "",
          region: getNJRegion(city),
          date,
          time,
          eventType: classifyEventType(ev.name + " " + ev.category),
          link: ev.link,
        };
        events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
        added++;
      }

      console.log(` ${added} new NJ events`);
      if (sourceEvents.length === 0 && domEvents.length === 0) break;

      await delay(1500 + Math.random() * 1000);
    }
  } catch (err) {
    console.error(`\n❌ Eventbrite scraping error:`, err);
  } finally {
    await page.close();
  }

  console.log(`✅ Eventbrite: collected ${events.length} NJ events`);
  return events;
}

// ─────────────────────────────────────────────────────────────
// POSH API CLIENT (tRPC — no browser needed)
// ─────────────────────────────────────────────────────────────

interface PoshRawEvent {
  _id?: string;
  name?: string;
  shortDescription?: string;
  url?: string;
  startUtc?: string;
  endUtc?: string;
  timezone?: string;
  city?: string;
  venue?: { name?: string; city?: string; address?: string; images?: unknown[] };
  venueName?: string;
  location?: { type?: string; coordinates?: [number, number] };
  groupID?: string;
  groupName?: string;
  tickets?: Array<{ price?: number }>;
}

interface PoshApiResponse {
  result?: {
    data?: {
      events?: PoshRawEvent[];
      hasMore?: boolean;
      nextCursor?: string;
    } | PoshRawEvent[];
  };
}

async function fetchPoshEvents(): Promise<NJEvent[]> {
  console.log("\n🐾 Fetching Posh NJ events (API)...");

  // NJ cities and their coordinates — Posh is location-radius based
  const njCities = [
    { name: "Newark, NJ", lat: 40.7357, lng: -74.1724 },
    { name: "Jersey City, NJ", lat: 40.7178, lng: -74.0431 },
    { name: "Hoboken, NJ", lat: 40.7440, lng: -74.0324 },
    { name: "Asbury Park, NJ", lat: 40.2204, lng: -74.0121 },
    { name: "Atlantic City, NJ", lat: 39.3643, lng: -74.4229 },
    { name: "Princeton, NJ", lat: 40.3573, lng: -74.6672 },
    { name: "New Brunswick, NJ", lat: 40.4862, lng: -74.4518 },
    { name: "Morristown, NJ", lat: 40.7968, lng: -74.4815 },
    { name: "Trenton, NJ", lat: 40.2171, lng: -74.7429 },
    { name: "Red Bank, NJ", lat: 40.3468, lng: -74.0746 },
  ];

  const allEvents: NJEvent[] = [];
  const seen = new Set<string>();

  for (const city of njCities) {
    const input = {
      sort: "Newest",
      when: "This Month",
      search: "",
      location: {
        type: "custom",
        lat: city.lat,
        long: city.lng,
        location: city.name,
      },
      secondaryFilters: [],
      where: city.name,
      coordinates: [city.lng, city.lat],
      limit: 50,
      clientTimezone: "America/New_York",
    };

    const url = `https://posh.vip/api/web/v2/trpc/events.fetchMarketplaceEvents?input=${encodeURIComponent(JSON.stringify(input))}`;

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept": "application/json",
          "Referer": "https://posh.vip/explore",
        },
      });

      if (!res.ok) {
        console.log(`   ${city.name}: API error ${res.status}`);
        continue;
      }

      const json = (await res.json()) as PoshApiResponse;
      const data = json?.result?.data;
      const rawEvents: PoshRawEvent[] = Array.isArray(data) ? data : (data?.events ?? []);

      let added = 0;
      for (const ev of rawEvents) {
        const name = ev.name ?? "";
        if (!name) continue;

        const slug = ev.url ?? "";
        const link = slug ? `https://posh.vip/e/${slug}` : "https://posh.vip";
        const key = link !== "https://posh.vip" ? link : name;
        if (seen.has(key)) continue;

        // ── NJ filter via coordinates ──────────────────────────────────
        // Posh returns events within a radius — many will be in NYC or PA.
        // NJ bounding box: lat 38.9–41.4, lng -75.6 to -73.9
        const coords = ev.location?.coordinates; // [lng, lat]
        if (coords && coords.length === 2) {
          const evLng = coords[0];
          const evLat = coords[1];
          const inNJ = evLat >= 38.9 && evLat <= 41.4 && evLng >= -75.6 && evLng <= -73.9;
          // Also allow by address check as fallback
          const addressOk = /,\s*NJ\b/.test(ev.venue?.address ?? "");
          if (!inNJ && !addressOk) continue;
        } else {
          // No coordinates — check address for NJ
          const addr = ev.venue?.address ?? "";
          if (addr && !/\bNJ\b/.test(addr)) continue;
        }

        seen.add(key);

        // Extract city from venue address ("123 Main St, Newark, NJ 07102")
        const venueAddress = ev.venue?.address ?? "";
        const cityFromAddr = venueAddress.match(/,\s*([^,]+),\s*NJ\b/)?.[1]?.trim() ?? "";
        const venueCity = cityFromAddr || ev.venue?.city || ev.city || city.name.replace(/, NJ$/, "");
        const venueName = ev.venue?.name ?? ev.venueName ?? "TBD";

        const { date, time } = parseDate(ev.startUtc ?? "");
        const resolvedCity = venueCity.replace(/,?\s*(NJ|New Jersey)\s*/i, "").trim() || city.name.replace(/, NJ$/, "");

        const base: Omit<NJEvent, "newsletterLine"> = {
          source: "Posh",
          name,
          city: resolvedCity,
          venue: venueName,
          region: getNJRegion(resolvedCity),
          date,
          time,
          eventType: classifyEventType(name + " " + (ev.shortDescription ?? "")),
          link,
        };
        allEvents.push({ ...base, newsletterLine: generateNewsletterLine(base) });
        added++;
      }

      process.stdout.write(`   ${city.name}: ${added} events\n`);
    } catch (err) {
      console.log(`   ${city.name}: fetch error — ${(err as Error).message}`);
    }

    await delay(300);
  }

  if (allEvents.length === 0) {
    console.log(
      "   ℹ️  Posh returned 0 NJ events. This may mean:\n" +
      "      - No NJ events are currently listed on Posh\n" +
      "   Tip: Visit https://posh.vip and search NJ cities manually to verify."
    );
  }

  console.log(`✅ Posh: collected ${allEvents.length} NJ events`);
  return allEvents;
}

// ─────────────────────────────────────────────────────────────
// PATCH.COM SCRAPER (Next.js __NEXT_DATA__ — no browser needed)
// ─────────────────────────────────────────────────────────────

/**
 * Patch.com town calendar pages embed all event data inside a
 * <script id="__NEXT_DATA__"> JSON block at page load time.
 * We fetch each town's calendar page, parse the JSON, and extract
 * events from mainContent.allEvents (an object keyed by Unix timestamps).
 *
 * BLOCKED: Statewide /new-jersey/across-nj/calendar only returns 1–2 events.
 * Solution: query individual NJ town pages (18 towns covering all regions).
 */

const PATCH_NJ_TOWNS = [
  // North NJ
  { slug: "jersey-city",    city: "Jersey City" },
  { slug: "hoboken",        city: "Hoboken" },
  { slug: "montclair",      city: "Montclair" },
  { slug: "parsippany",     city: "Parsippany" },
  { slug: "livingston",     city: "Livingston" },
  { slug: "morristown",     city: "Morristown" },
  { slug: "hackensack-nj",  city: "Hackensack" },
  { slug: "elizabeth-nj",   city: "Elizabeth" },
  { slug: "woodbridge",     city: "Woodbridge" },
  // Central NJ
  { slug: "piscataway-nj",  city: "Piscataway" },
  { slug: "hamilton-nj",    city: "Hamilton" },
  { slug: "princeton",      city: "Princeton" },
  { slug: "freehold",       city: "Freehold" },
  { slug: "asbury-park",    city: "Asbury Park" },
  { slug: "brick",          city: "Brick" },
  // South NJ
  { slug: "camden-nj",      city: "Camden" },
  { slug: "trenton-nj",     city: "Trenton" },
  { slug: "atlantic-city-nj", city: "Atlantic City" },
];

interface PatchEvent {
  id?: string;
  title?: string;
  displayDate?: string;
  displayDateTimestamp?: number;
  canonicalUrl?: string;
  address?: {
    name?: string;
    streetAddress?: string;
    city?: string;
    region?: string;
    country?: string;
  };
  patch?: {
    name?: string;
    region?: { abbreviation?: string };
  };
}

interface PatchNextData {
  props?: {
    pageProps?: {
      mainContent?: {
        totalCount?: number;
        allEvents?: Record<string, PatchEvent[]>;
      };
    };
  };
}

async function fetchPatchEvents(): Promise<NJEvent[]> {
  console.log("\n📰 Fetching Patch.com NJ events...");

  const allEvents: NJEvent[] = [];
  const seen = new Set<string>();

  for (const town of PATCH_NJ_TOWNS) {
    const url = `https://patch.com/new-jersey/${town.slug}/calendar`;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        process.stdout.write(`   ${town.city}: HTTP ${res.status}\n`);
        continue;
      }

      const html = await res.text();

      // Extract the Next.js server-side data JSON blob
      const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!match) {
        process.stdout.write(`   ${town.city}: no data\n`);
        continue;
      }

      const nextData = JSON.parse(match[1]) as PatchNextData;
      const allEventsMap = nextData?.props?.pageProps?.mainContent?.allEvents ?? {};

      // allEvents is keyed by Unix timestamps; each value is an array of events
      let added = 0;
      for (const dayEvents of Object.values(allEventsMap)) {
        for (const ev of dayEvents) {
          const title = ev.title?.trim() ?? "";
          if (!title || title.length < 3) continue;

          // Only keep NJ-region events (Patch shares events across state borders)
          const regionAbbr = ev.patch?.region?.abbreviation ?? "";
          if (regionAbbr && regionAbbr !== "NJ") continue;

          const canonicalUrl = ev.canonicalUrl ?? "";
          const link = canonicalUrl ? `https://patch.com${canonicalUrl}` : "";
          const key = link || title;
          if (seen.has(key)) continue;
          seen.add(key);

          // Skip virtual/online events that have no physical location
          const addressName = ev.address?.name ?? "";
          const addressCity = ev.address?.city?.trim() ?? "";
          if (/virtual|online/i.test(addressName) && !addressCity) continue;

          // City: prefer address.city, fall back to patch community name, then town fallback
          const rawCity = (addressCity || ev.patch?.name?.trim() || town.city)
            .replace(/,?\s*(NJ|New Jersey)\s*/i, "")
            .trim();

          // Venue name: address.name if meaningful
          const venueName = addressName && !["Virtual", "Online", ""].includes(addressName)
            ? addressName
            : "";

          const { date, time } = parseDate(ev.displayDate ?? "");

          const base: Omit<NJEvent, "newsletterLine"> = {
            source: "Patch",
            name: title,
            city: rawCity,
            venue: venueName,
            region: getNJRegion(rawCity),
            date,
            time,
            eventType: classifyEventType(title),
            link,
          };
          allEvents.push({ ...base, newsletterLine: generateNewsletterLine(base) });
          added++;
        }
      }

      process.stdout.write(`   ${town.city}: ${added} events\n`);
    } catch (err) {
      process.stdout.write(`   ${town.city}: error — ${(err as Error).message}\n`);
    }

    // Polite delay between requests
    await delay(250);
  }

  console.log(`✅ Patch: collected ${allEvents.length} NJ events`);
  return allEvents;
}

// ─────────────────────────────────────────────────────────────
// MEETUP.COM FETCHER (public GraphQL API — no auth needed)
// ─────────────────────────────────────────────────────────────

/**
 * Meetup exposes a public GraphQL endpoint at /gql2 that allows
 * unauthenticated event searches. We query multiple NJ-relevant
 * keywords, filter by venue.state === "NJ", and deduplicate by eventUrl.
 *
 * The `eventSearch` query requires a non-empty `query` string; an
 * empty string returns 0 results. We rotate through ~15 topic keywords
 * to get broad coverage across event categories.
 *
 * Coordinates center: NJ geographic center (lat 40.0, lon -74.5) with
 * a 75-mile radius that covers the whole state.
 */

const MEETUP_KEYWORDS = [
  "social", "community", "networking", "workshop", "class",
  "outdoor", "hiking", "fitness", "yoga", "dance",
  "music", "art", "food", "tech", "family",
];

const MEETUP_GQL_ENDPOINT = "https://www.meetup.com/gql2";
const MEETUP_LAT = 40.0;
const MEETUP_LON = -74.5;
const MEETUP_RADIUS = 75;

interface MeetupEvent {
  id?: string;
  title?: string;
  dateTime?: string;
  endTime?: string;
  eventUrl?: string;
  venue?: {
    name?: string;
    city?: string;
    state?: string;
    country?: string;
    lat?: number;
    lon?: number;
  };
  group?: { name?: string; urlname?: string };
}

interface MeetupGqlResponse {
  data?: {
    eventSearch?: {
      edges?: Array<{ node?: MeetupEvent }>;
    };
  };
  errors?: Array<{ message: string }>;
}

async function fetchMeetupEvents(): Promise<NJEvent[]> {
  console.log("\n🤝 Fetching Meetup NJ events (GraphQL)...");

  const allEvents: NJEvent[] = [];
  const seen = new Set<string>();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const startDateRange = today.toISOString().replace("Z", "-05:00");

  for (const keyword of MEETUP_KEYWORDS) {
    const query = `{
      eventSearch(
        filter: {
          query: "${keyword}"
          lat: ${MEETUP_LAT}
          lon: ${MEETUP_LON}
          radius: ${MEETUP_RADIUS}
          startDateRange: "${startDateRange}"
        }
        first: 50
      ) {
        edges {
          node {
            id
            title
            dateTime
            eventUrl
            venue { name city state country }
            group { name urlname }
          }
        }
      }
    }`;

    try {
      const res = await fetch(MEETUP_GQL_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept": "application/json",
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        process.stdout.write(`   "${keyword}": HTTP ${res.status}\n`);
        continue;
      }

      const json = (await res.json()) as MeetupGqlResponse;
      if (json.errors?.length) {
        process.stdout.write(`   "${keyword}": API error — ${json.errors[0].message}\n`);
        continue;
      }

      const edges = json.data?.eventSearch?.edges ?? [];
      let added = 0;

      for (const edge of edges) {
        const ev = edge.node;
        if (!ev) continue;

        // Filter to NJ only
        const state = ev.venue?.state ?? "";
        if (state.toUpperCase() !== "NJ") continue;

        // Skip events without a physical NJ venue (online-only)
        const venueCity = ev.venue?.city?.trim() ?? "";
        if (!venueCity) continue;
        const venueLower = (ev.venue?.name ?? "").toLowerCase();
        if (/online|virtual|zoom|webinar|web meeting/i.test(venueLower)) continue;

        const link = ev.eventUrl ?? "";
        const key = link || (ev.title ?? "");
        if (!key || seen.has(key)) continue;
        seen.add(key);

        const title = ev.title?.trim() ?? "";
        if (!title) continue;

        const city = venueCity.replace(/,?\s*(NJ|New Jersey)\s*/i, "").trim();
        const venueName = ev.venue?.name?.trim() ?? "";

        const { date, time } = parseDate(ev.dateTime ?? "");

        const base: Omit<NJEvent, "newsletterLine"> = {
          source: "Meetup",
          name: title,
          city,
          venue: venueName !== city ? venueName : "",
          region: getNJRegion(city),
          date,
          time,
          eventType: classifyEventType(title + " " + (ev.group?.name ?? "")),
          link,
        };
        allEvents.push({ ...base, newsletterLine: generateNewsletterLine(base) });
        added++;
      }

      process.stdout.write(`   "${keyword}": ${added} new NJ events\n`);
    } catch (err) {
      process.stdout.write(`   "${keyword}": error — ${(err as Error).message}\n`);
    }

    await delay(200);
  }

  console.log(`✅ Meetup: collected ${allEvents.length} NJ events`);
  return allEvents;
}

// ─────────────────────────────────────────────────────────────
// CSV WRITER
// ─────────────────────────────────────────────────────────────

function escapeCsv(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function generateCSV(events: NJEvent[]): string {
  const headers = [
    "Source",
    "Event Name",
    "City",
    "Venue",
    "NJ Region",
    "Date",
    "Time",
    "Event Type / Vibe",
    "Ticket / Event Link",
    "Newsletter Description",
  ];

  const rows = events.map((ev) =>
    [
      ev.source,
      ev.name,
      ev.city,
      ev.venue,
      ev.region,
      ev.date,
      ev.time,
      ev.eventType,
      ev.link,
      ev.newsletterLine,
    ]
      .map(escapeCsv)
      .join(",")
  );

  return [headers.join(","), ...rows].join("\n");
}

// ─────────────────────────────────────────────────────────────
// SHARED HTML HELPERS
// ─────────────────────────────────────────────────────────────

/** Detect bot-protection responses from body content */
function isBotBlocked(status: number, body: string): { blocked: boolean; reason: string } {
  if (status === 403 || status === 429) return { blocked: true, reason: `HTTP ${status}` };
  if (body.includes("datadome") || body.includes("captcha-delivery.com"))
    return { blocked: true, reason: "DataDome CAPTCHA" };
  if (body.includes("Incapsula") || body.includes("incident ID") || body.includes("_Incapsula_Resource"))
    return { blocked: true, reason: "Incapsula/Imperva" };
  if (body.includes("Pardon Our Interruption") || body.includes("Enable JavaScript and cookies"))
    return { blocked: true, reason: "CAPTCHA challenge" };
  return { blocked: false, reason: "" };
}

/**
 * Extract Event JSON-LD objects from any HTML page.
 * Many news/event sites embed structured data that survives even when
 * rendered HTML is gated.  We extract @type==="Event" items.
 */
function extractJsonLdEvents(html: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  const matches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of matches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : parsed["@graph"] ?? [parsed];
      for (const item of items) {
        if (item?.["@type"] === "Event" || item?.["@type"] === "SocialEvent") {
          events.push(item as Record<string, unknown>);
        }
      }
    } catch {
      // malformed JSON — skip
    }
  }
  return events;
}

/** Pull __NEXT_DATA__ JSON from a Next.js page */
function extractNextData(html: string): Record<string, unknown> | null {
  const m = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1].trim()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// NJ.COM FETCHER
// ─────────────────────────────────────────────────────────────
//
// NJ.com (Advance Local network) lists community events at /events/.
// The page embeds JSON-LD Event schema objects when accessible.
//
// We also parse event cards via HTML regex as a secondary strategy.
//
// Anti-bot status as of 2026-03:
//   HTTP GET /events/ → DataDome returns HTTP 403 from cloud IPs.
//   The fetcher probes the endpoint every run; if DataDome ever
//   lets a request through, the JSON-LD + card parsers will extract
//   events automatically.

const NJCOM_EVENT_URL = "https://www.nj.com/events/";
const NJCOM_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Parse a single JSON-LD Event object into our NJEvent format */
function parseJsonLdEvent(ev: Record<string, unknown>, source: "NJ.com"): NJEvent | null {
  const name = (ev["name"] as string)?.trim();
  if (!name) return null;

  const url = (ev["url"] as string) ?? "";

  // Location
  const loc = ev["location"] as Record<string, unknown> | undefined;
  const addr = (loc?.["address"] as Record<string, unknown>) ?? {};
  const city = ((addr["addressLocality"] as string) ?? "").replace(/,?\s*(NJ|New Jersey)\s*/i, "").trim();
  const stateStr = (addr["addressRegion"] as string) ?? "";
  if (stateStr && stateStr.toUpperCase() !== "NJ") return null; // skip non-NJ

  const venueName = ((loc?.["name"] as string) ?? "").trim();

  // Date/time
  const startRaw = (ev["startDate"] as string) ?? "";
  const { date, time } = parseDate(startRaw);

  // Type
  const typeStr = (ev["@type"] as string | string[]) ?? "";
  const typeArr = Array.isArray(typeStr) ? typeStr : [typeStr];
  const eventType = classifyEventType(name + " " + typeArr.join(" "));

  const region = getNJRegion(city);
  const cityDisplay = city || "NJ";

  const base: Omit<NJEvent, "newsletterLine"> = {
    source,
    name,
    city: cityDisplay,
    venue: venueName,
    region,
    date,
    time,
    eventType,
    link: url,
  };

  return { ...base, newsletterLine: generateNewsletterLine(base) };
}

/** Fallback: parse Advance Local event cards from raw HTML using regex */
function parseNJComEventCards(html: string): NJEvent[] {
  const events: NJEvent[] = [];
  // Advance Local event cards expose data-event-* attributes on article elements
  const cardRe = /<article[^>]+class="[^"]*(?:event|promo)[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  const cards = [...html.matchAll(cardRe)];

  for (const card of cards) {
    const inner = card[1];
    // Title
    const titleM = inner.match(/<h[23][^>]*>([^<]+)<\/h[23]>/i);
    if (!titleM) continue;
    const name = titleM[1].trim();

    // Link
    const linkM = inner.match(/href="([^"]+)"/);
    const link = linkM ? (linkM[1].startsWith("http") ? linkM[1] : `https://www.nj.com${linkM[1]}`) : "";

    // Date  (<time datetime="...">)
    const timeM = inner.match(/<time[^>]+datetime="([^"]+)"/i);
    const { date, time } = parseDate(timeM?.[1] ?? "");

    // Location — Advance Local uses a <span class="event-location"> pattern
    const locM = inner.match(/class="[^"]*(?:location|venue)[^"]*"[^>]*>([^<]*)</i);
    const rawCity = locM ? locM[1].replace(/,?\s*(NJ|New Jersey)\s*/i, "").trim() : "";

    if (!rawCity && !link) continue;

    const base: Omit<NJEvent, "newsletterLine"> = {
      source: "NJ.com",
      name,
      city: rawCity || "NJ",
      venue: "",
      region: getNJRegion(rawCity),
      date,
      time,
      eventType: classifyEventType(name),
      link,
    };

    events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
  }

  return events;
}

async function fetchNJComEvents(): Promise<NJEvent[]> {
  console.log("📰 Checking NJ.com events...");

  let status = 0;
  let html = "";

  try {
    const res = await fetch(NJCOM_EVENT_URL, {
      headers: {
        "User-Agent": NJCOM_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        Referer: "https://www.google.com/",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    html = await res.text();
  } catch (err) {
    console.log(`   ⛔ Network error: ${(err as Error).message}`);
    console.log("   ✅ NJ.com: 0 events (connection failed)");
    return [];
  }

  const { blocked, reason } = isBotBlocked(status, html);
  if (blocked) {
    console.log(`   ⛔ Blocked by DataDome (${reason}). Events not accessible from cloud IPs.`);
    console.log("   ✅ NJ.com: 0 events (source blocked)");
    return [];
  }

  // ── Page is accessible — parse events ──
  const events: NJEvent[] = [];

  // Strategy 1: JSON-LD structured data
  const ldEvents = extractJsonLdEvents(html);
  for (const ev of ldEvents) {
    const parsed = parseJsonLdEvent(ev, "NJ.com");
    if (parsed) events.push(parsed);
  }

  // Strategy 2: HTML event-card regex (fallback if JSON-LD is absent)
  if (events.length === 0) {
    events.push(...parseNJComEventCards(html));
  }

  // Deduplicate by link
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    const k = e.link || e.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  console.log(`   ✅ NJ.com: collected ${unique.length} NJ events`);
  return unique;
}

// ─────────────────────────────────────────────────────────────
// VISITNJ.ORG FETCHER
// ─────────────────────────────────────────────────────────────
//
// VisitNJ.org (NJ Division of Travel & Tourism) lists state-wide events.
// The site is a Next.js app; event data lives in __NEXT_DATA__ when
// accessible, and in JSON-LD schema as a secondary source.
//
// Anti-bot status as of 2026-03:
//   All HTTP + browser requests return Incapsula challenge from cloud IPs.
//   The fetcher probes two endpoints every run; if access ever opens,
//   the __NEXT_DATA__ and JSON-LD parsers extract events automatically.

const VISITNJ_EVENTS_URL = "https://www.visitnj.org/events";
const VISITNJ_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Walk a Next.js pageProps tree looking for arrays that look like event objects */
function findEventsInNextData(obj: unknown, depth = 0): Array<Record<string, unknown>> {
  if (depth > 10 || !obj || typeof obj !== "object") return [];
  if (Array.isArray(obj)) {
    // Check if this array looks like an events array
    const first = obj[0] as Record<string, unknown> | undefined;
    if (
      first &&
      typeof first === "object" &&
      (first["title"] || first["name"] || first["eventName"]) &&
      (first["startDate"] || first["date"] || first["startTime"] || first["eventDate"])
    ) {
      return obj as Array<Record<string, unknown>>;
    }
    for (const item of obj) {
      const found = findEventsInNextData(item, depth + 1);
      if (found.length) return found;
    }
    return [];
  }
  for (const val of Object.values(obj as object)) {
    const found = findEventsInNextData(val, depth + 1);
    if (found.length) return found;
  }
  return [];
}

/** Parse a VisitNJ __NEXT_DATA__ event object into our NJEvent format */
function parseVisitNJEvent(ev: Record<string, unknown>): NJEvent | null {
  const name = (
    (ev["title"] ?? ev["name"] ?? ev["eventName"] ?? ev["eventTitle"]) as string | undefined
  )?.trim();
  if (!name) return null;

  const link =
    ((ev["url"] ?? ev["link"] ?? ev["eventUrl"]) as string | undefined)?.trim() ?? "";
  const fullLink = link.startsWith("http") ? link : link ? `https://www.visitnj.org${link}` : "";

  const rawCity = (
    (ev["city"] ?? ev["location"] ?? ev["venuecity"] ?? ev["venueCity"]) as string | undefined
  )?.replace(/,?\s*(NJ|New Jersey)\s*/i, "").trim() ?? "";

  const venueName = ((ev["venue"] ?? ev["venueName"] ?? ev["placeName"]) as string | undefined)?.trim() ?? "";

  const startRaw = (
    (ev["startDate"] ?? ev["date"] ?? ev["eventDate"] ?? ev["startTime"]) as string | undefined
  ) ?? "";
  const { date, time } = parseDate(startRaw);

  const base: Omit<NJEvent, "newsletterLine"> = {
    source: "VisitNJ",
    name,
    city: rawCity || "NJ",
    venue: venueName,
    region: getNJRegion(rawCity),
    date,
    time,
    eventType: classifyEventType(name + " " + ((ev["category"] ?? ev["type"] ?? "") as string)),
    link: fullLink,
  };

  return { ...base, newsletterLine: generateNewsletterLine(base) };
}

async function fetchVisitNJEvents(): Promise<NJEvent[]> {
  console.log("🗺️  Checking VisitNJ.org events...");

  let status = 0;
  let html = "";

  try {
    const res = await fetch(VISITNJ_EVENTS_URL, {
      headers: {
        "User-Agent": VISITNJ_UA,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.google.com/",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    html = await res.text();
  } catch (err) {
    console.log(`   ⛔ Network error: ${(err as Error).message}`);
    console.log("   ✅ VisitNJ.org: 0 events (connection failed)");
    return [];
  }

  const { blocked, reason } = isBotBlocked(status, html);
  if (blocked) {
    console.log(`   ⛔ Blocked by Incapsula/Imperva (${reason}). Events not accessible from cloud IPs.`);
    console.log("   ✅ VisitNJ.org: 0 events (source blocked)");
    return [];
  }

  // ── Page is accessible — parse events ──
  const events: NJEvent[] = [];

  // Strategy 1: __NEXT_DATA__ JSON (primary for Next.js apps)
  const nextData = extractNextData(html);
  if (nextData) {
    const rawEvents = findEventsInNextData(nextData);
    for (const ev of rawEvents) {
      const parsed = parseVisitNJEvent(ev);
      if (parsed) events.push(parsed);
    }
  }

  // Strategy 2: JSON-LD structured data (schema.org/Event)
  if (events.length === 0) {
    const ldEvents = extractJsonLdEvents(html);
    for (const ev of ldEvents) {
      const parsed = parseJsonLdEvent(ev, "NJ.com");
      if (parsed) {
        events.push({ ...parsed, source: "VisitNJ" });
      }
    }
  }

  // Deduplicate by link
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    const k = e.link || e.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  console.log(`   ✅ VisitNJ.org: collected ${unique.length} NJ events`);
  return unique;
}

// ─────────────────────────────────────────────────────────────
// NEWSLETTER TEXT WRITER
// ─────────────────────────────────────────────────────────────

function generateNewsletterText(events: NJEvent[]): string {
  const regions: Array<"North NJ" | "Central NJ" | "South NJ" | "Unknown"> = [
    "North NJ", "Central NJ", "South NJ", "Unknown",
  ];

  let text = `NJ EVENTS DIGEST\nGenerated: ${new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}\nTotal events found: ${events.length}\n`;
  text += "=".repeat(60) + "\n\n";

  for (const region of regions) {
    const regionEvents = events.filter((e) => e.region === region);
    if (regionEvents.length === 0) continue;

    text += `▶ ${region.toUpperCase()} (${regionEvents.length} events)\n`;
    text += "─".repeat(40) + "\n\n";

    for (const ev of regionEvents) {
      const location = ev.venue && ev.venue !== "TBD"
        ? `${ev.venue}, ${ev.city}`
        : ev.city;
      text += `📅 ${ev.name}\n`;
      text += `   📍 ${location}\n`;
      text += `   🕐 ${ev.date !== "TBD" ? ev.date : "Date TBD"}${ev.time !== "TBD" ? ` at ${ev.time}` : ""}\n`;
      text += `   🎭 ${ev.eventType}\n`;
      text += `   🔗 ${ev.link}\n`;
      text += `   ✏️  ${ev.newsletterLine}\n`;
      text += `   Source: ${ev.source}\n\n`;
    }
  }

  return text;
}

// ─────────────────────────────────────────────────────────────
// DATABASE ARCHIVE
// ─────────────────────────────────────────────────────────────

async function saveToArchive(events: NJEvent[]): Promise<void> {
  if (events.length === 0) return;

  const runDate = new Date();
  const rows = events.map((ev) => ({
    runDate,
    source: ev.source,
    name: ev.name,
    city: ev.city,
    venue: ev.venue,
    region: ev.region,
    date: ev.date,
    time: ev.time,
    eventType: ev.eventType,
    link: ev.link,
    newsletterLine: ev.newsletterLine,
  }));

  // Insert in batches of 100 to avoid query size limits
  const BATCH = 100;
  let saved = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    await db.insert(eventArchiveTable).values(rows.slice(i, i + BATCH));
    saved += Math.min(BATCH, rows.length - i);
  }

  console.log(`\n🗄️  Archived ${saved} events to the database.`);
  console.log(`   View history: pnpm --filter @workspace/scripts run view-archive`);
}

// ─────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("  NJ Event Finder — Eventbrite + Posh + Patch + Meetup");
  console.log("  + NJ.com + VisitNJ.org (probe-and-report)");
  console.log("=".repeat(60) + "\n");

  // Browser-based scrapers (share a single Chromium instance)
  const eventbriteEvents = await fetchEventbriteEvents();

  // Always close the shared browser when browser-based scraping is done
  await closeBrowser();

  // API/HTTP scrapers (no browser needed — run in sequence to be polite)
  const poshEvents = await fetchPoshEvents();
  const patchEvents = await fetchPatchEvents();
  const meetupEvents = await fetchMeetupEvents();

  // Probed sources: attempt connection, emit diagnostics, return [] if blocked
  const njcomEvents = await fetchNJComEvents();
  const visitnjEvents = await fetchVisitNJEvents();

  const allEvents = [
    ...eventbriteEvents,
    ...poshEvents,
    ...patchEvents,
    ...meetupEvents,
    ...njcomEvents,
    ...visitnjEvents,
  ];

  // Cross-source deduplication by event link
  const dedupedLinks = new Set<string>();
  const deduped: NJEvent[] = [];
  for (const ev of allEvents) {
    const key = ev.link || ev.name;
    if (dedupedLinks.has(key)) continue;
    dedupedLinks.add(key);
    deduped.push(ev);
  }
  const finalEvents = deduped;

  // Sort by date
  finalEvents.sort((a, b) => {
    if (a.date === "TBD") return 1;
    if (b.date === "TBD") return -1;
    return new Date(a.date).getTime() - new Date(b.date).getTime();
  });

  if (finalEvents.length === 0) {
    console.log("\n⚠️  No events found from any source.");
    console.log("   This may be a temporary scraping issue — try running again.");
    await pool.end();
    return;
  }

  // Write output files
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const csvPath = join(OUTPUT_DIR, "nj-events.csv");
  const txtPath = join(OUTPUT_DIR, "nj-events-newsletter.txt");

  writeFileSync(csvPath, generateCSV(finalEvents), "utf8");
  writeFileSync(txtPath, generateNewsletterText(finalEvents), "utf8");

  // Save to archive database
  try {
    await saveToArchive(finalEvents);
  } catch (err) {
    console.warn("\n⚠️  Could not save to archive database:", (err as Error).message);
    console.warn("   Your CSV and text files are still saved. Check DATABASE_URL is set.");
  }

  console.log("\n" + "=".repeat(60));
  console.log(`✅ Done! Found ${finalEvents.length} total events (after deduplication).\n`);
  console.log(`📊 Breakdown by region:`);

  const regions = ["North NJ", "Central NJ", "South NJ", "Unknown"] as const;
  for (const r of regions) {
    const cnt = finalEvents.filter((e) => e.region === r).length;
    if (cnt > 0) console.log(`   ${r}: ${cnt} events`);
  }

  console.log(`\n📊 Breakdown by source:`);
  const sources = [...new Set(finalEvents.map((e) => e.source))];
  for (const s of sources) {
    console.log(`   ${s}: ${finalEvents.filter((e) => e.source === s).length} events`);
  }

  console.log(`\n📁 Output files:`);
  console.log(`   CSV (open in Excel/Sheets): ${csvPath}`);
  console.log(`   Newsletter text:            ${txtPath}`);
  console.log("=".repeat(60));

  await pool.end();
}

main().catch(async (err) => {
  console.error("Fatal error:", err);
  await closeBrowser().catch(() => {});
  await pool.end().catch(() => {});
  process.exit(1);
});
