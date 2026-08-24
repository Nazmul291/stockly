import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { destroyAdminSession } from "../lib/admin-auth.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  return redirect("/admin/login", {
    headers: { "Set-Cookie": await destroyAdminSession(request) },
  });
};

// GET /admin/logout does nothing destructive — it just bounces to the login
// page. Sign-out itself is POST-only (see the Form in admin.tsx) so a
// prefetch or a crawler can't sign someone out.
export const loader = async () => redirect("/admin/login");
