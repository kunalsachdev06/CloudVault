// This file deliberately contains no account-specific values. Configure the
// Lambda environment variables listed in lambda/.env.example before deploy.
const required = (name) => process.env[name] ?? `MISSING_${name}`;

export const resources = {
  region: process.env.AWS_REGION ?? "ap-south-1",
  bucket: required("S3_BUCKET"),
  kms: required("KMS_KEY_ID"),
  pool: required("COGNITO_USER_POOL_ID"),
  client: required("COGNITO_CLIENT_ID"),
  bootstrapSecret: required("BOOTSTRAP_SECRET_ARN"),
  applicationSecret: required("APP_SECRET_ARN"),
  databaseHost: required("DATABASE_HOST"),
};

export async function secretsClient() {
  // Node.js Lambda runtimes include the AWS SDK v3. This avoids a new install.
  const sdk = await import("@aws-sdk/client-secrets-manager");
  return { sdk, client: new sdk.SecretsManagerClient({ region: process.env.AWS_REGION ?? resources.region }) };
}

export async function readSecret(id) {
  const { sdk, client } = await secretsClient();
  const result = await client.send(new sdk.GetSecretValueCommand({ SecretId: id }));
  if (!result.SecretString) throw new Error("Secret value unavailable");
  return JSON.parse(result.SecretString);
}
