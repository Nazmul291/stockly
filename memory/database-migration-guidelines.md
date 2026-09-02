---
name: database-migration-guidelines
description: Mandatory rules and best practices for modifying database schemas and Prisma migrations without data loss
metadata:
  type: rules
---

# Database Migration & Schema Modification Guidelines

## 1. Zero Data Loss Mandate
- Never drop tables or execute `prisma migrate reset` on any database containing live or staging merchant data.
- Live merchants and paying subscribers rely on persistent sessions, settings, and tracking history.

## 2. Rules for Adding/Modifying Fields
- **Default Values**: Any new required field MUST have `@default(...)`.
- **Optional Fields**: Alternatively, mark new fields as nullable/optional (`?`).
- **Renaming/Dropping Columns**: Deprecate first in application code before removing database columns, ensuring zero-downtime compatibility.

## 3. Prisma Execution Process
1. Edit `prisma/schema.prisma` using safe field additions.
2. Generate migration: `npx prisma migrate dev --name <migration_name>`.
3. If drift is flagged, do NOT reset. Use `npx prisma migrate diff` or create manual migration files.
4. Run `npx prisma generate` to keep client types in sync.
5. Deploy safely with `npx prisma migrate deploy`.
