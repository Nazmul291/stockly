import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { Form, useActionData, useNavigation, redirect } from "react-router";
import prisma from "../db.server";
import { loginAdmin, createAdminSession, requireAdmin } from "../lib/admin-auth.server";
import { ADMIN_ACCENT, adminInput, adminLabel, AdminBanner } from "../components/admin/AdminUI";

// Already signed in? Skip the form. requireAdmin throws a redirect when
// there's no session, which here just means "stay on the login page".
export const loader = async ({ request }: LoaderFunctionArgs) => {
  try {
    await requireAdmin(request);
    return redirect("/admin");
  } catch {
    return null;
  }
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  const username = ((form.get("username") as string) ?? "").trim();
  const password = (form.get("password") as string) ?? "";

  if (!username || !password) {
    return { error: "Enter both a username and password." };
  }

  const user = await loginAdmin(prisma.adminUser, username, password);
  // One message for "no such user", "wrong password" and "deactivated" alike —
  // a specific message would let an attacker enumerate valid usernames.
  if (!user) return { error: "Invalid username or password." };

  const cookie = await createAdminSession(user);
  return redirect("/admin", { headers: { "Set-Cookie": cookie } });
};

export default function AdminLoginPage() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";

  return (
    <div style={{ minHeight: "100vh", background: "#f6f6f7", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}>
      <div style={{ width: "100%", maxWidth: 380, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 28, boxShadow: "0 10px 40px rgba(0,0,0,0.06)" }}>
        <h1 style={{ margin: "0 0 4px", fontSize: 19, fontWeight: 700, color: "#111827" }}>Stock Alert Admin</h1>
        <p style={{ margin: "0 0 22px", fontSize: 13, color: "#6b7280" }}>Sign in to manage support and users.</p>

        {actionData?.error && <AdminBanner tone="error">{actionData.error}</AdminBanner>}

        <Form method="post">
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="username" style={adminLabel}>Username</label>
            <input id="username" name="username" type="text" required autoComplete="username" style={adminInput} />
          </div>
          <div style={{ marginBottom: 20 }}>
            <label htmlFor="password" style={adminLabel}>Password</label>
            <input id="password" name="password" type="password" required autoComplete="current-password" style={adminInput} />
          </div>
          <button
            type="submit"
            disabled={busy}
            style={{ width: "100%", padding: "10px 18px", borderRadius: 8, border: "none", background: busy ? "#9ca3af" : ADMIN_ACCENT, color: "#fff", fontSize: 14, fontWeight: 600, cursor: busy ? "not-allowed" : "pointer" }}
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </Form>
      </div>
    </div>
  );
}
