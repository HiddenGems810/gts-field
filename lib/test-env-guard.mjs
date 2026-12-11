/**
 * Fail-Closed Test Environment Guard
 * Ensures write-based automated tests, synthetic seeders, and restoration drills
 * can NEVER execute against production Supabase (`soyispnlyjaudagosvcv`) or any
 * non-loopback remote environment.
 */

const BLOCKED_PROJECT_REFS = ["soyispnlyjaudagosvcv"];
const BLOCKED_HOST_PATTERNS = [
  /\.supabase\.co$/i,
  /\.supabase\.net$/i,
  /\.vercel\.app$/i,
  /gts-field-one/i,
];
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isProductionTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return true;
  const lower = rawUrl.trim().toLowerCase();
  for (const ref of BLOCKED_PROJECT_REFS) {
    if (lower.includes(ref)) return true;
  }
  try {
    const parsed = new URL(lower);
    const host = parsed.hostname;
    if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) return true;
    return !ALLOWED_LOOPBACK_HOSTS.has(host);
  } catch {
    return true;
  }
}

function decodeJwtPayloadUnsafe(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function isProductionJwt(token) {
  const payload = decodeJwtPayloadUnsafe(token);
  if (!payload || typeof payload !== "object") return false;
  const raw = JSON.stringify(payload).toLowerCase();
  return BLOCKED_PROJECT_REFS.some((ref) => raw.includes(ref));
}

/**
 * @param {object} [options]
 * @param {string | null | undefined} [options.supabaseUrl]
 * @param {string | null | undefined} [options.baseUrl]
 * @param {string | null | undefined} [options.anonKey]
 * @param {string | null | undefined} [options.serviceKey]
 * @param {boolean} [options.requireKeys]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.scriptName]
 */
export function assertDisposableTestEnvironment({
  supabaseUrl,
  baseUrl = null,
  anonKey = null,
  serviceKey = null,
  requireKeys = true,
  env = process.env,
  scriptName = "test-script",
} = {}) {
  // 1. Reject production runtime environment flags
  const vercelEnv = String(env?.VERCEL_ENV || "").toLowerCase();
  const gtsEnv = String(env?.GTS_ENV || "").toLowerCase();
  if (vercelEnv === "production" || gtsEnv === "production" || env?.VERCEL === "1") {
    throw new Error(
      `REFUSED [${scriptName}]: Write-based synthetic tests cannot run in a production/Vercel environment (VERCEL_ENV=${vercelEnv || "unset"}, GTS_ENV=${gtsEnv || "unset"}).`,
    );
  }

  // 2. Validate Supabase URL fail-closed
  if (!supabaseUrl || typeof supabaseUrl !== "string") {
    throw new Error(`REFUSED [${scriptName}]: Missing NEXT_PUBLIC_SUPABASE_URL.`);
  }
  let parsedSupabase;
  try {
    parsedSupabase = new URL(supabaseUrl.trim());
  } catch {
    throw new Error(`REFUSED [${scriptName}]: Malformed Supabase URL "${supabaseUrl}".`);
  }

  if (isProductionTargetUrl(supabaseUrl)) {
    throw new Error(
      `REFUSED [${scriptName}]: Target Supabase URL "${parsedSupabase.origin}" is not an authorized local loopback disposable environment. Production and remote targets are strictly blocked.`,
    );
  }

  if (parsedSupabase.protocol !== "http:" && parsedSupabase.protocol !== "https:") {
    throw new Error(`REFUSED [${scriptName}]: Unsupported protocol "${parsedSupabase.protocol}" for Supabase URL.`);
  }

  // 3. Validate optional application baseUrl fail-closed
  if (baseUrl !== null && baseUrl !== undefined) {
    if (typeof baseUrl !== "string" || isProductionTargetUrl(baseUrl)) {
      throw new Error(
        `REFUSED [${scriptName}]: Target application URL "${baseUrl}" is not an authorized local loopback disposable environment.`,
      );
    }
  }

  // 4. Validate required keys & bind identity (reject production JWTs even on loopback URLs)
  if (requireKeys) {
    if (!anonKey || typeof anonKey !== "string" || !anonKey.trim()) {
      throw new Error(`REFUSED [${scriptName}]: Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.`);
    }
    if (!serviceKey || typeof serviceKey !== "string" || !serviceKey.trim()) {
      throw new Error(`REFUSED [${scriptName}]: Missing GTS_LOCAL_SERVICE_KEY.`);
    }
  }
  if (isProductionJwt(anonKey) || isProductionJwt(serviceKey)) {
    throw new Error(
      `REFUSED [${scriptName}]: Supplied Supabase key belongs to production project soyispnlyjaudagosvcv. Refusing execution even on loopback URL.`,
    );
  }

  return {
    supabaseUrl: parsedSupabase.origin,
    hostname: parsedSupabase.hostname,
    port: parsedSupabase.port || (parsedSupabase.protocol === "https:" ? "443" : "80"),
    environmentIdentity: "local-disposable-loopback",
  };
}
