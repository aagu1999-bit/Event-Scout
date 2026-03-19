/**
 * NJ Event Finder — Eventbrite + Posh
 *
 * Searches for upcoming events in New Jersey and outputs a CSV file
 * with all the details you need for your newsletter.
 *
 * HOW TO RUN:
 *   pnpm --filter @workspace/scripts run nj-events
 *
 * REQUIRED SETUP:
 *   Set your Eventbrite token either as an environment variable:
 *     export EVENTBRITE_TOKEN=your_token_here
 *   Or edit the EVENTBRITE_PRIVATE_TOKEN constant below.
 *
 * WHERE TO GET YOUR EVENTBRITE TOKEN:
 *   1. Go to https://www.eventbrite.com/platform/api
 *   2. Sign in and create an API key
 *   3. Copy your "Private Token"
 *
 * OUTPUT:
 *   Creates output/nj-events.csv and output/nj-events-newsletter.txt
 */

import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import * as cheerio from "cheerio";
import { db, pool, eventArchiveTable } from "@workspace/db";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─────────────────────────────────────────────────────────────
// CONFIGURATION — edit these values as needed
// ─────────────────────────────────────────────────────────────

// Paste your Eventbrite Private Token here, or set EVENTBRITE_TOKEN env var
const EVENTBRITE_PRIVATE_TOKEN =
  process.env.EVENTBRITE_TOKEN ?? "YOUR_EVENTBRITE_PRIVATE_TOKEN_HERE";

// How many pages of Eventbrite results to fetch (50 events per page)
const EVENTBRITE_MAX_PAGES = 5;

// Where to save output files (relative to where you run the script)
const OUTPUT_DIR = join(__dirname, "../../output");

// ─────────────────────────────────────────────────────────────
// NJ REGION CLASSIFICATION
// ─────────────────────────────────────────────────────────────

const NORTH_NJ: Set<string> = new Set([
  // Hudson County
  "jersey city", "hoboken", "bayonne", "kearny", "secaucus", "weehawken",
  "union city", "north bergen", "guttenberg", "edgewater", "west new york",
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
  "kenilworth", "springfield", "new providence", "berkley heights",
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
  "deal", "rumson", "fair haven", "little silver", "shrewsbury",
  // Ocean County (northern)
  "toms river", "brick", "lakewood", "point pleasant", "seaside heights",
  "seaside park", "lavallette", "bayville", "beachwood", "pine beach",
  "south toms river", "berkeley", "manchester", "jackson", "plumsted",
  // Hunterdon County (southern)
  "lambertville", "frenchtown",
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
  const when = event.date ? ` on ${event.date}` : "";
  const time = event.time && event.time !== "TBD" ? ` at ${event.time}` : "";
  const type = event.eventType && event.eventType !== "Other" ? `${event.eventType} event` : "event";
  return `A ${type}${at}${inCity}${when}${time} — don't miss it!`;
}

// ─────────────────────────────────────────────────────────────
// EVENTBRITE API FETCHER
// ─────────────────────────────────────────────────────────────

interface EventbriteVenue {
  name?: string;
  address?: {
    city?: string;
    region?: string;
    country?: string;
  };
}

interface EventbriteCategory {
  name?: string;
}

interface EventbriteEvent {
  id: string;
  name?: { text?: string };
  description?: { text?: string };
  start?: { local?: string };
  url?: string;
  venue?: EventbriteVenue;
  category?: EventbriteCategory;
}

interface EventbriteResponse {
  events?: EventbriteEvent[];
  pagination?: {
    page_number: number;
    page_count: number;
  };
}

function formatEventbriteDate(localStr: string): { date: string; time: string } {
  try {
    const dt = new Date(localStr);
    const date = dt.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const time = dt.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    return { date, time };
  } catch {
    return { date: localStr, time: "TBD" };
  }
}

function mapEventbriteCategory(categoryName?: string): string {
  if (!categoryName) return "Other";
  const n = categoryName.toLowerCase();
  if (n.includes("music")) return "Music";
  if (n.includes("art") || n.includes("craft")) return "Arts & Culture";
  if (n.includes("food") || n.includes("drink")) return "Food & Drink";
  if (n.includes("film") || n.includes("media")) return "Film & Entertainment";
  if (n.includes("sport") || n.includes("fitness") || n.includes("health")) return "Sports & Fitness";
  if (n.includes("business") || n.includes("networking")) return "Networking";
  if (n.includes("family") || n.includes("kids")) return "Family";
  if (n.includes("community") || n.includes("culture")) return "Community";
  if (n.includes("charity") || n.includes("cause")) return "Charity";
  if (n.includes("perform")) return "Performing Arts";
  if (n.includes("nightlife") || n.includes("party")) return "Nightlife";
  if (n.includes("fashion")) return "Fashion";
  if (n.includes("holiday")) return "Holiday";
  if (n.includes("religion") || n.includes("spiritual")) return "Spiritual";
  return categoryName;
}

async function fetchEventbriteEvents(): Promise<NJEvent[]> {
  if (EVENTBRITE_PRIVATE_TOKEN === "YOUR_EVENTBRITE_PRIVATE_TOKEN_HERE") {
    console.warn("⚠️  Skipping Eventbrite — no token provided.");
    console.warn("   Set EVENTBRITE_TOKEN env var or edit EVENTBRITE_PRIVATE_TOKEN in the script.");
    return [];
  }

  const events: NJEvent[] = [];
  let page = 1;

  console.log("🎟️  Fetching Eventbrite events in New Jersey...");

  while (page <= EVENTBRITE_MAX_PAGES) {
    const params = new URLSearchParams({
      "location.address": "New Jersey, USA",
      "location.within": "150mi",
      "expand": "venue,category",
      "page_size": "50",
      "page": String(page),
      "start_date.range_start": new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    });

    const url = `https://www.eventbriteapi.com/v3/events/search/?${params}`;

    let data: EventbriteResponse;
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${EVENTBRITE_PRIVATE_TOKEN}` },
      });

      if (!res.ok) {
        const body = await res.text();
        console.error(`❌ Eventbrite API error (page ${page}): ${res.status} ${res.statusText}`);
        console.error(`   Response: ${body.slice(0, 200)}`);
        break;
      }

      data = (await res.json()) as EventbriteResponse;
    } catch (err) {
      console.error(`❌ Network error fetching Eventbrite page ${page}:`, err);
      break;
    }

    const rawEvents = data.events ?? [];
    if (rawEvents.length === 0) break;

    for (const ev of rawEvents) {
      const city = ev.venue?.address?.city ?? "";
      const stateCode = ev.venue?.address?.region ?? "";

      // Filter to NJ only
      if (stateCode && stateCode.toUpperCase() !== "NJ") continue;

      const { date, time } = formatEventbriteDate(ev.start?.local ?? "");
      const base: Omit<NJEvent, "newsletterLine"> = {
        source: "Eventbrite",
        name: ev.name?.text ?? "Unnamed Event",
        city: city || "New Jersey",
        venue: ev.venue?.name ?? "TBD",
        region: getNJRegion(city),
        date,
        time,
        eventType: mapEventbriteCategory(ev.category?.name),
        link: ev.url ?? "",
      };

      events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
    }

    console.log(`   Page ${page}/${data.pagination?.page_count ?? "?"} — found ${rawEvents.length} events`);

    if (page >= (data.pagination?.page_count ?? 1)) break;
    page++;

    // Be polite — small delay between pages
    await new Promise((r) => setTimeout(r, 500));
  }

  console.log(`✅ Eventbrite: collected ${events.length} NJ events`);
  return events;
}

// ─────────────────────────────────────────────────────────────
// POSH SCRAPER
// ─────────────────────────────────────────────────────────────

/**
 * Posh (posh.vip) is a React SPA. We try two approaches:
 * 1. Fetch their internal API (discovered by inspecting network requests)
 * 2. Fall back to HTML parsing with cheerio
 *
 * NOTE: If Posh changes their site, this scraper may need updating.
 * The script will warn you and continue gracefully if Posh scraping fails.
 */

const POSH_NJ_CITIES = [
  "Newark", "Jersey City", "Hoboken", "Asbury Park", "Atlantic City",
  "Princeton", "Trenton", "New Brunswick", "Red Bank", "Morristown",
];

function guessPoshEventType(name: string, description: string = ""): string {
  const text = (name + " " + description).toLowerCase();
  if (text.match(/concert|live music|band|dj|hip hop|r&b|reggae|jazz|rock|pop|rap|edm|rave|festival/)) return "Music";
  if (text.match(/comedy|stand.?up|open mic/)) return "Comedy";
  if (text.match(/brunch|dinner|food|wine|cocktail|drink|bar|restaurant|tasting|chef/)) return "Food & Drink";
  if (text.match(/art|gallery|exhibit|paint|photography/)) return "Arts & Culture";
  if (text.match(/networking|business|professional|conference|summit/)) return "Networking";
  if (text.match(/party|birthday|celebration|gala|mixer|social|lounge|nightclub/)) return "Nightlife";
  if (text.match(/yoga|fitness|workout|run|dance class|wellness/)) return "Sports & Fitness";
  if (text.match(/fashion|runway|style|beauty/)) return "Fashion";
  if (text.match(/family|kids|children|teen/)) return "Family";
  if (text.match(/charity|benefit|fundrais|volunteer|community/)) return "Charity";
  if (text.match(/film|movie|screening|cinema/)) return "Film & Entertainment";
  if (text.match(/perform|theater|show|stage|play|musical/)) return "Performing Arts";
  if (text.match(/market|fair|craft|vendor|pop.?up/)) return "Market/Fair";
  return "Other";
}

async function fetchPoshEventsForCity(city: string): Promise<NJEvent[]> {
  const events: NJEvent[] = [];

  // Posh explore page with city search
  const searchUrl = `https://posh.vip/explore?city=${encodeURIComponent(city)}&state=New+Jersey`;

  let html: string;
  try {
    const res = await fetch(searchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
      },
    });

    if (!res.ok) return events;
    html = await res.text();
  } catch {
    return events;
  }

  // Try to extract Next.js embedded JSON data
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (nextDataMatch) {
    try {
      const nextData = JSON.parse(nextDataMatch[1]);
      // Navigate into whatever structure Posh uses
      const pageProps = nextData?.props?.pageProps ?? {};
      const rawEvents: unknown[] = pageProps.events ?? pageProps.data?.events ?? pageProps.results ?? [];

      for (const ev of rawEvents) {
        if (typeof ev !== "object" || ev === null) continue;
        const record = ev as Record<string, unknown>;

        const name = String(record.name ?? record.title ?? record.eventName ?? "");
        if (!name) continue;

        const eventCity = String(record.city ?? city);
        const venue = String(record.venueName ?? record.venue ?? record.location ?? "TBD");
        const rawDate = String(record.startDate ?? record.date ?? record.start ?? "");
        const link = String(record.slug ? `https://posh.vip/e/${record.slug}` : record.url ?? record.link ?? "https://posh.vip");

        let date = "TBD";
        let time = "TBD";
        if (rawDate) {
          const { date: d, time: t } = formatEventbriteDate(rawDate);
          date = d;
          time = t;
        }

        const base: Omit<NJEvent, "newsletterLine"> = {
          source: "Posh",
          name,
          city: eventCity,
          venue,
          region: getNJRegion(eventCity),
          date,
          time,
          eventType: guessPoshEventType(name),
          link,
        };
        events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
      }

      if (events.length > 0) return events;
    } catch {
      // Fall through to HTML parsing
    }
  }

  // Fallback: parse HTML for event cards
  const $ = cheerio.load(html);

  // Posh typically renders event cards with these selectors (adjust if they change their markup)
  const cardSelectors = [
    "[data-testid='event-card']",
    ".event-card",
    ".EventCard",
    "article",
    "[class*='EventCard']",
    "[class*='event-card']",
    "[class*='eventCard']",
  ];

  let foundCards = false;
  for (const selector of cardSelectors) {
    const cards = $(selector);
    if (cards.length === 0) continue;
    foundCards = true;

    cards.each((_i, el) => {
      const name = $(el).find("h2, h3, [class*='title'], [class*='name']").first().text().trim();
      if (!name) return;

      const venue = $(el).find("[class*='venue'], [class*='location']").first().text().trim() || "TBD";
      const rawDate = $(el).find("time, [class*='date'], [class*='time']").first().text().trim() || "TBD";
      const href = $(el).find("a").first().attr("href") ?? "";
      const link = href.startsWith("http") ? href : `https://posh.vip${href}`;

      const base: Omit<NJEvent, "newsletterLine"> = {
        source: "Posh",
        name,
        city,
        venue,
        region: getNJRegion(city),
        date: rawDate,
        time: "TBD",
        eventType: guessPoshEventType(name),
        link,
      };
      events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
    });

    break;
  }

  if (!foundCards) {
    // Last resort: look for any anchor tags with event-like URLs
    $("a[href*='/e/']").each((_i, el) => {
      const href = $(el).attr("href") ?? "";
      const name = $(el).text().trim();
      if (!name || name.length < 5) return;

      const link = href.startsWith("http") ? href : `https://posh.vip${href}`;
      const base: Omit<NJEvent, "newsletterLine"> = {
        source: "Posh",
        name,
        city,
        venue: "TBD",
        region: getNJRegion(city),
        date: "TBD",
        time: "TBD",
        eventType: guessPoshEventType(name),
        link,
      };
      events.push({ ...base, newsletterLine: generateNewsletterLine(base) });
    });
  }

  return events;
}

async function fetchPoshEvents(): Promise<NJEvent[]> {
  console.log("\n🐾 Fetching Posh events in New Jersey...");

  const allEvents: NJEvent[] = [];
  const seen = new Set<string>();

  for (const city of POSH_NJ_CITIES) {
    process.stdout.write(`   Searching ${city}...`);
    const cityEvents = await fetchPoshEventsForCity(city);

    let added = 0;
    for (const ev of cityEvents) {
      const key = `${ev.name}|${ev.link}`;
      if (!seen.has(key)) {
        seen.add(key);
        allEvents.push(ev);
        added++;
      }
    }
    console.log(` ${added} events`);

    // Polite delay between requests
    await new Promise((r) => setTimeout(r, 1200));
  }

  console.log(`✅ Posh: collected ${allEvents.length} NJ events`);

  if (allEvents.length === 0) {
    console.log(
      "   ℹ️  Posh returned 0 events. This may mean:\n" +
      "      - Posh uses JavaScript rendering that can't be scraped server-side\n" +
      "      - Their page structure changed\n" +
      "      - No NJ events are currently listed\n" +
      "   Tip: Visit https://posh.vip and search 'New Jersey' manually to verify."
    );
  }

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
      text += `📅 ${ev.name}\n`;
      text += `   📍 ${ev.venue}, ${ev.city}\n`;
      text += `   🕐 ${ev.date} at ${ev.time}\n`;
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
  console.log("  NJ Event Finder — Eventbrite + Posh");
  console.log("=".repeat(60) + "\n");

  const [eventbriteEvents, poshEvents] = await Promise.all([
    fetchEventbriteEvents(),
    fetchPoshEvents(),
  ]);

  const allEvents = [...eventbriteEvents, ...poshEvents];

  // Sort by date
  allEvents.sort((a, b) => {
    if (a.date === "TBD") return 1;
    if (b.date === "TBD") return -1;
    return new Date(a.date).getTime() - new Date(b.date).getTime();
  });

  if (allEvents.length === 0) {
    console.log("\n⚠️  No events found. Please check your Eventbrite token and try again.");
    await pool.end();
    return;
  }

  // Write output files
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const csvPath = join(OUTPUT_DIR, "nj-events.csv");
  const txtPath = join(OUTPUT_DIR, "nj-events-newsletter.txt");

  writeFileSync(csvPath, generateCSV(allEvents), "utf8");
  writeFileSync(txtPath, generateNewsletterText(allEvents), "utf8");

  // Save to archive database
  try {
    await saveToArchive(allEvents);
  } catch (err) {
    console.warn("\n⚠️  Could not save to archive database:", (err as Error).message);
    console.warn("   Your CSV and text files are still saved. Check DATABASE_URL is set.");
  }

  console.log("\n" + "=".repeat(60));
  console.log(`✅ Done! Found ${allEvents.length} total events.\n`);
  console.log(`📊 Breakdown by region:`);

  const regions = ["North NJ", "Central NJ", "South NJ", "Unknown"] as const;
  for (const r of regions) {
    const cnt = allEvents.filter((e) => e.region === r).length;
    if (cnt > 0) console.log(`   ${r}: ${cnt} events`);
  }

  console.log(`\n📊 Breakdown by source:`);
  const sources = [...new Set(allEvents.map((e) => e.source))];
  for (const s of sources) {
    console.log(`   ${s}: ${allEvents.filter((e) => e.source === s).length} events`);
  }

  console.log(`\n📁 Output files:`);
  console.log(`   CSV (open in Excel/Sheets): ${csvPath}`);
  console.log(`   Newsletter text:            ${txtPath}`);
  console.log("=".repeat(60));

  await pool.end();
}

main().catch(async (err) => {
  console.error("Fatal error:", err);
  await pool.end().catch(() => {});
  process.exit(1);
});
