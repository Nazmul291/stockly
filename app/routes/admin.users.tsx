import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useActionData, Form, useNavigation } from "react-router";
import { useState } from "react";
import type { AdminRole } from "@prisma/client";
import prisma from "../db.server";
import { requireAdmin, createAdminUser, hashPassword } from "../lib/admin-auth.server";
import {
  AdminCard, AdminButton, AdminBanner, adminInput, adminLabel, adminTh, adminTd,
} from "../components/admin/AdminUI";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const me = await requireAdmin(request);
  const users = await prisma.adminUser.findMany({
    orderBy: [{ role: "asc" }, { username: "asc" }],
    select: { id: true, username: true, role: true, isActive: true, lastSeenAt: true, createdAt: true },
  });
  return {
    me,
    users: users.map((u) => ({ ...u, lastSeenAt: u.lastSeenAt?.toISOString() ?? null, createdAt: u.createdAt.toISOString() })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const me = await requireAdmin(request);
  // Only a full ADMIN can manage staff — a SUPPORT_AGENT reaching this action
  // directly (the UI hides it) must still be refused server-side.
  if (me.role !== "ADMIN") return { error: "Only an admin can manage users." };

  const form = await request.formData();
  const intent = form.get("intent") as string;
  const id = ((form.get("id") as string) ?? "").trim();

  if (intent === "create") {
    const username = ((form.get("username") as string) ?? "").trim();
    const password = (form.get("password") as string) ?? "";
    const role = ((form.get("role") as string) === "ADMIN" ? "ADMIN" : "SUPPORT_AGENT") as AdminRole;
    if (!username || password.length < 8) {
      return { error: "Username is required and the password must be at least 8 characters." };
    }
    if (await prisma.adminUser.findUnique({ where: { username } })) {
      return { error: `"${username}" already exists.` };
    }
    await createAdminUser(prisma.adminUser, username, password, role);
    return { success: `Created ${username}.` };
  }

  if (intent === "toggle_active") {
    if (id === me.id) return { error: "You can't deactivate your own account." };
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) return { error: "User not found." };
    await prisma.adminUser.update({ where: { id }, data: { isActive: !user.isActive } });
    return { success: `${user.username} is now ${user.isActive ? "inactive" : "active"}.` };
  }

  if (intent === "reset_password") {
    const password = (form.get("password") as string) ?? "";
    if (password.length < 8) return { error: "The new password must be at least 8 characters." };
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) return { error: "User not found." };
    await prisma.adminUser.update({ where: { id }, data: { passwordHash: await hashPassword(password) } });
    return { success: `Password reset for ${user.username}.` };
  }

  if (intent === "delete") {
    if (id === me.id) return { error: "You can't delete your own account." };
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) return { error: "User not found." };
    // Conversations reference the agent via a nullable assignedToId with no
    // cascade — detach them first so deleting an agent never destroys chat
    // history or trips the foreign key.
    await prisma.chatConversation.updateMany({ where: { assignedToId: id }, data: { assignedToId: null } });
    await prisma.adminUser.delete({ where: { id } });
    return { success: `Deleted ${user.username}.` };
  }

  return { error: "Unknown action." };
};

export default function AdminUsers() {
  const { me, users } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const [resettingId, setResettingId] = useState<string | null>(null);
  const canManage = me.role === "ADMIN";

  return (
    <>
      <h1 style={{ margin: "0 0 20px", fontSize: 20, fontWeight: 700, color: "#111827" }}>Users</h1>

      {actionData && "error" in actionData && actionData.error && <AdminBanner tone="error">{actionData.error}</AdminBanner>}
      {actionData && "success" in actionData && actionData.success && <AdminBanner tone="success">{actionData.success}</AdminBanner>}

      <AdminCard title="Admin users">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "2px solid #e5e7eb" }}>
                {["User", "Role", "Status", "Last seen", ...(canManage ? [""] : [])].map((h) => (
                  <th key={h} style={adminTh}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} style={{ borderBottom: "1px solid #f3f4f6", opacity: u.isActive ? 1 : 0.55 }}>
                  <td style={{ ...adminTd, fontWeight: 600, color: "#111827" }}>
                    {u.username}{u.id === me.id && <span style={{ color: "#9ca3af", fontWeight: 400 }}> (you)</span>}
                  </td>
                  <td style={adminTd}>{u.role === "ADMIN" ? "Admin" : "Support agent"}</td>
                  <td style={adminTd}>{u.isActive ? "Active" : "Inactive"}</td>
                  <td style={{ ...adminTd, color: "#6b7280" }}>
                    {u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : "Never"}
                  </td>
                  {canManage && (
                    <td style={{ ...adminTd, whiteSpace: "nowrap" }}>
                      <Form method="post" style={{ display: "inline" }}>
                        <input type="hidden" name="intent" value="toggle_active" />
                        <input type="hidden" name="id" value={u.id} />
                        <AdminButton type="submit" variant="secondary" small disabled={busy || u.id === me.id}>
                          {u.isActive ? "Deactivate" : "Activate"}
                        </AdminButton>
                      </Form>
                      <span style={{ display: "inline-block", width: 6 }} />
                      <AdminButton variant="secondary" small onClick={() => setResettingId(resettingId === u.id ? null : u.id)}>
                        Reset password
                      </AdminButton>
                      <span style={{ display: "inline-block", width: 6 }} />
                      <Form
                        method="post"
                        style={{ display: "inline" }}
                        onSubmit={(e) => { if (!window.confirm(`Delete ${u.username}?`)) e.preventDefault(); }}
                      >
                        <input type="hidden" name="intent" value="delete" />
                        <input type="hidden" name="id" value={u.id} />
                        <AdminButton type="submit" variant="danger" small disabled={busy || u.id === me.id}>Delete</AdminButton>
                      </Form>

                      {resettingId === u.id && (
                        <Form method="post" style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center" }}>
                          <input type="hidden" name="intent" value="reset_password" />
                          <input type="hidden" name="id" value={u.id} />
                          <input
                            name="password" type="password" required minLength={8}
                            placeholder="New password (min 8)" autoComplete="new-password"
                            style={{ ...adminInput, width: 220 }}
                          />
                          <AdminButton type="submit" small disabled={busy}>Save</AdminButton>
                        </Form>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminCard>

      {canManage && (
        <AdminCard title="Add a user">
          <Form method="post" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <input type="hidden" name="intent" value="create" />
            <div style={{ flex: "1 1 180px" }}>
              <label htmlFor="newUsername" style={adminLabel}>Username</label>
              <input id="newUsername" name="username" type="text" required style={adminInput} />
            </div>
            <div style={{ flex: "1 1 180px" }}>
              <label htmlFor="newPassword" style={adminLabel}>Password</label>
              <input id="newPassword" name="password" type="password" required minLength={8} autoComplete="new-password" style={adminInput} />
            </div>
            <div style={{ flex: "0 1 160px" }}>
              <label htmlFor="newRole" style={adminLabel}>Role</label>
              <select id="newRole" name="role" defaultValue="SUPPORT_AGENT" style={adminInput}>
                <option value="SUPPORT_AGENT">Support agent</option>
                <option value="ADMIN">Admin</option>
              </select>
            </div>
            <AdminButton type="submit" disabled={busy}>Add user</AdminButton>
          </Form>
        </AdminCard>
      )}
    </>
  );
}
