import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { Order } from "../models/order.model";
import { User } from "../models/user.model";
import { WalletTransaction } from "../models/walletTransaction.model";
import { awardDeliveredOrderCashback } from "./cashback.service";

vi.mock("../models/order.model", () => ({
  Order: { findOneAndUpdate: vi.fn(), updateOne: vi.fn() },
}));
vi.mock("../models/user.model", () => ({
  User: { findByIdAndUpdate: vi.fn() },
}));
vi.mock("../models/walletTransaction.model", () => ({
  WalletTransaction: { findOne: vi.fn(), create: vi.fn() },
}));

const makeOrder = (status: "processing" | "delivered") => ({
  _id: new Types.ObjectId(),
  user: new Types.ObjectId(),
  status,
  subtotal: 1000,
  discount: 100,
  cashbackUsed: 50,
  total: 850,
  cashbackEarned: 0,
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("awardDeliveredOrderCashback", () => {
  it("does not award cashback before delivery", async () => {
    const order = makeOrder("processing");

    await expect(awardDeliveredOrderCashback(order)).resolves.toBe(0);

    expect(WalletTransaction.findOne).not.toHaveBeenCalled();
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
    expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("awards cashback only once after delivery", async () => {
    const order = makeOrder("delivered");
    vi.mocked(WalletTransaction.findOne).mockResolvedValue(null);
    vi.mocked(Order.findOneAndUpdate)
      .mockResolvedValueOnce(order as never)
      .mockResolvedValueOnce(null);
    vi.mocked(User.findByIdAndUpdate).mockResolvedValue({} as never);
    vi.mocked(WalletTransaction.create).mockResolvedValue({} as never);

    await expect(awardDeliveredOrderCashback(order)).resolves.toBe(17);
    await expect(awardDeliveredOrderCashback(order)).resolves.toBe(0);

    expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);
    expect(WalletTransaction.create).toHaveBeenCalledTimes(1);
    expect(order.cashbackEarned).toBe(17);
  });

  it("does not re-award cashback already recorded for a legacy order", async () => {
    const order = makeOrder("delivered");
    vi.mocked(WalletTransaction.findOne).mockResolvedValue({} as never);

    await expect(awardDeliveredOrderCashback(order)).resolves.toBe(0);

    expect(Order.updateOne).toHaveBeenCalledTimes(1);
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
    expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});
