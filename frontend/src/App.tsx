import {
  useEffect,
  useMemo,
  useReducer,
  useState,
  type FormEvent,
} from "react";
import { Bar, Line } from "react-chartjs-2";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Title,
  Tooltip,
} from "chart.js";
import "./App.css";

const STORAGE_KEY = "api_key";
const API_BASE_URL = import.meta.env.VITE_API_URL ?? "";

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  Title,
  Tooltip,
  Legend,
);

interface Item {
  id: number;
  type: string;
  parent_id: number | null;
  title: string;
  description: string;
  attributes: Record<string, unknown>;
  created_at: string;
}

interface ScoreBucket {
  bucket: string;
  count: number;
}

interface TimelinePoint {
  date: string;
  submissions: number;
}

interface PassRate {
  task: string;
  avg_score: number;
  attempts: number;
}

interface LabOption {
  label: string;
  value: string;
}

interface AnalyticsData {
  scores: ScoreBucket[];
  timeline: TimelinePoint[];
  passRates: PassRate[];
}

type Page = "dashboard" | "items";

type LabsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; labs: LabOption[]; items: Item[] }
  | { status: "error"; message: string };

type AnalyticsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: AnalyticsData }
  | { status: "error"; message: string };

type LabsAction =
  | { type: "fetch_start" }
  | { type: "fetch_success"; labs: LabOption[]; items: Item[] }
  | { type: "fetch_error"; message: string };

type AnalyticsAction =
  | { type: "fetch_start" }
  | { type: "fetch_success"; data: AnalyticsData }
  | { type: "fetch_error"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isItem(value: unknown): value is Item {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "number" &&
    typeof value.type === "string" &&
    (typeof value.parent_id === "number" || value.parent_id === null) &&
    typeof value.title === "string" &&
    typeof value.description === "string" &&
    isRecord(value.attributes) &&
    typeof value.created_at === "string"
  );
}

function isScoreBucket(value: unknown): value is ScoreBucket {
  if (!isRecord(value)) {
    return false;
  }

  return typeof value.bucket === "string" && typeof value.count === "number";
}

function isTimelinePoint(value: unknown): value is TimelinePoint {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.date === "string" && typeof value.submissions === "number"
  );
}

function isPassRate(value: unknown): value is PassRate {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.task === "string" &&
    typeof value.avg_score === "number" &&
    typeof value.attempts === "number"
  );
}

function isArrayOf<T>(
  value: unknown,
  guard: (entry: unknown) => entry is T,
): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

function labTitleToSlug(title: string): string {
  const match = title.match(/lab\s*(\d+)/i);
  if (match) {
    return `lab-${match[1].padStart(2, "0")}`;
  }

  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function fetchJson<T>(
  path: string,
  token: string,
  guard: (value: unknown) => value is T,
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data: unknown = await response.json();
  if (!guard(data)) {
    throw new Error(`Invalid response for ${path}`);
  }

  return data;
}

function labsReducer(_state: LabsState, action: LabsAction): LabsState {
  switch (action.type) {
    case "fetch_start":
      return { status: "loading" };
    case "fetch_success":
      return { status: "success", labs: action.labs, items: action.items };
    case "fetch_error":
      return { status: "error", message: action.message };
  }
}

function analyticsReducer(
  _state: AnalyticsState,
  action: AnalyticsAction,
): AnalyticsState {
  switch (action.type) {
    case "fetch_start":
      return { status: "loading" };
    case "fetch_success":
      return { status: "success", data: action.data };
    case "fetch_error":
      return { status: "error", message: action.message };
  }
}

function App() {
  const [token, setToken] = useState(
    () => localStorage.getItem(STORAGE_KEY) ?? "",
  );
  const [draft, setDraft] = useState("");
  const [currentPage, setCurrentPage] = useState<Page>("dashboard");
  const [selectedLab, setSelectedLab] = useState("");
  const [labsState, labsDispatch] = useReducer(labsReducer, { status: "idle" });
  const [analyticsState, analyticsDispatch] = useReducer(analyticsReducer, {
    status: "idle",
  });

  useEffect(() => {
    if (!token) return;

    labsDispatch({ type: "fetch_start" });

    fetchJson("/items/", token, (value): value is Item[] =>
      isArrayOf(value, isItem),
    )
      .then((items) => {
        const labs = items
          .filter((item) => item.type === "lab")
          .map((item) => ({
            label: item.title,
            value: labTitleToSlug(item.title),
          }))
          .sort((left, right) => left.label.localeCompare(right.label));

        labsDispatch({ type: "fetch_success", labs, items });
        setSelectedLab((currentLab) => currentLab || labs[0]?.value || "");
      })
      .catch((error: Error) => {
        labsDispatch({ type: "fetch_error", message: error.message });
      });
  }, [token]);

  useEffect(() => {
    if (!token || !selectedLab) return;

    analyticsDispatch({ type: "fetch_start" });

    Promise.all([
      fetchJson(
        `/analytics/scores?lab=${encodeURIComponent(selectedLab)}`,
        token,
        (value): value is ScoreBucket[] => isArrayOf(value, isScoreBucket),
      ),
      fetchJson(
        `/analytics/timeline?lab=${encodeURIComponent(selectedLab)}`,
        token,
        (value): value is TimelinePoint[] => isArrayOf(value, isTimelinePoint),
      ),
      fetchJson(
        `/analytics/pass-rates?lab=${encodeURIComponent(selectedLab)}`,
        token,
        (value): value is PassRate[] => isArrayOf(value, isPassRate),
      ),
    ])
      .then(([scores, timeline, passRates]) => {
        analyticsDispatch({
          type: "fetch_success",
          data: { scores, timeline, passRates },
        });
      })
      .catch((error: Error) => {
        analyticsDispatch({ type: "fetch_error", message: error.message });
      });
  }, [selectedLab, token]);

  const scoreChartData = useMemo(() => {
    if (analyticsState.status !== "success") {
      return null;
    }

    return {
      labels: analyticsState.data.scores.map((entry) => entry.bucket),
      datasets: [
        {
          label: "Submissions",
          data: analyticsState.data.scores.map((entry) => entry.count),
          backgroundColor: ["#0f766e", "#0ea5e9", "#f59e0b", "#dc2626"],
          borderRadius: 10,
        },
      ],
    };
  }, [analyticsState]);

  const timelineChartData = useMemo(() => {
    if (analyticsState.status !== "success") {
      return null;
    }

    return {
      labels: analyticsState.data.timeline.map((entry) => entry.date),
      datasets: [
        {
          label: "Submissions per day",
          data: analyticsState.data.timeline.map((entry) => entry.submissions),
          borderColor: "#0f172a",
          backgroundColor: "rgba(14, 165, 233, 0.18)",
          pointBackgroundColor: "#0284c7",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
          pointRadius: 5,
          tension: 0.28,
          fill: true,
        },
      ],
    };
  }, [analyticsState]);

  const passRates =
    analyticsState.status === "success" ? analyticsState.data.passRates : [];
  const items = labsState.status === "success" ? labsState.items : [];

  function handleConnect(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    localStorage.setItem(STORAGE_KEY, trimmed);
    setToken(trimmed);
  }

  function handleDisconnect() {
    localStorage.removeItem(STORAGE_KEY);
    setToken("");
    setDraft("");
    setCurrentPage("dashboard");
    setSelectedLab("");
  }

  if (!token) {
    return (
      <main className="app-shell app-shell--centered">
        <form className="token-form panel" onSubmit={handleConnect}>
          <p className="eyebrow">Analytics Dashboard</p>
          <h1>Connect to the LMS API</h1>
          <p className="lead">
            The dashboard reads analytics data with the Bearer token stored in
            localStorage under <strong>api_key</strong>.
          </p>
          <label className="field-label" htmlFor="api-token">
            API token
          </label>
          <input
            id="api-token"
            type="password"
            placeholder="Paste API token"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit">Connect</button>
        </form>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="hero panel">
        <div>
          <p className="eyebrow">Learning Management Service</p>
          <h1>
            {currentPage === "dashboard" ? "Lab analytics" : "Items catalog"}
          </h1>
          <p className="lead">
            {currentPage === "dashboard"
              ? "Score distribution, submission activity, and pass rates for the selected lab."
              : "Browse all LMS items returned by the API, including courses, labs, tasks, and steps."}
          </p>
        </div>
        <div className="hero-actions">
          <nav className="page-nav" aria-label="Page navigation">
            <button
              className={
                currentPage === "dashboard"
                  ? "page-nav__button is-active"
                  : "page-nav__button"
              }
              type="button"
              onClick={() => setCurrentPage("dashboard")}
            >
              Dashboard
            </button>
            <button
              className={
                currentPage === "items"
                  ? "page-nav__button is-active"
                  : "page-nav__button"
              }
              type="button"
              onClick={() => setCurrentPage("items")}
            >
              Items
            </button>
          </nav>
          {currentPage === "dashboard" && (
            <>
              <label className="field-label" htmlFor="lab-select">
                Lab
              </label>
              <select
                id="lab-select"
                value={selectedLab}
                onChange={(e) => setSelectedLab(e.target.value)}
                disabled={
                  labsState.status !== "success" || labsState.labs.length === 0
                }
              >
                {labsState.status === "success" && labsState.labs.length > 0 ? (
                  labsState.labs.map((lab) => (
                    <option key={lab.value} value={lab.value}>
                      {lab.label}
                    </option>
                  ))
                ) : (
                  <option value="">No labs available</option>
                )}
              </select>
            </>
          )}
          <button className="btn-disconnect" onClick={handleDisconnect}>
            Disconnect
          </button>
        </div>
      </header>

      {labsState.status === "loading" && (
        <p className="status">Loading labs...</p>
      )}
      {labsState.status === "error" && (
        <p className="status status--error">Error: {labsState.message}</p>
      )}

      {labsState.status === "success" && labsState.labs.length === 0 && (
        <p className="status">No lab items were returned by the API.</p>
      )}

      {currentPage === "dashboard" &&
        selectedLab &&
        analyticsState.status === "loading" && (
          <p className="status">Loading analytics...</p>
        )}
      {currentPage === "dashboard" && analyticsState.status === "error" && (
        <p className="status status--error">Error: {analyticsState.message}</p>
      )}

      {currentPage === "dashboard" &&
        analyticsState.status === "success" &&
        scoreChartData &&
        timelineChartData && (
          <>
            <section className="metrics-grid">
              <article className="panel chart-panel">
                <div className="section-heading">
                  <h2>Score buckets</h2>
                  <p>
                    Distribution of task submission scores for the selected lab.
                  </p>
                </div>
                <div className="chart-wrap">
                  <Bar
                    data={scoreChartData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        y: {
                          beginAtZero: true,
                          ticks: { precision: 0 },
                        },
                      },
                    }}
                  />
                </div>
              </article>

              <article className="panel chart-panel">
                <div className="section-heading">
                  <h2>Submission timeline</h2>
                  <p>Number of submissions recorded for each day.</p>
                </div>
                <div className="chart-wrap">
                  <Line
                    data={timelineChartData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        y: {
                          beginAtZero: true,
                          ticks: { precision: 0 },
                        },
                      },
                    }}
                  />
                </div>
              </article>
            </section>

            <section className="panel table-panel">
              <div className="section-heading">
                <h2>Pass rates by task</h2>
                <p>Average score and number of attempts for each lab task.</p>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Average score</th>
                      <th>Attempts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {passRates.map((entry) => (
                      <tr key={entry.task}>
                        <td>{entry.task}</td>
                        <td>{entry.avg_score.toFixed(1)}</td>
                        <td>{entry.attempts}</td>
                      </tr>
                    ))}
                    {passRates.length === 0 && (
                      <tr>
                        <td colSpan={3} className="empty-state">
                          No task analytics available for this lab.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

      {currentPage === "items" && labsState.status === "success" && (
        <section className="panel table-panel">
          <div className="section-heading">
            <h2>Items</h2>
            <p>All items returned by the authenticated /items/ endpoint.</p>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Type</th>
                  <th>Parent ID</th>
                  <th>Title</th>
                  <th>Created at</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{item.type}</td>
                    <td>{item.parent_id ?? "-"}</td>
                    <td>{item.title}</td>
                    <td>{new Date(item.created_at).toLocaleString()}</td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty-state">
                      No items were returned by the API.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

export default App;
