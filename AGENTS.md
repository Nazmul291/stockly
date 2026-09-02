# AGENTS.md

## Database Schema & Migration Guidelines (CRITICAL)

When working on this repository, you must adhere strictly to the **Zero Data Loss** database policy:

1. **Never Run Destructive Database Commands**:
   - Do NOT run `prisma migrate reset`, `drop database`, or `drop schema`.
   - Production/staging data contains real merchant sessions, tracked inventory, and store settings.

2. **Schema Field Modifications**:
   - Whenever you add a new field to `prisma/schema.prisma`:
     - It MUST have a **`@default(...)`** value, OR
     - It MUST be marked as **optional/nullable (`?`)**.
   - NEVER add a non-nullable column without a default value to an existing model with data.

3. **Prisma Migration Process**:
   - Modify `prisma/schema.prisma`.
   - Run `npx prisma migrate dev --name <descriptive_name>` (or `npx prisma db push` if testing non-destructively).
   - If drift is reported, never agree to reset the database. Use non-destructive migration scripts.
   - Run `npx prisma generate`.
   - Test queries and run `npm run typecheck`.
