import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "mugen-history-and-stars",
    compatibilityDate: "2026-09-11",
    entrypoint: "backend/index.ts",
    observability: {
      enabled: true,
      headSamplingRate: 1,
    },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/v1/*", "/auth/authorize", "/mcp", "/health"],
    },
    domains: ["mugengen.taisan11.dev"],
    env: {
      DB: bindings.d1({
        name: "mugen-history-and-stars",
        id: "a54bb4ca-2638-4731-af06-8ee3d0878c2a",
      }),
      SYNC_RATE_LIMITER: bindings.rateLimit({
        namespace: "1001",
        simple: {
          limit: 60,
          period: 60,
        },
      }),
      AUTH_RATE_LIMITER: bindings.rateLimit({
        namespace: "1002",
        simple: {
          limit: 30,
          period: 60,
        },
      }),
      ADMIN_RATE_LIMITER: bindings.rateLimit({
        namespace: "1003",
        simple: {
          limit: 10,
          period: 60,
        },
      }),
      MCP_RATE_LIMITER: bindings.rateLimit({
        namespace: "1004",
        simple: {
          limit: 120,
          period: 60,
        },
      }),
    },
  },
});
