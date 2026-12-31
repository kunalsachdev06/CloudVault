"use client";
import { useEffect, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  BarChart3,
  Clock3,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  files: number;
  bytes: number;
};
type Event = {
  id: string;
  action: string;
  fileName: string;
  createdAt: string;
  userName?: string;
};
type Backup = {
  id: string;
  createdAt: string;
  fileCount: number;
  bytes: number;
};
type Security = { events: Event[]; controls: Record<string, string | boolean> };
const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(2)} MB`;
export function AdminPanel({
  request,
  currentUserId,
  onChanged,
}: {
  request: Request;
  currentUserId: string;
  onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState("Overview"),
    [users, setUsers] = useState<User[]>([]),
    [events, setEvents] = useState<Event[]>([]),
    [security, setSecurity] = useState<Security | null>(null),
    [backups, setBackups] = useState<Backup[]>([]),
    [mode, setMode] = useState("local"),
    [health, setHealth] = useState<
      { name: string; status: string; detail: string }[]
    >([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [restore, setRestore] = useState<Backup | null>(null),
    [confirmation, setConfirmation] = useState("");
  async function load() {
    setLoading(true);
    try {
      const [u, a, s, b, h] = await Promise.all([
        request<{ users: User[] }>("/api/v1/admin/users"),
        request<{ activity: Event[] }>("/api/v1/admin/activity"),
        request<Security>("/api/v1/admin/security"),
        request<{ backups: Backup[]; mode: string }>("/api/v1/admin/backups"),
        request<{ services: typeof health }>("/api/v1/admin/health"),
      ]);
      setUsers(u.users);
      setEvents(a.activity);
      setSecurity(s);
      setBackups(b.backups);
      setMode(b.mode);
      setHealth(h.services);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function act(
    path: string,
    payload: unknown,
    message: string,
    method = "POST",
  ) {
    setBusy(true);
    setError("");
    try {
      await request(path, { method, body: JSON.stringify(payload) });
      setNotice(message);
      setRestore(null);
      setConfirmation("");
      await load();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download(b: Backup) {
    setBusy(true);
    try {
      const token = localStorage.getItem("cloudvault-token");
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4000"}/api/v1/admin/backups/${b.id}/download`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: "{}",
        },
      );
      if (!res.ok) throw new Error("Backup download failed.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `cloudvault-${b.id}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="section-tabs" role="tablist" aria-label="Admin sections">
        {[
          { name: "Overview", icon: BarChart3 },
          { name: "Users", icon: Users },
          { name: "Storage", icon: Archive },
          { name: "Audit log", icon: Clock3 },
          { name: "Security", icon: ShieldCheck },
          { name: "Recovery", icon: RefreshCw },
        ].map((t) => (
          <button
            role="tab"
            aria-selected={tab === t.name}
            key={t.name}
            onClick={() => setTab(t.name)}
            className={tab === t.name ? "selected" : ""}
          >
            <t.icon size={16} />
            {t.name}
          </button>
        ))}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {loading ? (
        <div className="panel empty">Loading administrator data…</div>
      ) : (
        <div role="tabpanel">
          {tab === "Overview" && (
            <>
              <div className="stats">
                {[
                  { label: "Registered users", value: users.length },
                  {
                    label: "Stored files",
                    value: users.reduce((n, u) => n + u.files, 0),
                  },
                  {
                    label: "Stored bytes",
                    value: size(users.reduce((n, u) => n + u.bytes, 0)),
                  },
                  {
                    label: "Suspended users",
                    value: users.filter((u) => u.status === "suspended").length,
                  },
                ].map((s) => (
                  <div className="stat-card" key={s.label}>
                    <span>{s.label}</span>
                    <strong>{s.value}</strong>
                  </div>
                ))}
              </div>
              <section className="panel">
                <div className="panel-title">
                  <h2>Service status</h2>
                  <button className="text-button" onClick={load}>
                    <RefreshCw size={15} /> Refresh
                  </button>
                </div>
                {health.map((h) => (
                  <div className="health-row" key={h.name}>
                    <strong>{h.name}</strong>
                    <span>{h.detail}</span>
                    <span className="count-pill">{h.status}</span>
                  </div>
                ))}
              </section>
            </>
          )}
          {(tab === "Users" || tab === "Storage") && (
            <section className="panel">
              <div className="panel-title">
                <h2>
                  {tab === "Users" ? "User management" : "Storage by owner"}
                </h2>
                <span className="count-pill">{users.length} users</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Files</th>
                      <th>Stored</th>
                      {tab === "Users" && <th>Manage</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.name}</strong>
                          <p>{u.email}</p>
                        </td>
                        <td>{u.role}</td>
                        <td>{u.status}</td>
                        <td>{u.files}</td>
                        <td>{size(u.bytes)}</td>
                        {tab === "Users" && (
                          <td>
                            {u.id !== currentUserId && u.role !== "admin" ? (
                              <button
                                className="secondary"
                                disabled={busy}
                                onClick={() =>
                                  act(
                                    `/api/v1/admin/users/${u.id}`,
                                    {
                                      status:
                                        u.status === "active"
                                          ? "suspended"
                                          : "active",
                                    },
                                    u.status === "active"
                                      ? "User suspended."
                                      : "User reactivated.",
                                    "PATCH",
                                  )
                                }
                              >
                                {u.status === "active"
                                  ? "Suspend"
                                  : "Reactivate"}
                              </button>
                            ) : (
                              <span>Protected administrator</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {tab === "Audit log" && (
            <section className="panel">
              <div className="panel-title">
                <h2>System audit events</h2>
                <span className="count-pill">Latest 500</span>
              </div>
              <div className="event-list">
                {events.map((e) => (
                  <div key={e.id}>
                    <span>
                      <strong>{e.action}</strong>
                      <p>
                        {e.userName} · {e.fileName || "Workspace"}
                      </p>
                    </span>
                    <time>{new Date(e.createdAt).toLocaleString()}</time>
                  </div>
                ))}
              </div>
            </section>
          )}
          {tab === "Security" && (
            <>
              <section className="panel">
                <div className="panel-title">
                  <h2>Security configuration</h2>
                </div>
                <dl className="details-list">
                  {Object.entries(security?.controls ?? {}).map(
                    ([key, value]) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>{String(value)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </section>
              <section className="panel security-events">
                <div className="panel-title">
                  <h2>Security events</h2>
                </div>
                <div className="event-list">
                  {security?.events.length ? (
                    security.events.map((e) => (
                      <div key={e.id}>
                        <span>
                          <strong>{e.action}</strong>
                          <p>{e.fileName}</p>
                        </span>
                        <time>{new Date(e.createdAt).toLocaleString()}</time>
                      </div>
                    ))
                  ) : (
                    <div className="empty">No security events recorded.</div>
                  )}
                </div>
              </section>
            </>
          )}
          {tab === "Recovery" && (
            <>
              <section className="panel">
                <div className="panel-title">
                  <div>
                    <h2>Backup and recovery</h2>
                    <p>
                      {mode === "local"
                        ? "Local snapshots include metadata and document versions."
                        : "Back up PostgreSQL metadata and private Storage objects separately."}
                    </p>
                  </div>
                  {mode === "local" && (
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        act(
                          "/api/v1/admin/backups",
                          {},
                          "Recovery snapshot created.",
                        )
                      }
                    >
                      <Archive size={16} /> Create backup
                    </button>
                  )}
                </div>
                <div className="share-list">
                  {backups.map((b) => (
                    <div key={b.id}>
                      <Archive size={20} />
                      <span>
                        <strong>
                          {new Date(b.createdAt).toLocaleString()}
                        </strong>
                        <p>
                          {b.fileCount} files · {size(b.bytes)}
                        </p>
                      </span>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => download(b)}
                      >
                        <ArrowDownToLine size={14} /> Download
                      </button>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          setRestore(b);
                          setConfirmation("");
                        }}
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
                {mode === "local" && !backups.length && (
                  <div className="empty">
                    <Archive size={30} />
                    <h3>No recovery snapshots yet.</h3>
                    <p>Create a backup to test the local recovery workflow.</p>
                  </div>
                )}
                {mode === "local" && <div className="info-footer">
                  Snapshots contain private documents and mock password hashes.
                  Keep downloaded backups private. Restore replaces current
                  metadata; later changes will be lost.
                </div>}
              </section>
              <section className="panel maintenance">
                <div>
                  <h3>Expired uploads</h3>
                  <p>
                    Remove abandoned upload content and expired authorizations.
                  </p>
                </div>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    act(
                      "/api/v1/admin/maintenance",
                      {},
                      "Expired upload sessions cleaned.",
                      "POST",
                    )
                  }
                >
                  Run cleanup
                </button>
              </section>
              {restore && (
                <div className="restore-confirm panel">
                  <h3>Restore this workspace?</h3>
                  <p>
                    Current metadata will be replaced by the selected snapshot.
                    Type RESTORE to confirm.
                  </p>
                  <input
                    aria-label="Restore confirmation"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                  <div className="settings-actions">
                    <button
                      className="secondary"
                      onClick={() => setRestore(null)}
                    >
                      Cancel
                    </button>
                    <button
                      className="primary"
                      disabled={busy || confirmation !== "RESTORE"}
                      onClick={() =>
                        act(
                          `/api/v1/admin/backups/${restore.id}/restore`,
                          { confirmation },
                          "Workspace restored. Review your recovered data.",
                        )
                      }
                    >
                      Restore workspace
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
