import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { installCatalog } from './sku-catalog.mjs'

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
    {
      version: 6,
      name: 'phase4e_3bucket_credits_margin_upstreams_templates',
      up: (db) => {
        if (!hasColumn(db, 'workspaces', 'promo_credits_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN promo_credits_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'workspaces', 'monthly_credits_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN monthly_credits_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'workspaces', 'topup_credits_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN topup_credits_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'workspaces', 'total_recharged_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN total_recharged_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'workspaces', 'total_promo_granted_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN total_promo_granted_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'workspaces', 'total_consumed_micros')) {
          db.exec('ALTER TABLE workspaces ADD COLUMN total_consumed_micros INTEGER NOT NULL DEFAULT 0')
        }

        // Backfill existing workspace balances into promo (for seed tier) or topup (for paid tiers)
        db.exec(`
          UPDATE workspaces
          SET promo_credits_micros = CASE WHEN plan_tier = 'seed' THEN credit_balance_micros ELSE 0 END,
              total_promo_granted_micros = CASE WHEN plan_tier = 'seed' THEN credit_balance_micros ELSE 0 END,
              topup_credits_micros = CASE WHEN plan_tier != 'seed' THEN credit_balance_micros ELSE 0 END,
              total_recharged_micros = CASE WHEN plan_tier != 'seed' THEN credit_balance_micros ELSE 0 END
          WHERE promo_credits_micros = 0 AND monthly_credits_micros = 0 AND topup_credits_micros = 0 AND credit_balance_micros > 0
        `)

        if (!hasColumn(db, 'usage_ledger', 'upstream_cost_micros')) {
          db.exec('ALTER TABLE usage_ledger ADD COLUMN upstream_cost_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'usage_ledger', 'deducted_promo_micros')) {
          db.exec('ALTER TABLE usage_ledger ADD COLUMN deducted_promo_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'usage_ledger', 'deducted_monthly_micros')) {
          db.exec('ALTER TABLE usage_ledger ADD COLUMN deducted_monthly_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'usage_ledger', 'deducted_topup_micros')) {
          db.exec('ALTER TABLE usage_ledger ADD COLUMN deducted_topup_micros INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'usage_ledger', 'gateway_id')) {
          db.exec("ALTER TABLE usage_ledger ADD COLUMN gateway_id TEXT NOT NULL DEFAULT ''")
        }

        if (!hasColumn(db, 'redemption_codes', 'credit_bucket')) {
          db.exec("ALTER TABLE redemption_codes ADD COLUMN credit_bucket TEXT NOT NULL DEFAULT 'topup'")
        }

        db.exec(`
          CREATE TABLE IF NOT EXISTS credit_transactions (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            user_id TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL,
            bucket TEXT NOT NULL DEFAULT 'topup',
            delta_micros INTEGER NOT NULL,
            balance_after_micros INTEGER NOT NULL,
            plan_tier_after TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            ref_id TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_credit_tx_ws_time ON credit_transactions(workspace_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS upstream_gateways (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            provider TEXT NOT NULL DEFAULT 'azure-openai',
            base_url TEXT NOT NULL,
            encrypted_api_key TEXT NOT NULL,
            api_version TEXT NOT NULL DEFAULT '',
            auth_header TEXT NOT NULL DEFAULT '',
            model_override TEXT NOT NULL DEFAULT '',
            supported_models_json TEXT NOT NULL DEFAULT '[]',
            priority INTEGER NOT NULL DEFAULT 10,
            max_concurrency INTEGER NOT NULL DEFAULT 8,
            enabled INTEGER NOT NULL DEFAULT 1,
            is_foundry_guard INTEGER NOT NULL DEFAULT 0,
            cooldown_until TEXT,
            total_calls INTEGER NOT NULL DEFAULT 0,
            success_calls INTEGER NOT NULL DEFAULT 0,
            error_429_count INTEGER NOT NULL DEFAULT 0,
            error_5xx_count INTEGER NOT NULL DEFAULT 0,
            failover_rescues INTEGER NOT NULL DEFAULT 0,
            last_status_code INTEGER NOT NULL DEFAULT 0,
            last_latency_ms INTEGER NOT NULL DEFAULT 0,
            last_error TEXT NOT NULL DEFAULT '',
            last_used_at TEXT,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_upstream_gateways_prio ON upstream_gateways(enabled DESC, priority ASC);

          CREATE TABLE IF NOT EXISTS user_templates (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL DEFAULT '',
            owner_user_id TEXT NOT NULL,
            visibility TEXT NOT NULL DEFAULT 'private',
            name TEXT NOT NULL,
            workflow TEXT NOT NULL DEFAULT 'generate',
            template_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_user_templates_ws ON user_templates(workspace_id, owner_user_id, updated_at DESC);
        `)
      },
    },
    {
      version: 7,
      name: 'delivery_evidence_and_job_errors',
      up: (db) => {
        // For new generations image_count is the delivered count read by existing reports.
        // NULL requested_image_count means legacy evidence: never guess what was delivered.
        for (const field of ['requested_image_count', 'returned_image_count', 'billable_image_count']) {
          if (!hasColumn(db, 'usage_ledger', field)) db.exec(`ALTER TABLE usage_ledger ADD COLUMN ${field} INTEGER`)
        }
        if (!hasColumn(db, 'generation_jobs', 'error_code')) {
          db.exec("ALTER TABLE generation_jobs ADD COLUMN error_code TEXT NOT NULL DEFAULT ''")
        }
      },
    },
    {
      version: 8,
      name: 'project_job_recovery',
      up(db) {
        db.exec(`ALTER TABLE generation_jobs ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
          CREATE INDEX idx_jobs_project ON generation_jobs(user_id, workspace_id, project_id, created_at DESC, id DESC);`)
      },
    },
    {
      version: 9, name: 'workspace_service_periods',
      up(db) {
        db.exec(`CREATE TABLE service_periods (
          id INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL, order_id TEXT NOT NULL UNIQUE,
          days INTEGER NOT NULL, grace_days INTEGER NOT NULL, ends_at INTEGER NOT NULL, grace_until INTEGER NOT NULL,
          actor TEXT NOT NULL, created_at INTEGER NOT NULL);
          CREATE INDEX idx_periods_workspace ON service_periods(workspace_id, id DESC);`)
      },
    },
    {
      version: 10, name: 'desktop_license_orders',
      up(db) {
        db.exec(`CREATE TABLE desktop_orders (
          id TEXT PRIMARY KEY, subject TEXT NOT NULL, edition TEXT NOT NULL, expires_at TEXT,
          state TEXT NOT NULL, previous TEXT NOT NULL, kind TEXT NOT NULL, seats INTEGER NOT NULL,
          actor TEXT NOT NULL, created_at INTEGER NOT NULL, envelope TEXT);
          CREATE INDEX idx_order_previous ON desktop_orders(previous);`)
      },
    },
    {
      version: 11, name: 'device_seats_and_billing_agreements',
      up(db) {
        db.exec(`CREATE TABLE activation_codes (
          order_id TEXT PRIMARY KEY REFERENCES desktop_orders(id), digest TEXT NOT NULL UNIQUE, until_ms INTEGER NOT NULL);
          CREATE TABLE desktop_devices (
          id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES desktop_orders(id), digest TEXT UNIQUE NOT NULL,
          linked_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
          CREATE INDEX idx_devices_order ON desktop_devices(order_id);
          CREATE TABLE billing_agreements (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), provider TEXT NOT NULL,
          amount_cents INTEGER NOT NULL, currency TEXT NOT NULL, days INTEGER NOT NULL, state TEXT NOT NULL,
          actor TEXT NOT NULL, created_at INTEGER NOT NULL);
          CREATE UNIQUE INDEX idx_active_agreement ON billing_agreements(workspace_id) WHERE state='active';
          CREATE TABLE billing_receipts (
          agreement_id TEXT NOT NULL REFERENCES billing_agreements(id), cycle INTEGER NOT NULL,
          provider TEXT NOT NULL, invoice TEXT NOT NULL, event TEXT NOT NULL, paid_at INTEGER NOT NULL,
          PRIMARY KEY(agreement_id,cycle), UNIQUE(provider,invoice), UNIQUE(provider,event));`)
      },
    },
    {
      version: 12, name: 'project_file_retention',
      up(db) {
        db.exec(`CREATE TABLE project_files (
          project_id TEXT NOT NULL REFERENCES web_projects(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('original','package')), hash TEXT NOT NULL,
          bytes INTEGER NOT NULL, payload BLOB NOT NULL, created_at TEXT NOT NULL,
          PRIMARY KEY(project_id,kind,hash));`)
      },
    },
    { version: 13, name: 'workspace_product_catalog', up: installCatalog },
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

    CREATE TABLE IF NOT EXISTS telemetry_request_traces (
      trace_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT '',
      workspace_name TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      workflow TEXT NOT NULL DEFAULT 'generate',
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      gateway_id TEXT NOT NULL DEFAULT '',
      gateway_name TEXT NOT NULL DEFAULT '',
      failover_attempts INTEGER NOT NULL DEFAULT 0,
      billing_source TEXT NOT NULL DEFAULT 'platform',
      prompt_excerpt TEXT NOT NULL DEFAULT '',
      size TEXT NOT NULL DEFAULT '',
      quality TEXT NOT NULL DEFAULT '',
      image_count INTEGER NOT NULL DEFAULT 1,
      status_code INTEGER NOT NULL DEFAULT 200,
      status_category TEXT NOT NULL DEFAULT 'ok',
      error_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER NOT NULL DEFAULT 0,
      upstream_cost_micros INTEGER NOT NULL DEFAULT 0,
      retail_charged_micros INTEGER NOT NULL DEFAULT 0,
      client_device TEXT NOT NULL DEFAULT 'desktop',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tel_traces_cursor ON telemetry_request_traces(created_at DESC, trace_id DESC);
    CREATE INDEX IF NOT EXISTS idx_tel_traces_cat_cursor ON telemetry_request_traces(status_category, created_at DESC, trace_id DESC);
    CREATE INDEX IF NOT EXISTS idx_tel_traces_ws ON telemetry_request_traces(workspace_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_otp_deliveries (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      masked_target TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT 'login',
      status TEXT NOT NULL DEFAULT 'sent',
      message_id TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER NOT NULL DEFAULT 0,
      ip_hint TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tel_otp_time ON telemetry_otp_deliveries(created_at DESC);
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
  const dbDriver = 'sqlite-wal'
  const assetDriver = ['ENDPOINT', 'BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'].every(key => env[`R2_${key}`] || env[`S3_${key}`])
    ? 'cloudflare-r2' : 'local-cas'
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

  function bumpMetaRevision(key) {
    const curr = Math.max(1, Number(getMeta(key, '1')) || 1)
    const next = curr + 1
    setMeta(key, next)
    return next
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
      seedTrialCreditsMicros: Math.max(0, Number(getMeta('seed_trial_credits_micros', '300000')) || 0),
      seedTrialValidDays: Math.max(1, Math.min(365, Number(getMeta('seed_trial_valid_days', '30')) || 30)),
      ratesRevision: Math.max(1, Number(getMeta('rates_revision', '1')) || 1),
      configRevision: Math.max(1, Number(getMeta('config_revision', '1')) || 1),
      brandSettings: (() => {
        try { return JSON.parse(getMeta('brand_settings', 'null')) } catch { return null }
      })(),
      rateOverrides: (() => {
        try { return JSON.parse(getMeta('model_rate_overrides', '{}')) || {} } catch { return {} }
      })(),
      creditRateOverrides: (() => {
        try { return JSON.parse(getMeta('model_credit_rate_overrides', '{}')) || {} } catch { return {} }
      })(),
    }
  }

  function updateSystemSettings(patch = {}) {
    let touchedRates = false
    if (patch.allowByok !== undefined) setMeta('allow_byok', patch.allowByok ? '1' : '0')
    if (patch.singlePeakWarnMicros !== undefined) setMeta('single_peak_warn_micros', Math.max(0, Math.round(Number(patch.singlePeakWarnMicros) || 0)))
    if (patch.dailyBudgetMicros !== undefined) setMeta('daily_budget_micros', Math.max(0, Math.round(Number(patch.dailyBudgetMicros) || 0)))
    if (patch.monthlyBudgetMicros !== undefined) setMeta('monthly_budget_micros', Math.max(0, Math.round(Number(patch.monthlyBudgetMicros) || 0)))
    if (patch.defaultUserQuotaMicros !== undefined) setMeta('default_user_quota_micros', Math.max(0, Math.round(Number(patch.defaultUserQuotaMicros) || 0)))
    if (patch.platformRetailMultiplier !== undefined) {
      const mult = Math.max(1.0, Math.min(5.0, Number(patch.platformRetailMultiplier) || 1.0))
      setMeta('platform_retail_multiplier', mult.toFixed(2))
      touchedRates = true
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
      touchedRates = true
    }
    if (patch.creditRateOverrides !== undefined && patch.creditRateOverrides && typeof patch.creditRateOverrides === 'object') {
      const cleanCreditRates = {}
      for (const [k, v] of Object.entries(patch.creditRateOverrides)) {
        const key = String(k || '').trim().slice(0, 80)
        const num = Number(v)
        if (key && Number.isFinite(num) && num >= 0 && num <= 100_000_000) {
          cleanCreditRates[key] = Math.round(num)
        }
      }
      setMeta('model_credit_rate_overrides', JSON.stringify(cleanCreditRates))
      touchedRates = true
    }
    if (touchedRates) bumpMetaRevision('rates_revision')
    bumpMetaRevision('config_revision')
    return getSystemSettings()
  }

  function getInstalledDevices(userId = '') {
    const uid = String(userId || '').trim()
    if (!uid) return []
    try {
      const arr = JSON.parse(getMeta(`installed_dev:${uid}`, '[]'))
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  function recordInstalledDevice(userId = '', osKey = '') {
    const uid = String(userId || '').trim()
    const cleanOs = String(osKey || '').trim().toLowerCase().slice(0, 24)
    if (!uid || !['ios', 'android', 'mac', 'win', 'linux'].includes(cleanOs)) {
      return getInstalledDevices(uid)
    }
    const existing = new Set(getInstalledDevices(uid))
    existing.add(cleanOs)
    const next = [...existing]
    setMeta(`installed_dev:${uid}`, JSON.stringify(next))
    return next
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
    const flushed = [coreDb, telemetryDb].map(db => db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get())
    const check = coreDb.prepare('PRAGMA quick_check').get()
    const ok = flushed.every(result => result.busy === 0) && check?.quick_check === 'ok' &&
      telemetryDb.prepare('PRAGMA quick_check').get()?.quick_check === 'ok'
    return { ok, quickCheck: check?.quick_check || 'unknown', at: new Date().toISOString() }
  }

  function monthStartIso(now = new Date()) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  }

  function dayStartIso(now = new Date()) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
  }

  // Reconciles 3 credit buckets (`promo` -> `monthly` -> `topup`) with `credit_balance_micros`
  // so legacy or direct updates never drift from the bucket sum.
  function normalizeWorkspaceBuckets(wsRow) {
    const total = Math.max(0, Math.round(Number(wsRow?.credit_balance_micros || 0)))
    let promo = Math.max(0, Math.round(Number(wsRow?.promo_credits_micros || 0)))
    let monthly = Math.max(0, Math.round(Number(wsRow?.monthly_credits_micros || 0)))
    let topup = Math.max(0, Math.round(Number(wsRow?.topup_credits_micros || 0)))
    const sum = promo + monthly + topup
    if (sum < total) {
      const diff = total - sum
      if (wsRow?.plan_tier === 'seed' && sum === 0) {
        promo += diff
      } else {
        topup += diff
      }
    } else if (sum > total) {
      let excess = sum - total
      const cutPromo = Math.min(promo, excess)
      promo -= cutPromo
      excess -= cutPromo
      const cutMonthly = Math.min(monthly, excess)
      monthly -= cutMonthly
      excess -= cutMonthly
      topup = Math.max(0, topup - excess)
    }
    return { promo, monthly, topup, total: promo + monthly + topup }
  }

  function deductWaterfallFromBuckets(buckets, amountMicros) {
    let rem = Math.max(0, Math.round(Number(amountMicros) || 0))
    const fromPromo = Math.min(buckets.promo, rem)
    rem -= fromPromo
    const fromMonthly = Math.min(buckets.monthly, rem)
    rem -= fromMonthly
    const fromTopup = Math.min(buckets.topup, rem)
    rem -= fromTopup
    const nextPromo = buckets.promo - fromPromo
    const nextMonthly = buckets.monthly - fromMonthly
    const nextTopup = buckets.topup - fromTopup
    return {
      deducted: fromPromo + fromMonthly + fromTopup,
      fromPromo,
      fromMonthly,
      fromTopup,
      nextBuckets: {
        promo: nextPromo,
        monthly: nextMonthly,
        topup: nextTopup,
        total: nextPromo + nextMonthly + nextTopup,
      },
    }
  }

  // --- Immutable Usage Ledger (3-Bucket Waterfall Reserve -> Settle / Release) ---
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
    trackDelivery = false,
    size = '1024x1024',
    quality = 'auto',
    reservedMicros = 0,
    userQuotaMicros = 0,
  }) {
    const idem = String(idempotencyKey || generateSortableId('idem')).trim()
    const existing = coreDb.prepare('SELECT * FROM usage_ledger WHERE idempotency_key = ?').get(idem)
    if (existing) {
      if (trackDelivery) throw Object.assign(new Error('原请求已有账单，请核对原任务，未再次调用模型。'), { status: 409 })
      return existing
    }

    const settings = getSystemSettings()
    const now = new Date()
    const nowIso = now.toISOString()
    const safeMicros = Math.max(0, Math.round(Number(reservedMicros) || 0))
    const safeMult = Math.max(1.0, Number(retailMultiplier) || 1.0)
    let walletDeducted = 0
    let deductedPromo = 0
    let deductedMonthly = 0
    let deductedTopup = 0

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      // SaaS Workspace Credit Wallet (3-Bucket Waterfall: Promo -> Monthly -> Topup) + Member Monthly Cap
      if (workspaceId && deductWorkspaceWallet && billingSource === 'platform') {
        const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId)
        if (!ws || ws.status !== 'active') {
          throw Object.assign(new Error('当前工作空间不可用或已被冻结。'), { status: 403 })
        }
        if (ws.allow_platform_pool === 0) {
          throw Object.assign(new Error('当前空间未启用平台算力池，请切换为空间 BYOK 或联系管理员开启。'), { status: 403 })
        }
        const buckets = normalizeWorkspaceBuckets(ws)
        if (ws.plan_tier === 'seed' && ws.seed_expires_at && Date.parse(ws.seed_expires_at) <= now.getTime() && buckets.topup <= 0 && buckets.monthly <= 0) {
          throw Object.assign(new Error('创世种子体验算力礼金已到期，请升级空间套餐或充值算力包后继续使用。'), { status: 402 })
        }
        // If seed promo expired, zero out usable promo bucket before checking sufficiency
        if (ws.seed_expires_at && Date.parse(ws.seed_expires_at) <= now.getTime() && buckets.promo > 0) {
          buckets.promo = 0
          buckets.total = buckets.monthly + buckets.topup
        }
        if (buckets.total < safeMicros) {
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
        const split = deductWaterfallFromBuckets(buckets, safeMicros)
        coreDb.prepare(`
          UPDATE workspaces
          SET credit_balance_micros = ?,
              promo_credits_micros = ?,
              monthly_credits_micros = ?,
              topup_credits_micros = ?,
              updated_at = ?
          WHERE id = ?
        `).run(
          split.nextBuckets.total,
          split.nextBuckets.promo,
          split.nextBuckets.monthly,
          split.nextBuckets.topup,
          nowIso,
          workspaceId,
        )
        walletDeducted = split.deducted
        deductedPromo = split.fromPromo
        deductedMonthly = split.fromMonthly
        deductedTopup = split.fromTopup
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
          deducted_promo_micros, deducted_monthly_micros, deducted_topup_micros,
          status, provider, model, workflow, image_count, requested_image_count, size, quality,
          reserved_usd_micros, settled_usd_micros, upstream_cost_micros, cost_source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'declared_estimate', ?)
      `).run(
        id, idem, traceId, userId, String(workspaceId || ''), billingSource, String(keyTrack || billingSource), safeMult, walletDeducted,
        deductedPromo, deductedMonthly, deductedTopup,
        provider, model, workflow, trackDelivery ? 0 : Math.max(1, Number(imageCount) || 1),
        trackDelivery ? imageCount : null,
        size || '1024x1024', quality || 'auto', safeMicros, nowIso,
      )
      coreDb.exec('COMMIT')
      return coreDb.prepare('SELECT * FROM usage_ledger WHERE id = ?').get(id)
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function settleLedger(ledgerId, {
    settledMicros = 0, upstreamCostMicros = null, gatewayId = '', costSource = 'declared_estimate',
    usageSummary = null, delivery = null, jobId = '', outcome = null,
  } = {}) {
    const safeCostSource = costSource === 'verified_usage' ? 'verified_usage' : 'declared_estimate'
    if (!Number.isSafeInteger(settledMicros) || settledMicros < 0) throw new Error('结算金额无效。')
    const safeMicros = settledMicros
    const nowIso = new Date().toISOString()
    // Serialize the receipt (including inline PNGs) before taking the SQLite write lock.
    const receiptJson = jobId ? JSON.stringify(outcome) : null

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const existing = coreDb.prepare("SELECT * FROM usage_ledger WHERE id = ? AND status = 'reserved'").get(ledgerId)
      if (!existing && (jobId || delivery)) throw new Error('请求已结算或预留已释放。')
      if (existing) {
        const platform = existing.billing_source === 'platform'
        if (platform && safeMicros > existing.reserved_usd_micros) throw new Error('平台结算不得超过预留金额。')
        if (existing.requested_image_count !== null) {
          const { requestedCount, returnedCount, deliveredCount, billableCount } = delivery || {}
          if (requestedCount !== existing.requested_image_count ||
              !Number.isSafeInteger(returnedCount) || !Number.isSafeInteger(deliveredCount) ||
              deliveredCount < 1 || deliveredCount > Math.min(requestedCount, returnedCount) ||
              billableCount !== (platform && safeMicros > 0 ? deliveredCount : 0)) {
            throw new Error('交付数量无效，不能结算。')
          }
          if (platform && safeMicros !== (existing.reserved_usd_micros / requestedCount) * deliveredCount) {
            throw new Error('实扣与交付张数及预留单价不符。')
          }
          if ((platform && !jobId) || (jobId && (
            outcome?.jobId !== jobId || outcome?.images?.length !== deliveredCount ||
            outcome?.delivery?.deliveredCount !== deliveredCount || outcome?.cost?.micros !== safeMicros ||
            outcome?.cost?.chargedMicros !== (platform ? safeMicros : 0)
          ))) {
            throw new Error('缺少可保存的交付结果。')
          }
        }
        const mult = Math.max(1.0, Number(existing.retail_multiplier) || 1.0)
        const resolvedUpstreamCost = existing.billing_source === 'platform'
          ? (upstreamCostMicros !== null && upstreamCostMicros !== undefined
              ? Math.max(0, Math.round(Number(upstreamCostMicros) || 0))
              : Math.round(safeMicros / mult))
          : 0

        let finalWalletDeducted = Number(existing.wallet_deducted_micros || 0)
        let finalPromo = Number(existing.deducted_promo_micros || 0)
        let finalMonthly = Number(existing.deducted_monthly_micros || 0)
        let finalTopup = Number(existing.deducted_topup_micros || 0)

        if (existing.workspace_id && finalWalletDeducted > 0) {
          const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(existing.workspace_id)
          if (!ws || safeMicros > finalWalletDeducted) throw new Error('钱包预留与账单不符，不能结算。')
          const buckets = normalizeWorkspaceBuckets(ws)
          const delta = safeMicros - finalWalletDeducted
          if (delta < 0) {
            // Reverse-waterfall refund: protect permanent paid `topup` first, then `monthly`, then `promo`!
            let refundRem = Math.abs(delta)
            const refTopup = Math.min(finalTopup, refundRem)
            refundRem -= refTopup
            const refMonthly = Math.min(finalMonthly, refundRem)
            refundRem -= refMonthly
            const refPromo = Math.min(finalPromo, refundRem)

            finalTopup -= refTopup
            finalMonthly -= refMonthly
            finalPromo -= refPromo
            finalWalletDeducted = finalPromo + finalMonthly + finalTopup

            const nextPromo = buckets.promo + refPromo
            const nextMonthly = buckets.monthly + refMonthly
            const nextTopup = buckets.topup + refTopup
            const nextTotal = nextPromo + nextMonthly + nextTopup
            coreDb.prepare(`
              UPDATE workspaces
              SET credit_balance_micros = ?,
                  promo_credits_micros = ?,
                  monthly_credits_micros = ?,
                  topup_credits_micros = ?,
                  total_consumed_micros = total_consumed_micros + ?,
                  updated_at = ?
              WHERE id = ?
            `).run(nextTotal, nextPromo, nextMonthly, nextTopup, finalWalletDeducted, nowIso, existing.workspace_id)
          } else {
            coreDb.prepare(`
              UPDATE workspaces
              SET total_consumed_micros = total_consumed_micros + ?,
                  updated_at = ?
              WHERE id = ?
            `).run(finalWalletDeducted, nowIso, existing.workspace_id)
          }
        }
        coreDb.prepare(`
          UPDATE usage_ledger
          SET status = 'settled',
              image_count = ?, returned_image_count = ?, billable_image_count = ?,
              settled_usd_micros = ?,
              upstream_cost_micros = ?,
              wallet_deducted_micros = ?,
              deducted_promo_micros = ?,
              deducted_monthly_micros = ?,
              deducted_topup_micros = ?,
              gateway_id = ?,
              cost_source = ?,
              usage_json = ?,
              settled_at = ?
          WHERE id = ? AND status = 'reserved'
        `).run(
          delivery?.deliveredCount ?? existing.image_count, delivery?.returnedCount ?? null, delivery?.billableCount ?? null,
          safeMicros,
          resolvedUpstreamCost,
          finalWalletDeducted,
          finalPromo,
          finalMonthly,
          finalTopup,
          String(gatewayId || ''),
          safeCostSource,
          JSON.stringify(usageSummary || {}),
          nowIso,
          ledgerId,
        )
        if (jobId) {
          const stage = delivery.partial ? `部分完成 · 已交付 ${delivery.deliveredCount}/${delivery.requestedCount} 张` : '已完成'
          const saved = coreDb.prepare(`
            UPDATE generation_jobs SET status = 'succeeded', stage = ?, result_json = ?,
              error_message = '', error_code = '', updated_at = ?, finished_at = ?
            WHERE id = ? AND user_id = ? AND workspace_id = ? AND idempotency_key = ?
              AND status IN ('queued','running')
          `).run(stage, receiptJson, nowIso, nowIso, jobId, existing.user_id, existing.workspace_id, existing.idempotency_key)
          if (saved.changes !== 1) throw new Error('交付结果未保存，任务与预留记录不匹配。')
        }
      }
      const settled = coreDb.prepare('SELECT * FROM usage_ledger WHERE id = ?').get(ledgerId)
      coreDb.exec('COMMIT')
      return settled
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function releaseLedger(ledgerId, reason = 'upstream_failed', {
    returnedCount = null, upstreamCostMicros = 0, costSource = 'declared_estimate', gatewayId = '', usageSummary = null,
  } = {}) {
    const nowIso = new Date().toISOString()
    coreDb.exec('SAVEPOINT release_ledger')
    try {
      const existing = coreDb.prepare("SELECT * FROM usage_ledger WHERE id = ? AND status = 'reserved'").get(ledgerId)
      if (existing) {
        const refund = Number(existing.wallet_deducted_micros || 0)
        if (existing.workspace_id && refund > 0) {
          const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(existing.workspace_id)
          if (!ws) throw new Error('找不到原钱包，预留待核对。')
          const buckets = normalizeWorkspaceBuckets(ws)
          const refPromo = Number(existing.deducted_promo_micros || 0)
          const refMonthly = Number(existing.deducted_monthly_micros || 0)
          const refTopup = Number(existing.deducted_topup_micros || 0)
          const sumBuckets = refPromo + refMonthly + refTopup
          const extraTopup = sumBuckets === refund ? 0 : Math.max(0, refund - sumBuckets)
          const nextPromo = buckets.promo + refPromo
          const nextMonthly = buckets.monthly + refMonthly
          const nextTopup = buckets.topup + refTopup + extraTopup
          coreDb.prepare(`
            UPDATE workspaces
            SET credit_balance_micros = ?,
                promo_credits_micros = ?,
                monthly_credits_micros = ?,
                topup_credits_micros = ?,
                updated_at = ?
            WHERE id = ?
          `).run(nextPromo + nextMonthly + nextTopup, nextPromo, nextMonthly, nextTopup, nowIso, existing.workspace_id)
        }
        coreDb.prepare(`
          UPDATE usage_ledger
          SET status = 'released',
              image_count = CASE WHEN requested_image_count IS NULL THEN image_count ELSE 0 END,
              returned_image_count = ?,
              billable_image_count = CASE WHEN requested_image_count IS NULL THEN NULL ELSE 0 END,
              settled_usd_micros = 0,
              upstream_cost_micros = ?, cost_source = ?, gateway_id = ?, usage_json = ?,
              wallet_deducted_micros = 0,
              deducted_promo_micros = 0,
              deducted_monthly_micros = 0,
              deducted_topup_micros = 0,
              release_reason = ?,
              settled_at = ?
          WHERE id = ? AND status = 'reserved'
        `).run(
          returnedCount, existing.billing_source === 'platform' ? upstreamCostMicros : 0,
          costSource === 'verified_usage' ? 'verified_usage' : 'declared_estimate',
          gatewayId, JSON.stringify(usageSummary || {}), String(reason || '').slice(0, 200), nowIso, ledgerId,
        )
      }
      coreDb.exec('RELEASE release_ledger')
    } catch (err) {
      coreDb.exec('ROLLBACK TO release_ledger; RELEASE release_ledger')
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
    bumpMetaRevision('rates_revision')
    bumpMetaRevision('config_revision')
    return listCustomModels()
  }

  function deleteCustomModel(modelId) {
    coreDb.prepare('DELETE FROM custom_models WHERE id = ?').run(String(modelId || '').trim())
    bumpMetaRevision('rates_revision')
    bumpMetaRevision('config_revision')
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

  function listFlaggedShares({ limit = 50, offset = 0 } = {}) {
    return coreDb.prepare(`
      SELECT token, title, owner_user_id AS ownerUserId, workspace_id AS workspaceId,
             reported_count AS reportedCount, quarantined_at AS quarantinedAt,
             quarantine_reason AS quarantineReason, view_count AS viewCount, created_at AS createdAt
      FROM share_links
      WHERE (reported_count > 0 OR quarantined_at IS NOT NULL) AND revoked_at IS NULL
      ORDER BY reported_count DESC, created_at DESC, token DESC LIMIT ? OFFSET ?
    `).all(Math.max(1, Math.min(100, Math.floor(Number(limit) || 50))), Math.max(0, Math.floor(Number(offset) || 0)))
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
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source != 'byok' THEN settled_usd_micros ELSE 0 END), 0) AS todayMicros,
        COALESCE(SUM(CASE WHEN status = 'reserved' AND billing_source != 'byok' THEN reserved_usd_micros ELSE 0 END), 0) AS reservedMicros,
        COALESCE(MAX(CASE WHEN status = 'settled' AND billing_source != 'byok' THEN settled_usd_micros ELSE 0 END), 0) AS maxSinglePeakMicros
      FROM usage_ledger
      WHERE created_at >= ? ${extraWhere}
    `).get(...paramsDay)

    const monthRow = coreDb.prepare(`
      SELECT COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS monthMicros,
        COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_usd_micros ELSE 0 END), 0) AS monthReservedMicros
      FROM usage_ledger
      WHERE created_at >= ? AND billing_source != 'byok' ${extraWhere}
    `).get(...paramsMonth)

    const wsRow = workspaceId
      ? coreDb.prepare(`
          SELECT credit_balance_micros, promo_credits_micros, monthly_credits_micros, topup_credits_micros,
                 total_recharged_micros, total_promo_granted_micros, total_consumed_micros,
                 plan_tier, seed_expires_at
          FROM workspaces WHERE id = ?
        `).get(workspaceId)
      : null

    let wsWallet = {}
    if (wsRow) {
      const buckets = normalizeWorkspaceBuckets(wsRow)
      const totalInflow = Math.max(
        buckets.total,
        Number(wsRow.total_recharged_micros || 0) + Number(wsRow.total_promo_granted_micros || 0),
      )
      const lowThreshold = totalInflow > 0 ? Math.max(200_000, Math.round(totalInflow * 0.15)) : 200_000
      wsWallet = {
        workspaceBalanceMicros: buckets.total,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
        totalRechargedMicros: Number(wsRow.total_recharged_micros || 0),
        totalPromoGrantedMicros: Number(wsRow.total_promo_granted_micros || 0),
        totalConsumedMicros: Number(wsRow.total_consumed_micros || 0),
        lowBalanceAlert: buckets.total <= lowThreshold,
        workspacePlanTier: wsRow.plan_tier,
        seedExpiresAt: wsRow.seed_expires_at || null,
      }
    }

    return {
      completedCount: Number(dayRow?.completedCount || 0),
      imageCount: Number(dayRow?.imageCount || 0),
      todayMicros: Number(dayRow?.todayMicros || 0),
      reservedMicros: Number(dayRow?.reservedMicros || 0),
      monthMicros: Number(monthRow?.monthMicros || 0),
      monthReservedMicros: Number(monthRow?.monthReservedMicros || 0),
      maxSinglePeakMicros: Number(dayRow?.maxSinglePeakMicros || 0),
      dailyBudgetMicros: settings.dailyBudgetMicros,
      monthlyBudgetMicros: settings.monthlyBudgetMicros,
      singlePeakWarnMicros: settings.singlePeakWarnMicros,
      ...wsWallet,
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
        COALESCE(MAX(CASE WHEN status = 'settled' THEN settled_usd_micros ELSE 0 END), 0) AS maxSinglePeakMicros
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
             requested_image_count AS requestedCount, returned_image_count AS returnedCount, billable_image_count AS billableCount,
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
                 image_count, requested_image_count, returned_image_count, billable_image_count, size, quality, reserved_usd_micros, settled_usd_micros,
                 cost_source, created_at, settled_at
          FROM usage_ledger
          WHERE created_at >= ? AND workspace_id = ?
          ORDER BY created_at DESC
          LIMIT 5000
        `).all(sinceIso, workspaceId)
      : coreDb.prepare(`
          SELECT id, trace_id, user_id, workspace_id, billing_source, key_track, status, provider, model, workflow,
                 image_count, requested_image_count, returned_image_count, billable_image_count, size, quality, reserved_usd_micros, settled_usd_micros,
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
      '交付张数(旧账为原值)',
      '尺寸',
      '质量',
      '成本核验类型',
      '预扣金额(USD)',
      '实结金额(USD)',
      '空间ID',
      '密钥轨道',
      '请求张数',
      '返回条目数',
      '平台计费张数',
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
        r.cost_source === 'verified_usage' ? '依据上游用量' : '目录标准估价',
        ((Number(r.reserved_usd_micros) || 0) / 1_000_000).toFixed(6),
        ((Number(r.settled_usd_micros) || 0) / 1_000_000).toFixed(6),
        r.workspace_id || '',
        r.key_track || 'default',
        r.requested_image_count ?? '未知',
        r.returned_image_count ?? '未知',
        r.billable_image_count ?? '未知',
      ].map(escapeCsvCell).join(','))
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`
  }

  // --- Persistent Stateless Async Job Queue & Crash Self-Healing ---
  function recoverInterruptedJobsOnBoot() {
    const nowIso = new Date().toISOString()
    let refundedLedgers = 0
    // Release first: a second interruption must never leave a completed-refund message
    // on a wallet which is still frozen. A settled pre-v7 job needs reconciliation.
    const danglingLedgers = coreDb.prepare("SELECT id FROM usage_ledger WHERE status = 'reserved'").all()
    for (const row of danglingLedgers) {
      if (releaseLedger(row.id, 'server_boot_auto_refund')?.status === 'released') refundedLedgers += 1
    }
    const recoveredJobs = Number(coreDb.prepare(`
      UPDATE generation_jobs AS j SET status = 'failed',
        stage = CASE WHEN l.status = 'settled' THEN '结算待核对' ELSE '服务重启中断' END,
        error_code = CASE WHEN l.status = 'settled' THEN 'RECONCILIATION_REQUIRED' ELSE 'INTERRUPTED' END,
        error_message = CASE
          WHEN l.status = 'settled' THEN '原任务已有结算记录，但结果未保存。请联系管理员核对，勿重复提交。'
          WHEN l.status = 'released' THEN '服务重启中断了生成，平台预留已释放。'
          ELSE '服务重启中断了排队任务，未发生平台结算。'
        END, updated_at = ?, finished_at = ?
      FROM (SELECT g.id AS job_id, u.status FROM generation_jobs g LEFT JOIN usage_ledger u
        ON u.idempotency_key = g.idempotency_key AND u.user_id = g.user_id AND u.workspace_id = g.workspace_id
        WHERE g.status IN ('queued', 'running')) AS l
      WHERE j.id = l.job_id
    `).run(nowIso, nowIso).changes)
    return { recoveredJobs, refundedLedgers }
  }

  function mapJobRow(row) {
    if (!row) return null
    let result = null
    try { result = row.result_json ? JSON.parse(row.result_json) : null } catch { result = null }
    return {
      jobId: row.id,
      projectId: row.project_id || '',
      idempotencyKey: row.idempotency_key,
      userId: row.user_id,
      workspaceId: row.workspace_id || '',
      mode: row.mode,
      priority: Number(row.priority || 10),
      status: row.status,
      stage: row.stage,
      result,
      error: row.error_message || '',
      errorCode: row.error_code || '',
      createdAt: row.created_at,
      finishedAt: row.finished_at || null,
    }
  }

  function createOrReusePersistentJob({ userId, workspaceId = '', idempotencyKey, mode = 'generate', priority = 10, projectId = '' }) {
    const idem = String(idempotencyKey || generateSortableId('idem')).trim()
    const existing = coreDb.prepare('SELECT * FROM generation_jobs WHERE user_id = ? AND idempotency_key = ?').get(userId, idem)
    if (typeof projectId !== 'string' || projectId.length > 160) throw Object.assign(new Error('项目编号无效'), { status: 400 })
    if (existing && (existing.workspace_id !== workspaceId || existing.mode !== mode || existing.project_id !== projectId)) {
      throw Object.assign(new Error('原任务所属空间或类型不同，未提交新任务。'), { status: 409 })
    }
    if (existing) {
      return { job: mapJobRow(existing), created: false }
    }
    const id = generateSortableId('job')
    const nowIso = new Date().toISOString()
    coreDb.prepare(`
      INSERT INTO generation_jobs (
        id, idempotency_key, user_id, workspace_id, mode, priority, status, stage, created_at, updated_at, project_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued', '排队调度中', ?, ?, ?)
    `).run(id, idem, userId, String(workspaceId || ''), mode, Number(priority) || 10, nowIso, nowIso, projectId)
    return { job: mapJobRow(coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(id)), created: true }
  }

  function updatePersistentJob(jobId, { status, stage, result, error, errorCode }) {
    const nowIso = new Date().toISOString()
    const isTerminal = status === 'succeeded' || status === 'failed'
    const row = coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(jobId)
    if (!row) return null
    if (row.status === 'succeeded' || row.status === 'failed') return mapJobRow(row)
    coreDb.prepare(`
      UPDATE generation_jobs
      SET status = ?,
          stage = ?,
          result_json = ?,
          error_message = ?,
          error_code = ?,
          updated_at = ?,
          finished_at = ?
      WHERE id = ?
    `).run(
      status || row.status,
      stage || row.stage,
      result !== undefined ? JSON.stringify(result) : row.result_json,
      error !== undefined ? String(error || '').slice(0, 500) : row.error_message,
      errorCode !== undefined ? String(errorCode || '').slice(0, 80) : row.error_code,
      nowIso,
      isTerminal ? nowIso : row.finished_at,
      jobId,
    )
    return mapJobRow(coreDb.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(jobId))
  }

  // List only lightweight metadata. Never transfer result blobs until specifically requested.
  function listPersistentJobs({ userId, workspaceId = '', projectId = '', key = '', offset = 0, status = '', includeNext = false }) {
    const filter = key ? 'idempotency_key = ?' : 'project_id = ?'
    const params = !key && ['failed', 'succeeded'].includes(status) ? [status] : []
    const stateFilter = params.length ? 'AND status = ?' : !key && status === 'active' ? `AND status IN ('running','queued')` : ''
    return coreDb.prepare(`SELECT id, project_id, idempotency_key, mode, status, stage, error_code, created_at, finished_at
      FROM generation_jobs WHERE user_id = ? AND workspace_id = ? AND ${filter} ${stateFilter}
      ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(userId, workspaceId, key || projectId, ...params, includeNext ? 31 : 30,
        Math.max(0, Math.floor(Number(offset) || 0))).map(row => ({
          jobId: row.id, projectId: row.project_id, idempotencyKey: row.idempotency_key, mode: row.mode,
          status: row.status, stage: row.stage, errorCode: row.error_code, createdAt: row.created_at, finishedAt: row.finished_at,
        }))
  }

  function cancelPersistentJob(jobId, userId, workspaceId = '') {
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const row = coreDb.prepare(`SELECT status, idempotency_key FROM generation_jobs
        WHERE id = ? AND user_id = ? AND workspace_id = ?`).get(jobId, userId, workspaceId)
      if (!row) throw Object.assign(new Error('未找到任务。'), { status: 404 })
      if (['running', 'queued'].includes(row.status)) {
        const ledger = coreDb.prepare(`SELECT id, status FROM usage_ledger
          WHERE user_id = ? AND workspace_id = ? AND idempotency_key = ?`).get(userId, workspaceId, row.idempotency_key)
        if (ledger?.status === 'settled') throw Object.assign(new Error('任务已结算，请先核对结果。'), { status: 409 })
        if (ledger?.status === 'reserved') releaseLedger(ledger.id, 'CANCELLED')
        updatePersistentJob(jobId, { status: 'failed', stage: '已停止', errorCode: 'CANCELLED',
          error: '任务已停止，未扣平台算力。自备密钥的供应商可能已计费。' })
      }
      coreDb.exec('COMMIT')
      return { stopped: row.status === 'queued' || row.status === 'running', previousStatus: row.status }
    } catch (error) {
      coreDb.exec('ROLLBACK')
      throw error
    }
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

  function issueRedemptionCodes({ planTier = '', creditsMicros = 0, creditBucket = 'topup', count = 1, maxUses = 1, validDays = 90, note = '', createdBy = 'superadmin' }) {
    const safeCount = Math.max(1, Math.min(50, Math.round(Number(count) || 1)))
    const safeCredits = Math.max(0, Math.round(Number(creditsMicros) || 0))
    const safeTier = ['pro', 'team', 'enterprise'].includes(planTier) ? planTier : ''
    const safeBucket = ['promo', 'monthly', 'topup'].includes(creditBucket) ? creditBucket : 'topup'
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
          code_hash, code_hint, plan_tier, credits_micros, credit_bucket, max_uses, used_count, note, expires_at, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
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
          safeBucket,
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
    return { rawCodes, count: rawCodes.length, planTier: safeTier, creditsMicros: safeCredits, creditBucket: safeBucket, expiresAt }
  }

  function listRedemptionCodes() {
    return coreDb.prepare(`
      SELECT code_hint AS codeHint, plan_tier AS planTier, credits_micros AS creditsMicros,
             credit_bucket AS creditBucket, max_uses AS maxUses, used_count AS usedCount, note, expires_at AS expiresAt,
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

      const buckets = normalizeWorkspaceBuckets(ws)
      const added = Math.max(0, Number(rec.credits_micros || 0))
      const bucket = ['promo', 'monthly', 'topup'].includes(rec.credit_bucket) ? rec.credit_bucket : 'topup'
      if (bucket === 'promo') buckets.promo += added
      else if (bucket === 'monthly') buckets.monthly += added
      else buckets.topup += added
      const nextBalance = buckets.promo + buckets.monthly + buckets.topup

      const TIER_RANK = { seed: 0, pro: 1, team: 2, enterprise: 3 }
      const nextPlan = rec.plan_tier && (TIER_RANK[rec.plan_tier] || 0) > (TIER_RANK[ws.plan_tier] || 0)
        ? rec.plan_tier
        : ws.plan_tier
      const unlockWhiteLabel = nextPlan === ws.plan_tier ? ws.white_label_enabled : Number(nextPlan === 'enterprise')
      const unlockTenantByok = ['team', 'enterprise'].includes(nextPlan) ? 1 : ws.allow_tenant_byok
      const clearSeedExp = nextPlan !== 'seed' ? null : ws.seed_expires_at

      coreDb.prepare('UPDATE redemption_codes SET used_count = used_count + 1 WHERE code_hash = ?').run(hash)
      const rdmId = generateSortableId('rdm')
      coreDb.prepare(`
        INSERT INTO redemption_redemptions (id, code_hash, workspace_id, user_id, redeemed_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(rdmId, hash, workspaceId, userId, nowIso)

      coreDb.prepare(`
        UPDATE workspaces
        SET plan_tier = ?,
            credit_balance_micros = ?,
            promo_credits_micros = ?,
            monthly_credits_micros = ?,
            topup_credits_micros = ?,
            total_recharged_micros = total_recharged_micros + ?,
            total_promo_granted_micros = total_promo_granted_micros + ?,
            seed_expires_at = ?,
            white_label_enabled = ?,
            allow_tenant_byok = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        nextPlan,
        nextBalance,
        buckets.promo,
        buckets.monthly,
        buckets.topup,
        bucket === 'promo' ? 0 : added,
        bucket === 'promo' ? added : 0,
        clearSeedExp,
        unlockWhiteLabel,
        unlockTenantByok,
        nowIso,
        workspaceId,
      )

      coreDb.prepare(`
        INSERT INTO credit_transactions (
          id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
        ) VALUES (?, ?, ?, 'redeem_code', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        generateSortableId('ctx'),
        workspaceId,
        userId,
        bucket,
        added,
        nextBalance,
        nextPlan,
        rec.note ? `激活码兑换 · ${rec.note}` : `激活码兑换 (${rec.code_hint})`,
        rdmId,
        nowIso,
      )

      coreDb.exec('COMMIT')
      return {
        ok: true,
        addedCreditsMicros: added,
        creditBucket: bucket,
        planTier: nextPlan,
        creditBalanceMicros: nextBalance,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function applyIdempotentPaymentWebhook({ provider = 'stripe', externalEventId, workspaceId, amountCents = 0, currency = 'USD', creditsMicros = 0, creditBucket = 'topup', planTier = '' }) {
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
      const bucket = ['promo', 'monthly', 'topup'].includes(creditBucket) ? creditBucket : 'topup'
      const buckets = normalizeWorkspaceBuckets(ws)
      if (bucket === 'promo') buckets.promo += safeCredits
      else if (bucket === 'monthly') buckets.monthly += safeCredits
      else buckets.topup += safeCredits
      const nextBalance = buckets.promo + buckets.monthly + buckets.topup

      const TIER_RANK = { seed: 0, pro: 1, team: 2, enterprise: 3 }
      const nextPlan = planTier && (TIER_RANK[planTier] || 0) > (TIER_RANK[ws.plan_tier] || 0) ? planTier : ws.plan_tier
      const unlockWhiteLabel = nextPlan === ws.plan_tier ? ws.white_label_enabled : Number(nextPlan === 'enterprise')
      const unlockTenantByok = ['team', 'enterprise'].includes(nextPlan) ? 1 : ws.allow_tenant_byok

      const payId = generateSortableId('pay')
      coreDb.prepare(`
        INSERT INTO payment_events (id, provider, external_event_id, workspace_id, amount_cents, currency, credits_micros, plan_tier, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(payId, String(provider).slice(0, 32), extId, workspaceId, Math.round(Number(amountCents) || 0), String(currency || 'USD').slice(0, 8), safeCredits, nextPlan, nowIso)

      coreDb.prepare(`
        UPDATE workspaces
        SET plan_tier = ?,
            credit_balance_micros = ?,
            promo_credits_micros = ?,
            monthly_credits_micros = ?,
            topup_credits_micros = ?,
            total_recharged_micros = total_recharged_micros + ?,
            seed_expires_at = ?,
            white_label_enabled = ?,
            allow_tenant_byok = ?,
            updated_at = ?
        WHERE id = ?
      `).run(nextPlan, nextBalance, buckets.promo, buckets.monthly, buckets.topup, safeCredits, nextPlan !== 'seed' ? null : ws.seed_expires_at, unlockWhiteLabel, unlockTenantByok, nowIso, workspaceId)

      coreDb.prepare(`
        INSERT INTO credit_transactions (
          id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
        ) VALUES (?, ?, '', 'payment_topup', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        generateSortableId('ctx'),
        workspaceId,
        bucket,
        safeCredits,
        nextBalance,
        nextPlan,
        `在线充值入账 (${String(provider).toUpperCase()})`,
        payId,
        nowIso,
      )

      coreDb.exec('COMMIT')
      return {
        ok: true,
        deduped: false,
        creditBalanceMicros: nextBalance,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
        planTier: nextPlan,
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function grantWorkspaceCredits({ workspaceId, creditsMicros = 0, bucket = 'topup', planTier = '', note = '', actorId = 'superadmin' }) {
    const wsId = String(workspaceId || '').trim()
    const safeCredits = Math.max(0, Math.round(Number(creditsMicros) || 0))
    const safeBucket = ['promo', 'monthly', 'topup'].includes(bucket) ? bucket : 'topup'
    const safeTier = ['seed', 'pro', 'team', 'enterprise'].includes(planTier) ? planTier : ''
    if (!wsId) throw Object.assign(new Error('缺少目标空间 ID。'), { status: 400 })
    if (safeCredits <= 0 && !safeTier) {
      throw Object.assign(new Error('请指定要划拨的算力点或套餐档位。'), { status: 400 })
    }

    const nowIso = new Date().toISOString()
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId)
      if (!ws) throw Object.assign(new Error('工作空间不存在。'), { status: 404 })
      const buckets = normalizeWorkspaceBuckets(ws)
      if (safeBucket === 'promo') buckets.promo += safeCredits
      else if (safeBucket === 'monthly') buckets.monthly += safeCredits
      else buckets.topup += safeCredits
      const nextBalance = buckets.promo + buckets.monthly + buckets.topup
      const nextPlan = safeTier || ws.plan_tier
      const unlockWhiteLabel = nextPlan === ws.plan_tier ? ws.white_label_enabled : Number(nextPlan === 'enterprise')
      const unlockTenantByok = ['team', 'enterprise'].includes(nextPlan) ? 1 : ws.allow_tenant_byok

      coreDb.prepare(`
        UPDATE workspaces
        SET plan_tier = ?,
            credit_balance_micros = ?,
            promo_credits_micros = ?,
            monthly_credits_micros = ?,
            topup_credits_micros = ?,
            total_recharged_micros = total_recharged_micros + ?,
            total_promo_granted_micros = total_promo_granted_micros + ?,
            seed_expires_at = ?,
            white_label_enabled = ?,
            allow_tenant_byok = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        nextPlan,
        nextBalance,
        buckets.promo,
        buckets.monthly,
        buckets.topup,
        safeBucket === 'promo' ? 0 : safeCredits,
        safeBucket === 'promo' ? safeCredits : 0,
        nextPlan !== 'seed' ? null : ws.seed_expires_at,
        unlockWhiteLabel,
        unlockTenantByok,
        nowIso,
        wsId,
      )

      coreDb.prepare(`
        INSERT INTO credit_transactions (
          id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
        ) VALUES (?, ?, ?, 'founder_grant', ?, ?, ?, ?, ?, '', ?)
      `).run(
        generateSortableId('ctx'),
        wsId,
        actorId,
        safeBucket,
        safeCredits,
        nextBalance,
        nextPlan,
        note ? `平台划拨 · ${String(note).slice(0, 60)}` : (safeBucket === 'promo' ? '体验算力礼包赠送' : '订阅/充值算力划拨'),
        nowIso,
      )
      coreDb.exec('COMMIT')
      return {
        ok: true,
        workspaceId: wsId,
        planTier: nextPlan,
        creditBalanceMicros: nextBalance,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  // Customer-safe billing ledger: NEVER exposes platform `upstream_cost_micros` wholesale margins!
  function getCustomerBillingLedger({ workspaceId = '', userId = '', isWorkspaceAdmin = false, limit = 40 } = {}) {
    const safeLimit = Math.max(5, Math.min(200, Math.round(Number(limit) || 40)))
    const ws = workspaceId ? coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId) : null
    const buckets = ws ? normalizeWorkspaceBuckets(ws) : { promo: 0, monthly: 0, topup: 0, total: 0 }
    const totalInflow = ws
      ? Math.max(buckets.total, Number(ws.total_recharged_micros || 0) + Number(ws.total_promo_granted_micros || 0))
      : 0
    const lowThreshold = totalInflow > 0 ? Math.max(200_000, Math.round(totalInflow * 0.15)) : 200_000

    const creditTransactions = workspaceId && isWorkspaceAdmin
      ? coreDb.prepare(`
          SELECT id, kind, bucket, delta_micros AS deltaMicros, balance_after_micros AS balanceAfterMicros,
                 plan_tier_after AS planTierAfter, title, created_at AS createdAt
          FROM credit_transactions
          WHERE workspace_id = ?
          ORDER BY created_at DESC LIMIT ?
        `).all(workspaceId, safeLimit)
      : []

    const usageRecords = workspaceId ? coreDb.prepare(`
      SELECT l.id, l.trace_id AS traceId, l.user_id AS userId, COALESCE(u.display_name, u.username, l.user_id) AS memberName,
             l.billing_source AS billingSource, l.key_track AS keyTrack, l.status,
             l.model, l.workflow, l.image_count AS imageCount, l.size, l.quality,
             l.requested_image_count AS requestedCount, l.returned_image_count AS returnedCount,
             CASE WHEN l.requested_image_count IS NOT NULL AND l.status != 'reserved' THEN l.image_count END AS deliveredCount,
             l.billable_image_count AS billableCount, l.reserved_usd_micros AS reservedMicros,
             CASE WHEN l.status = 'settled' THEN l.wallet_deducted_micros ELSE 0 END AS chargedMicros,
             l.deducted_promo_micros AS deductedPromoMicros,
             l.deducted_monthly_micros AS deductedMonthlyMicros,
             l.deducted_topup_micros AS deductedTopupMicros,
             l.created_at AS createdAt
      FROM usage_ledger l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.workspace_id = ? ${isWorkspaceAdmin ? '' : 'AND l.user_id = ?'}
      ORDER BY l.created_at DESC, l.rowid DESC LIMIT ?
    `).all(workspaceId, ...(isWorkspaceAdmin ? [] : [userId]), safeLimit) : []

    return {
      wallet: {
        workspaceId: ws?.id || '',
        workspaceName: ws?.name || '',
        planTier: ws?.plan_tier || 'seed',
        creditBalanceMicros: buckets.total,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
        totalRechargedMicros: Number(ws?.total_recharged_micros || 0),
        totalPromoGrantedMicros: Number(ws?.total_promo_granted_micros || 0),
        totalConsumedMicros: Number(ws?.total_consumed_micros || 0),
        seedExpiresAt: ws?.seed_expires_at || null,
        lowBalanceAlert: Boolean(ws && buckets.total <= lowThreshold),
      },
      creditTransactions,
      usageRecords,
    }
  }

  // --- Multi-Source Upstream Gateway Pool + Foundry Guard Failover Tracking ---
  function listUpstreamGateways({ includeEncrypted = false } = {}) {
    const rows = coreDb.prepare(`
      SELECT * FROM upstream_gateways ORDER BY enabled DESC, priority ASC, updated_at ASC
    `).all()
    const nowMs = Date.now()
    return rows.map((r) => {
      let supportedModels = []
      try { supportedModels = JSON.parse(r.supported_models_json || '[]') } catch { supportedModels = [] }
      const coolingDown = Boolean(r.cooldown_until && Date.parse(r.cooldown_until) > nowMs)
      return {
        id: r.id,
        name: r.name,
        provider: r.provider,
        baseUrl: r.base_url,
        apiVersion: r.api_version || '',
        authHeader: r.auth_header || '',
        modelOverride: r.model_override || '',
        supportedModels: Array.isArray(supportedModels) ? supportedModels : [],
        priority: Number(r.priority || 10),
        maxConcurrency: Number(r.max_concurrency || 8),
        enabled: Boolean(r.enabled),
        isFoundryGuard: Boolean(r.is_foundry_guard),
        coolingDown,
        cooldownUntil: coolingDown ? r.cooldown_until : null,
        totalCalls: Number(r.total_calls || 0),
        successCalls: Number(r.success_calls || 0),
        error429Count: Number(r.error_429_count || 0),
        error5xxCount: Number(r.error_5xx_count || 0),
        failoverRescues: Number(r.failover_rescues || 0),
        lastStatusCode: Number(r.last_status_code || 0),
        lastLatencyMs: Number(r.last_latency_ms || 0),
        lastError: r.last_error || '',
        lastUsedAt: r.last_used_at || null,
        updatedAt: r.updated_at,
        ...(includeEncrypted ? { encryptedApiKey: r.encrypted_api_key } : {}),
      }
    })
  }

  function saveUpstreamGateway({
    id = '',
    name,
    provider = 'azure-openai',
    baseUrl,
    encryptedApiKey = '',
    apiVersion = '',
    authHeader = '',
    modelOverride = '',
    supportedModels = [],
    priority = 10,
    maxConcurrency = 8,
    enabled = true,
    isFoundryGuard = false,
  }) {
    const cleanName = String(name || '').trim().slice(0, 60)
    const cleanUrl = String(baseUrl || '').trim().replace(/\/+$/, '')
    if (!cleanName || !cleanUrl) {
      throw Object.assign(new Error('请填写上游节点名称与 Endpoint URL。'), { status: 400 })
    }
    const existing = id ? coreDb.prepare('SELECT * FROM upstream_gateways WHERE id = ?').get(String(id).trim()) : null
    const finalEncKey = encryptedApiKey || existing?.encrypted_api_key || ''
    if (!finalEncKey) {
      throw Object.assign(new Error('新增上游模型节点需要提供 API Key。'), { status: 400 })
    }
    const gwId = existing?.id || generateSortableId('gw')
    const nowIso = new Date().toISOString()
    const modelsJson = JSON.stringify(Array.isArray(supportedModels) ? supportedModels.map((m) => String(m).trim()).filter(Boolean) : [])

    coreDb.prepare(`
      INSERT INTO upstream_gateways (
        id, name, provider, base_url, encrypted_api_key, api_version, auth_header, model_override,
        supported_models_json, priority, max_concurrency, enabled, is_foundry_guard, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        provider = excluded.provider,
        base_url = excluded.base_url,
        encrypted_api_key = excluded.encrypted_api_key,
        api_version = excluded.api_version,
        auth_header = excluded.auth_header,
        model_override = excluded.model_override,
        supported_models_json = excluded.supported_models_json,
        priority = excluded.priority,
        max_concurrency = excluded.max_concurrency,
        enabled = excluded.enabled,
        is_foundry_guard = excluded.is_foundry_guard,
        cooldown_until = CASE WHEN excluded.enabled = 1 THEN NULL ELSE upstream_gateways.cooldown_until END,
        updated_at = excluded.updated_at
    `).run(
      gwId,
      cleanName,
      String(provider || 'azure-openai').trim(),
      cleanUrl,
      finalEncKey,
      String(apiVersion || '').trim(),
      String(authHeader || '').trim(),
      String(modelOverride || '').trim(),
      modelsJson,
      Math.max(1, Math.min(999, Math.round(Number(priority) || 10))),
      Math.max(1, Math.min(200, Math.round(Number(maxConcurrency) || 8))),
      enabled ? 1 : 0,
      isFoundryGuard ? 1 : 0,
      nowIso,
    )
    return listUpstreamGateways().find((g) => g.id === gwId)
  }

  function deleteUpstreamGateway(id) {
    coreDb.prepare('DELETE FROM upstream_gateways WHERE id = ?').run(String(id || '').trim())
    return listUpstreamGateways()
  }

  function recordUpstreamGatewayOutcome(id, { ok = true, statusCode = 200, latencyMs = 0, error = '', failoverRescued = false, cooldownSeconds = 20 } = {}) {
    if (!id || id === 'default-env') return
    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const is429 = Number(statusCode) === 429
    const is5xx = !ok && (Number(statusCode) >= 500 || Number(statusCode) === 0)
    const cooldownIso = (is429 || is5xx) && cooldownSeconds > 0
      ? new Date(now + cooldownSeconds * 1000).toISOString()
      : null

    try {
      coreDb.prepare(`
        UPDATE upstream_gateways
        SET total_calls = total_calls + 1,
            success_calls = success_calls + ?,
            error_429_count = error_429_count + ?,
            error_5xx_count = error_5xx_count + ?,
            failover_rescues = failover_rescues + ?,
            cooldown_until = CASE WHEN ? IS NOT NULL THEN ? WHEN ? = 1 THEN NULL ELSE cooldown_until END,
            last_status_code = ?,
            last_latency_ms = ?,
            last_error = ?,
            last_used_at = ?
        WHERE id = ?
      `).run(
        ok ? 1 : 0,
        is429 ? 1 : 0,
        is5xx ? 1 : 0,
        failoverRescued ? 1 : 0,
        cooldownIso,
        cooldownIso,
        ok ? 1 : 0,
        Number(statusCode) || (ok ? 200 : 500),
        Math.max(0, Math.round(Number(latencyMs) || 0)),
        ok ? '' : String(error || '').slice(0, 240),
        nowIso,
        id,
      )
    } catch { /* non-blocking */ }
  }

  // --- Full SRE Request Trace & Azure Content-Safety Audit Explorer ---
  function recordRequestTrace({
    traceId = generateSortableId('tr'),
    workspaceId = '',
    workspaceName = '',
    userId = 'local',
    username = '',
    workflow = 'generate',
    provider = '',
    model = '',
    gatewayId = '',
    gatewayName = '',
    failoverAttempts = 0,
    billingSource = 'platform',
    promptExcerpt = '',
    size = '',
    quality = '',
    imageCount = 1,
    statusCode = 200,
    statusCategory = 'ok',
    errorCode = '',
    errorMessage = '',
    latencyMs = 0,
    upstreamCostMicros = 0,
    retailChargedMicros = 0,
    clientDevice = 'desktop',
  }) {
    try {
      telemetryDb.prepare(`
        INSERT OR REPLACE INTO telemetry_request_traces (
          trace_id, workspace_id, workspace_name, user_id, username, workflow, provider, model,
          gateway_id, gateway_name, failover_attempts, billing_source, prompt_excerpt,
          size, quality, image_count, status_code, status_category, error_code, error_message,
          latency_ms, upstream_cost_micros, retail_charged_micros, client_device, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(traceId),
        String(workspaceId || ''),
        String(workspaceName || '').slice(0, 80),
        String(userId || 'local'),
        String(username || '').slice(0, 60),
        String(workflow || 'generate'),
        String(provider || ''),
        String(model || ''),
        String(gatewayId || ''),
        String(gatewayName || '').slice(0, 60),
        Math.max(0, Math.round(Number(failoverAttempts) || 0)),
        String(billingSource || 'platform'),
        String(promptExcerpt || '').replace(/\s+/g, ' ').trim().slice(0, 240),
        String(size || ''),
        String(quality || ''),
        Math.max(0, Math.round(Number(imageCount) || 0)),
        Number(statusCode) || 200,
        String(statusCategory || 'ok'),
        String(errorCode || '').slice(0, 80),
        String(errorMessage || '').slice(0, 260),
        Math.max(0, Math.round(Number(latencyMs) || 0)),
        Math.max(0, Math.round(Number(upstreamCostMicros) || 0)),
        Math.max(0, Math.round(Number(retailChargedMicros) || 0)),
        clientDevice === 'mobile' ? 'mobile' : 'desktop',
        new Date().toISOString(),
      )
    } catch { /* non-blocking telemetry */ }
  }

  function queryRequestTraces({ category = '', search = '', workspaceId = '', limit = 60, beforeAt = '', beforeId = '', days = 0, includeStats = true } = {}) {
    const safeLimit = Math.max(5, Math.min(200, Math.round(Number(limit) || 60)))
    const clauses = ['1 = 1']
    const args = []
    if (category === 'failover') {
      clauses.push('AND failover_attempts > 0')
    } else if (category) {
      clauses.push('AND status_category = ?')
      args.push(String(category))
    }
    if (workspaceId) {
      clauses.push('AND workspace_id = ?')
      args.push(String(workspaceId))
    }
    const q = String(search || '').trim()
    if (q) {
      clauses.push('AND (trace_id LIKE ? OR username LIKE ? OR workspace_name LIKE ? OR prompt_excerpt LIKE ? OR model LIKE ? OR error_code LIKE ?)')
      const pat = `%${q}%`
      args.push(pat, pat, pat, pat, pat, pat)
    }
    if ([1, 7, 30].includes(days)) {
      clauses.push('AND created_at >= ?')
      args.push(new Date(Date.now() - days * 86400_000).toISOString())
    }
    if (beforeAt && beforeId) {
      clauses.push('AND (created_at, trace_id) < (?, ?)')
      args.push(beforeAt, beforeId)
    }
    args.push(safeLimit + 1)

    const items = telemetryDb.prepare(`
      SELECT trace_id AS traceId, workspace_id AS workspaceId, workspace_name AS workspaceName,
             user_id AS userId, username, workflow, provider, model, gateway_id AS gatewayId,
             gateway_name AS gatewayName, failover_attempts AS failoverAttempts, billing_source AS billingSource,
             prompt_excerpt AS promptExcerpt, size, quality, image_count AS imageCount,
             status_code AS statusCode, status_category AS statusCategory, error_code AS errorCode,
             error_message AS errorMessage, latency_ms AS latencyMs,
             upstream_cost_micros AS upstreamCostMicros, retail_charged_micros AS retailChargedMicros,
             client_device AS clientDevice, created_at AS createdAt
      FROM telemetry_request_traces
      WHERE ${clauses.join(' ')}
      ORDER BY created_at DESC, trace_id DESC
      LIMIT ?
    `).all(...args)
    const more = items.length > safeLimit
    if (more) items.pop()
    const next = more ? { beforeAt: items.at(-1).createdAt, beforeId: items.at(-1).traceId } : null

    return includeStats ? { items, stats24h: traceStats24h(), next } : { items, next }
  }

  function traceStats24h() {
    const since24h = new Date(Date.now() - 24 * 3600_000).toISOString()
    return telemetryDb.prepare(`
      SELECT
        COUNT(*) AS totalTraces,
        COUNT(*) FILTER (WHERE status_category = 'ok') AS okCount,
        COUNT(*) FILTER (WHERE status_category = 'rate_limit_429') AS rateLimit429Count,
        COUNT(*) FILTER (WHERE status_category = 'content_filter') AS contentFilterCount,
        COUNT(*) FILTER (WHERE status_category = 'upstream_error') AS upstreamErrorCount,
        COUNT(*) FILTER (WHERE failover_attempts > 0 AND status_category = 'ok') AS failoverRescuedCount,
        COUNT(*) FILTER (WHERE client_device = 'mobile') AS mobileCount,
        COUNT(*) FILTER (WHERE workflow = 'voice') AS voiceCount,
        COUNT(*) FILTER (WHERE workflow = 'voice' AND status_category = 'ok') AS voiceOkCount,
        COALESCE(ROUND(AVG(latency_ms)), 0) AS avgLatencyMs
      FROM telemetry_request_traces
      WHERE created_at >= ?
    `).get(since24h)
  }

  // --- Solo-Founder Single-Book Business Cockpit & Renewal Radar ---
  const customerFields = `w.id, w.name, w.kind, w.plan_tier, w.status, w.updated_at, w.seed_expires_at,
    w.allow_personal_byok, w.allow_tenant_byok, w.total_recharged_micros, w.total_promo_granted_micros,
    w.total_consumed_micros, w.credit_balance_micros, w.monthly_credits_micros, w.promo_credits_micros, w.topup_credits_micros,
    (SELECT COUNT(*) FROM workspace_members wm WHERE wm.workspace_id = w.id AND wm.status = 'active') AS member_count,
    COALESCE(NULLIF(u.display_name, ''), u.username, '') AS owner_display,
    COALESCE(NULLIF(u.email, ''), NULLIF(u.phone, ''), u.username, '') AS owner_contact`
  const customerSource = 'FROM workspaces w LEFT JOIN users u ON u.id = w.created_by'
  const customerSort = 'ORDER BY w.total_recharged_micros DESC, w.updated_at DESC, w.id'

  // On customer search / paging, aggregate ledger rows only for the visible spaces.
  function businessCustomers(wsRows, paged = false) {
    if (!wsRows.length) return []
    const ids = paged ? wsRows.map(w => w.id) : []
    const usage = coreDb.prepare(`
      SELECT workspace_id,
        COUNT(*) FILTER (WHERE status = 'settled') AS settled_calls,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN image_count ELSE 0 END), 0) AS total_images,
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'platform' THEN settled_usd_micros ELSE 0 END), 0) AS retail_consumed_micros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'platform' THEN (deducted_monthly_micros + deducted_topup_micros) ELSE 0 END), 0) AS paid_consumed_micros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'platform' THEN deducted_promo_micros ELSE 0 END), 0) AS promo_consumed_micros,
        COALESCE(SUM(CASE WHEN billing_source = 'platform' THEN upstream_cost_micros ELSE 0 END), 0) AS upstream_cost_micros,
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'byok' THEN settled_usd_micros ELSE 0 END), 0) AS byok_volume_micros,
        MAX(created_at) AS last_call_at
      FROM usage_ledger
      ${paged ? `WHERE workspace_id IN (${ids.map(() => '?').join(',')})` : ''}
      GROUP BY workspace_id
    `).all(...ids)
    const byWorkspace = new Map(usage.map(row => [row.workspace_id, row]))
    return wsRows.map((ws) => {
      const buckets = normalizeWorkspaceBuckets(ws)
      const u = byWorkspace.get(ws.id) || {}
      const recharged = Number(ws.total_recharged_micros || 0)
      const promoGranted = Number(ws.total_promo_granted_micros || 0)
      const retailConsumed = Math.max(Number(ws.total_consumed_micros || 0), Number(u.retail_consumed_micros || 0))
      const wsPaidConsumed = Number(u.paid_consumed_micros || 0)
      const wsPromoConsumed = Number(u.promo_consumed_micros || 0)
      const wsUpstreamCost = Number(u.upstream_cost_micros || 0)
      const wsNetMargin = wsPaidConsumed - wsUpstreamCost

      const totalInflow = Math.max(buckets.total, recharged + promoGranted)
      const lowThreshold = totalInflow > 0 ? Math.max(200_000, Math.round(totalInflow * 0.15)) : 200_000
      const expiringSoon = Boolean(
        ws.seed_expires_at &&
        Date.parse(ws.seed_expires_at) > Date.now() &&
        Date.parse(ws.seed_expires_at) - Date.now() <= 7 * 86400_000,
      )
      const lowBalance = buckets.total <= lowThreshold && (retailConsumed > 0 || recharged > 0)

      return {
        id: ws.id,
        name: ws.name,
        kind: ws.kind,
        allowPersonalByok: Boolean(ws.allow_personal_byok),
        allowTenantByok: Boolean(ws.allow_tenant_byok),
        planTier: ws.plan_tier,
        status: ws.status,
        ownerDisplay: ws.owner_display || '未命名用户',
        ownerContact: ws.owner_contact || '',
        memberCount: Number(ws.member_count || 1),
        settledCalls: Number(u.settled_calls || 0),
        totalImages: Number(u.total_images || 0),
        totalRechargedMicros: recharged,
        totalPromoGrantedMicros: promoGranted,
        totalConsumedMicros: retailConsumed,
        paidConsumedMicros: wsPaidConsumed,
        promoConsumedMicros: wsPromoConsumed,
        upstreamCostMicros: wsUpstreamCost,
        netMarginMicros: wsNetMargin,
        byokVolumeMicros: Number(u.byok_volume_micros || 0),
        creditBalanceMicros: buckets.total,
        promoCreditsMicros: buckets.promo,
        monthlyCreditsMicros: buckets.monthly,
        topupCreditsMicros: buckets.topup,
        seedExpiresAt: ws.seed_expires_at || null,
        needsRenewalFollowup: lowBalance || expiringSoon,
        renewalReason: lowBalance ? '算力余量低于 15%' : expiringSoon ? '体验礼金 7 天内到期' : '',
        lastActiveAt: u.last_call_at || ws.updated_at,
      }
    })
  }

  function queryBusinessCustomers({ search = '', offset = 0, limit = 20 } = {}) {
    const q = String(search).trim().slice(0, 160)
    const where = q ? `WHERE instr(lower(w.name), lower(?)) OR instr(lower(w.id), lower(?))
      OR instr(lower(u.display_name), lower(?)) OR instr(lower(u.username), lower(?))
      OR instr(lower(u.email), lower(?)) OR instr(u.phone, ?)` : ''
    const args = q ? Array(6).fill(q) : []
    const size = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)))
    const start = Math.max(0, Math.floor(Number(offset) || 0))
    const rows = coreDb.prepare(`SELECT ${customerFields} ${customerSource} ${where} ${customerSort} LIMIT ? OFFSET ?`)
      .all(...args, size + 1, start)
    return { customers: businessCustomers(rows.slice(0, size), true), more: rows.length > size }
  }

  function getFounderBusinessCockpit({ limit } = {}) {
    const customers = businessCustomers(coreDb.prepare(`SELECT ${customerFields} ${customerSource} ${customerSort}`).all())
    let totalCashRechargedMicros = 0
    let totalPromoGrantedMicros = 0
    let totalConsumedMicros = 0
    let paidConsumedMicros = 0
    let promoConsumedMicros = 0
    let remainingLiabilityMicros = 0
    let paidRemainingLiabilityMicros = 0
    let promoRemainingMicros = 0
    let totalUpstreamCostMicros = 0

    for (const c of customers) {
      totalCashRechargedMicros += c.totalRechargedMicros
      totalPromoGrantedMicros += c.totalPromoGrantedMicros
      totalConsumedMicros += c.totalConsumedMicros
      paidConsumedMicros += c.paidConsumedMicros
      promoConsumedMicros += c.promoConsumedMicros
      remainingLiabilityMicros += c.creditBalanceMicros
      paidRemainingLiabilityMicros += c.monthlyCreditsMicros + c.topupCreditsMicros
      promoRemainingMicros += c.promoCreditsMicros
      totalUpstreamCostMicros += c.upstreamCostMicros
    }

    // Include any platform calls without a workspace_id (e.g. Web single-team mode)
    const unattachedPlatform = coreDb.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'settled' AND billing_source = 'platform' THEN settled_usd_micros ELSE 0 END), 0) AS retail,
        COALESCE(SUM(CASE WHEN billing_source = 'platform' THEN upstream_cost_micros ELSE 0 END), 0) AS upstream
      FROM usage_ledger
      WHERE workspace_id = ''
    `).get()
    totalConsumedMicros += Number(unattachedPlatform?.retail || 0)
    paidConsumedMicros += Number(unattachedPlatform?.retail || 0)
    totalUpstreamCostMicros += Number(unattachedPlatform?.upstream || 0)

    const realizedGrossProfitMicros = paidConsumedMicros - totalUpstreamCostMicros
    const grossMarginPct = paidConsumedMicros > 0
      ? Math.round((realizedGrossProfitMicros / paidConsumedMicros) * 1000) / 10
      : 0

    const jobCounts = coreDb.prepare(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'queued') AS queuedJobs,
        COUNT(*) FILTER (WHERE status = 'running') AS runningJobs,
        COUNT(*) FILTER (WHERE status = 'failed' AND error_code != 'CANCELLED' AND created_at >= ?) AS failed24h
      FROM generation_jobs
    `).get(new Date(Date.now() - 24 * 3600_000).toISOString())

    const followups = customers.filter(c => c.needsRenewalFollowup)
    return {
      ledgerSummary: {
        totalCustomers: customers.length,
        paidCustomers: customers.filter((c) => c.planTier !== 'seed' || c.totalRechargedMicros > 0).length,
        totalCashRechargedMicros,
        totalPromoGrantedMicros,
        totalConsumedMicros,
        paidConsumedMicros,
        promoConsumedMicros,
        remainingLiabilityMicros,
        paidRemainingLiabilityMicros,
        promoRemainingMicros,
        totalUpstreamCostMicros,
        realizedGrossProfitMicros,
        grossMarginPct,
      },
      customers: customers.slice(0, limit),
      more: limit != null && customers.length > limit,
      renewalCount: followups.length,
      renewalRadar: followups.slice(0, limit),
      queueSummary: {
        queuedJobs: Number(jobCounts?.queuedJobs || 0),
        runningJobs: Number(jobCounts?.runningJobs || 0),
        failed24h: Number(jobCounts?.failed24h || 0),
      },
    }
  }

  // --- Cross-Device Cloud Recipe / Template Sync ---
  function listUserTemplates({ workspaceId = '', userId = '' } = {}) {
    if (!userId) return []
    const rows = workspaceId
      ? coreDb.prepare(`
          SELECT id, workspace_id, owner_user_id, visibility, name, workflow, template_json, updated_at
          FROM user_templates
          WHERE workspace_id = ? AND (owner_user_id = ? OR visibility = 'workspace')
          ORDER BY updated_at DESC LIMIT 100
        `).all(workspaceId, userId)
      : coreDb.prepare(`
          SELECT id, workspace_id, owner_user_id, visibility, name, workflow, template_json, updated_at
          FROM user_templates
          WHERE owner_user_id = ?
          ORDER BY updated_at DESC LIMIT 100
        `).all(userId)

    return rows.map((r) => {
      let parsed = {}
      try { parsed = JSON.parse(r.template_json || '{}') } catch { parsed = {} }
      return {
        ...parsed,
        id: r.id,
        name: r.name,
        workflow: r.workflow,
        visibility: r.visibility || 'private',
        ownerUserId: r.owner_user_id,
        updatedAt: r.updated_at,
      }
    })
  }

  function saveUserTemplate({ workspaceId = '', userId = '', input = {}, canShareWorkspace = false } = {}) {
    if (!userId) throw Object.assign(new Error('请先登录以同步云端配方模板。'), { status: 401 })
    const cleanName = String(input.name || '').trim().slice(0, 60)
    if (!cleanName) throw Object.assign(new Error('模板名称不能为空。'), { status: 400 })
    const id = String(input.id || generateSortableId('tpl')).trim().slice(0, 64)
    const existing = coreDb.prepare('SELECT * FROM user_templates WHERE id = ?').get(id)
    if (existing && existing.owner_user_id !== userId && !canShareWorkspace) {
      throw Object.assign(new Error('无权修改其他成员创建的模板。'), { status: 403 })
    }
    const visibility = input.visibility === 'workspace' && canShareWorkspace ? 'workspace' : (existing?.visibility || 'private')
    const workflow = ['generate', 'edit'].includes(input.workflow) ? input.workflow : 'generate'
    const nowIso = new Date().toISOString()
    const payload = {
      id,
      name: cleanName,
      category: String(input.category || 'general').slice(0, 40),
      workflow,
      prompt: String(input.prompt || input.settings?.prompt || '').slice(0, 4000),
      size: String(input.size || input.settings?.size || '1024x1024').slice(0, 24),
      quality: String(input.quality || input.settings?.quality || 'auto').slice(0, 24),
      background: String(input.background || input.settings?.background || 'auto').slice(0, 24),
      count: Math.max(1, Math.min(10, Number(input.count || input.settings?.count || 1))),
      ...(input.settings && typeof input.settings === 'object' ? { settings: input.settings } : {}),
      visibility,
      createdAt: existing ? undefined : nowIso,
      updatedAt: nowIso,
    }
    coreDb.prepare(`
      INSERT INTO user_templates (id, workspace_id, owner_user_id, visibility, name, workflow, template_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        visibility = excluded.visibility,
        name = excluded.name,
        workflow = excluded.workflow,
        template_json = excluded.template_json,
        updated_at = excluded.updated_at
    `).run(id, String(workspaceId || ''), existing?.owner_user_id || userId, visibility, cleanName, workflow, JSON.stringify(payload), nowIso)
    return listUserTemplates({ workspaceId, userId })
  }

  function deleteUserTemplate({ workspaceId = '', userId = '', templateId = '', isWorkspaceAdmin = false } = {}) {
    const cleanId = String(templateId || '').trim()
    const existing = coreDb.prepare('SELECT * FROM user_templates WHERE id = ?').get(cleanId)
    if (!existing) return listUserTemplates({ workspaceId, userId })
    if (existing.owner_user_id !== userId && !(isWorkspaceAdmin && existing.workspace_id === workspaceId)) {
      throw Object.assign(new Error('无权删除他人创建的模板。'), { status: 403 })
    }
    coreDb.prepare('DELETE FROM user_templates WHERE id = ?').run(cleanId)
    return listUserTemplates({ workspaceId, userId })
  }

  // --- Email & SMS OTP Channel Configuration + Anti-Pumping Daily Cap + Delivery Audit ---
  function getRawOtpConfig() {
    const defaultSandbox = Boolean(
      process.env.STUDIO_OTP_DEV_SANDBOX === '1' ||
      (process.env.NODE_ENV !== 'production' && !process.env.OTP_WEBHOOK_URL),
    )
    let saved = null
    try { saved = JSON.parse(getMeta('otp_channel_config', 'null')) } catch { saved = null }
    return {
      sandboxMode: saved?.sandboxMode !== undefined ? Boolean(saved.sandboxMode) : defaultSandbox,
      emailEnabled: saved?.emailEnabled !== undefined ? Boolean(saved.emailEnabled) : true,
      smsEnabled: saved?.smsEnabled !== undefined ? Boolean(saved.smsEnabled) : true,
      dailySmsCap: Math.max(0, Math.round(Number(saved?.dailySmsCap ?? 200))),
      email: {
        provider: String(saved?.email?.provider || 'resend'),
        fromName: String(saved?.email?.fromName || 'Image Studio'),
        fromEmail: String(saved?.email?.fromEmail || ''),
        endpoint: String(saved?.email?.endpoint || ''),
        encryptedApiKey: String(saved?.email?.encryptedApiKey || ''),
      },
      sms: {
        provider: String(saved?.sms?.provider || 'aliyun'),
        accessKeyId: String(saved?.sms?.accessKeyId || ''),
        encryptedAccessKeySecret: String(saved?.sms?.encryptedAccessKeySecret || ''),
        sdkAppId: String(saved?.sms?.sdkAppId || ''),
        region: String(saved?.sms?.region || 'ap-guangzhou'),
        signName: String(saved?.sms?.signName || ''),
        templateCode: String(saved?.sms?.templateCode || ''),
        fromNumber: String(saved?.sms?.fromNumber || ''),
        endpoint: String(saved?.sms?.endpoint || ''),
      },
      updatedAt: saved?.updatedAt || '',
    }
  }

  function saveRawOtpConfig(nextObj) {
    const payload = { ...nextObj, updatedAt: new Date().toISOString() }
    setMeta('otp_channel_config', JSON.stringify(payload))
    return getRawOtpConfig()
  }

  function recordOtpDelivery({
    channel,
    maskedTarget,
    provider = '',
    purpose = 'login',
    status = 'sent',
    messageId = '',
    errorMessage = '',
    latencyMs = 0,
    ipHint = '',
  }) {
    try {
      telemetryDb.prepare(`
        INSERT INTO telemetry_otp_deliveries (
          id, channel, masked_target, provider, purpose, status, message_id, error_message, latency_ms, ip_hint, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        generateSortableId('otplog'),
        String(channel || 'email_otp'),
        String(maskedTarget || '').slice(0, 80),
        String(provider || ''),
        String(purpose || 'login').slice(0, 32),
        status === 'failed' ? 'failed' : 'sent',
        String(messageId || '').slice(0, 80),
        String(errorMessage || '').slice(0, 240),
        Math.max(0, Math.round(Number(latencyMs) || 0)),
        String(ipHint || '').slice(0, 64),
        new Date().toISOString(),
      )
    } catch { /* non-blocking */ }
  }

  function countTodaySmsDeliveries() {
    try {
      const dStart = dayStartIso(new Date())
      const row = telemetryDb.prepare(`
        SELECT COUNT(*) AS cnt FROM telemetry_otp_deliveries
        WHERE channel = 'sms_otp' AND status = 'sent' AND provider != 'local_sandbox' AND created_at >= ?
      `).get(dStart)
      return Number(row?.cnt || 0)
    } catch {
      return 0
    }
  }

  function listOtpDeliveries(limit = 40) {
    const safeLimit = Math.max(5, Math.min(100, Math.round(Number(limit) || 40)))
    try {
      return telemetryDb.prepare(`
        SELECT id, channel, masked_target AS maskedTarget, provider, purpose, status,
               message_id AS messageId, error_message AS errorMessage, latency_ms AS latencyMs, created_at AS createdAt
        FROM telemetry_otp_deliveries
        ORDER BY created_at DESC LIMIT ?
      `).all(safeLimit)
    } catch {
      return []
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
    getInstalledDevices,
    recordInstalledDevice,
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
    listPersistentJobs,
    cancelPersistentJob,
    issueRedemptionCodes,
    listRedemptionCodes,
    redeemActivationCode,
    applyIdempotentPaymentWebhook,
    grantWorkspaceCredits,
    getCustomerBillingLedger,
    listUpstreamGateways,
    saveUpstreamGateway,
    deleteUpstreamGateway,
    recordUpstreamGatewayOutcome,
    recordRequestTrace,
    queryRequestTraces,
    traceStats24h,
    getFounderBusinessCockpit,
    queryBusinessCustomers,
    listUserTemplates,
    saveUserTemplate,
    deleteUserTemplate,
    getRawOtpConfig,
    saveRawOtpConfig,
    recordOtpDelivery,
    countTodaySmsDeliveries,
    listOtpDeliveries,
    recordBusinessEvent,
    recordOpsReach,
    recordSystemLog,
    getTodaySummary,
    queryFourLayerTelemetry,
    exportUsageLedgerCsv,
    close,
  }
}
