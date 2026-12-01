import crypto from "crypto";
import { ApiError } from "../../../utils/ApiError";
import { IOrder } from "../../../models/order.model";
import { Product } from "../../../models/product.model";
import { parseWeightInKilograms } from "../weight";
import { User } from "../../../models/user.model";
import {
  IShippingProvider,
  ShippingRateItem,
  StandardShippingRate,
  StandardShipmentResult,
  StandardTrackingResult,
} from "../types";

const BASE_URL = "https://apiv2.shiprocket.in/v1/external";

export interface ShiprocketCredentials {
  email: string;
  password: string;
  channelId?: string;
  pickupLocation?: string;
  pickupPostcode?: string;
  defaultLength?: number;
  defaultBreadth?: number;
  defaultHeight?: number;
  defaultWeight?: number;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

// Keyed by a hash of the credentials so editing credentials in Admin
// invalidates any previously cached token for the old ones.
const tokenCache = new Map<string, CachedToken>();

function credentialsKey(creds: ShiprocketCredentials): string {
  return crypto
    .createHash("sha256")
    .update(`${creds.email}:${creds.password}`)
    .digest("hex");
}

export class ShiprocketProvider implements IShippingProvider {
  readonly slug = "shiprocket";
  private readonly credentials: ShiprocketCredentials;

  constructor(credentials: ShiprocketCredentials) {
    if (!credentials.email || !credentials.password) {
      throw new ApiError(503, "ShipRocket is not configured");
    }
    this.credentials = credentials;
  }

  private async fetchToken(): Promise<string> {
    const res = await fetch(`${BASE_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: this.credentials.email,
        password: this.credentials.password,
      }),
    });

    const data = (await res.json()) as { token?: string; message?: string };

    if (!res.ok || !data.token) {
      // DIAGNOSTIC: log ShipRocket's real status code and full response body
      // so we can see exactly what it rejected, instead of only the message
      // text (which can be generic/misleading on its own).
      console.error(
        `[ShipRocket] auth/login failed — status ${res.status} ${res.statusText}. ` +
          `Response body: ${JSON.stringify(data)}`,
      );
      // Always 502 (upstream failure) — never relay ShipRocket's own status
      // code, since a 401/403 here would otherwise be mistaken by the Admin
      // client for our own auth failing and wrongly log the admin out.
      throw new ApiError(
        502,
        data.message || "Failed to authenticate with ShipRocket",
      );
    }

    tokenCache.set(credentialsKey(this.credentials), {
      token: data.token,
      expiresAt: Date.now() + 23 * 60 * 60 * 1000,
    });

    return data.token;
  }

  private async getToken(): Promise<string> {
    const cached = tokenCache.get(credentialsKey(this.credentials));
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    return this.fetchToken();
  }

  async testConnection(): Promise<void> {
    await this.fetchToken();
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
    retryOn401 = true,
  ): Promise<T> {
    const token = await this.getToken();
    const res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(options.headers as Record<string, string>),
      },
    });

    if (res.status === 401 && retryOn401) {
      tokenCache.delete(credentialsKey(this.credentials));
      return this.request<T>(path, options, false);
    }

    const data = (await res.json()) as T & {
      message?: string;
      errors?: unknown;
    };

    if (!res.ok) {
      // Always 502 — see fetchToken() above for why we never relay
      // ShipRocket's own status code as if it were our own API's.
      const msg =
        (data as { message?: string }).message ||
        (typeof data === "object" && data !== null
          ? JSON.stringify(data)
          : "ShipRocket API error");
      throw new ApiError(502, msg);
    }

    return data;
  }

  private async resolveOrderPackage(items: ShippingRateItem[]): Promise<{
    weight: number;
    length: number;
    breadth: number;
    height: number;
  }> {
    const defaultWeight = this.credentials.defaultWeight ?? 0.5;
    const defaultLength = this.credentials.defaultLength ?? 10;
    const defaultBreadth = this.credentials.defaultBreadth ?? 10;
    const defaultHeight = this.credentials.defaultHeight ?? 10;
    const productIds = items.map((item) => item.product);
    const products = await Product.find({ _id: { $in: productIds } })
      .select("useCategoryShipping shipping category subCategory")
      .populate("category", "shipping")
      .populate("subCategory", "shipping");

    let totalWeight = 0;
    const dimensions = {
      length: [] as number[],
      breadth: [] as number[],
      height: [] as number[],
    };
    for (const item of items) {
      const product = products.find(
        (p) => p._id.toString() === item.product.toString(),
      );
      const categoryShipping = (
        product?.category as unknown as
          | {
              shipping?: {
                weight?: string;
                length?: string;
                breadth?: string;
                height?: string;
              };
            }
          | undefined
      )?.shipping;
      const subCategoryShipping = (
        product?.subCategory as unknown as
          | {
              shipping?: {
                weight?: string;
                length?: string;
                breadth?: string;
                height?: string;
              };
            }
          | undefined
      )?.shipping;
      const inheritedShipping = product?.useCategoryShipping
        ? {
            weight: subCategoryShipping?.weight ?? categoryShipping?.weight,
            length: subCategoryShipping?.length ?? categoryShipping?.length,
            breadth: subCategoryShipping?.breadth ?? categoryShipping?.breadth,
            height: subCategoryShipping?.height ?? categoryShipping?.height,
          }
        : product?.shipping;
      const totalShippingWeight = product?.shipping?.totalWeight;
      const itemWeight = totalShippingWeight
        ? parseWeightInKilograms(totalShippingWeight)
        : inheritedShipping?.weight != null
          ? parseWeightInKilograms(String(inheritedShipping.weight), true)
          : undefined;
      if (totalShippingWeight && itemWeight === undefined) {
        throw new Error(
          `Invalid total shipping weight for product "${item.name}". Use a value such as 250 g or 1.2 kg.`,
        );
      }
      totalWeight += (itemWeight ?? defaultWeight) * item.quantity;

      for (const key of ["length", "breadth", "height"] as const) {
        const rawDimension = inheritedShipping?.[key];
        if (rawDimension == null || !String(rawDimension).trim()) {
          dimensions[key].push(
            key === "length"
              ? defaultLength
              : key === "breadth"
                ? defaultBreadth
                : defaultHeight,
          );
          continue;
        }
        const match = String(rawDimension)
          .trim()
          .match(/^(\d+(?:\.\d+)?)\s*(?:cm)?$/i);
        if (!match || Number(match[1]) <= 0) {
          throw new Error(
            `Invalid shipping ${key} for product "${item.name}". Enter a positive measurement in centimeters.`,
          );
        }
        dimensions[key].push(Number(match[1]));
      }
    }

    return {
      weight: Math.max(totalWeight, 0.1),
      length: dimensions.length.length
        ? Math.max(...dimensions.length)
        : defaultLength,
      breadth: dimensions.breadth.length
        ? Math.max(...dimensions.breadth)
        : defaultBreadth,
      height: dimensions.height.length
        ? Math.max(...dimensions.height)
        : defaultHeight,
    };
  }

  async calculateShippingRate(
    items: ShippingRateItem[],
    deliveryPostcode: string,
    paymentMethod: "cod" | "prepaid",
    declaredValue: number,
  ): Promise<StandardShippingRate> {
    const rates = await this.calculateShippingRates(
      items,
      deliveryPostcode,
      paymentMethod,
      declaredValue,
    );
    return rates[0];
  }

  async calculateShippingRates(
    items: ShippingRateItem[],
    deliveryPostcode: string,
    paymentMethod: "cod" | "prepaid",
    declaredValue: number,
  ): Promise<StandardShippingRate[]> {
    const pickupPostcode = this.credentials.pickupPostcode?.trim();
    if (!pickupPostcode || !/^\d{6}$/.test(pickupPostcode)) {
      throw new ApiError(
        400,
        "Set a valid 6-digit Shiprocket pickup postcode in the shipping provider settings to calculate live rates",
      );
    }

    const packageDetails = await this.resolveOrderPackage(items);
    const volumetricWeight =
      (packageDetails.length *
        packageDetails.breadth *
        packageDetails.height) /
      5000;
    const query = new URLSearchParams({
      pickup_postcode: pickupPostcode,
      delivery_postcode: deliveryPostcode,
      weight: String(Math.max(packageDetails.weight, volumetricWeight)),
      length: String(packageDetails.length),
      breadth: String(packageDetails.breadth),
      height: String(packageDetails.height),
      cod: paymentMethod === "cod" ? "1" : "0",
      declared_value: String(Math.max(0, declaredValue)),
    });
    const data = await this.request<{
      data?: {
        available_courier_companies?: Array<{
          courier_company_id?: number;
          courier_name?: string;
          rate?: number;
          total_charges?: number;
          freight_charge?: number;
          cod_charges?: number;
          other_charges?: number;
        }>;
      };
      available_courier_companies?: Array<{
        courier_company_id?: number;
        courier_name?: string;
        rate?: number;
        total_charges?: number;
        freight_charge?: number;
        cod_charges?: number;
        other_charges?: number;
      }>;
      message?: string;
    }>(`/courier/serviceability/?${query.toString()}`, { method: "GET" });

    const courierOptions =
      data.data?.available_courier_companies ??
      data.available_courier_companies ??
      [];
    const rates: StandardShippingRate[] = courierOptions.flatMap((courier) => {
      const charge =
        courier.rate ??
        courier.total_charges ??
        (courier.freight_charge == null
          ? undefined
          : courier.freight_charge +
            (courier.cod_charges ?? 0) +
            (courier.other_charges ?? 0));
      if (
        typeof charge !== "number" ||
        !Number.isFinite(charge) ||
        charge < 0 ||
        typeof courier.courier_company_id !== "number" ||
        !Number.isSafeInteger(courier.courier_company_id) ||
        courier.courier_company_id <= 0
      ) {
        return [];
      }

      return [
        {
          charge,
          courierCompanyId: courier.courier_company_id,
          ...(courier.courier_name
            ? { courierName: courier.courier_name }
            : {}),
        },
      ];
    }).sort((a, b) => a.charge - b.charge);

    if (rates.length === 0) {
      throw new ApiError(
        422,
        data.message ||
          "Shiprocket has no available courier service for this delivery postcode and parcel",
      );
    }

    return rates.map((rate) => ({
      ...rate,
      charge: Math.round(rate.charge * 100) / 100,
    }));
  }

  async createShipment(
    order: IOrder,
    options?: { courierCompanyId?: number },
  ): Promise<StandardShipmentResult> {
    const user = await User.findById(order.user).select("email");
    const packageDetails = await this.resolveOrderPackage(order.items);

    const payload: Record<string, unknown> = {
      order_id: order.orderNumber,
      order_date: order.createdAt.toISOString().split("T")[0],
      pickup_location: this.credentials.pickupLocation || "Primary",
      billing_customer_name: order.shippingAddress.fullName,
      billing_last_name: "",
      billing_address: order.shippingAddress.line1,
      billing_address_2: order.shippingAddress.line2 || "",
      billing_city: order.shippingAddress.city,
      billing_state: order.shippingAddress.state,
      billing_pincode: order.shippingAddress.pincode,
      billing_country: "India",
      billing_email: user?.email || "",
      billing_phone: order.shippingAddress.phone,
      shipping_is_billing: true,
      shipping_customer_name: order.shippingAddress.fullName,
      shipping_last_name: "",
      shipping_address: order.shippingAddress.line1,
      shipping_address_2: order.shippingAddress.line2 || "",
      shipping_city: order.shippingAddress.city,
      shipping_state: order.shippingAddress.state,
      shipping_pincode: order.shippingAddress.pincode,
      shipping_country: "India",
      shipping_email: user?.email || "",
      shipping_phone: order.shippingAddress.phone,
      order_items: order.items.map((item) => ({
        name: item.name,
        sku: item.sku,
        units: item.quantity,
        selling_price: item.price,
        discount: 0,
        tax: 0,
      })),
      payment_method: order.paymentMethod === "cod" ? "COD" : "Prepaid",
      sub_total: order.total,
      length: packageDetails.length,
      breadth: packageDetails.breadth,
      height: packageDetails.height,
      weight: packageDetails.weight,
    };

    if (this.credentials.channelId) {
      payload.channel_id = this.credentials.channelId;
    }

    const data = await this.request<{
      order_id?: number | string;
      shipment_id?: number | string;
      message?: string;
    }>("/orders/create/adhoc", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const shiprocketOrderId = String(data.order_id ?? "");
    const shipmentId = String(data.shipment_id ?? "");

    if (!shiprocketOrderId || !shipmentId) {
      throw new ApiError(
        502,
        `ShipRocket may have created order "${order.orderNumber}" but did not return both order and shipment IDs. ` +
          `${data.message || "Check ShipRocket before retrying."}`,
      );
    }

    const numericShipmentId = Number(shipmentId);
    if (!Number.isSafeInteger(numericShipmentId) || numericShipmentId <= 0) {
      throw new ApiError(
        502,
        `ShipRocket returned an invalid shipment ID for order ${shiprocketOrderId}. ` +
          `Check ShipRocket before retrying.`,
      );
    }

    order.shipmentId = shipmentId;
    order.shippingMeta = {
      ...(order.shippingMeta ?? {}),
      shiprocketOrderId,
    };
    order.shipmentCreatedAt = new Date();
    await order.save();
    return this.resumeShipment(order, options);
  }

  async resumeShipment(
    order: IOrder,
    options?: { courierCompanyId?: number },
  ): Promise<StandardShipmentResult> {
    const shipmentId = order.shipmentId;
    const shiprocketOrderId = (
      order.shippingMeta as { shiprocketOrderId?: string } | undefined
    )?.shiprocketOrderId;
    const numericShipmentId = Number(shipmentId);

    if (
      !shipmentId ||
      !shiprocketOrderId ||
      !Number.isSafeInteger(numericShipmentId) ||
      numericShipmentId <= 0
    ) {
      throw new ApiError(400, "ShipRocket order and shipment IDs are required to resume fulfillment");
    }

    const withShipmentContext = async <T>(
      step: string,
      operation: () => Promise<T>,
    ): Promise<T> => {
      try {
        return await operation();
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new ApiError(
          502,
          `ShipRocket order ${shiprocketOrderId} (shipment ${shipmentId}) was created, but ${step} failed: ${reason}. ` +
            `The existing shipment is saved; retry with another courier if AWB assignment failed.`,
        );
      }
    };

    let awbCode = order.awbNumber;
    let carrierName = order.carrier;
    let assignedCourierId = (
      order.shippingMeta as { courierCompanyId?: number } | undefined
    )?.courierCompanyId;

    if (!awbCode) {
      const quotedCourierCompanyId = (
        order.shippingMeta as { quotedCourierCompanyId?: number } | undefined
      )?.quotedCourierCompanyId;
      const courierCompanyId =
        options?.courierCompanyId ?? quotedCourierCompanyId;
      const assigned = await withShipmentContext(
        "AWB/courier assignment",
        async () => {
          const result = await this.request<{
            response?: {
              data?: {
                awb_code?: string;
                courier_company_id?: number;
                courier_name?: string;
              };
            };
            awb_code?: string;
            courier_company_id?: number;
            courier_name?: string;
            message?: string;
          }>("/courier/assign/awb", {
            method: "POST",
            body: JSON.stringify({
              shipment_id: numericShipmentId,
              ...(courierCompanyId ? { courier_id: courierCompanyId } : {}),
            }),
          });

          const data = result.response?.data ?? result;
          if (!data.awb_code) {
            throw new ApiError(
              502,
              result.message ||
                "ShipRocket did not assign an AWB. Select another available courier and retry.",
            );
          }
          return data;
        },
      );
      awbCode = assigned.awb_code;
      carrierName = assigned.courier_name;
      assignedCourierId = assigned.courier_company_id;
      order.awbNumber = awbCode;
      order.carrier = carrierName;
      order.shippingStatus = "Shipment finalization pending";
      order.shippingMeta = {
        ...(order.shippingMeta as Record<string, unknown> | undefined),
        courierCompanyId: assignedCourierId,
      };
      await order.save();
    }

    await withShipmentContext("pickup request", async () => {
      try {
        const result = await this.request<{
          pickup_status?: number | string | boolean;
          message?: string;
        }>("/courier/generate/pickup", {
          method: "POST",
          body: JSON.stringify({ shipment_id: [numericShipmentId] }),
        });

        if (
          result.pickup_status !== 1 &&
          result.pickup_status !== "1" &&
          result.pickup_status !== true
        ) {
          throw new ApiError(
            502,
            result.message || "ShipRocket did not confirm the pickup request",
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/already in pickup queue/i.test(message)) return;
        throw err;
      }
    });

    const manifestUrl = await withShipmentContext(
      "manifest generation",
      async () => {
        const result = await this.request<{
          status?: number | string;
          manifest_url?: string;
          message?: string;
        }>("/manifests/generate", {
          method: "POST",
          body: JSON.stringify({ shipment_id: [numericShipmentId] }),
        });

        if (
          (result.status !== 1 && result.status !== "1") ||
          !result.manifest_url
        ) {
          throw new ApiError(
            502,
            result.message || "ShipRocket did not return a manifest URL",
          );
        }
        return result.manifest_url;
      },
    );

    const shippingMeta = order.shippingMeta as Record<string, unknown> | undefined;
    order.shippingMeta = {
      ...(shippingMeta ?? {}),
      shiprocketOrderId,
      ...(assignedCourierId ? { courierCompanyId: assignedCourierId } : {}),
    };
    return {
      shipmentId,
      trackingNumber: awbCode,
      carrier: carrierName,
      status: "Pickup Scheduled",
      manifestUrl,
      providerMeta: order.shippingMeta as Record<string, unknown>,
    };
  }

  async cancelShipment(order: IOrder): Promise<void> {
    const shiprocketOrderId = (
      order.shippingMeta as { shiprocketOrderId?: string } | undefined
    )?.shiprocketOrderId;

    // A shipment reservation can exist before ShipRocket ever returns a real
    // shipment/order reference. In that case there is nothing to cancel on the
    // provider side, so treat the cancellation as a local cleanup instead of
    // surfacing a hard 400/502 to the admin UI.
    if (!shiprocketOrderId && !order.shipmentId) {
      return;
    }

    if (!shiprocketOrderId) {
      throw new ApiError(
        400,
        "No ShipRocket order reference found on this order",
      );
    }

    await this.request("/orders/cancel", {
      method: "POST",
      body: JSON.stringify({ ids: [shiprocketOrderId] }),
    });
  }

  async trackShipment(order: IOrder): Promise<StandardTrackingResult> {
    if (!order.shipmentId) {
      throw new ApiError(400, "Order has no ShipRocket shipment id");
    }

    const data = await this.request<{
      tracking_data?: {
        shipment_status?: string;
        awb_code?: string;
        courier_name?: string;
        track_url?: string;
        etd?: string;
        shipment_track_activities?: Array<{
          date?: string;
          activity?: string;
          location?: string;
        }>;
      };
    }>(`/courier/track/shipment/${order.shipmentId}`, { method: "GET" });

    const tracking = data.tracking_data ?? {};

    return {
      status: tracking.shipment_status || "Unknown",
      trackingNumber: tracking.awb_code || undefined,
      carrier: tracking.courier_name || undefined,
      trackingUrl: tracking.track_url || undefined,
      estimatedDelivery: tracking.etd || undefined,
      checkpoints: (tracking.shipment_track_activities || []).map((a) => ({
        time: a.date || "",
        message: a.activity || "",
        location: a.location || "",
      })),
    };
  }

  async downloadLabel(order: IOrder): Promise<{ labelUrl: string }> {
    if (!order.shipmentId) {
      throw new ApiError(400, "Order has no ShipRocket shipment id");
    }

    const data = await this.request<{
      label_url?: string;
      response?: { label_url?: string };
      message?: string;
    }>("/courier/generate/label", {
      method: "POST",
      body: JSON.stringify({ shipment_id: [order.shipmentId] }),
    });

    const labelUrl = data.label_url || data.response?.label_url;
    if (!labelUrl) {
      throw new ApiError(
        502,
        data.message || "ShipRocket did not return a label URL",
      );
    }

    return { labelUrl };
  }

  async generateInvoice(order: IOrder): Promise<{ invoiceUrl: string }> {
    const shiprocketOrderId = (
      order.shippingMeta as { shiprocketOrderId?: string } | undefined
    )?.shiprocketOrderId;
    if (!shiprocketOrderId) {
      throw new ApiError(
        400,
        "No ShipRocket order reference found on this order",
      );
    }

    const data = await this.request<{
      invoice_url?: string;
      message?: string;
    }>("/orders/print/invoice", {
      method: "POST",
      body: JSON.stringify({ ids: [shiprocketOrderId] }),
    });

    if (!data.invoice_url) {
      throw new ApiError(
        502,
        data.message || "ShipRocket did not return an invoice URL",
      );
    }

    return { invoiceUrl: data.invoice_url };
  }
}

export function mapShiprocketStatusToOrderStatus(
  shiprocketStatus: string,
): IOrder["status"] | null {
  const normalized = shiprocketStatus.toUpperCase().trim();

  const map: Record<string, IOrder["status"]> = {
    "PICKUP PENDING": "processing",
    "PICKUP SCHEDULED": "processing",
    "IN TRANSIT": "shipped",
    "OUT FOR DELIVERY": "shipped",
    DELIVERED: "delivered",
    CANCELLED: "cancelled",
    "RTO INITIATED": "cancelled",
    "RTO DELIVERED": "cancelled",
  };

  return map[normalized] ?? null;
}
