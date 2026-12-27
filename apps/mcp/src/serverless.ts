import type { Express } from "express";
import { loadMcpEnv } from "./env.js";
import { createMcpApp } from "./app.js";

function deriveVercelOrigin(): string | null {
  const host =
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    "";
  const clean = host.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return clean ? `https://${clean}` : null;
}

function normalizeVercelHost(host: string): string {
  return `https://${host.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
}

function buildAllowedOrigins(configured: string[]): string[] {
  const set = new Set([
    ...configured.map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
    "http://localhost:6274",
    "http://127.0.0.1:6274",
  ]);
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    set.add(normalizeVercelHost(process.env.VERCEL_PROJECT_PRODUCTION_URL));
  }
  if (process.env.VERCEL_BRANCH_URL) {
    set.add(normalizeVercelHost(process.env.VERCEL_BRANCH_URL));
  }
  if (process.env.VERCEL_URL) {
    set.add(normalizeVercelHost(process.env.VERCEL_URL));
  }
  return [...set];
}

let cachedApp: Express | null = null;

function isLocalOrEmpty(val: string | undefined): boolean {
  if (!val || !val.trim()) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(val.trim());
}

/**
 * Returns a singleton stateless Streamable HTTP MCP Express app
 * configured for serverless execution (e.g., Vercel Functions).
 */
export function getServerlessMcpApp(): Express {
  if (cachedApp) return cachedApp;

  const vercelOrigin = deriveVercelOrigin();
  const rawEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(vercelOrigin && isLocalOrEmpty(process.env.API_BASE_URL)
      ? { API_BASE_URL: vercelOrigin }
      : {}),
    ...(vercelOrigin && isLocalOrEmpty(process.env.MCP_BASE_URL)
      ? { MCP_BASE_URL: vercelOrigin }
      : {}),
  };

  const env = loadMcpEnv(rawEnv);

  cachedApp = createMcpApp({
    apiBaseUrl: env.API_BASE_URL,
    mcpBaseUrl: env.MCP_BASE_URL,
    jwtSecret: env.JWT_ACCESS_SECRET,
    allowedOrigins: buildAllowedOrigins(env.MCP_ALLOWED_ORIGINS),
    apiTimeoutMs: env.MCP_API_TIMEOUT_MS,
  });

  return cachedApp;
}
