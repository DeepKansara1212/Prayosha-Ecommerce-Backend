export const IN_TRANSIT_CANCELLATION_MESSAGE =
  "This order cannot be cancelled because it is already in transit.";

const IN_TRANSIT_SHIPPING_STATUSES = new Set([
  "intransit",
  "outfordelivery",
  "attemptfail",
]);

export function isOrderInTransit(
  orderStatus: string,
  shippingStatus?: string,
): boolean {
  const normalizedShippingStatus = shippingStatus
    ?.replace(/[^a-z]/gi, "")
    .toLowerCase();

  return (
    orderStatus.toLowerCase() === "shipped" ||
    IN_TRANSIT_SHIPPING_STATUSES.has(normalizedShippingStatus ?? "")
  );
}
