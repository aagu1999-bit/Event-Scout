/**
 * Shared types, helpers, and NJ-region classification used by every event source.
 *
 * Extracted from nj-events.ts so new source modules can import these without
 * duplicating logic. Time helpers always render in Eastern (handles EST/EDT).
 */

// ─────────────────────────────────────────────────────────────
// Event shape (one row in the final dataset)
// ─────────────────────────────────────────────────────────────

export interface NJEvent {
  source: string;                                            // "Posh", "TAPinto", etc.
  name: string;
  city: string;                                              // resolved actual event city
  venue: string;
  region: "North NJ" | "Central NJ" | "South NJ" | "Unknown";
  date: string;                                              // formatted EST date string
  time: string;                                              // formatted EST time string
  eventType: string;
  link: string;
  newsletterLine: string;
  /**
   * For radius-based sources (Posh, Meetup) this is the search anchor city
   * used to query their API. Different from `city` (the actual event city).
   * Empty string for sources that don't use a radius search.
   */
  search_origin?: string;
}

// ─────────────────────────────────────────────────────────────
// NJ region classification
// ─────────────────────────────────────────────────────────────

const NORTH_NJ: Set<string> = new Set([
  // Hudson
  "jersey city", "hoboken", "bayonne", "kearny", "secaucus", "weehawken",
  "union city", "north bergen", "guttenberg", "edgewater", "west new york", "harrison",
  // Essex
  "newark", "east orange", "west orange", "montclair", "bloomfield", "nutley",
  "belleville", "irvington", "maplewood", "south orange", "glen ridge",
  "caldwell", "west caldwell", "verona", "cedar grove", "livingston",
  // Bergen
  "hackensack", "paramus", "englewood", "fort lee", "teaneck", "ridgewood",
  "fair lawn", "garfield", "lodi", "lyndhurst", "rutherford", "wood-ridge",
  "bergenfield", "dumont", "cresskill", "leonia", "palisades park",
  "little ferry", "moonachie", "wallington", "east rutherford", "carlstadt",
  // Passaic
  "paterson", "clifton", "passaic", "wayne", "totowa", "haledon",
  "north haledon", "prospect park", "little falls", "woodland park",
  // Union
  "elizabeth", "linden", "union", "plainfield", "westfield", "cranford",
  "rahway", "summit", "scotch plains", "fanwood", "roselle", "roselle park",
  "kenilworth", "springfield", "new providence", "berkley heights", "hillside",
  // Morris
  "morristown", "dover", "parsippany", "rockaway", "boonton", "wharton",
  "madison", "chatham", "florham park", "hanover", "east hanover", "denville",
  "randolph", "roxbury", "mount olive", "netcong", "chester",
  // Somerset (north)
  "somerville", "bound brook", "dunellen", "raritan",
  // Sussex
  "newton", "sparta", "ogdensburg", "hamburg", "franklin", "sussex",
  // Warren
  "hackettstown", "phillipsburg", "washington", "belvidere",
  // Hunterdon (north)
  "flemington", "clinton", "lebanon", "califon",
]);

const CENTRAL_NJ: Set<string> = new Set([
  // Mercer
  "trenton", "princeton", "hamilton", "west windsor", "east windsor",
  "hightstown", "pennington", "hopewell", "ewing", "lawrenceville",
  "plainsboro", "robbinsville",
  // Middlesex
  "new brunswick", "edison", "woodbridge", "piscataway", "sayreville",
  "perth amboy", "south amboy", "old bridge", "south brunswick",
  "north brunswick", "east brunswick", "milltown", "metuchen",
  "carteret", "highland park", "spotswood", "jamesburg", "iselin",
  // Monmouth
  "asbury park", "long branch", "red bank", "freehold", "middletown",
  "howell", "marlboro", "manalapan", "wall", "neptune", "ocean", "shrewsbury",
  "rumson", "fair haven", "atlantic highlands", "highlands", "keansburg",
  "keyport", "matawan", "aberdeen", "hazlet", "holmdel", "tinton falls",
  "eatontown", "oceanport", "monmouth beach", "sea bright", "bradley beach",
  "ocean grove", "belmar", "spring lake", "manasquan", "point pleasant",
  // Somerset (south)
  "somerset", "franklin township", "north plainfield",
  // Hunterdon (central/south)
  "high bridge", "frenchtown",
]);

const SOUTH_NJ: Set<string> = new Set([
  // Atlantic
  "atlantic city", "egg harbor", "hammonton", "pleasantville", "ventnor",
  "margate", "longport", "absecon", "galloway", "brigantine", "somers point",
  // Burlington
  "mount laurel", "moorestown", "cherry hill", "burlington", "mount holly",
  "willingboro", "delran", "cinnaminson", "evesham", "marlton", "medford",
  // Camden
  "camden", "haddonfield", "voorhees", "collingswood", "audubon", "merchantville",
  "pennsauken", "gloucester city", "lindenwold", "stratford", "berlin",
  // Cape May
  "cape may", "wildwood", "ocean city", "stone harbor", "avalon", "north wildwood",
  "sea isle city", "wildwood crest",
  // Cumberland
  "vineland", "millville", "bridgeton",
  // Gloucester
  "glassboro", "deptford", "washington township", "woodbury", "monroe",
  // Ocean
  "toms river", "lakewood", "brick", "jackson", "lacey", "stafford",
  "manchester", "berkeley", "barnegat", "long beach", "seaside heights",
  "seaside park", "lavallette", "bay head", "mantoloking", "harvey cedars",
  "ship bottom", "surf city", "beach haven", "barnegat light",
  // Salem
  "salem", "pennsville", "carneys point",
]);

export function getNJRegion(city: string): NJEvent["region"] {
  if (!city) return "Unknown";
  const c = city.toLowerCase().trim();
  if (NORTH_NJ.has(c)) return "North NJ";
  if (CENTRAL_NJ.has(c)) return "Central NJ";
  if (SOUTH_NJ.has(c)) return "South NJ";
  return "Unknown";
}

// ─────────────────────────────────────────────────────────────
// Date/time formatting — always Eastern (handles EST/EDT automatically)
// ─────────────────────────────────────────────────────────────

const EASTERN_TZ = "America/New_York";

export function parseDate(rawStr: string): { date: string; time: string } {
  if (!rawStr || rawStr === "TBD") return { date: "TBD", time: "TBD" };
  try {
    const dt = new Date(rawStr);
    if (isNaN(dt.getTime())) return { date: rawStr, time: "TBD" };
    return {
      date: dt.toLocaleDateString("en-US", {
        weekday: "short", month: "short", day: "numeric", year: "numeric",
        timeZone: EASTERN_TZ,
      }),
      time: dt.toLocaleTimeString("en-US", {
        hour: "numeric", minute: "2-digit", hour12: true,
        timeZone: EASTERN_TZ,
      }),
    };
  } catch {
    return { date: rawStr, time: "TBD" };
  }
}

// ─────────────────────────────────────────────────────────────
// Event-type classifier (keyword based)
// ─────────────────────────────────────────────────────────────

export function classifyEventType(text: string): string {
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
  if (t.match(/market|fair|craft|vendor|pop.?up|expo/)) return "Market/Fair";
  if (t.match(/holiday|halloween|christmas|new year|thanksgiving|pride/)) return "Holiday/Seasonal";
  return "Other";
}

// ─────────────────────────────────────────────────────────────
// Newsletter line generator
// ─────────────────────────────────────────────────────────────

export function generateNewsletterLine(event: Omit<NJEvent, "newsletterLine">): string {
  const at = event.venue && event.venue !== "TBD" ? ` at ${event.venue}` : "";
  const inCity = event.city && event.city !== "New Jersey" ? ` in ${event.city}` : " in NJ";
  const when = event.date && event.date !== "TBD" ? ` on ${event.date}` : "";
  const time = event.time && event.time !== "TBD" ? ` at ${event.time}` : "";
  const type = event.eventType && event.eventType !== "Other" ? `${event.eventType} event` : "event";
  const article = /^[aeiou]/i.test(type) ? "An" : "A";
  return `${article} ${type}${at}${inCity}${when}${time} — don't miss it!`;
}

// ─────────────────────────────────────────────────────────────
// Tiny utilities
// ─────────────────────────────────────────────────────────────

export function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
