"use client";
import { useEffect, useState } from "react";
type Day = { day: string; uploads: number; downloads: number; shares: number };
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
export function ActivityChart({ request }: { request: Request }) {
  const [daily, setDaily] = useState<Day[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    request<{ daily: Day[] }>(
      `/api/v1/analytics?offset=${new Date().getTimezoneOffset()}`,
    )
      .then((r) => setDaily(r.daily))
      .catch((e) => setError(e.message));
  }, []);
  const max = Math.max(1, ...daily.flatMap((d) => [d.uploads, d.downloads]));
  return (
    <section className="panel activity-chart">
      <div className="panel-title">
        <div>
          <h2>Workspace activity</h2>
          <p>Last 7 days · recorded events in your time zone</p>
        </div>
        <span className="count-pill">
          {daily.reduce((n, d) => n + d.shares, 0)} shares created
        </span>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="chart-legend">
        <span>
          <i />
          Uploads
        </span>
        <span>
          <i />
          Download requests
        </span>
      </div>
      <div className="daily-chart">
        {daily.map((d) => (
          <div className="day-column" key={d.day}>
            <div className="day-bars">
              <span
                className="upload-bar"
                style={{ height: `${(d.uploads / max) * 100}%` }}
                title={`${d.uploads} uploads`}
              />
              <span
                className="download-bar"
                style={{ height: `${(d.downloads / max) * 100}%` }}
                title={`${d.downloads} download requests`}
              />
            </div>
            <strong>
              {new Date(d.day + "T12:00:00").toLocaleDateString(undefined, {
                weekday: "short",
              })}
            </strong>
            <small>
              {d.uploads} / {d.downloads}
            </small>
          </div>
        ))}
      </div>
      <div className="info-footer">
        Download requests record authorized access, not completed transfers.
        Activity retention is limited to the latest 5,000 system events.
      </div>
    </section>
  );
}
