import { env } from "./env.js";

let client;

// Loaded only when SECRET_STORE=gcp. Google's library finds its own credentials.
export async function getSecretManager() {
  if (!client) {
    const { SecretManagerServiceClient } = await import("@google-cloud/secret-manager");
    client = new SecretManagerServiceClient({ projectId: env.GCP_PROJECT_ID });
  }
  return client;
}
