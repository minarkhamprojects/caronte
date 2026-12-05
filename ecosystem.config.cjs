require("dotenv").config();
module.exports = {
  apps: [{
    name: "caronte",
    script: "server.mjs",
    env: {
      CARONTE_TOKEN: process.env.CARONTE_TOKEN,
      CARONTE_PORT: process.env.CARONTE_PORT || "8788",
      CARONTE_LOCAL_NAME: process.env.CARONTE_LOCAL_NAME || "server",
      CARONTE_REMOTE_HOSTS: process.env.CARONTE_REMOTE_HOSTS || "[]",
      // Timeouts de ejecución.
      CARONTE_TIMEOUT_MS: process.env.CARONTE_TIMEOUT_MS || "120000",
      CARONTE_IO_TIMEOUT_MS: process.env.CARONTE_IO_TIMEOUT_MS || "600000",
      // Bitácora (default ~/.caronte/audit.jsonl).
      CARONTE_AUDIT_LOG: process.env.CARONTE_AUDIT_LOG || "",
      // OAuth 2.1 (opcional, apagado si faltan PUBLIC_URL / ALLOWED_EMAIL).
      CARONTE_PUBLIC_URL: process.env.CARONTE_PUBLIC_URL || "",
      CARONTE_OAUTH_ALLOWED_EMAIL: process.env.CARONTE_OAUTH_ALLOWED_EMAIL || "",
      CARONTE_OAUTH_JWT_SECRET: process.env.CARONTE_OAUTH_JWT_SECRET || "",
      CARONTE_OAUTH_TOKEN_TTL_SEC: process.env.CARONTE_OAUTH_TOKEN_TTL_SEC || "2592000",
    },
  }],
};
