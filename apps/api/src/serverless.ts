import type { Express } from "express";
import { checkDatabaseConnection, getPrismaClient } from "@twiggy/database";
import { loadApiEnv } from "./env.js";
import { createApp } from "./app.js";
import { PrismaAuthRepository } from "./auth/repository.js";
import { PrismaCatalogRepository } from "./commerce/catalog.repository.js";
import { PrismaOrderRepository } from "./commerce/order.repository.js";
import { OrderStatusSimulator } from "./commerce/order-simulator.js";
import { GenieAgent } from "./genie/genie-agent.js";
import { GeminiLlmProvider } from "./genie/gemini-provider.js";
import { McpStreamableToolGateway } from "./genie/mcp-gateway.js";
import { PrismaConversationStateManager } from "./genie/prisma-state-manager.js";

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

function buildOrigins(configured: string[]): string[] {
  const set = new Set(configured.map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean));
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
 * Returns a singleton Express app instance configured for serverless execution
 * (e.g., Vercel Functions). No `app.listen()` or background `setInterval()` timers:
 *   - Chat state persists in PostgreSQL via PrismaConversationStateManager.
 *   - Order progression runs lazily on read via OrderStatusSimulator.advanceOrderIfDue.
 */
export function getServerlessApiApp(): Express {
  if (cachedApp) return cachedApp;

  const vercelOrigin = deriveVercelOrigin();
  const rawEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(vercelOrigin && isLocalOrEmpty(process.env.MCP_BASE_URL)
      ? { MCP_BASE_URL: vercelOrigin }
      : {}),
  };

  const env = loadApiEnv(rawEnv);
  const prisma = getPrismaClient();
  const authRepo = new PrismaAuthRepository(prisma);
  const catalogRepo = new PrismaCatalogRepository(prisma);
  const orderRepo = new PrismaOrderRepository(prisma);
  const simulator = new OrderStatusSimulator({
    orderRepo,
    intervalMs: env.ORDER_PROGRESSION_INTERVAL_MS,
  });

  let genieConfig:
    | { agent: GenieAgent; stateManager: PrismaConversationStateManager }
    | undefined;

  if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
    const stateManager = new PrismaConversationStateManager(prisma);
    const mcpEndpoint = `${env.MCP_BASE_URL.replace(/\/+$/, "")}/mcp`;
    const agent = new GenieAgent({
      llm: new GeminiLlmProvider({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
      }),
      stateManager,
      createToolGateway: (bearerToken, correlationId) =>
        new McpStreamableToolGateway({
          mcpUrl: mcpEndpoint,
          bearerToken,
          correlationId,
        }),
    });
    genieConfig = { agent, stateManager };
  }

  cachedApp = createApp({
    allowedOrigins: buildOrigins(env.CORS_ALLOWED_ORIGINS),
    healthChecker: {
      checkDatabase: () => checkDatabaseConnection(),
    },
    auth: {
      authRepo,
      jwtSecret: env.JWT_ACCESS_SECRET,
      accessTokenTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      authRateLimitPerMin: env.AUTH_RATE_LIMIT_PER_MIN,
      evalTokenEnabled: env.EVAL_TOKEN_ENABLED,
      evalTokenSecret: env.EVAL_TOKEN_SECRET,
      evalTokenTtlSeconds: env.EVAL_TOKEN_TTL_SECONDS,
      evalTokenRateLimitPerMin: env.EVAL_TOKEN_RATE_LIMIT_PER_MIN,
    },
    catalogRepo,
    orders: {
      orderRepo,
      previewTtlSeconds: env.ORDER_PREVIEW_TTL_SECONDS,
      highValueThresholdMinor: env.HIGH_VALUE_ORDER_THRESHOLD_MINOR,
      simulator,
      enableDemoOrderProgression: env.ENABLE_DEMO_ORDER_PROGRESSION,
    },
    genie: genieConfig,
    voice: {
      apiKey: env.SARVAM_API_KEY,
      sttModel: env.SARVAM_STT_MODEL,
      sttMode: env.SARVAM_STT_MODE,
      ttsModel: env.SARVAM_TTS_MODEL,
      ttsSpeaker: env.SARVAM_TTS_SPEAKER,
      ttsLanguage: env.SARVAM_TTS_LANGUAGE,
    },
  });

  return cachedApp;
}
