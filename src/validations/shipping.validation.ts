import { z } from "zod";

export const createShipmentSchema = z.object({
  provider: z.string().min(1, "provider is required"),
  carrierName: z.string().trim().min(1).max(120).optional(),
  courierSlug: z.string().trim().min(1).max(100).regex(/^[a-z0-9-]+$/i).optional(),
  trackingNumber: z.string().trim().min(1).max(120).optional(),
  courierCompanyId: z.number().int().positive().optional(),
  shiprocketOrderId: z.string().regex(/^\d+$/).optional(),
  shipmentId: z.string().regex(/^\d+$/).optional(),
}).superRefine((value, ctx) => {
  if (value.courierCompanyId !== undefined && value.provider !== "shiprocket") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["courierCompanyId"],
      message: "Courier selection is only supported for ShipRocket",
    });
  }
  if (
    (value.shiprocketOrderId !== undefined || value.shipmentId !== undefined) &&
    (value.provider !== "shiprocket" || !value.shiprocketOrderId || !value.shipmentId)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["shipmentId"],
      message: "Both ShipRocket order and shipment IDs are required for recovery",
    });
  }
  if (value.provider !== "aftership") return;
  if (!value.carrierName) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["carrierName"],
      message: "Courier name is required for AfterShip tracking",
    });
  }
  if (!value.trackingNumber) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["trackingNumber"],
      message: "Tracking number is required for AfterShip tracking",
    });
  }
});

export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;
