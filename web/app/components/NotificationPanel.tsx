"use client";
import { Bell, Check, FileText } from "lucide-react";
import { useState } from "react";
export type Notice = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
  fileId?: string;
};
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
export function NotificationPanel({
  notices,
  request,
  onChanged,
  onOpenFile,
}: {
  notices: Notice[];
  request: Request;
  onChanged: () => Promise<void>;
  onOpenFile: (fileId: string) => void;
}) {
  const [error, setError] = useState("");
  async function mark(id: string) {
    try {
      await request(`/api/v1/notifications/${id}`, {
        method: "PATCH",
        body: "{}",
      });
      await onChanged();
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Notifications</h2>
        <button className="text-button" onClick={() => mark("all")}>
          <Check size={15} />
          Mark all read
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {notices.length ? (
        <div className="notice-list">
          {notices.map((n) => (
            <article className={n.readAt ? "read" : "unread"} key={n.id}>
              <span className="timeline-icon">
                <Bell size={16} />
              </span>
              <div>
                <h3>{n.title}</h3>
                <p>{n.message}</p>
                <small>{new Date(n.createdAt).toLocaleString()}</small>
                <div className="notice-actions">
                  {n.fileId && (
                    <button
                      className="text-button"
                      onClick={() => onOpenFile(n.fileId!)}
                    >
                      <FileText size={14} />
                      Go to files
                    </button>
                  )}
                  {!n.readAt && (
                    <button className="text-button" onClick={() => mark(n.id)}>
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty">
          <Bell size={30} />
          <h3>You’re all caught up.</h3>
          <p>Uploads, shares, and backups will send notifications here.</p>
        </div>
      )}
    </section>
  );
}
