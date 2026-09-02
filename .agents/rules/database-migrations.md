# Database Migration & Schema Modification Rules

This document outlines the mandatory rules and best practices for modifying the database schema and running Prisma migrations in the Stockly repository.

## 🚨 Core Rules (Zero Data Loss Policy)

1. **NEVER Reset the Database**:
   - Commands like `npx prisma migrate reset` or `DROP DATABASE` / `DROP SCHEMA` must NEVER be run.
   - In development and production alike, live data must be preserved.

2. **Always Use Default Values or Make New Fields Optional**:
   - When adding a new column/field to any existing Prisma model:
     - **Option A (Default Value)**: Provide a `@default(...)` (e.g. `@default(false)`, `@default(0)`, `@default(now())`, `@default("smart")`).
     - **Option B (Nullable/Optional)**: Mark the field as optional with `?` (e.g. `String?`, `Int?`, `DateTime?`).
   - **NEVER** add a non-nullable column without a `@default` value to an existing table with data, as PostgreSQL will fail or reject migration without a default.

3. **Safe Migration Workflow**:
   - **Step 1**: Modify `prisma/schema.prisma` following the non-destructive rules above.
   - **Step 2**: Generate migration safely:
     ```bash
     npx prisma migrate dev --name <descriptive_name>
     ```
     *If drift is detected, DO NOT confirm a database reset.* Instead, use `npx prisma migrate diff` or create non-destructive migration scripts.
   - **Step 3**: Re-generate Prisma Client:
     ```bash
     npx prisma generate
     ```
   - **Step 4**: Verify with `npm run typecheck` and test Prisma queries to ensure backward compatibility.

4. **Production Deployment (`fly deploy`)**:
   - Migrations are applied in production using `npx prisma migrate deploy`.
   - Never run interactive or destructive commands on production database connections (`DATABASE_URL` / `DIRECT_URL`).
