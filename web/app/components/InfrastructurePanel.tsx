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
            {data?.mode === "aws"
              ? "Cloud configuration and service checks"
              : "Local now. Cloud-ready next."}
          </h2>
          <p>
            {data?.mode === "aws"
              ? "Configured services and API checks are shown below. Networking, failover, monitoring, and backups require AWS-side verification."
              : "This review uses mock authentication and local document storage. The AWS architecture is prepared for the integration phase."}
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
      <section className="panel target-architecture">
        <div className="panel-title">
          <h2>Target AWS architecture</h2>
          <span className="count-pill">Deployment checklist</span>
        </div>
        <div className="architecture-path">
          <span>Route 53</span>
          <b>→</b>
          <span>CloudFront + WAF</span>
          <b>→</b>
          <span>Private frontend S3 / ALB</span>
          <b>→</b>
          <span>2 Fargate tasks</span>
          <b>→</b>
          <span>RDS + S3 + KMS</span>
        </div>
        <dl className="details-list">
          <div>
            <dt>Network</dt>
            <dd>VPC · private subnets · security groups · NAT</dd>
          </div>
          <div>
            <dt>Identity and secrets</dt>
            <dd>Cognito · IAM roles · Secrets Manager</dd>
          </div>
          <div>
            <dt>Async processing</dt>
            <dd>S3 → SQS → Lambda → SNS</dd>
          </div>
          <div>
            <dt>Operations</dt>
            <dd>CloudWatch · CloudTrail · scaling policies</dd>
          </div>
          <div>
            <dt>Recovery</dt>
            <dd>S3 versions · RDS backups · AWS Backup · restore drill</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
