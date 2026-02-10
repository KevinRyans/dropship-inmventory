export type EventKind = 'pickup' | 'sale' | 'payment';

export interface BaseEvent {
  id: string;
  kind: EventKind;
  occurredAt: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PickupEvent extends BaseEvent {
  kind: 'pickup';
  category: string;
  quantity: number;
  costPerItem: number;
  paidQuantity: number;
  paid: boolean;
}

export interface SaleEvent extends BaseEvent {
  kind: 'sale';
  category: string;
  quantity: number;
  salePricePerItem: number;
  costPerItem: number;
}

export interface PaymentAllocation {
  pickupId: string;
  quantity: number;
}

export interface PaymentEvent extends BaseEvent {
  kind: 'payment';
  allocations: PaymentAllocation[];
}

export type LedgerEvent = PickupEvent | SaleEvent | PaymentEvent;

export interface AppSettings {
  defaultPurchasePrice: number;
  defaultSalePrice: number;
}

export interface AuthSettings {
  pinHash: string | null;
}

export interface AppState {
  version: 1;
  settings: AppSettings;
  auth: AuthSettings;
  events: LedgerEvent[];
}

export interface InventoryRow {
  category: string;
  quantity: number;
}

export interface DashboardMetrics {
  inventoryTotal: number;
  outstandingAmount: number;
  soldRevenue: number;
  soldQuantity: number;
  totalProfit: number;
  totalPaid: number;
}

export interface PaymentSummary {
  payment: PaymentEvent;
  amount: number;
  pickupCount: number;
  unitCount: number;
}

export interface StoreSnapshot {
  state: AppState;
  inventory: InventoryRow[];
  unpaidPickups: PickupEvent[];
  payments: PaymentSummary[];
  categories: string[];
  metrics: DashboardMetrics;
}

export type ActionResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
    };
