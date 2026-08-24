import { randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { redirect, createCookieSessionStorage } from "react-router";
import type { AdminRole, AdminUser, PrismaClient } from "@prisma/client";

const scrypt = promisify(_scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

// ── Password hashing ─────────────────────────────────────────────────────────
// Node's built-in scrypt rather than bcryptjs, so the admin portal adds no
// third-party dependency. Stored format is "scrypt$<saltHex>$<keyHex>" — the
// algorithm tag is part of the string so a future change can be detected
// rather than guessed at.
const SCRYPT_PREFIX = "scrypt$";
const KEY_LEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LEN);
  return `${SCRYPT_PREFIX}${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  // Hashes written by the previous bcryptjs implementation ($2a$/$2b$/$2y$)
  // can't be verified without bcrypt, which is deliberately no longer a
  // dependency. In practice this window doesn't exist: autoSeedAdmin below
  // re-hashes ADMIN_USER on every boot, so the seeded admin is upgraded
  // before anyone can sign in. Any other legacy account needs its password
  // re-set from the Users page.
  if (!stored.startsWith(SCRYPT_PREFIX)) {
    console.warn("[AdminAuth] Rejecting a non-scrypt (legacy bcrypt) password hash — reset this user's password.");
    return false;
  }
  const [, saltHex, keyHex] = stored.split("$");
  if (!saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  // Constant-time — a plain === leaks how much of the hash matched.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ── Session cookie ───────────────────────────────────────────────────────────
// Name/maxAge/sameSite deliberately identical to the previous implementation
// so admins already signed in when this ships stay signed in — the cookie is
// signed with the same SESSION_SECRET and carries the same three keys.
function makeStorage(secret: string) {
  return createCookieSessionStorage({
    cookie: {
      name: "__admin_session",
      httpOnly: true,
      maxAge: 60 * 60 * 8,
      path: "/",
      sameSite: "lax",
      secrets: [secret],
      secure: process.env.NODE_ENV === "production",
    },
  });
}

const storageCache = new Map<string, ReturnType<typeof makeStorage>>();
function getStorage(secret?: string) {
  const key = secret ?? process.env.SESSION_SECRET ?? "admin-secret-change-me";
  let storage = storageCache.get(key);
  if (!storage) {
    storage = makeStorage(key);
    storageCache.set(key, storage);
  }
  return storage;
}

export type AdminSessionUser = { id: string; username: string; role: AdminRole };

export async function createAdminSession(
  user: Pick<AdminUser, "id" | "username" | "role">,
  sessionSecret?: string,
): Promise<string> {
  const storage = getStorage(sessionSecret);
  const session = await storage.getSession();
  session.set("adminId", user.id);
  session.set("adminUsername", user.username);
  session.set("adminRole", user.role);
  return storage.commitSession(session);
}

// Throws a redirect (React Router treats a thrown Response as a redirect) so
// callers can just `await requireAdmin(request)` at the top of a loader.
export async function requireAdmin(
  request: Request,
  loginPath = "/admin/login",
  sessionSecret?: string,
): Promise<AdminSessionUser> {
  const storage = getStorage(sessionSecret);
  const session = await storage.getSession(request.headers.get("Cookie"));
  const id = session.get("adminId");
  if (!id) throw redirect(loginPath);
  return { id, username: session.get("adminUsername"), role: session.get("adminRole") };
}

export async function destroyAdminSession(request: Request, sessionSecret?: string): Promise<string> {
  const storage = getStorage(sessionSecret);
  const session = await storage.getSession(request.headers.get("Cookie"));
  return storage.destroySession(session);
}

// ── User management ──────────────────────────────────────────────────────────
// Typed against Prisma's real delegate rather than a hand-written structural
// approximation — the approximation can't express findUnique's
// "where must be a unique field" constraint, which is what forced the
// previous implementation into `as unknown as` casts at every call site.
type AdminUserDelegate = PrismaClient["adminUser"];

export async function loginAdmin(db: AdminUserDelegate, username: string, password: string): Promise<AdminUser | null> {
  const user = await db.findUnique({ where: { username } });
  if (!user || !user.isActive) return null;
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

export async function createAdminUser(
  db: AdminUserDelegate,
  username: string,
  password: string,
  role: AdminRole = "SUPPORT_AGENT",
): Promise<AdminUser> {
  return db.create({ data: { username, passwordHash: await hashPassword(password), role } });
}

export async function upsertAdminUser(
  db: AdminUserDelegate,
  username: string,
  password: string,
  role: AdminRole = "SUPPORT_AGENT",
): Promise<AdminUser> {
  const passwordHash = await hashPassword(password);
  const existing = await db.findUnique({ where: { username } });
  if (existing) return db.update({ where: { username }, data: { passwordHash, role } });
  return db.create({ data: { username, passwordHash, role } });
}

// Called on every boot from db.server.ts. Being an upsert (not a create) is
// what makes the bcrypt -> scrypt switch a non-event: the seeded admin's hash
// is rewritten in the new format before the first sign-in attempt.
export async function autoSeedAdmin(db: AdminUserDelegate): Promise<void> {
  const username = process.env.ADMIN_USER;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) return;
  await upsertAdminUser(db, username, password, "ADMIN");
}

// ── Agent routing ────────────────────────────────────────────────────────────
export type AgentWithLoad = AdminUser & { _count?: { assignedChats: number } };

export async function getActiveAgents(db: AdminUserDelegate): Promise<AgentWithLoad[]> {
  return db.findMany({
    where: { role: "SUPPORT_AGENT", isActive: true },
    include: { _count: { select: { assignedChats: { where: { status: "OPEN" } } } } },
  }) as Promise<AgentWithLoad[]>;
}

// Round-robins new conversations to whichever active agent currently holds
// the fewest open chats.
export async function pickLeastLoadedAgent(db: AdminUserDelegate): Promise<AgentWithLoad | null> {
  const agents = await getActiveAgents(db);
  if (agents.length === 0) return null;
  return agents.reduce((a, b) => ((a._count?.assignedChats ?? 0) <= (b._count?.assignedChats ?? 0) ? a : b));
}

// An agent counts as "online" if they've been seen recently — used to decide
// whether the AI should answer instead. Shared by the chat API and the
// support inbox so both agree on the definition.
export const AGENT_ONLINE_MS = 2 * 60 * 1000;

export function isAgentOnline(lastSeenAt: Date | null | undefined): boolean {
  return !!lastSeenAt && Date.now() - new Date(lastSeenAt).getTime() < AGENT_ONLINE_MS;
}
