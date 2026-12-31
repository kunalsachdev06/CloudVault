"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowDownToLine, ExternalLink, Users, X } from "lucide-react";
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
type Permission = { id: string; email: string; permission: string };
export function SharingPanel({
  fileId,
  request,
}: {
  fileId: string;
  request: Request;
}) {
  const [email, setEmail] = useState(""),
    [permission, setPermission] = useState("download"),
    [permissions, setPermissions] = useState<Permission[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  async function load() {
    const r = await request<{ permissions: Permission[] }>(
      `/api/v1/files/${fileId}/permissions`,
    );
    setPermissions(r.permissions);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [fileId]);
  async function share(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(`/api/v1/files/${fileId}/permissions`, {
        method: "POST",
        body: JSON.stringify({ email, permission }),
      });
      setMessage("Access granted. The recipient has been notified.");
      setEmail("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <form onSubmit={share}>
        <label htmlFor="recipient-email">Recipient email</label>
        <input
          id="recipient-email"
          type="email"
          required
          placeholder="recipient@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label htmlFor="permission">Permission</label>
        <select
          id="permission"
          value={permission}
          onChange={(e) => setPermission(e.target.value)}
        >
          <option value="download">View and download</option>
          <option value="view">Preview</option>
        </select>
        <p className="form-note">
          Recipients must have a registered account. Preview permissions
          restrict application actions; they cannot prevent saving content
          received by a browser.
        </p>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <div className="notice" role="status">
            {message}
          </div>
        )}
        <button className="primary full" disabled={busy}>
          <Users size={15} /> Grant access
        </button>
      </form>
      <div className="permission-list">
        {permissions.map((p) => (
          <div key={p.id}>
            <span>
              <strong>{p.email}</strong>
              <small>
                {p.permission === "view" ? "Preview" : "View and download"}
              </small>
            </span>
            <button
              aria-label={`Revoke access for ${p.email}`}
              className="icon-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await request(`/api/v1/files/${fileId}/permissions/${p.id}`, {
                    method: "DELETE",
                  });
                  await load();
                  setMessage("Access revoked.");
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <X size={17} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
type Shared = {
  id: string;
  name: string;
  bytes: number;
  permission: string;
  ownerName: string;
  type: string;
};
export function SharedWithMe({ request }: { request: Request }) {
  const [files, setFiles] = useState<Shared[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    request<{ files: Shared[] }>("/api/v1/shared")
      .then((r) => setFiles(r.files))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  async function open(f: Shared, mode: "view" | "download") {
    setError("");
    const tab = window.open("about:blank", "_blank");
    try {
      const r = await request<{ url: string }>(
        `/api/v1/shared/${f.id}/${mode}-url`,
        { method: "POST", body: "{}" },
      );
      if (tab) {
        tab.opener = null;
        tab.location.href = r.url;
      } else setError("Allow pop-ups to open this document.");
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  }
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Shared with you</h2>
        <Users size={19} />
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <div className="empty">Loading shared documents…</div>
      ) : files.length ? (
        <div className="share-list">
          {files.map((f) => (
            <div key={f.id}>
              <span className="stat-icon purple">
                <Users size={19} />
              </span>
              <span>
                <strong>{f.name}</strong>
                <p>
                  From {f.ownerName} ·{" "}
                  {f.permission === "view" ? "Preview" : "View and download"}
                </p>
              </span>
              <button className="secondary" onClick={() => open(f, "view")}>
                <ExternalLink size={14} /> Open
              </button>
              {f.permission === "download" && (
                <button
                  className="secondary"
                  onClick={() => open(f, "download")}
                >
                  <ArrowDownToLine size={14} /> Download
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">
          <Users size={30} />
          <h3>No shared documents yet.</h3>
          <p>Documents shared with your account will appear here.</p>
        </div>
      )}
    </section>
  );
}
