# CloudVault


For the Supabase and Render deployment, follow [SUPABASE.md](SUPABASE.md). The AWS instructions below document the original deployment target.

CloudVault is a cloud-native document workspace with separate user and administrator experiences. Users can upload, organise, preview, download, share, restore and manage document versions. The deployment target is a serverless AWS architecture using Lambda, S3, RDS PostgreSQL, Cognito, KMS, Secrets Manager, IAM, VPC and CloudWatch.

## Repository layout

| Path | Purpose |
| --- | --- |
| `web/` | Next.js and React user/admin interface source |
| `api/` | TypeScript Fastify API source, data model, migration and tests |
| `lambda/` | Production Lambda adapters for the HTTP API, website assets, database setup and diagnostics |
| `scripts/` | Local development and Lambda-release preparation scripts |

All account-specific identifiers, Function URLs, database endpoints and secret ARNs have been removed. Never commit a real password, access key, JWT or Secret Manager value.

## Run locally

Requirements: Node.js 22+ and npm.

```powershell
npm run setup
npm run dev
```

Open `http://127.0.0.1:3000`. The web app uses the development API at `http://127.0.0.1:4000` by default. Copy `api/.env.example` and `web/.env.example` to local environment files only if configuration changes are needed.

## Verify the code

```powershell
npm run typecheck
npm test
npm run build
```

## Prepare the serverless deployment bundle

1. Configure the Lambda environment using `lambda/.env.example` as a variable checklist. Store database credentials and application secrets only in AWS Secrets Manager.
2. Set the required Lambda role permissions for S3, KMS, Cognito, Secrets Manager, CloudWatch Logs and the RDS network path.
3. Run:

```powershell
npm run package:lambda
```

The Lambda-ready folder is created at `release/lambda/`. Zip its **contents** (not the enclosing folder) before uploading to AWS Lambda. Use handler `lambda-site.handler` to serve the website and API from one Function URL. Upload the static `web/web-export/` build output to the private website S3 bucket.

## Security and recovery design

- Documents are designed to use private versioned S3 storage with SSE-KMS.
- Cognito manages authentication and the administrator group; no client secret belongs in the browser.
- RDS PostgreSQL stores metadata, permissions, activity and sharing records.
- Secrets Manager supplies runtime connection details; no database password is committed here.
- Lambda logs are written to CloudWatch. The final AWS configuration used S3 replication and RDS automated backup replication as recovery foundations. They are manual recovery mechanisms, not automatic regional failover.

## License

Academic project source. Add a license appropriate for any public reuse.
