# CloudVault on Render and Supabase

This branch runs one Node web service serving the exported Next.js UI and Fastify API on the same origin. Supabase handles authentication, PostgreSQL and private Storage. No AWS credentials or development identities are used in this mode. The original local and AWS adapters remain available in source.

## Prepare a dedicated Supabase project

1. Use an empty project and keep the cloudvault schema outside the Data API exposed schemas. Review and run [the bootstrap SQL](api/migrations/supabase.sql) once as the database owner in the SQL editor. It intentionally aborts if the schema or bucket exists. It does not migrate previous documents. Do not run the generic local migrate command against a hosted project.
2. Require email confirmation. Include the literal template variable <code>{{ .Token }}</code> in both Confirm signup and Reset password emails. The web forms use codes. Configure email delivery and the site URL for the final origin before opening registration.
3. Keep the bucket private without client policies. Only the API handles objects. Use the same project for Auth, Storage and PostgreSQL. The server derives admin rights only from verified Auth app_metadata.cloudvault_admin (boolean true). Assign that flag via trusted admin tooling only to a confirmed intended administrator. Never use user_metadata for authorization. If an administrator is demoted or an account changes email, review the stored profile and access grants before re-enabling access.

## Host configuration

Select the branch feat/supabase-cloudvault in Render and review render.yaml. Use only the free Node web service. No automatic deploys. Supply the following in private service settings, never in source, chat or public Next variables.

- SUPABASE_URL — project API URL
- SUPABASE_PUBLISHABLE_KEY — publishable key for isolated user auth clients
- SUPABASE_SECRET_KEY — server-only Supabase secret key for Storage and Auth admin calls
- DATABASE_URL — URL-encoded PostgreSQL session pooler URI on port 5432, without query options. Use the migration owner or a separate server role with the necessary private-schema access and RLS policies. TLS verification is required. Supabase mode uses the [Supabase Root 2021 CA](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt) in api/certs for PostgreSQL only. For CA rotation, set DB_CA_FILE to the new root certificate path.

Render supplies RENDER_EXTERNAL_URL. For another origin set WEB_ORIGIN explicitly to the HTTPS origin without a trailing slash. Keep NEXT_PUBLIC_API_URL empty during the web build. Do not use a backend-only build.

## Verification before linking

Run npm run setup, npm run typecheck and npm test under Node 24. Build with the render.yaml command. The Supabase test uses embedded PostgreSQL and simulated Auth and Storage responses. No live credentials are required for it.

Check /health/ready, sign-in and session refresh on a disposable test project. Use two test users and a separate admin. Upload two versions, preview, download and restore. Confirm the second user cannot read the original file without a grant. Test view-only sharing, temporary links, revocation, trash, restore, user suspension and reactivation. Verify the admin can manage accounts without accessing private document contents. Do not use production records for tests.

## Limits

The API serializes metadata transactions and loads the workspace snapshot per request. This suits small deployments. Each restored version uses a fresh object and counts against the quota. PostgreSQL and object operations are not a single transaction. Back up the schema and bucket separately, and check for orphaned objects after interrupted operations. Provider backups and email limits depend on the project configuration. Local snapshot restore is intentionally unavailable in cloud mode.
