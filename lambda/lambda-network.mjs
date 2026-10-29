import { connect } from "node:net";
import { resources, secretsClient } from "./lambda-config.mjs";

export function probeDatabase(host = resources.databaseHost, port = 5432) {
  return new Promise((resolve) => {
    let finished = false;
    const socket = connect({ host, port });
    const finish = (result) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(4000, () => finish({ reachable: false, code: "ETIMEDOUT" }));
    socket.once("connect", () => finish({ reachable: true }));
    socket.once("error", (error) => finish({ reachable: false, code: error.code ?? "connection-error" }));
  });
}

async function readBootstrap() {
  const { client, sdk } = await secretsClient();
  try {
    const result = await client.send(new sdk.GetSecretValueCommand({ SecretId: process.env.BOOTSTRAP_SECRET_ARN ?? resources.bootstrapSecret }), { abortSignal: AbortSignal.timeout(6000) });
    return JSON.parse(result.SecretString ?? "{}");
  } finally { client.destroy(); }
}

export async function diagnose({ read = readBootstrap, probe = probeDatabase } = {}) {
  const [secret, database] = await Promise.all([
    (async () => {
      try {
        const config = await read();
        const url = new URL(config.DATABASE_URL);
        return { reachable: true, secretReadable: true, databaseAddressMatches: url.hostname === resources.databaseHost && url.pathname === "/cloudvault" };
      } catch (error) {
        return { reachable: false, name: error.name ?? "Error", code: error.code ?? (error.name === "AbortError" || error.name === "TimeoutError" ? "ETIMEDOUT" : "unknown") };
      }
    })(),
    probe(),
  ]);
  return { diagnostic: true, secretsManager: secret, databaseTCP: database };
}
