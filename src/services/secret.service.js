import { env } from "../config/env.js";
import { getSecretManager } from "../config/secret-manager.js";
import * as storedSecretRepository from "../repositories/stored-secret.repository.js";
import { decrypt, encrypt } from "../utils/encryption.js";
import { createToken } from "../utils/token.js";

const GCP_NOT_FOUND = 5;

const stores = {
  database: {
    async save(value) {
      const { id } = await storedSecretRepository.create(encrypt(value, env.ENCRYPTION_KEY));
      return id;
    },
    async read(id) {
      const secret = await storedSecretRepository.findById(id);
      return secret && decrypt(secret.ciphertext, env.ENCRYPTION_KEY);
    },
    remove: (id) => storedSecretRepository.remove(id),
  },
  gcp: {
    async save(value) {
      const client = await getSecretManager();
      const [secret] = await client.createSecret({
        parent: `projects/${env.GCP_PROJECT_ID}`,
        secretId: `shadow-bridge-${createToken()}`,
        secret: { replication: { automatic: {} } },
      });
      await client.addSecretVersion({ parent: secret.name, payload: { data: Buffer.from(value, "utf8") } });
      return secret.name;
    },
    async read(name) {
      const client = await getSecretManager();
      const [version] = await client.accessSecretVersion({ name: `${name}/versions/latest` });
      return Buffer.from(version.payload.data).toString("utf8");
    },
    async remove(name) {
      const client = await getSecretManager();
      await client.deleteSecret({ name }).catch((error) => {
        if (error.code !== GCP_NOT_FOUND) throw error;
      });
    },
  },
};

// A reference looks like "database:<id>", so old secrets stay readable after switching the store.
const locate = (reference) => {
  const split = reference.indexOf(":");
  return [stores[reference.slice(0, split)], reference.slice(split + 1)];
};

export async function save(value) {
  return `${env.SECRET_STORE}:${await stores[env.SECRET_STORE].save(value)}`;
}

export async function read(reference) {
  const [store, id] = locate(reference);
  return store.read(id);
}

// The Bridge credentials of a connection, or null.
export async function readCredentials({ secretRef }) {
  const secret = secretRef && (await read(secretRef));
  return secret ? JSON.parse(secret) : null;
}

export async function remove(reference) {
  const [store, id] = locate(reference);
  await store.remove(id);
}
