import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { listShippingLocations } from "../lib/shipping-location.server";

// Saved secondary delivery addresses for the Ship To picker.
//
// Its own resource route rather than loader data because the Create Purchase
// Order modal is mounted from four different pages; fetching on demand keeps
// every one of those loaders unchanged, and the list is only needed once the
// merchant actually ticks "deliver somewhere else".
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const locations = await listShippingLocations(session.shop);
  return Response.json({ locations });
};
