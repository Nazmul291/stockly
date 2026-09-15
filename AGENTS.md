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

## Official Contact & Business Email Policy (MANDATORY)

- **Always use the official business email:** **`info@nazmulcodes.org`**
- **NEVER use the developer's personal email (`nazmul291@gmail.com`)** in any public marketing copy, documentation, footer links, privacy policies, terms of service, email templates, or support links.
- All public support, merchant communication, and compliance inquiries must route through `info@nazmulcodes.org`.

## Promotional Access & Free Trial Structure (MANDATORY)

When communicating Stockly's pricing, trials, or marketing offers in copy, directory submissions, or documentation:
- **14-Day Full Promotional Access:** Every new merchant receives 14 days of full promotional access upfront.
- **7-Day Free Trial:** An additional 7-Day Free Trial applies when the merchant selects and accepts any paid Shopify subscription plan ($3.99/mo to $19.99/mo).
- **Core Distinction:** The 14-day window is upfront *Promotional Access*; the 7-day window is the *Free Trial* attached to the subscription plan.

## Official Product Category & Hierarchy (MANDATORY)

When writing titles, SEO metadata, documentation, directory submissions, or marketing copy:
- **Primary Category:** **Inventory Management & Optimization** (Demand Forecasting, Purchase Orders, Multi-location Transfers, Stock Velocity).
- **Secondary Category / Feature:** **Stock Alerts** (Real-time low stock notifications, automated back-in-stock restock emails).
## Official Twitter / X Account Policy (MANDATORY)

- **Always use the official Stockly Twitter / X account:** **`https://x.com/Stockly054`** (Handle: **`@Stockly054`**).
- All public marketing copy, footer links, social icons, SEO Twitter Card tags (`twitter:site`), and structured data (`sameAs`) for Stockly must point to `https://x.com/Stockly054`.
- The developer's personal Twitter (`@NHawlader79489`) must only be used in personal `author` schema or founder credits, never as the app's social link.
