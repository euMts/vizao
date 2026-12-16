# Self-hosting

The current dashboard and editor are available for local development. Production builds deny access to the dashboard, editor, and diagram API until real authentication is added.

## Local database

Run the database independently of Next.js:

```bash
docker compose up -d db
```

The Compose service exposes MongoDB on `127.0.0.1:27017`, runs a health check, and uses a named volume. This local service runs without database credentials. An external MongoDB instance can be configured with the server-only `MONGODB_URI`. See the [development guide](development.md) for editor setup.

## Production build

```bash
npm ci
npm run build
npm start -- --hostname 127.0.0.1
```

A database connection is unnecessary for the build. `AUTH_DISABLED=true` cannot grant access under `npm start`. When authentication becomes available, use a MongoDB instance with credentials, supply them at runtime, and keep data, backups, and volumes out of version control.
