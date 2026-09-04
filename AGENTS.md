# AGENTS.md

## Database Schema & Migration Guidelines (CRITICAL)

When working on this repository, you must adhere strictly to the **Zero Data Loss** database policy:

1. **Never Run Destructive Database Commands**:
   - Do NOT run `prisma migrate reset`, `drop database`, or `drop schema`.
   - Never agree to `reset the database` if prompted by interactive CLI commands.
   - Production/staging/dev data contains merchant offline sessions, 90-day refresh tokens, active inventory buffers, and store settings.

2. **Schema Field Modifications (Golden Rule)**:
   - Whenever you add a new field to `prisma/schema.prisma`:
     - It MUST have a **`@default(...)`** value, OR
     - It MUST be marked as **optional/nullable (`?`)**.
   - NEVER add a non-nullable column without a default value to an existing model with data.

3. **Standard Prisma Migration Process**:
   - Modify `prisma/schema.prisma`.
   - Run: `npx prisma migrate dev --name <descriptive_name>`
   - If drift is reported (e.g. from previous manual syncs):
     - **NEVER** agree to reset the database.
     - Generate a safe diff migration script and baseline with:
       `npx prisma migrate resolve --applied <migration_name>`
   - Run `npx prisma generate`.
   - Test queries and run `npm run typecheck`.
