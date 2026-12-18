# DataStraw Smart Roster — Backend & AWS Staging Deployment Guide

This guide covers deploying the Express + TypeScript API (`server/`), PostgreSQL migrations (`supabase/migrations/`), Vite static frontend (`dist/`), Nginx reverse proxy, and systemd service on Ubuntu 24.04 LTS + Amazon RDS PostgreSQL.

## 1. Repository Artifacts Included

- **SQL Migrations:**
  - `supabase/migrations/001_initial_schema.sql` — 14 core relational tables, indexes, constraints, and `updated_at` triggers.
  - `supabase/migrations/002_backend_auth_and_versioning.sql` — RBAC users, refresh-token sessions, audit logs, optimistic locking (`version`), and structured conflict metadata.
- **PostgreSQL Role Setup:** `deploy/postgres/000_roles_and_privileges.sql`
- **Nginx Templates (Two-Stage TLS Bootstrap):**
  - `deploy/nginx/datastraw-roster.http.conf` (Stage 1 HTTP + ACME HTTP-01 challenge)
  - `deploy/nginx/datastraw-roster.https.conf` (Stage 2 HTTPS + HTTP->HTTPS 301 + security headers)
  - `deploy/nginx/datastraw-roster.conf` (Default Stage 1 fallback)
- **Systemd Unit:** `deploy/systemd/datastraw-api.service`
- **Environment Templates:** `.env.example` (frontend) and `server/.env.example` (backend)

---

## 2. Database Role Bootstrap (Least-Privilege)

Run `deploy/postgres/000_roles_and_privileges.sql` once as the RDS master user after replacing the `CHANGE_ME_*` passwords:

1. `datastraw_migrator` owns schema `public` and executes `migrate`, `seed`, and `verify:db`.
2. `datastraw_app` has DML access only (`SELECT, INSERT, UPDATE, DELETE`, sequence `USAGE, SELECT`), cannot execute DDL, and has no access to `schema_migrations`.

```bash
# As datastraw_migrator (migration & initial seed window only):
DATABASE_URL="postgresql://datastraw_migrator:<MIGRATOR_PASSWORD>@<RDS_ENDPOINT>:5432/datastraw_roster" \
PG_SSL=true PG_CA_CERT_PATH=/etc/ssl/certs/rds-global-bundle.pem \
SEED_MANAGER_PASSWORD="<STRONG_MANAGER_PASS>" \
SEED_POD_LEAD_PASSWORD="<STRONG_POD_LEAD_PASS>" \
  npm --prefix server run migrate && npm --prefix server run seed && npm --prefix server run verify:db
```

Immediately after initial migration, lock `schema_migrations` from `datastraw_app`:

```sql
REVOKE ALL ON TABLE public.schema_migrations FROM datastraw_app;
```

---

## 3. Server Runtime Configuration

Copy `server/.env.example` to `/opt/datastraw-roster/server/.env` (`chmod 600`) configured with `datastraw_app` credentials:

- `NODE_ENV=production`
- `PG_SSL=true`
- `PG_CA_CERT_PATH=/etc/ssl/certs/rds-global-bundle.pem`
- `PG_POOL_MAX=10` (recommended `5–10` for `db.t4g.micro`)
- Distinct `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (cryptographically random, >= 32 chars)
- `CORS_ORIGIN=https://<your-domain>`
- `COOKIE_SECURE=true`

Build frontend & backend:

```bash
VITE_API_BASE_URL=/api/v1 npm run build
sudo rsync -a --delete dist/ /var/www/datastraw-roster/dist/
npm --prefix server run build
```

---

## 4. Two-Stage Nginx & Certbot Setup

```bash
# Stage 1: HTTP + Let's Encrypt ACME HTTP-01
sudo mkdir -p /var/www/certbot /var/www/datastraw-roster/dist
sudo cp deploy/nginx/datastraw-roster.http.conf /etc/nginx/sites-available/datastraw-roster
sudo sed -i 's/__DOMAIN__/roster.yourdomain.com/g' /etc/nginx/sites-available/datastraw-roster
sudo ln -sfn /etc/nginx/sites-available/datastraw-roster /etc/nginx/sites-enabled/datastraw-roster
sudo nginx -t && sudo systemctl reload nginx

# Issue certificate
sudo certbot certonly --webroot -w /var/www/certbot -d roster.yourdomain.com --agree-tos -m ops@yourdomain.com --non-interactive

# Stage 2: HTTPS + HSTS + HTTP->HTTPS 301
sudo cp deploy/nginx/datastraw-roster.https.conf /etc/nginx/sites-available/datastraw-roster
sudo sed -i 's/__DOMAIN__/roster.yourdomain.com/g' /etc/nginx/sites-available/datastraw-roster
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

Enable the API systemd service:

```bash
sudo cp deploy/systemd/datastraw-api.service /etc/systemd/system/datastraw-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now datastraw-api
```
