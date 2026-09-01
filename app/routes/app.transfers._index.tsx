import { useState } from "react";
import type { LoaderFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getShopLocations } from "../lib/purchase-order.server";
import { getInventoryTransfersList } from "../lib/inventory-transfer.server";
import { TransferList, type TransferSummary } from "../components/transfers/TransferList";
import { CreateTransferModal } from "../components/transfers/CreateTransferModal";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const searchParam = url.searchParams.get("search");

  const [{ transfers, totalCount, stats }, locations] = await Promise.all([
    getInventoryTransfersList(shop, {
      status: statusParam,
      search: searchParam,
      limit: 100,
    }),
    getShopLocations(admin).catch(() => []),
  ]);

  const serializedTransfers: TransferSummary[] = transfers.map((t) => {
    const orderNames = Array.from(new Set(t.lineItems.map((li) => li.orderName).filter(Boolean))) as string[];
    return {
      id: t.id,
      transferNumber: t.transferNumber,
      status: t.status,
      transferType: t.transferType,
      originLocationName: t.originLocationName,
      destinationLocationName: t.destinationLocationName,
      carrier: t.carrier,
      trackingNumber: t.trackingNumber,
      trackingUrl: t.trackingUrl,
      expectedArrivalAt: t.expectedArrivalAt?.toISOString() ?? null,
      shippedAt: t.shippedAt?.toISOString() ?? null,
      receivedAt: t.receivedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      orderNames,
      lineItems: t.lineItems.map((li) => ({
        id: li.id,
        productTitle: li.productTitle,
        orderName: li.orderName,
        quantityTransfer: li.quantityTransfer,
        quantityReceived: li.quantityReceived,
      })),
    };
  });

  return {
    transfers: serializedTransfers,
    totalCount,
    stats,
    locations,
  };
};

export default function TransfersPage() {
  const { transfers, stats, locations } = useLoaderData<typeof loader>();
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const navigate = useNavigate();

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#f8fafc" }}>
      <TransferList
        transfers={transfers}
        stats={stats}
        onCreateClick={() => setCreateModalOpen(true)}
      />

      {createModalOpen && (
        <CreateTransferModal
          locations={locations}
          onClose={() => setCreateModalOpen(false)}
          onSuccess={(created) => {
            setCreateModalOpen(false);
            if (created?.id) {
              navigate(`/app/transfers/${created.id}`);
            } else {
              window.location.reload();
            }
          }}
        />
      )}
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(null);
}
