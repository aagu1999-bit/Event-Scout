import { useState, useRef, useEffect } from "react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const API = `${BASE}/api/nj-events`;

interface Run {
  runDate: string;
  count: number;
}

interface Event {
  id: number;
  source: string;
  name: string;
  city: string;
  venue: string;
  region: string;
  date: string;
  time: string;
  eventType: string;
  link: string;
  newsletterLine: string;
}

type View = "home" | "run" | "archive" | "events";

export default function App() {
  const [view, setView] = useState<View>("home");
  const [logs, setLogs] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [runStatus, setRunStatus] = useState<"idle" | "success" | "error">("idle");
  const [runs, setRuns] = useState<Run[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const logsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logsRef.current) {
      logsRef.current.scrollTop = logsRef.current.scrollHeight;
    }
  }, [logs]);

  function startRun() {
    setView("run");
    setLogs("");
    setRunStatus("idle");
    setRunning(true);

    const es = new EventSource(`${API}/run`);

    es.addEventListener("log", (e) => {
      setLogs((prev) => prev + JSON.parse(e.data));
    });

    es.addEventListener("done", (e) => {
      const result = JSON.parse(e.data) as string;
      setRunStatus(result === "success" ? "success" : "error");
      setRunning(false);
      es.close();
    });

    es.onerror = () => {
      setRunStatus("error");
      setRunning(false);
      es.close();
    };
  }

  async function loadRuns() {
    setView("archive");
    setLoadingRuns(true);
    try {
      const res = await fetch(`${API}/runs`);
      const data: Run[] = await res.json();
      setRuns(data);
    } catch {
      setRuns([]);
    } finally {
      setLoadingRuns(false);
    }
  }

  async function loadEvents(run: Run) {
    setSelectedRun(run);
    setView("events");
    setLoadingEvents(true);
    try {
      const res = await fetch(`${API}/runs/${encodeURIComponent(run.runDate)}/events`);
      const data: Event[] = await res.json();
      setEvents(data);
    } catch {
      setEvents([]);
    } finally {
      setLoadingEvents(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 font-sans">
      <header className="bg-white border-b border-gray-200 px-6 py-4 flex items-center gap-3">
        <span className="text-2xl">🌟</span>
        <h1 className="text-xl font-bold text-gray-900">NJ Events Dashboard</h1>
        {view !== "home" && (
          <button
            onClick={() => setView("home")}
            className="ml-auto text-sm text-blue-600 hover:underline"
          >
            ← Home
          </button>
        )}
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10">
        {view === "home" && (
          <div className="flex flex-col items-center gap-8 pt-10">
            <p className="text-gray-500 text-center max-w-md">
              Scrape NJ events from Posh, Patch, Meetup, NJ 101.5, and VisitNJ — or browse events from previous runs.
            </p>
            <div className="flex flex-col sm:flex-row gap-4">
              <button
                onClick={startRun}
                className="flex items-center gap-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold px-8 py-4 rounded-xl shadow-sm transition-colors text-lg"
              >
                <span>▶</span> Run Scraper
              </button>
              <button
                onClick={loadRuns}
                className="flex items-center gap-3 bg-white hover:bg-gray-100 active:bg-gray-200 text-gray-800 font-semibold px-8 py-4 rounded-xl shadow-sm border border-gray-200 transition-colors text-lg"
              >
                <span>🗄</span> Past Runs
              </button>
            </div>
          </div>
        )}

        {view === "run" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold text-gray-900">Scraper Output</h2>
              {running && (
                <span className="inline-flex items-center gap-1.5 text-sm text-blue-600">
                  <span className="animate-spin">⟳</span> Running…
                </span>
              )}
              {runStatus === "success" && (
                <span className="text-sm text-green-600 font-medium">✓ Completed successfully</span>
              )}
              {runStatus === "error" && (
                <span className="text-sm text-red-600 font-medium">✗ Finished with errors</span>
              )}
            </div>
            <div
              ref={logsRef}
              className="bg-gray-900 text-green-300 font-mono text-xs rounded-xl p-4 h-[60vh] overflow-y-auto whitespace-pre-wrap leading-relaxed"
            >
              {logs || "Waiting for output…"}
            </div>
            {!running && (
              <div className="flex gap-3">
                <button
                  onClick={startRun}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-medium px-5 py-2 rounded-lg text-sm transition-colors"
                >
                  Run Again
                </button>
                <button
                  onClick={loadRuns}
                  className="bg-white hover:bg-gray-100 border border-gray-200 text-gray-700 font-medium px-5 py-2 rounded-lg text-sm transition-colors"
                >
                  View Past Runs
                </button>
              </div>
            )}
          </div>
        )}

        {view === "archive" && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Past Runs</h2>
            {loadingRuns ? (
              <p className="text-gray-500 text-sm">Loading…</p>
            ) : runs.length === 0 ? (
              <p className="text-gray-500 text-sm">No runs yet. Hit "Run Scraper" to get started.</p>
            ) : (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      <th className="text-left px-5 py-3 font-medium text-gray-600">Date & Time</th>
                      <th className="text-left px-5 py-3 font-medium text-gray-600">Events Found</th>
                      <th className="px-5 py-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run, i) => (
                      <tr key={i} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                        <td className="px-5 py-3 text-gray-800">
                          {new Date(run.runDate).toLocaleString("en-US", {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="px-5 py-3 text-gray-700">
                          <span className="bg-blue-50 text-blue-700 font-medium px-2.5 py-0.5 rounded-full">
                            {run.count} events
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            onClick={() => loadEvents(run)}
                            className="text-blue-600 hover:underline font-medium"
                          >
                            View →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === "events" && selectedRun && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <button onClick={loadRuns} className="text-gray-500 hover:text-gray-800 text-sm">
                ← Past Runs
              </button>
              <h2 className="text-lg font-semibold text-gray-900">
                {new Date(selectedRun.runDate).toLocaleDateString("en-US", {
                  weekday: "long", month: "long", day: "numeric", year: "numeric",
                })}
                <span className="ml-2 text-sm font-normal text-gray-500">
                  ({selectedRun.count} events)
                </span>
              </h2>
            </div>
            {loadingEvents ? (
              <p className="text-gray-500 text-sm">Loading events…</p>
            ) : events.length === 0 ? (
              <p className="text-gray-500 text-sm">No events found for this run.</p>
            ) : (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm overflow-x-auto">
                <table className="w-full text-sm min-w-[700px]">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Source</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Event</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">City</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Date</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Type</th>
                      <th className="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => (
                      <tr key={ev.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium">
                            {ev.source}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-gray-800 font-medium max-w-[240px]">
                          <div className="truncate" title={ev.name}>{ev.name}</div>
                          <div className="text-xs text-gray-400 truncate">{ev.venue}</div>
                        </td>
                        <td className="px-4 py-3 text-gray-600">{ev.city}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{ev.date}</td>
                        <td className="px-4 py-3 text-gray-500 text-xs">{ev.eventType}</td>
                        <td className="px-4 py-3">
                          <a
                            href={ev.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:underline text-xs"
                          >
                            Link →
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
