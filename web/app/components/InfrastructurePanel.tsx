"use client";
import { useEffect, useState } from "react";
import { RefreshCw, Server } from "lucide-react";
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
export function InfrastructurePanel({ request }: { request: Request }) {
  const [data, setData] = useState<{
      checkedAt: string;
      mode: string;
      services: { name: string; status: string; detail: string }[];
    } | null>(null),
    [error, setError] = useState("");
  async function refresh() {
    try {
      setData(await request("/api/v1/admin/health"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  return (
    <>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="architecture-banner">
        <Server size={29} />
        <div>
          <h2>
            {data?.mode === "supabase"
              ? "Cloud configuration and service checks"
              : "Local now. Cloud-ready next."}
          </h2>
          <p>
            {data?.mode === "supabase"
              ? "Configured services and API checks are shown below. Manage backups and logs in your provider dashboard."
              : "This review uses mock authentication and local document storage."}
          </p>
        </div>
      </div>
      <section className="panel">
        <div className="panel-title">
          <h2>Current service checks</h2>
          <button className="text-button" onClick={refresh}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>
        {data?.services.map((s) => (
          <div className="health-row" key={s.name}>
            <strong>{s.name}</strong>
            <span>{s.detail}</span>
            <span className="count-pill">{s.status}</span>
          </div>
        ))}
        <div className="info-footer">
          {data
            ? `Checked ${new Date(data.checkedAt).toLocaleString()}`
            : "Checking the backend…"}
        </div>
      </section>
      {data?.mode === "supabase" && <section className="panel target-architecture">
        <div className="panel-title"><h2>Workspace architecture</h2></div>
        <div className="architecture-path"><span>Browser</span><b>→</b><span>Fastify API</span><b>→</b><span>Supabase</span></div>
        <dl className="details-list">
          <div><dt>Identity</dt><dd>Supabase Auth · verified email and server-managed roles</dd></div>
          <div><dt>Metadata</dt><dd>Private PostgreSQL schema</dd></div>
          <div><dt>Documents</dt><dd>Private bucket · separate objects for each version</dd></div>
        </dl>
      </section>}
    </>
  );
}
