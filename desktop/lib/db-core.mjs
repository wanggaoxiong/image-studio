import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function generateHighEntropyToken(length = 16) {
  const bytes = crypto.randomBytes(length * 2)
  let out = ''
  for (let i = 0; i < bytes.length && out.length < length; i += 1) {
    // Rejection sampling below 232 (58 * 4) avoids modulo bias.
    if (bytes[i] < 232) {
      out += BASE58_ALPHABET[bytes[i] % 58]
    }
  }
  while (out.length < length) {
    out += generateHighEntropyToken(length - out.length)
  }
  return out.slice(0, length)
}

export function generateSortableId(prefix = 'id') {
  const ts = Date.now().toString(36).padStart(9, '0')
  const rand = generateHighEntropyToken(10)
  return `${prefix}_${ts}_${rand}`
}

function hasColumn(db, tableName, columnName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all()
  return cols.some((col) => col.name === columnName)
}

function runAdditiveMigrations(coreDb, telemetryDb) {
  coreDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `)

  const coreMigrations = [
    {
      version: 1,
      name: 'init_core_oltp_tables',
      up: (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS system_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('owner','admin','creator','viewer')),
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','frozen')),
            monthly_quota_usd_micros INTEGER NOT NULL DEFAULT 10000000,
            session_epoch INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS user_sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            session_epoch INTEGER NOT NULL,
            csrf_token TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            ip_hint TEXT NOT NULL DEFAULT '',
            user_agent TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            revoked_at TEXT,
            FOREIGN KEY(user_id) REFERENCES users(id)
          );
          CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

          CREATE TABLE IF NOT EXISTS user_byok_vault (
            user_id TEXT PRIMARY KEY,
            provider TEXT NOT NULL DEFAULT 'azure-openai',
            base_url TEXT NOT NULL,
            model TEXT NOT NULL,
            capability_model TEXT NOT NULL DEFAULT '',
            api_version TEXT NOT NULL DEFAULT '',
            auth_header TEXT NOT NULL DEFAULT '',
            encrypted_api_key TEXT NOT NULL,
            extra_params_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id)
          );

          CREATE TABLE IF NOT EXISTS custom_models (
            id TEXT PRIMARY KEY,
            definition_json TEXT NOT NULL,
            created_by TEXT NOT NULL DEFAULT 'system',
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS web_projects (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            name TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            is_demo INTEGER NOT NULL DEFAULT 0,
            deleted_at TEXT,
            workspace_json TEXT NOT NULL,
            asset_count INTEGER NOT NULL DEFAULT 0,
            result_count INTEGER NOT NULL DEFAULT 0,
            bytes INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_web_projects_owner ON web_projects(owner_user_id, updated_at DESC);

          CREATE TABLE IF NOT EXISTS share_links (
            token TEXT PRIMARY KEY,
            project_id TEXT NOT NULL DEFAULT '',
            owner_user_id TEXT NOT NULL DEFAULT 'local',
            title TEXT NOT NULL,
            workflow_label TEXT NOT NULL DEFAULT '',
            prompt_excerpt TEXT NOT NULL DEFAULT '',
            before_data_url TEXT NOT NULL DEFAULT '',
            after_data_url TEXT NOT NULL,
            width INTEGER NOT NULL DEFAULT 1024,
            height INTEGER NOT NULL DEFAULT 1024,
            expires_at TEXT,
            revoked_at TEXT,
            view_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS usage_ledger (
            id TEXT PRIMARY KEY,
            idempotency_key TEXT NOT NULL UNIQUE,
            trace_id TEXT NOT NULL,
            user_id TEXT NOT NULL DEFAULT 'local',
            billing_source TEXT NOT NULL CHECK(billing_source IN ('platform','byok','local')),
            status TEXT NOT NULL CHECK(status IN ('reserved','settled','released')),
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            workflow TEXT NOT NULL DEFAULT 'generate',
            image_count INTEGER NOT NULL DEFAULT 1,
            size TEXT NOT NULL DEFAULT '1024x1024',
            quality TEXT NOT NULL DEFAULT 'auto',
            reserved_usd_micros INTEGER NOT NULL DEFAULT 0,
            settled_usd_micros INTEGER NOT NULL DEFAULT 0,
            cost_source TEXT NOT NULL DEFAULT 'declared_estimate' CHECK(cost_source IN ('verified_usage','declared_estimate')),
            usage_json TEXT NOT NULL DEFAULT '{}',
            release_reason TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            settled_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_usage_ledger_user_time ON usage_ledger(user_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_usage_ledger_created ON usage_ledger(created_at DESC);
        `)
      },
    },
    {
      version: 2,
      name: 'additive_brand_and_audit_columns',
      up: (db) => {
        // Rollback-safe additive column example (Expand-and-Contract pattern)
        if (!hasColumn(db, 'share_links', 'is_demo')) {
          db.exec('ALTER TABLE share_links ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0')
        }
      },
    },
    {
      version: 3,
      name: 'v3_saas_multitenant_iam_and_flywheel',
      up: (db) => {
        // 1. Additive columns on existing V1/V2 tables (100% Rollback-Safe Expand pattern)
        if (!hasColumn(db, 'users', 'email')) db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''")
        if (!hasColumn(db, 'users', 'phone')) db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''")
        if (!hasColumn(db, 'users', 'is_platform_superadmin')) db.exec('ALTER TABLE users ADD COLUMN is_platform_superadmin INTEGER NOT NULL DEFAULT 0')
        if (!hasColumn(db, 'users', 'must_change_password')) db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0')
        if (!hasColumn(db, 'users', 'default_workspace_id')) db.exec("ALTER TABLE users ADD COLUMN default_workspace_id TEXT NOT NULL DEFAULT ''")

        if (!hasColumn(db, 'user_sessions', 'active_workspace_id')) {
          db.exec("ALTER TABLE user_sessions ADD COLUMN active_workspace_id TEXT NOT NULL DEFAULT ''")
        }

        if (!hasColumn(db, 'web_projects', 'workspace_id')) {
          db.exec("ALTER TABLE web_projects ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''")
        }
        db.exec('CREATE INDEX IF NOT EXISTS idx_web_projects_workspace ON web_projects(workspace_id, updated_at DESC)')

        if (!hasColumn(db, 'share_links', 'workspace_id')) db.exec("ALTER TABLE share_links ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''")
        if (!hasColumn(db, 'share_links', 'share_mode')) db.exec("ALTER TABLE share_links ADD COLUMN share_mode TEXT NOT NULL DEFAULT 'proof'")
        if (!hasColumn(db, 'share_links', 'overlay_layers_json')) db.exec("ALTER TABLE share_links ADD COLUMN overlay_layers_json TEXT NOT NULL DEFAULT '[]'")
        if (!hasColumn(db, 'share_links', 'brand_name_override')) db.exec("ALTER TABLE share_links ADD COLUMN brand_name_override TEXT NOT NULL DEFAULT ''")
        if (!hasColumn(db, 'share_links', 'client_locked_at')) db.exec('ALTER TABLE share_links ADD COLUMN client_locked_at TEXT')
        if (!hasColumn(db, 'share_links', 'client_locked_note')) db.exec("ALTER TABLE share_links ADD COLUMN client_locked_note TEXT NOT NULL DEFAULT ''")

        if (!hasColumn(db, 'usage_ledger', 'workspace_id')) db.exec("ALTER TABLE usage_ledger ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''")
        if (!hasColumn(db, 'usage_ledger', 'key_track')) db.exec("ALTER TABLE usage_ledger ADD COLUMN key_track TEXT NOT NULL DEFAULT 'default'")
        if (!hasColumn(db, 'usage_ledger', 'retail_multiplier')) db.exec('ALTER TABLE usage_ledger ADD COLUMN retail_multiplier REAL NOT NULL DEFAULT 1.0')
        if (!hasColumn(db, 'usage_ledger', 'wallet_deducted_micros')) db.exec('ALTER TABLE usage_ledger ADD COLUMN wallet_deducted_micros INTEGER NOT NULL DEFAULT 0')
        db.exec('CREATE INDEX IF NOT EXISTS idx_usage_ledger_workspace_time ON usage_ledger(workspace_id, created_at DESC)')

        // 2. Multi-Tenant SaaS Workspaces, Memberships, Invites, Multi-Source Identities, OTP & OIDC SSO
        db.exec(`
          CREATE TABLE IF NOT EXISTS workspaces (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'personal' CHECK(kind IN ('personal','team')),
            plan_tier TEXT NOT NULL DEFAULT 'seed' CHECK(plan_tier IN ('seed','pro','team','enterprise')),
            credit_balance_micros INTEGER NOT NULL DEFAULT 0,
            seed_expires_at TEXT,
            monthly_limit_micros INTEGER NOT NULL DEFAULT 0,
            allow_platform_pool INTEGER NOT NULL DEFAULT 1,
            allow_tenant_byok INTEGER NOT NULL DEFAULT 0,
            allow_personal_byok INTEGER NOT NULL DEFAULT 1,
            white_label_enabled INTEGER NOT NULL DEFAULT 0,
            sso_enforced INTEGER NOT NULL DEFAULT 0,
            encrypted_tenant_dek TEXT NOT NULL DEFAULT '',
            brand_json TEXT NOT NULL DEFAULT 'null',
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','shredded')),
            created_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS workspace_members (
            workspace_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('owner','admin','creator','viewer')),
            member_monthly_limit_micros INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','frozen')),
            joined_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (workspace_id, user_id),
            FOREIGN KEY(workspace_id) REFERENCES workspaces(id),
            FOREIGN KEY(user_id) REFERENCES users(id)
          );
          CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);

          CREATE TABLE IF NOT EXISTS workspace_invites (
            token TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin','creator','viewer')),
            member_monthly_limit_micros INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            max_uses INTEGER NOT NULL DEFAULT 1,
            used_count INTEGER NOT NULL DEFAULT 0,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
          );
          CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON workspace_invites(workspace_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS user_identities (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            provider_type TEXT NOT NULL CHECK(provider_type IN ('password','email_otp','sms_otp','oidc_sso')),
            provider_id TEXT NOT NULL DEFAULT 'default',
            subject_identifier TEXT NOT NULL,
            verified_at TEXT,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            UNIQUE(provider_type, provider_id, subject_identifier),
            FOREIGN KEY(user_id) REFERENCES users(id)
          );
          CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);

          CREATE TABLE IF NOT EXISTS auth_challenges (
            id TEXT PRIMARY KEY,
            channel TEXT NOT NULL CHECK(channel IN ('email_otp','sms_otp')),
            target TEXT NOT NULL,
            purpose TEXT NOT NULL DEFAULT 'login',
            salt TEXT NOT NULL,
            code_hash TEXT NOT NULL,
            attempt_count INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 5,
            expires_at TEXT NOT NULL,
            consumed_at TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_auth_challenges_target ON auth_challenges(target, created_at DESC);

          CREATE TABLE IF NOT EXISTS tenant_byok_vault (
            workspace_id TEXT PRIMARY KEY,
            provider TEXT NOT NULL DEFAULT 'azure-openai',
            base_url TEXT NOT NULL,
            model TEXT NOT NULL,
            capability_model TEXT NOT NULL DEFAULT '',
            api_version TEXT NOT NULL DEFAULT '',
            auth_header TEXT NOT NULL DEFAULT '',
            encrypted_api_key TEXT NOT NULL,
            extra_params_json TEXT NOT NULL DEFAULT '{}',
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
          );

          CREATE TABLE IF NOT EXISTS sso_connections (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL UNIQUE,
            slug TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            email_domain TEXT NOT NULL DEFAULT '',
            issuer_url TEXT NOT NULL,
            authorization_endpoint TEXT NOT NULL,
            token_endpoint TEXT NOT NULL,
            userinfo_endpoint TEXT NOT NULL DEFAULT '',
            client_id TEXT NOT NULL,
            encrypted_client_secret TEXT NOT NULL DEFAULT '',
            default_role TEXT NOT NULL DEFAULT 'creator' CHECK(default_role IN ('creator','viewer','admin')),
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
          );
          CREATE INDEX IF NOT EXISTS idx_sso_email_domain ON sso_connections(email_domain);

          CREATE TABLE IF NOT EXISTS sso_auth_states (
            state TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            code_verifier TEXT NOT NULL,
            redirect_uri TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            consumed_at TEXT,
            created_at TEXT NOT NULL
          );
        `)

        // Promote any existing V1/V2 owner to platform superadmin seamlessly
        db.exec("UPDATE users SET is_platform_superadmin = 1 WHERE role = 'owner' AND is_platform_superadmin = 0")
      },
    },
    {
      version: 4,
      name: 'v4_user_first_login_onboarding_tokens',
      up: (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS user_onboarding_tokens (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            workspace_id TEXT NOT NULL DEFAULT '',
            expires_at TEXT NOT NULL,
            consumed_at TEXT,
            revoked_at TEXT,
            created_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id)
          );
          CREATE INDEX IF NOT EXISTS idx_onboarding_tokens_user ON user_onboarding_tokens(user_id, created_at DESC);
        `)
      },
    },
    {
      version: 5,
      name: 'v5_stateless_jobs_ratelimits_billing_and_moderation',
      up: (db) => {
        if (!hasColumn(db, 'web_projects', 'visibility')) {
          db.exec("ALTER TABLE web_projects ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'")
        }
        if (!hasColumn(db, 'web_projects', 'last_edited_by')) {
          db.exec("ALTER TABLE web_projects ADD COLUMN last_edited_by TEXT NOT NULL DEFAULT ''")
        }
        if (!hasColumn(db, 'share_links', 'reported_count')) {
          db.exec('ALTER TABLE share_links ADD COLUMN reported_count INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'share_links', 'quarantined_at')) {
          db.exec('ALTER TABLE share_links ADD COLUMN quarantined_at TEXT')
        }
        if (!hasColumn(db, 'share_links', 'quarantine_reason')) {
          db.exec("ALTER TABLE share_links ADD COLUMN quarantine_reason TEXT NOT NULL DEFAULT ''")
        }

        db.exec(`
          CREATE TABLE IF NOT EXISTS generation_jobs (
            id TEXT PRIMARY KEY,
            idempotency_key TEXT NOT NULL,
            user_id TEXT NOT NULL,
            workspace_id TEXT NOT NULL DEFAULT '',
            mode TEXT NOT NULL DEFAULT 'generate',
            priority INTEGER NOT NULL DEFAULT 10,
            status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed')),
            stage TEXT NOT NULL DEFAULT '排队中',
            result_json TEXT,
            error_message TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            finished_at TEXT,
            UNIQUE(user_id, idempotency_key)
          );
          CREATE INDEX IF NOT EXISTS idx_generation_jobs_status ON generation_jobs(status, priority DESC, created_at ASC);

          CREATE TABLE IF NOT EXISTS auth_rate_limits (
            bucket_key TEXT PRIMARY KEY,
            count INTEGER NOT NULL DEFAULT 0,
            streak INTEGER NOT NULL DEFAULT 0,
            window_start_ms INTEGER NOT NULL,
            locked_until_ms INTEGER NOT NULL DEFAULT 0,
            last_sent_ms INTEGER NOT NULL DEFAULT 0
          );

          CREATE TABLE IF NOT EXISTS redemption_codes (
            code_hash TEXT PRIMARY KEY,
            code_hint TEXT NOT NULL,
            plan_tier TEXT NOT NULL DEFAULT '',
            credits_micros INTEGER NOT NULL DEFAULT 0,
            max_uses INTEGER NOT NULL DEFAULT 1,
            used_count INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            expires_at TEXT,
            revoked_at TEXT,
            created_by TEXT NOT NULL DEFAULT 'system',
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS redemption_redemptions (
            id TEXT PRIMARY KEY,
            code_hash TEXT NOT NULL,
            workspace_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            redeemed_at TEXT NOT NULL,
            UNIQUE(code_hash, workspace_id)
          );

          CREATE TABLE IF NOT EXISTS payment_events (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            external_event_id TEXT NOT NULL UNIQUE,
            workspace_id TEXT NOT NULL,
            amount_cents INTEGER NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            credits_micros INTEGER NOT NULL DEFAULT 0,
            plan_tier TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );
        `)
      },
    },
  ]

  const appliedStmt = coreDb.prepare('SELECT version FROM schema_migrations WHERE version = ?')
  const insertMigStmt = coreDb.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
  for (const mig of coreMigrations) {
    if (!appliedStmt.get(mig.version)) {
      coreDb.exec('BEGIN IMMEDIATE')
      try {
        mig.up(coreDb)
        insertMigStmt.run(mig.version, mig.name, new Date().toISOString())
        coreDb.exec('COMMIT')
      } catch (err) {
        coreDb.exec('ROLLBACK')
        throw err
      }
    }
  }

  telemetryDb.exec(`
    CREATE TABLE IF NOT EXISTS telemetry_business_events (
      id TEXT PRIMARY KEY,
      trace_id TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT 'local',
      actor_role TEXT NOT NULL DEFAULT 'creator',
      event_name TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tel_biz_time ON telemetry_business_events(created_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_ops_reach (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      action_name TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT 'local',
      saved_seconds_est INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tel_ops_time ON telemetry_ops_reach(created_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_system_logs (
      id TEXT PRIMARY KEY,
      trace_id TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      method TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      error_code TEXT NOT NULL DEFAULT '',
      git_sha TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tel_sys_time ON telemetry_system_logs(created_at DESC);
  `)
}

/**
 * Storage & Cloud Identity Abstraction (SQLite WAL local / PostgreSQL / Azure Blob Managed Identity / S3).
 */
export async function fetchAzureManagedIdentityToken(resource = 'https://storage.azure.com/', fetchFn = globalThis.fetch) {
  const identityEndpoint = process.env.IDENTITY_ENDPOINT
  const identityHeader = process.env.IDENTITY_HEADER
  if (identityEndpoint && identityHeader) {
    // Azure Container Apps / App Service Managed Identity endpoint
    const url = `${identityEndpoint}?api-version=2019-08-01&resource=${encodeURIComponent(resource)}`
    const res = await fetchFn(url, { headers: { 'X-IDENTITY-HEADER': identityHeader }, signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`ACA Managed Identity token failed: ${res.status}`)
    return (await res.json()).access_token
  }
  // Azure VM IMDS fallback
  const imdsUrl = `http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(resource)}`
  const res = await fetchFn(imdsUrl, { headers: { Metadata: 'true' }, signal: AbortSignal.timeout(3000) })
  if (!res.ok) throw new Error(`Azure IMDS Managed Identity token failed: ${res.status}`)
  return (await res.json()).access_token
}

export function normalizeStudioMode(rawMode = process.env.STUDIO_MODE) {
  const m = String(rawMode || '').trim().toLowerCase()
  if (m === 'saas') return 'saas'
  if (m === 'web') return 'web'
  return 'desktop'
}

export function describeDeploymentTopology(env = process.env) {
  const dbDriver = env.DATABASE_URL ? 'postgres' : 'sqlite-wal'
  const assetDriver = env.ASSET_STORAGE || (env.AZURE_STORAGE_ACCOUNT ? 'azure-blob' : env.S3_BUCKET ? 's3' : 'local-disk')
  const managedIdentity = env.AZURE_USE_MANAGED_IDENTITY === '1' || Boolean(env.IDENTITY_ENDPOINT)
  return {
    studioMode: normalizeStudioMode(env.STUDIO_MODE),
    dbDriver,
    assetDriver,
    managedIdentity,
    litestreamConfigured: Boolean(env.LITESTREAM_REPLICA_URL),
    sidecarConfigured: Boolean(env.GUARDIAN_SIDECAR_URL),
  }
}

export function createStudioDatabases(dataDir, options = {}) {
  const root = path.resolve(dataDir)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const corePath = path.join(root, 'core_oltp.db')
  const telemetryPath = path.join(root, 'telemetry.db')

  const coreDb = new DatabaseSync(corePath)
  coreDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')

  const telemetryDb = new DatabaseSync(telemetryPath)
  telemetryDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;')

  runAdditiveMigrations(coreDb, telemetryDb)

  const getMetaStmt = coreDb.prepare('SELECT value FROM system_meta WHERE key = ?')
  const setMetaStmt = coreDb.prepare(`
    INSERT INTO system_meta (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `)

  function getMeta(key, fallback = null) {
    const row = getMetaStmt.get(key)
    return row ? row.value : fallback
  }

  function setMeta(key, value) {
    setMetaStmt.run(key, String(value), new Date().toISOString())
  }

  function getSystemSettings() {
    return {
      allowByok: getMeta('allow_byok', '1') !== '0',
      productionCleanSlate: getMeta('production_clean_slate', '0') === '1',
      cleanSlateAt: getMeta('clean_slate_at', ''),
      cleanSlateBackup: getMeta('clean_slate_backup', ''),
      singlePeakWarnMicros: Number(getMeta('single_peak_warn_micros', '300000')),
      dailyBudgetMicros: Number(getMeta('daily_budget_micros', '0')),
      monthlyBudgetMicros: Number(getMeta('monthly_budget_micros', '0')),
      defaultUserQuotaMicros: Number(getMeta('default_user_quota_micros', '10000000')),
      platformRetailMultiplier: Math.max(1.0, Math.min(5.0, Number(getMeta('platform_retail_multiplier', '1.25')) || 1.25)),
      seedTrialCreditsMicros: Math.max(0, Number(getMeta('seed_trial_credits_micros', '300000')) || 300000),
      seedTrialValidDays: Math.max(1, Math.min(365, Number(getMeta('seed_trial_valid_days', '30')) || 30)),
      brandSettings: (() => {
        try { return JSON.parse(getMeta('brand_settings', 'null')) } catch { return null }
      })(),
      rateOverrides: (() => {
        try { return JSON.parse(getMeta('model_rate_overrides', '{}')) || {} } catch { return {} }
      })(),
    }
  }

  function updateSystemSettings(patch = {}) {
    if (patch.allowByok !== undefined) setMeta('allow_byok', patch.allowByok ? '1' : '0')
    if (patch.singlePeakWarnMicros !== undefined) setMeta('single_peak_warn_micros', Math.max(0, Math.round(Number(patch.singlePeakWarnMicros) || 0)))
    if (patch.dailyBudgetMicros !== undefined) setMeta('daily_budget_micros', Math.max(0, Math.round(Number(patch.dailyBudgetMicros) || 0)))
    if (patch.monthlyBudgetMicros !== undefined) setMeta('monthly_budget_micros', Math.max(0, Math.round(Number(patch.monthlyBudgetMicros) || 0)))
    if (patch.defaultUserQuotaMicros !== undefined) setMeta('default_user_quota_micros', Math.max(0, Math.round(Number(patch.defaultUserQuotaMicros) || 0)))
    if (patch.platformRetailMultiplier !== undefined) {
      const mult = Math.max(1.0, Math.min(5.0, Number(patch.platformRetailMultiplier) || 1.0))
      setMeta('platform_retail_multiplier', mult.toFixed(2))
    }
    if (patch.seedTrialCreditsMicros !== undefined) {
      setMeta('seed_trial_credits_micros', Math.max(0, Math.round(Number(patch.seedTrialCreditsMicros) || 0)))
    }
    if (patch.seedTrialValidDays !== undefined) {
      setMeta('seed_trial_valid_days', Math.max(1, Math.min(365, Math.round(Number(patch.seedTrialValidDays) || 30))))
    }
    if (patch.brandSettings !== undefined) setMeta('brand_settings', JSON.stringify(patch.brandSettings))
    if (patch.rateOverrides !== undefined && patch.rateOverrides && typeof patch.rateOverrides === 'object') {
      const cleanRates = {}
      for (const [k, v] of Object.entries(patch.rateOverrides)) {
        const key = String(k || '').trim().slice(0, 80)
        const num = Number(v)
        if (key && Number.isFinite(num) && num >= 0 && num <= 100_000_000) {
          cleanRates[key] = Math.round(num)
        }
      }
      setMeta('model_rate_overrides', JSON.stringify(cleanRates))
    }
    return getSystemSettings()
  }

  // Seed optional demo record ONLY when explicitly requested AND production_clean_slate !== '1'.
  function seedDemoDataIfAllowed(ownerUserId = 'demo') {
    if (getMeta('production_clean_slate', '0') === '1') {
      return { seeded: false, reason: 'production_clean_slate_locked' }
    }
    const existing = coreDb.prepare('SELECT COUNT(*) AS cnt FROM web_projects').get()
    if (Number(existing?.cnt || 0) > 0) return { seeded: false, reason: 'not_empty' }
    const now = new Date().toISOString()
    const id = crypto.randomUUID()
    const workspace = JSON.stringify({
      schemaVersion: 1,
      workflow: 'generate',
      prompt: '极简现代工业设计台灯，置于暖灰混凝土桌面，柔和自然侧光。',
      history: [],
    })
    coreDb.prepare(`
      INSERT INTO web_projects (id, owner_user_id, name, revision, is_demo, workspace_json, asset_count, result_count, bytes, updated_at)
      VALUES (?, ?, ?, 1, 1, ?, 0, 0, ?, ?)
    `).run(id, ownerUserId, '示例项目 · 极简产品视觉', workspace, Buffer.byteLength(workspace), now)
    return { seeded: true, id }
  }

  function executeProductionCleanSlate() {
    const backupDir = path.join(root, 'backups')
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupFile = path.join(backupDir, `pre-clean-slate-${stamp}.db`)
    // Create verified consistent backup BEFORE deleting demo data or writing lock.
    const escapedBackup = backupFile.replaceAll("'", "''")
    coreDb.exec(`VACUUM INTO '${escapedBackup}'`)
    const stat = fs.statSync(backupFile)
    if (stat.size <= 0) throw new Error('净库前数据库备份校验失败，已中止净库操作。')

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const removedProjects = coreDb.prepare('DELETE FROM web_projects WHERE is_demo = 1').run().changes
      const removedShares = coreDb.prepare('DELETE FROM share_links WHERE is_demo = 1').run().changes
      const now = new Date().toISOString()
      setMetaStmt.run('production_clean_slate', '1', now)
      setMetaStmt.run('clean_slate_at', now, now)
      setMetaStmt.run('clean_slate_backup', path.basename(backupFile), now)
      coreDb.exec('COMMIT')
      return {
        ok: true,
        cleanSlateLocked: true,
        backupFilename: path.basename(backupFile),
        backupBytes: stat.size,
        removedDemoProjects: Number(removedProjects || 0),
        removedDemoShares: Number(removedShares || 0),
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function checkpointAll() {
    coreDb.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    telemetryDb.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const check = coreDb.prepare('PRAGMA quick_check').get()
    const ok = check?.quick_check === 'ok'
    return { ok, quickCheck: check?.quick_check || 'unknown', at: new Date().toISOString() }
  }

  function monthStartIso(now = new Date()) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  }

  function dayStartIso(now = new Date()) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
  }

  // --- Immutable Usage Ledger (Reserve -> Settle / Release) ---
  function reserveLedger({
    idempotencyKey,
    traceId = generateSortableId('tr'),
    userId = 'local',
    workspaceId = '',
    billingSource = 'local',
    keyTrack = 'default',
    retailMultiplier = 1.0,
    deductWorkspaceWallet = false,
    provider = 'azure-openai',
    model = 'gpt-image-2.5-flare',
    workflow = 'generate',
    imageCount = 1,
    size = '1024x1024',
    quality = 'auto',
    reservedMicros = 0,
    userQuotaMicros = 0,
  }) {
    const idem = String(idempotencyKey || generateSortableId('idem')).trim()
    const existing = coreDb.prepare('SELECT * FROM usage_ledger WHERE idempotency_key = ?').get(idem)
    if (existing) return existing

    const settings = getSystemSettings()
    const now = new Date()
    const nowIso = now.toISOString()
    const safeMicros = Math.max(0, Math.round(Number(reservedMicros) || 0))
    const safeMult = Math.max(1.0, Number(retailMultiplier) || 1.0)
    let walletDeducted = 0

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      // SaaS Workspace Credit Wallet + Member Monthly Cap enforcement
      if (workspaceId && deductWorkspaceWallet && billingSource === 'platform') {
        const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId)
        if (!ws || ws.status !== 'active') {
          throw Object.assign(new Error('当前工作空间不可用或已被冻结。'), { status: 403 })
        }
        if (ws.allow_platform_pool === 0) {
          throw Object.assign(new Error('当前空间未启用平台算力池，请切换为空间 BYOK 或联系管理员开启。'), { status: 403 })
        }
        if (ws.plan_tier === 'seed' && ws.seed_expires_at && Date.parse(ws.seed_expires_at) <= now.getTime()) {
          throw Object.assign(new Error('创世种子体验算力礼金已到期，请升级空间套餐或充值算力包后继续使用。'), { status: 402 })
        }
        if (Number(ws.credit_balance_micros || 0) < safeMicros) {
          throw Object.assign(new Error('当前空间平台算力余额不足，请充值算力包或切换空间授权的 BYOK 密钥。'), { status: 402 })
        }
        if (Number(ws.monthly_limit_micros || 0) > 0) {
          const mStart = monthStartIso(now)
          const wsSpentRow = coreDb.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
            FROM usage_ledger
            WHERE workspace_id = ? AND billing_source = 'platform' AND created_at >= ?
          `).get(workspaceId, mStart)
          if (Number(wsSpentRow?.used || 0) + safeMicros > Number(ws.monthly_limit_micros)) {
            throw Object.assign(new Error('已达当前空间月度算力预算上限，请联系空间管理员调整。'), { status: 402 })
          }
        }
        coreDb.prepare('UPDATE workspaces SET credit_balance_micros = credit_balance_micros - ?, updated_at = ? WHERE id = ?')
          .run(safeMicros, nowIso, workspaceId)
        walletDeducted = safeMicros
      }

      // Enforce per-member monthly cap (applies to platform pool AND corporate tenant_byok when configured!)
      if (userQuotaMicros > 0 && (billingSource === 'platform' || keyTrack === 'tenant_byok')) {
        const mStart = monthStartIso(now)
        const wsClause = workspaceId ? 'AND workspace_id = ?' : ''
        const params = workspaceId ? [userId, workspaceId, mStart] : [userId, mStart]
        const trackClause = keyTrack === 'tenant_byok' ? "AND key_track = 'tenant_byok'" : "AND billing_source = 'platform'"
        const userSpentRow = coreDb.prepare(`
          SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
          FROM usage_ledger
          WHERE user_id = ? ${wsClause} ${trackClause} AND created_at >= ?
        `).get(...params)
        if (Number(userSpentRow?.used || 0) + safeMicros > userQuotaMicros) {
          throw Object.assign(new Error('当前账号本月配额已达上限，请联系空间管理员调整额度或使用个人会话密钥。'), { status: 402 })
        }
      }

      if (billingSource === 'platform') {
        const mStart = monthStartIso(now)
        const dStart = dayStartIso(now)

        if (settings.dailyBudgetMicros > 0) {
          const dailyRow = coreDb.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
            FROM usage_ledger
            WHERE billing_source = 'platform' AND created_at >= ?
          `).get(dStart)
          if (Number(dailyRow?.used || 0) + safeMicros > settings.dailyBudgetMicros) {
            throw Object.assign(new Error('已达平台今日总预算硬上限，暂停新的平台池调用。'), { status: 402 })
          }
        }

        if (settings.monthlyBudgetMicros > 0) {
          const monthlyRow = coreDb.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
            FROM usage_ledger
            WHERE billing_source = 'platform' AND created_at >= ?
          `).get(mStart)
          if (Number(monthlyRow?.used || 0) + safeMicros > settings.monthlyBudgetMicros) {
            throw Object.assign(new Error('已达平台当月总预算硬上限，暂停新的平台池调用。'), { status: 402 })
          }
        }
      } else if (billingSource === 'local') {
        const dStart = dayStartIso(now)
        const mStart = monthStartIso(now)
        if (settings.dailyBudgetMicros > 0) {
          const dailyRow = coreDb.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
            FROM usage_ledger WHERE created_at >= ?
          `).get(dStart)
          if (Number(dailyRow?.used || 0) + safeMicros > settings.dailyBudgetMicros) {
            throw Object.assign(new Error('已达本机今日预算硬上限，可在成本设置中调整上限后继续。'), { status: 402 })
          }
        }
        if (settings.monthlyBudgetMicros > 0) {
          const monthlyRow = coreDb.prepare(`
            SELECT COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS used
            FROM usage_ledger WHERE created_at >= ?
          `).get(mStart)
          if (Number(monthlyRow?.used || 0) + safeMicros > settings.monthlyBudgetMicros) {
            throw Object.assign(new Error('已达本机当月预算硬上限，可在成本设置中调整上限后继续。'), { status: 402 })
          }
        }
      }

      const id = generateSortableId('ldg')
      coreDb.prepare(`
        INSERT INTO usage_ledger (
          id, idempotency_key, trace_id, user_id, workspace_id, billing_source, key_track, retail_multiplier, wallet_deducted_micros,
          status, provider, model, workflow, image_count, size, quality,
          reserved_usd_micros, settled_usd_micros, cost_source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?, ?, ?, ?, ?, 0, 'declared_estimate', ?)
      `).run(
        id, idem, traceId, userId, String(workspaceId || ''), billingSource, String(keyTrack || billingSource), safeMult, walletDeducted,
        provider, model, workflow, Math.max(1, Number(imageCount) || 1),
        size || '1024x1024', quality || 'auto', safeMicros, nowIso,
      )
      coreDb.exec('COMMIT')
      return coreDb.prepare('SELECT * FROM usage_ledger WHERE id = ?').get(id)
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function settleLedger(ledgerId, { settledMicros = 0, costSource = 'declared_estimate', usageSummary = null } = {}) {
    const safeCostSource = costSource === 'verified_usage' ? 'verified_usage' : 'declared_estimate'
    const safeMicros = Math.max(0, Math.round(Number(settledMicros) || 0))
    const nowIso = new Date().toISOString()

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const existing = coreDb.prepare("SELECT * FROM usage_ledger WHERE id = ? AND status = 'reserved'").get(ledgerId)
      if (existing) {
        let finalWalletDeducted = Number(existing.wallet_deducted_micros || 0)
        if (existing.workspace_id && finalWalletDeducted > 0) {
          const delta = safeMicros - finalWalletDeducted
          if (delta < 0) {
            // Refund unused reservation difference back to workspace wallet!
            coreDb.prepare('UPDATE workspaces SET credit_balance_micros = credit_balance_micros + ?, updated_at = ? WHERE id = ?')
              .run(Math.abs(delta), nowIso, existing.workspace_id)
            finalWalletDeducted = safeMicros
          } else if (delta > 0) {
            const ws = coreDb.prepare('SELECT credit_balance_micros FROM workspaces WHERE id = ?').get(existing.workspace_id)
            const extraDeduct = Math.min(Math.max(0, Number(ws?.credit_balance_micros || 0)), delta)
            if (extraDeduct > 0) {
              coreDb.prepare('UPDATE workspaces SET credit_balance_micros = credit_balance_micros - ?, updated_at = ? WHERE id = ?')
                .run(extraDeduct, nowIso, existing.workspace_id)
              finalWalletDeducted += extraDeduct
            }
          }
        }
        coreDb.prepare(`
          UPDATE usage_ledger
          SET status = 'settled',
              settled_usd_micros = ?,
              wallet_deducted_micros = ?,
              cost_source = ?,
              usage_json = ?,
              settled_at = ?
          WHERE id = ? AND status = 'reserved'
        `).run(safeMicros, finalWalletDeducted, safeCostSource, JSON.stringify(usageSummary || {}), nowIso, ledgerId)
      }
      coreDb.exec('COMMIT')
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
    return coreDb.prepare('SELECT * FROM usage_ledger WHERE id = ?').get(ledgerId)
  }

  function releaseLedger(ledgerId, reason = 'upstream_failed') {
    const nowIso = new Date().toISOString()
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const existing = coreDb.prepare("SELECT * FROM usage_ledger WHERE id = ? AND status = 'reserved'").get(ledgerId)
      if (existing) {
        const refund = Number(existing.wallet_deducted_micros || 0)
        if (existing.workspace_id && refund > 0) {
          coreDb.prepare('UPDATE workspaces SET credit_balance_micros = credit_balance_micros + ?, updated_at = ? WHERE id = ?')
            .run(refund, nowIso, existing.workspace_id)
        }
        coreDb.prepare(`
          UPDATE usage_ledger
          SET status = 'released',
              settled_usd_micros = 0,
              wallet_deducted_micros = 0,
              release_reason = ?,
              settled_at = ?
          WHERE id = ? AND status = 'reserved'
        `).run(String(reason || '').slice(0, 200), nowIso, ledgerId)
      }
      coreDb.exec('COMMIT')
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
    return coreDb.prepare('SELECT * FROM usage_ledger WHERE id = ?').get(ledgerId)
  }

  // --- Custom Models Store ---
  function listCustomModels() {
    const rows = coreDb.prepare('SELECT definition_json FROM custom_models ORDER BY updated_at DESC').all()
    return rows.map((row) => { try { return JSON.parse(row.definition_json) } catch { return null } }).filter(Boolean)
  }

  function saveCustomModel(definition, createdBy = 'local') {
    coreDb.prepare(`
      INSERT INTO custom_models (id, definition_json, created_by, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET definition_json = excluded.definition_json, updated_at = excluded.updated_at
    `).run(definition.id, JSON.stringify(definition), createdBy, new Date().toISOString())
    return listCustomModels()
  }

  function deleteCustomModel(modelId) {
    coreDb.prepare('DELETE FROM custom_models WHERE id = ?').run(String(modelId || '').trim())
    return listCustomModels()
  }

  // --- Read-Only & Live-Copy Viral Share Links ---
  function createShareLink({
    projectId = '',
    ownerUserId = 'local',
    workspaceId = '',
    title = 'Image Studio 作品对比',
    workflowLabel = '',
    promptExcerpt = '',
    beforeDataUrl = '',
    afterDataUrl,
    width = 1024,
    height = 1024,
    ttlHours = 168,
    shareMode = 'proof',
    overlayLayers = [],
    brandNameOverride = '',
    isDemo = false,
  }) {
    const rawAfter = String(afterDataUrl || '')
    if (!rawAfter || (!rawAfter.startsWith('data:image/') && !rawAfter.startsWith('blob://'))) {
      throw Object.assign(new Error('分享需要有效的结果图片数据。'), { status: 400 })
    }
    const token = generateHighEntropyToken(16)
    const now = Date.now()
    const expiresAt = ttlHours > 0 ? new Date(now + ttlHours * 3600_000).toISOString() : null
    const safeMode = shareMode === 'live_copy' ? 'live_copy' : 'proof'
    const safeLayers = Array.isArray(overlayLayers)
      ? overlayLayers.slice(0, 12).map((l) => ({
          id: String(l?.id || generateHighEntropyToken(6)).slice(0, 24),
          text: String(l?.text || '').slice(0, 120),
          xPct: Math.max(2, Math.min(96, Number(l?.xPct) || 50)),
          yPct: Math.max(4, Math.min(96, Number(l?.yPct) || 18)),
          fontSize: Math.max(12, Math.min(120, Number(l?.fontSize) || 32)),
          color: /^#[0-9a-fA-F]{3,8}$/.test(String(l?.color || '')) ? String(l.color) : '#FFFFFF',
          stroke: Boolean(l?.stroke),
          pill: Boolean(l?.pill),
        }))
      : []

    coreDb.prepare(`
      INSERT INTO share_links (
        token, project_id, owner_user_id, workspace_id, title, workflow_label, prompt_excerpt,
        before_data_url, after_data_url, width, height, expires_at,
        share_mode, overlay_layers_json, brand_name_override, created_at, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      token,
      String(projectId || ''),
      String(ownerUserId || 'local'),
      String(workspaceId || ''),
      String(title || 'Image Studio 作品对比').slice(0, 100),
      String(workflowLabel || '').slice(0, 40),
      String(promptExcerpt || '').slice(0, 280),
      String(beforeDataUrl || ''),
      String(afterDataUrl),
      Number(width) || 1024,
      Number(height) || 1024,
      expiresAt,
      safeMode,
      JSON.stringify(safeLayers),
      String(brandNameOverride || '').trim().slice(0, 60),
      new Date(now).toISOString(),
      isDemo ? 1 : 0,
    )
    return { token, expiresAt, shareMode: safeMode }
  }

  function getActiveShareLink(token, incrementView = false) {
    const clean = String(token || '').trim()
    if (!/^[1-9A-HJ-NP-Za-km-z]{12,32}$/.test(clean)) return null
    const row = coreDb.prepare('SELECT * FROM share_links WHERE token = ?').get(clean)
    if (!row || row.revoked_at || row.quarantined_at) return null
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return null
    if (incrementView) {
      coreDb.prepare('UPDATE share_links SET view_count = view_count + 1 WHERE token = ?').run(clean)
      row.view_count += 1
    }
    return row
  }

  function reportShareAbuse(token, reason = 'user_report') {
    const clean = String(token || '').trim()
    if (!/^[1-9A-HJ-NP-Za-km-z]{12,32}$/.test(clean)) {
      throw Object.assign(new Error('无效的分享链接标识。'), { status: 400 })
    }
    const row = coreDb.prepare('SELECT token, reported_count, quarantined_at FROM share_links WHERE token = ?').get(clean)
    if (!row) throw Object.assign(new Error('分享链接不存在。'), { status: 404 })
    const nextCount = Number(row.reported_count || 0) + 1
    const nowIso = new Date().toISOString()
    const cleanReason = String(reason || '公众违规举报').slice(0, 120)
    // Auto-quarantine circuit breaker when reported >= 3 times to protect WeChat/main domain reputation!
    const shouldQuarantine = nextCount >= 3 && !row.quarantined_at
    coreDb.prepare(`
      UPDATE share_links
      SET reported_count = ?,
          quarantined_at = COALESCE(quarantined_at, ?),
          quarantine_reason = CASE WHEN quarantine_reason = '' THEN ? ELSE quarantine_reason END
      WHERE token = ?
    `).run(nextCount, shouldQuarantine ? nowIso : null, cleanReason, clean)
    return { ok: true, reportedCount: nextCount, autoQuarantined: shouldQuarantine || Boolean(row.quarantined_at) }
  }

  function setShareQuarantine(token, { quarantined = true, reason = '管理员风控下架' } = {}) {
    const clean = String(token || '').trim()
    const nowIso = new Date().toISOString()
    coreDb.prepare(`
      UPDATE share_links
      SET quarantined_at = ?, quarantine_reason = ?
      WHERE token = ?
    `).run(quarantined ? nowIso : null, quarantined ? String(reason || '').slice(0, 120) : '', clean)
    return { ok: true, token: clean, quarantined }
  }

  function listFlaggedShares() {
    return coreDb.prepare(`
      SELECT token, title, owner_user_id AS ownerUserId, workspace_id AS workspaceId,
             reported_count AS reportedCount, quarantined_at AS quarantinedAt,
             quarantine_reason AS quarantineReason, view_count AS viewCount, created_at AS createdAt
      FROM share_links
      WHERE (reported_count > 0 OR quarantined_at IS NOT NULL) AND revoked_at IS NULL
      ORDER BY reported_count DESC, created_at DESC LIMIT 50
    `).all()
  }

  function markShareClientLocked(token, { locked = true, note = '', ownerUserId = null, workspaceId = '', isAdminOrOwner = false } = {}) {
    const row = coreDb.prepare('SELECT owner_user_id, workspace_id FROM share_links WHERE token = ?').get(String(token || '').trim())
    if (!row) throw Object.assign(new Error('分享链接不存在。'), { status: 404 })
    const sameWorkspaceAdmin = Boolean(isAdminOrOwner && (!workspaceId || !row.workspace_id || row.workspace_id === workspaceId))
    if (!sameWorkspaceAdmin && ownerUserId && row.owner_user_id !== ownerUserId) {
      throw Object.assign(new Error('无权更新他人的分享定稿状态。'), { status: 403 })
    }
    const lockedAt = locked ? new Date().toISOString() : null
    const cleanNote = locked ? String(note || '微信私聊已确认定稿').trim().slice(0, 100) : ''
    coreDb.prepare('UPDATE share_links SET client_locked_at = ?, client_locked_note = ? WHERE token = ?')
      .run(lockedAt, cleanNote, String(token).trim())
    return { ok: true, clientLockedAt: lockedAt, clientLockedNote: cleanNote }
  }

  function revokeShareLink(token, ownerUserId = null, isAdminOrOwner = false, workspaceId = '') {
    const row = coreDb.prepare('SELECT owner_user_id, workspace_id FROM share_links WHERE token = ?').get(String(token || '').trim())
    if (!row) throw Object.assign(new Error('分享链接不存在。'), { status: 404 })
    const sameWorkspaceAdmin = Boolean(isAdminOrOwner && (!workspaceId || !row.workspace_id || row.workspace_id === workspaceId))
    if (!sameWorkspaceAdmin && ownerUserId && row.owner_user_id !== ownerUserId) {
      throw Object.assign(new Error('无权撤回他人的分享链接。'), { status: 403 })
    }
    coreDb.prepare('UPDATE share_links SET revoked_at = ? WHERE token = ?').run(new Date().toISOString(), String(token).trim())
    return { ok: true }
  }

  function listShareLinks(ownerUserId = null, includeAll = false, workspaceId = '') {
    if (workspaceId) {
      return includeAll
        ? coreDb.prepare('SELECT token, title, workflow_label, share_mode, client_locked_at, client_locked_note, expires_at, revoked_at, view_count, created_at, owner_user_id, workspace_id FROM share_links WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50').all(workspaceId)
        : coreDb.prepare('SELECT token, title, workflow_label, share_mode, client_locked_at, client_locked_note, expires_at, revoked_at, view_count, created_at, owner_user_id, workspace_id FROM share_links WHERE workspace_id = ? AND owner_user_id = ? ORDER BY created_at DESC LIMIT 50').all(workspaceId, ownerUserId || '')
    }
    const rows = includeAll || !ownerUserId
      ? coreDb.prepare('SELECT token, title, workflow_label, share_mode, client_locked_at, client_locked_note, expires_at, revoked_at, view_count, created_at, owner_user_id, workspace_id FROM share_links ORDER BY created_at DESC LIMIT 50').all()
      : coreDb.prepare('SELECT token, title, workflow_label, share_mode, client_locked_at, client_locked_note, expires_at, revoked_at, view_count, created_at, owner_user_id, workspace_id FROM share_links WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 50').all(ownerUserId)
    return rows
  }

  // --- 4-Layer Telemetry Recording & Querying ---
  function recordBusinessEvent({ traceId = generateSortableId('tr'), actorId = 'local', actorRole = 'creator', eventName, entityId = '', meta = {} }) {
    try {
      telemetryDb.prepare(`
        INSERT INTO telemetry_business_events (id, trace_id, actor_id, actor_role, event_name, entity_id, meta_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(generateSortableId('biz'), traceId, actorId, actorRole, eventName, entityId, JSON.stringify(meta || {}), new Date().toISOString())
    } catch { /* Non-blocking telemetry */ }
  }

  function recordOpsReach({ channel, actionName, actorId = 'local', savedSecondsEst = 0 }) {
    try {
      telemetryDb.prepare(`
        INSERT INTO telemetry_ops_reach (id, channel, action_name, actor_id, saved_seconds_est, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(generateSortableId('ops'), channel, actionName, actorId, Math.max(0, Math.round(Number(savedSecondsEst) || 0)), new Date().toISOString())
    } catch { /* Non-blocking telemetry */ }
  }

  function recordSystemLog({ traceId = generateSortableId('tr'), endpoint, method, statusCode, latencyMs, provider = '', errorCode = '', gitSha = '' }) {
    try {
      telemetryDb.prepare(`
        INSERT INTO telemetry_system_logs (id, trace_id, endpoint, method, status_code, latency_ms, provider, error_code, git_sha, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(generateSortableId('sys'), traceId, endpoint, method, Number(statusCode) || 200, Math.max(0, Math.round(Number(latencyMs) || 0)), provider, errorCode, gitSha, new Date().toISOString())
    } catch { /* Non-blocking telemetry */ }
  }

  function getTodaySummary(userId = null, workspaceId = '') {
    const now = new Date()
    const dStart = dayStartIso(now)
    const mStart = monthStartIso(now)
    const settings = getSystemSettings()

    const clauses = []
    const filterArgs = []
    if (workspaceId) {
      clauses.push('AND workspace_id = ?')
      filterArgs.push(workspaceId)
    } else if (userId) {
      clauses.push('AND user_id = ?')
      filterArgs.push(userId)
    }
    const extraWhere = clauses.join(' ')
    const paramsDay = [dStart, ...filterArgs]
    const paramsMonth = [mStart, ...filterArgs]

    const dayRow = coreDb.prepare(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'settled') AS completedCount,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN image_count ELSE 0 END), 0) AS imageCount,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros WHEN status = 'reserved' THEN reserved_usd_micros ELSE 0 END), 0) AS todayMicros,
        COALESCE(MAX(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE reserved_usd_micros END), 0) AS maxSinglePeakMicros
      FROM usage_ledger
      WHERE created_at >= ? ${extraWhere}
    `).get(...paramsDay)

    const monthRow = coreDb.prepare(`
      SELECT COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros WHEN status = 'reserved' THEN reserved_usd_micros ELSE 0 END), 0) AS monthMicros
      FROM usage_ledger
      WHERE created_at >= ? ${extraWhere}
    `).get(...paramsMonth)

    const wsRow = workspaceId
      ? coreDb.prepare('SELECT credit_balance_micros, plan_tier, seed_expires_at FROM workspaces WHERE id = ?').get(workspaceId)
      : null

    return {
      completedCount: Number(dayRow?.completedCount || 0),
      imageCount: Number(dayRow?.imageCount || 0),
      todayMicros: Number(dayRow?.todayMicros || 0),
      monthMicros: Number(monthRow?.monthMicros || 0),
      maxSinglePeakMicros: Number(dayRow?.maxSinglePeakMicros || 0),
      dailyBudgetMicros: settings.dailyBudgetMicros,
      monthlyBudgetMicros: settings.monthlyBudgetMicros,
      singlePeakWarnMicros: settings.singlePeakWarnMicros,
      ...(wsRow ? {
        workspaceBalanceMicros: Number(wsRow.credit_balance_micros || 0),
        workspacePlanTier: wsRow.plan_tier,
        seedExpiresAt: wsRow.seed_expires_at || null,
      } : {}),
    }
  }

  function queryFourLayerTelemetry({ windowHours = 24 } = {}) {
    const hours = Math.max(1, Math.min(720, Number(windowHours) || 24))
    const sinceIso = new Date(Date.now() - hours * 3600_000).toISOString()

    // Layer 1: Business Funnel
    const funnelRows = telemetryDb.prepare(`
      SELECT event_name AS eventName, COUNT(*) AS count
      FROM telemetry_business_events
      WHERE created_at >= ?
      GROUP BY event_name
      ORDER BY count DESC
    `).all(sinceIso)

    // Layer 2: Ops Reach & Saved Time
    const opsRows = telemetryDb.prepare(`
      SELECT channel, COUNT(*) AS count, COALESCE(SUM(saved_seconds_est), 0) AS savedSeconds
      FROM telemetry_ops_reach
      WHERE created_at >= ?
      GROUP BY channel
      ORDER BY count DESC
    `).all(sinceIso)

    // Layer 3: System Health & Latency
    const sysSummary = telemetryDb.prepare(`
      SELECT
        COUNT(*) AS totalRequests,
        COUNT(*) FILTER (WHERE status_code >= 500) AS error5xx,
        COUNT(*) FILTER (WHERE status_code >= 400 AND status_code < 500) AS error4xx,
        COALESCE(ROUND(AVG(latency_ms)), 0) AS avgLatencyMs,
        COALESCE(MAX(latency_ms), 0) AS maxLatencyMs
      FROM telemetry_system_logs
      WHERE created_at >= ?
    `).get(sinceIso)

    // Layer 4: FinOps Ledger (strictly uses MAX for single-call peak, separates verified_usage vs declared_estimate)
    const finopsSummary = coreDb.prepare(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'settled') AS settledCalls,
        COUNT(*) FILTER (WHERE status = 'released') AS releasedCalls,
        COUNT(*) FILTER (WHERE status = 'reserved') AS inFlightCalls,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS totalSettledMicros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND cost_source = 'verified_usage' THEN settled_usd_micros ELSE 0 END), 0) AS verifiedUsageMicros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND cost_source = 'declared_estimate' THEN settled_usd_micros ELSE 0 END), 0) AS declaredEstimateMicros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'byok' THEN settled_usd_micros ELSE 0 END), 0) AS byokSettledMicros,
        COALESCE(MAX(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE reserved_usd_micros END), 0) AS maxSinglePeakMicros
      FROM usage_ledger
      WHERE created_at >= ?
    `).get(sinceIso)

    const byModel = coreDb.prepare(`
      SELECT
        model,
        provider,
        COUNT(*) FILTER (WHERE status = 'settled') AS calls,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN image_count ELSE 0 END), 0) AS images,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS totalMicros,
        COALESCE(MAX(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS peakMicros
      FROM usage_ledger
      WHERE created_at >= ?
      GROUP BY model, provider
      ORDER BY totalMicros DESC
    `).all(sinceIso)

    const byUser = coreDb.prepare(`
      SELECT
        user_id AS userId,
        billing_source AS billingSource,
        COUNT(*) FILTER (WHERE status = 'settled') AS calls,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS totalMicros
      FROM usage_ledger
      WHERE created_at >= ?
      GROUP BY user_id, billing_source
      ORDER BY totalMicros DESC
    `).all(sinceIso)

    const recentLedger = coreDb.prepare(`
      SELECT id, trace_id AS traceId, user_id AS userId, billing_source AS billingSource, status,
             provider, model, workflow, image_count AS imageCount, size, quality,
             settled_usd_micros AS settledMicros, cost_source AS costSource, created_at AS createdAt
      FROM usage_ledger
      ORDER BY created_at DESC
      LIMIT 25
    `).all()

    return {
      windowHours: hours,
      sinceIso,
      windowStamp: `${hours}h:${Date.now()}`,
      layer1BusinessFunnel: funnelRows,
      layer2OpsReach: opsRows,
      layer3SystemHealth: sysSummary,
      layer4FinOps: {
        summary: finopsSummary,
        byModel,
        byUser,
        recentLedger,
      },
    }
  }

  function escapeCsvCell(raw) {
    const str = String(raw ?? '').replace(/\r?\n/g, ' ').trim()
    const safeFormula = /^[=+\-@]/.test(str) ? `'${str}` : str
    if (/[",]/.test(safeFormula)) {
      return `"${safeFormula.replaceAll('"', '""')}"`
    }
    return safeFormula
  }

  function exportUsageLedgerCsv({ windowHours = 720, workspaceId = '' } = {}) {
    const hours = Math.max(1, Math.min(8760, Number(windowHours) || 720))
    const sinceIso = new Date(Date.now() - hours * 3600_000).toISOString()
    const rows = workspaceId
      ? coreDb.prepare(`
          SELECT id, trace_id, user_id, workspace_id, billing_source, key_track, status, provider, model, workflow,
                 image_count, size, quality, reserved_usd_micros, settled_usd_micros,
                 cost_source, created_at, settled_at
          FROM usage_ledger
          WHERE created_at >= ? AND workspace_id = ?
          ORDER BY created_at DESC
          LIMIT 5000
        `).all(sinceIso, workspaceId)
      : coreDb.prepare(`
          SELECT id, trace_id, user_id, workspace_id, billing_source, key_track, status, provider, model, workflow,
                 image_count, size, quality, reserved_usd_micros, settled_usd_micros,
                 cost_source, created_at, settled_at
          FROM usage_ledger
          WHERE created_at >= ?
          ORDER BY created_at DESC
          LIMIT 5000
        `).all(sinceIso)

    const headers = [
      '时间(UTC)',
      '单据号',
      '追踪ID',
      '成员ID',
      '计费归属',
      '状态',
      'Provider',
      '模型',
      '工作流',
      '张数',
      '尺寸',
      '质量',
      '成本核验类型',
      '预扣金额(USD)',
      '实结金额(USD)',
      '空间ID',
      '密钥轨道',
    ]
    const lines = [headers.join(',')]
    for (const r of rows) {
      const billingLabel = r.billing_source === 'byok'
        ? (r.key_track === 'tenant_byok' ? '企业托管BYOK(不扣公池)' : '成员自备BYOK(不扣公池)')
        : r.billing_source === 'platform'
          ? '平台统付池'
          : '本机直连'
      lines.push([
        r.created_at,
        r.id,
        r.trace_id,
        r.user_id,
        billingLabel,
        r.status,
        r.provider,
        r.model,
        r.workflow,
        r.image_count,
        r.size,
        r.quality,
        r.cost_source === 'verified_usage' ? '上游官方实测' : '目录标准估价',
        ((Number(r.reserved_usd_micros) || 0) / 1_000_000).toFixed(4),
        ((Number(r.settled_usd_micros) || 0) / 1_000_000).toFixed(4),
        r.workspace_id || '',
        r.key_track || 'default',
      ].map(escapeCsvCell).join(','))
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`
  }

  // --- Persistent Stateless Async Job Queue & Crash Self-Healing ---
  function recoverInterruptedJobsOnBoot() {
    const nowIso = new Date().toISOString()
    let recoveredJobs = 0
    let refundedLedgers = 0
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      recoveredJobs = Number(coreDb.prepare(`
        UPDATE generation_jobs
        SET status = 'failed',
            stage = '服务重启中断',
            error_message = '服务滚动升级或重启中断了在途请求，预冻结额度已自动全额退回，请重新提交。',
            updated_at = ?,
            finished_at = ?
        WHERE status IN ('queued', 'running')
      `).run(nowIso, nowIso).changes || 0)
      coreDb.exec('COMMIT')
    } catch {
      coreDb.exec('ROLLBACK')
    }

    const danglingLedgers = coreDb.prepare("SELECT id FROM usage_ledger WHERE status = 'reserved'").all()
    for (const row of danglingLedgers) {
      releaseLedger(row.id, 'server_boot_auto_refund')
      refundedLedgers += 1
    }
    return { recoveredJobs, refundedLedgers }
  }

  function mapJobRow(row) {
    if (!row) return null
    let result = null
    try { result = row.result_json ? JSON.parse(row.result_json) : null } catch { result = null }
    return {
      jobId: row.id,
      idempotencyKey: row.idempotency_key,
      userId: row.user_id,
      workspaceId: row.workspace_id || '',
      mode: row.mode,
      priority: Number(row.priority || 10),
      status: row.status,
      stage: row.stage,
      result,
      error: row.error_message || '',
      createdAt: row.created_at,
      finishedAt: row.finished_at || null,
    }
  }

  function createOrReusePersistentJob({ userId, workspaceId = '', idempotencyKey, mode = 'generate', priority = 10 }) {
    const idem = String(idempotencyKey || generateSortableId('idem')).trim()
    const existing = coreDb.prepare('SELECT * FROM generation_jobs WHERE user_id = ? AND idempotency_key = ?').get(userId, idem)
    if (existing) {
      return { job: mapJobRow(existing), created: false }
    }
    const id = generateSortableId('job')
    const nowIso = new Date().toISOString()
    coreDb.prepare(`
      INSERT INTO generation_jobs (
        id, idempotency_key, user_id, workspace_id, mode, priority, status, stage, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued', '排队调度中', ?, ?)
    `).run(id, idem, userId, String(workspaceId || ''), mode, Number(priority) || 10, nowIso, nowIso)
    return { job: mapJobRow(coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(id)), created: true }
  }

  function updatePersistentJob(jobId, { status, stage, result, error }) {
    const nowIso = new Date().toISOString()
    const isTerminal = status === 'succeeded' || status === 'failed'
    const row = coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(jobId)
    if (!row) return null
    coreDb.prepare(`
      UPDATE generation_jobs
      SET status = ?,
          stage = ?,
          result_json = ?,
          error_message = ?,
          updated_at = ?,
          finished_at = ?
      WHERE id = ?
    `).run(
      status || row.status,
      stage || row.stage,
      result !== undefined ? JSON.stringify(result) : row.result_json,
      error !== undefined ? String(error || '').slice(0, 500) : row.error_message,
      nowIso,
      isTerminal ? nowIso : row.finished_at,
      jobId,
    )
    return mapJobRow(coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(jobId))
  }

  function getPersistentJob(jobId, userId = '') {
    const row = coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(String(jobId || ''))
    if (!row) return null
    if (userId && row.user_id !== userId) return null
    return mapJobRow(row)
  }

  // --- Self-Serve Monetization: Activation / Credit Redemption Codes & Idempotent Payment Webhooks ---
  function sha256Code(rawCode) {
    const canonical = String(rawCode || '').trim().toUpperCase().replace(/[\s-]+/g, '')
    return crypto.createHash('sha256').update(`redeem:v1:${canonical}`).digest('hex')
  }

  function issueRedemptionCodes({ planTier = '', creditsMicros = 0, count = 1, maxUses = 1, validDays = 90, note = '', createdBy = 'superadmin' }) {
    const safeCount = Math.max(1, Math.min(50, Math.round(Number(count) || 1)))
    const safeCredits = Math.max(0, Math.round(Number(creditsMicros) || 0))
    const safeTier = ['pro', 'team', 'enterprise'].includes(planTier) ? planTier : ''
    if (!safeTier && safeCredits <= 0) {
      throw Object.assign(new Error('兑换码需至少包含套餐升级档位或充值算力金额。'), { status: 400 })
    }
    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const expiresAt = validDays > 0 ? new Date(now + validDays * 86400_000).toISOString() : null
    const prefix = (safeTier ? safeTier.toUpperCase().slice(0, 3) : 'CRD')
    const rawCodes = []

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const stmt = coreDb.prepare(`
        INSERT INTO redemption_codes (
          code_hash, code_hint, plan_tier, credits_micros, max_uses, used_count, note, expires_at, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      `)
      for (let i = 0; i < safeCount; i += 1) {
        const body = generateHighEntropyToken(12).toUpperCase()
        const formatted = `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`
        const hint = `${prefix}-••••-${body.slice(8, 12)}`
        stmt.run(
          sha256Code(formatted),
          hint,
          safeTier,
          safeCredits,
          Math.max(1, Math.round(Number(maxUses) || 1)),
          String(note || '').slice(0, 80),
          expiresAt,
          createdBy,
          nowIso,
        )
        rawCodes.push(formatted)
      }
      coreDb.exec('COMMIT')
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
    return { rawCodes, count: rawCodes.length, planTier: safeTier, creditsMicros: safeCredits, expiresAt }
  }

  function listRedemptionCodes() {
    return coreDb.prepare(`
      SELECT code_hint AS codeHint, plan_tier AS planTier, credits_micros AS creditsMicros,
             max_uses AS maxUses, used_count AS usedCount, note, expires_at AS expiresAt,
             revoked_at AS revokedAt, created_at AS createdAt
      FROM redemption_codes
      ORDER BY created_at DESC LIMIT 60
    `).all()
  }

  function redeemActivationCode({ code, workspaceId, userId }) {
    if (!workspaceId || !userId) {
      throw Object.assign(new Error('请先登录并选择要充值的空间。'), { status: 401 })
    }
    const hash = sha256Code(code)
    const nowIso = new Date().toISOString()

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const rec = coreDb.prepare('SELECT * FROM redemption_codes WHERE code_hash = ?').get(hash)
      if (!rec || rec.revoked_at) {
        throw Object.assign(new Error('兑换码无效或已被作废。'), { status: 400 })
      }
      if (rec.expires_at && Date.parse(rec.expires_at) <= Date.now()) {
        throw Object.assign(new Error('该兑换码已过期。'), { status: 400 })
      }
      if (Number(rec.used_count || 0) >= Number(rec.max_uses || 1)) {
        throw Object.assign(new Error('该兑换码已被使用完毕。'), { status: 400 })
      }
      if (coreDb.prepare('SELECT 1 FROM redemption_redemptions WHERE code_hash = ? AND workspace_id = ?').get(hash, workspaceId)) {
        throw Object.assign(new Error('当前空间已兑换过此激活码，不可重复使用。'), { status: 409 })
      }

      const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ? AND status = \'active\'').get(workspaceId)
      if (!ws) throw Object.assign(new Error('目标工作空间不存在或不可用。'), { status: 404 })

      const TIER_RANK = { seed: 0, pro: 1, team: 2, enterprise: 3 }
      const nextPlan = rec.plan_tier && (TIER_RANK[rec.plan_tier] || 0) > (TIER_RANK[ws.plan_tier] || 0)
        ? rec.plan_tier
        : ws.plan_tier
      const unlockWhiteLabel = ['pro', 'team', 'enterprise'].includes(nextPlan) ? 1 : ws.white_label_enabled
      const unlockTenantByok = ['team', 'enterprise'].includes(nextPlan) ? 1 : ws.allow_tenant_byok
      const clearSeedExp = nextPlan !== 'seed' ? null : ws.seed_expires_at
      const nextBalance = Number(ws.credit_balance_micros || 0) + Number(rec.credits_micros || 0)

      coreDb.prepare('UPDATE redemption_codes SET used_count = used_count + 1 WHERE code_hash = ?').run(hash)
      coreDb.prepare(`
        INSERT INTO redemption_redemptions (id, code_hash, workspace_id, user_id, redeemed_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(generateSortableId('rdm'), hash, workspaceId, userId, nowIso)

      coreDb.prepare(`
        UPDATE workspaces
        SET plan_tier = ?, credit_balance_micros = ?, seed_expires_at = ?,
            white_label_enabled = ?, allow_tenant_byok = ?, updated_at = ?
        WHERE id = ?
      `).run(nextPlan, nextBalance, clearSeedExp, unlockWhiteLabel, unlockTenantByok, nowIso, workspaceId)

      coreDb.exec('COMMIT')
      return {
        ok: true,
        addedCreditsMicros: Number(rec.credits_micros || 0),
        planTier: nextPlan,
        creditBalanceMicros: nextBalance,
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function applyIdempotentPaymentWebhook({ provider = 'stripe', externalEventId, workspaceId, amountCents = 0, currency = 'USD', creditsMicros = 0, planTier = '' }) {
    const extId = String(externalEventId || '').trim()
    if (!extId || !workspaceId) {
      throw Object.assign(new Error('支付回调缺少 externalEventId 或 workspaceId。'), { status: 400 })
    }
    const existing = coreDb.prepare('SELECT * FROM payment_events WHERE external_event_id = ?').get(extId)
    if (existing) {
      const ws = coreDb.prepare('SELECT credit_balance_micros, plan_tier FROM workspaces WHERE id = ?').get(workspaceId)
      return { ok: true, deduped: true, creditBalanceMicros: Number(ws?.credit_balance_micros || 0), planTier: ws?.plan_tier || '' }
    }

    const nowIso = new Date().toISOString()
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId)
      if (!ws) throw Object.assign(new Error('支付回调对应的空间不存在。'), { status: 404 })

      const safeCredits = Math.max(0, Math.round(Number(creditsMicros) || 0))
      const TIER_RANK = { seed: 0, pro: 1, team: 2, enterprise: 3 }
      const nextPlan = planTier && (TIER_RANK[planTier] || 0) > (TIER_RANK[ws.plan_tier] || 0) ? planTier : ws.plan_tier
      const unlockWhiteLabel = ['pro', 'team', 'enterprise'].includes(nextPlan) ? 1 : ws.white_label_enabled
      const unlockTenantByok = ['team', 'enterprise'].includes(nextPlan) ? 1 : ws.allow_tenant_byok
      const nextBalance = Number(ws.credit_balance_micros || 0) + safeCredits

      coreDb.prepare(`
        INSERT INTO payment_events (id, provider, external_event_id, workspace_id, amount_cents, currency, credits_micros, plan_tier, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(generateSortableId('pay'), String(provider).slice(0, 32), extId, workspaceId, Math.round(Number(amountCents) || 0), String(currency || 'USD').slice(0, 8), safeCredits, nextPlan, nowIso)

      coreDb.prepare(`
        UPDATE workspaces
        SET plan_tier = ?, credit_balance_micros = ?, seed_expires_at = ?,
            white_label_enabled = ?, allow_tenant_byok = ?, updated_at = ?
        WHERE id = ?
      `).run(nextPlan, nextBalance, nextPlan !== 'seed' ? null : ws.seed_expires_at, unlockWhiteLabel, unlockTenantByok, nowIso, workspaceId)

      coreDb.exec('COMMIT')
      return { ok: true, deduped: false, creditBalanceMicros: nextBalance, planTier: nextPlan }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function close() {
    try { coreDb.close() } catch {}
    try { telemetryDb.close() } catch {}
  }

  return {
    coreDb,
    telemetryDb,
    dataDir: root,
    getMeta,
    setMeta,
    getSystemSettings,
    updateSystemSettings,
    seedDemoDataIfAllowed,
    executeProductionCleanSlate,
    checkpointAll,
    reserveLedger,
    settleLedger,
    releaseLedger,
    listCustomModels,
    saveCustomModel,
    deleteCustomModel,
    createShareLink,
    getActiveShareLink,
    reportShareAbuse,
    setShareQuarantine,
    listFlaggedShares,
    markShareClientLocked,
    revokeShareLink,
    listShareLinks,
    recoverInterruptedJobsOnBoot,
    createOrReusePersistentJob,
    updatePersistentJob,
    getPersistentJob,
    issueRedemptionCodes,
    listRedemptionCodes,
    redeemActivationCode,
    applyIdempotentPaymentWebhook,
    recordBusinessEvent,
    recordOpsReach,
    recordSystemLog,
    getTodaySummary,
    queryFourLayerTelemetry,
    exportUsageLedgerCsv,
    close,
  }
}
