import type {
  ActionResult,
  AppState,
  DashboardMetrics,
  EventKind,
  InventoryRow,
  LedgerEvent,
  PaymentAllocation,
  PaymentEvent,
  PaymentSummary,
  PickupEvent,
  SaleEvent,
  StoreSnapshot,
} from './types';
import { generateId, hashPin, normalizeCategory, normalizeNote, toCsvCell } from './utils';

export const STORAGE_KEY = 'thorw.bildekommisjon.v1';
export const DEFAULT_PURCHASE_PRICE = 600;
export const DEFAULT_SALE_PRICE = 800;

type Listener = (state: AppState) => void;

interface AddPickupInput {
  occurredAt: string;
  category: string;
  quantity: number;
  costPerItem: number;
  note?: string;
}

interface AddSaleInput {
  occurredAt: string;
  category: string;
  quantity: number;
  salePricePerItem: number;
  note?: string;
}

interface MarkPaidInput {
  occurredAt: string;
  allocations: PaymentAllocation[];
  note?: string;
}

interface UpdateEventInput {
  id: string;
  occurredAt: string;
  note?: string;
  category?: string;
  quantity?: number;
  costPerItem?: number;
  salePricePerItem?: number;
}

const listeners = new Set<Listener>();
let appState = loadState();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getState(): AppState {
  return structuredClone(appState);
}

export function hasPin(): boolean {
  return Boolean(appState.auth.pinHash);
}

export function verifyPin(pin: string): boolean {
  if (!appState.auth.pinHash) {
    return false;
  }

  return hashPin(pin) === appState.auth.pinHash;
}

export function setPin(pin: string): ActionResult {
  if (!isValidPin(pin)) {
    return fail('PIN må være 4-12 sifre.');
  }

  return runMutation((draft) => {
    if (draft.auth.pinHash) {
      return fail('PIN er allerede satt. Bruk Bytt PIN i innstillinger.');
    }

    draft.auth.pinHash = hashPin(pin);
    return ok();
  });
}

export function changePin(currentPin: string, nextPin: string): ActionResult {
  if (!appState.auth.pinHash) {
    return fail('PIN er ikke satt ennå.');
  }

  if (hashPin(currentPin) !== appState.auth.pinHash) {
    return fail('Nåværende PIN stemmer ikke.');
  }

  if (!isValidPin(nextPin)) {
    return fail('Ny PIN må være 4-12 sifre.');
  }

  return runMutation((draft) => {
    draft.auth.pinHash = hashPin(nextPin);
    return ok();
  });
}

export function updateSettings(defaultPurchasePrice: number, defaultSalePrice: number): ActionResult {
  if (!isPositiveAmount(defaultPurchasePrice) || !isPositiveAmount(defaultSalePrice)) {
    return fail('Priser må være større enn 0.');
  }

  return runMutation((draft) => {
    draft.settings.defaultPurchasePrice = roundMoney(defaultPurchasePrice);
    draft.settings.defaultSalePrice = roundMoney(defaultSalePrice);
    return ok();
  });
}

export function addPickup(input: AddPickupInput): ActionResult {
  const category = normalizeCategory(input.category);
  const quantity = Math.floor(input.quantity);
  const costPerItem = roundMoney(input.costPerItem);

  if (!category) {
    return fail('Type/kategori må fylles ut.');
  }

  if (quantity <= 0) {
    return fail('Antall må være minst 1.');
  }

  if (!isPositiveAmount(costPerItem)) {
    return fail('Innkjøpspris må være større enn 0.');
  }

  return runMutation((draft) => {
    const now = new Date().toISOString();
    const pickup: PickupEvent = {
      id: generateId('pickup'),
      kind: 'pickup',
      occurredAt: toIsoOrNow(input.occurredAt),
      category,
      quantity,
      costPerItem,
      paidQuantity: 0,
      paid: false,
      note: normalizeNote(input.note ?? ''),
      createdAt: now,
      updatedAt: now,
    };

    draft.events.push(pickup);
    return ok();
  });
}

export function addSale(input: AddSaleInput): ActionResult {
  const category = normalizeCategory(input.category);
  const quantity = Math.floor(input.quantity);
  const salePricePerItem = roundMoney(input.salePricePerItem);

  if (!category) {
    return fail('Type/kategori må fylles ut.');
  }

  if (quantity <= 0) {
    return fail('Antall må være minst 1.');
  }

  if (!isPositiveAmount(salePricePerItem)) {
    return fail('Salgspris må være større enn 0.');
  }

  return runMutation((draft) => {
    const stock = getStockForCategory(draft.events, category);
    if (stock < quantity) {
      return fail(`Kan ikke selge ${quantity}. Du har bare ${stock} på lager i ${category}.`);
    }

    const now = new Date().toISOString();
    const sale: SaleEvent = {
      id: generateId('sale'),
      kind: 'sale',
      occurredAt: toIsoOrNow(input.occurredAt),
      category,
      quantity,
      salePricePerItem,
      costPerItem: roundMoney(draft.settings.defaultPurchasePrice),
      note: normalizeNote(input.note ?? ''),
      createdAt: now,
      updatedAt: now,
    };

    draft.events.push(sale);
    return ok();
  });
}

export function markPickupsPaid(input: MarkPaidInput): ActionResult {
  const normalizedAllocations = input.allocations
    .map((allocation) => ({
      pickupId: allocation.pickupId,
      quantity: Math.floor(allocation.quantity),
    }))
    .filter((allocation) => allocation.pickupId && allocation.quantity > 0);

  if (normalizedAllocations.length === 0) {
    return fail('Velg minst en henting med antall som skal markeres som betalt.');
  }

  return runMutation((draft) => {
    const pickupLookup = new Map(
      draft.events
        .filter((event): event is PickupEvent => event.kind === 'pickup')
        .map((pickup) => [pickup.id, pickup] as const),
    );

    const mergedByPickup = new Map<string, number>();

    for (const allocation of normalizedAllocations) {
      mergedByPickup.set(
        allocation.pickupId,
        (mergedByPickup.get(allocation.pickupId) ?? 0) + allocation.quantity,
      );
    }

    const validAllocations: PaymentAllocation[] = [];

    for (const [pickupId, requestedQty] of mergedByPickup) {
      const pickup = pickupLookup.get(pickupId);
      if (!pickup) {
        continue;
      }

      const remainingQty = Math.max(0, pickup.quantity - pickup.paidQuantity);
      if (remainingQty <= 0) {
        continue;
      }

      const appliedQty = Math.min(remainingQty, requestedQty);
      if (appliedQty > 0) {
        validAllocations.push({
          pickupId,
          quantity: appliedQty,
        });
      }
    }

    if (validAllocations.length === 0) {
      return fail('Ingen av valgte hentinger har ubetalt antall igjen.');
    }

    const now = new Date().toISOString();
    const paymentEvent: PaymentEvent = {
      id: generateId('payment'),
      kind: 'payment',
      occurredAt: toIsoOrNow(input.occurredAt),
      allocations: validAllocations,
      note: normalizeNote(input.note ?? ''),
      createdAt: now,
      updatedAt: now,
    };

    draft.events.push(paymentEvent);
    return ok();
  });
}
export function updateEvent(input: UpdateEventInput): ActionResult {
  return runMutation((draft) => {
    const event = draft.events.find((candidate) => candidate.id === input.id);

    if (!event) {
      return fail('Fant ikke hendelsen som skulle oppdateres.');
    }

    event.occurredAt = toIsoOrNow(input.occurredAt);
    event.note = normalizeNote(input.note ?? event.note);
    event.updatedAt = new Date().toISOString();

    if (event.kind === 'pickup') {
      const nextCategory = normalizeCategory(input.category ?? event.category);
      const nextQuantity = Math.floor(input.quantity ?? event.quantity);
      const nextCost = roundMoney(input.costPerItem ?? event.costPerItem);

      if (!nextCategory) {
        return fail('Type/kategori må fylles ut.');
      }

      if (nextQuantity <= 0) {
        return fail('Antall må være minst 1.');
      }

      if (!isPositiveAmount(nextCost)) {
        return fail('Innkjøpspris må være større enn 0.');
      }

      event.category = nextCategory;
      event.quantity = nextQuantity;
      event.costPerItem = nextCost;
    }

    if (event.kind === 'sale') {
      const nextCategory = normalizeCategory(input.category ?? event.category);
      const nextQuantity = Math.floor(input.quantity ?? event.quantity);
      const nextSalePrice = roundMoney(input.salePricePerItem ?? event.salePricePerItem);

      if (!nextCategory) {
        return fail('Type/kategori må fylles ut.');
      }

      if (nextQuantity <= 0) {
        return fail('Antall må være minst 1.');
      }

      if (!isPositiveAmount(nextSalePrice)) {
        return fail('Salgspris må være større enn 0.');
      }

      event.category = nextCategory;
      event.quantity = nextQuantity;
      event.salePricePerItem = nextSalePrice;
    }

    return ok();
  });
}

export function deleteEvent(id: string): ActionResult {
  return runMutation((draft) => {
    const index = draft.events.findIndex((event) => event.id === id);

    if (index < 0) {
      return fail('Fant ikke hendelsen som skulle slettes.');
    }

    draft.events.splice(index, 1);
    return ok();
  });
}

export function resetLedgerData(): ActionResult {
  return runMutation((draft) => {
    const currentPinHash = draft.auth.pinHash;
    const freshState = createDefaultState(currentPinHash);
    draft.events = freshState.events;
    draft.settings = freshState.settings;
    return ok();
  });
}

export function exportState(): AppState {
  return getState();
}

export function importState(input: unknown): ActionResult {
  try {
    const imported = sanitizeState(input);

    if (!imported.auth.pinHash && appState.auth.pinHash) {
      imported.auth.pinHash = appState.auth.pinHash;
    }

    const inventoryError = findNegativeInventory(imported.events);
    if (inventoryError) {
      return fail(
        `Importfeil: salgsdata overstiger lager for ${inventoryError.category} med ${Math.abs(
          inventoryError.quantity,
        )}.`,
      );
    }

    appState = imported;
    persistState(appState);
    notify();
    return ok();
  } catch {
    return fail('Kunne ikke importere data. Sjekk at filen er gyldig JSON fra appen.');
  }
}

export function exportCsv(): string {
  const headers = [
    'id',
    'kind',
    'occurredAt',
    'category',
    'quantity',
    'costPerItem',
    'salePricePerItem',
    'paid',
    'paidQuantity',
    'remainingQuantity',
    'paymentAmount',
    'paymentAllocations',
    'note',
  ];

  const paymentAmountLookup = new Map<string, number>();
  for (const summary of buildPaymentSummaries(appState.events)) {
    paymentAmountLookup.set(summary.payment.id, summary.amount);
  }

  const rows = appState.events.map((event) => {
    if (event.kind === 'pickup') {
      const remaining = Math.max(0, event.quantity - event.paidQuantity);
      return [
        event.id,
        event.kind,
        event.occurredAt,
        event.category,
        event.quantity,
        event.costPerItem,
        '',
        event.paid,
        event.paidQuantity,
        remaining,
        '',
        '',
        event.note,
      ];
    }

    if (event.kind === 'sale') {
      return [
        event.id,
        event.kind,
        event.occurredAt,
        event.category,
        event.quantity,
        event.costPerItem,
        event.salePricePerItem,
        '',
        '',
        '',
        '',
        '',
        event.note,
      ];
    }

    const allocations = event.allocations
      .map((allocation) => `${allocation.pickupId}:${allocation.quantity}`)
      .join('|');

    return [
      event.id,
      event.kind,
      event.occurredAt,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      paymentAmountLookup.get(event.id) ?? 0,
      allocations,
      event.note,
    ];
  });

  const csvRows = [headers, ...rows].map((row) => row.map((cell) => toCsvCell(cell)).join(','));
  return csvRows.join('\n');
}
export function getSnapshot(): StoreSnapshot {
  const state = getState();
  const inventory = buildInventory(state.events);
  const unpaidPickups = getUnpaidPickups(state.events);
  const payments = buildPaymentSummaries(state.events);
  const categories = buildCategories(state.events);
  const metrics = buildDashboardMetrics(state.events, inventory, payments);

  return {
    state,
    inventory,
    unpaidPickups,
    payments,
    categories,
    metrics,
  };
}

export function getPaymentAmount(payment: PaymentEvent, events: LedgerEvent[]): number {
  const pickupLookup = new Map<string, PickupEvent>();

  for (const event of events) {
    if (event.kind === 'pickup') {
      pickupLookup.set(event.id, event);
    }
  }

  return payment.allocations.reduce((sum, allocation) => {
    const pickup = pickupLookup.get(allocation.pickupId);
    if (!pickup) {
      return sum;
    }

    const appliedQty = Math.max(0, Math.min(allocation.quantity, pickup.quantity));
    return sum + appliedQty * pickup.costPerItem;
  }, 0);
}
function runMutation(mutator: (draft: AppState) => ActionResult): ActionResult {
  const draft = structuredClone(appState);
  const result = mutator(draft);

  if (!result.ok) {
    return result;
  }

  reconcileState(draft);

  const inventoryError = findNegativeInventory(draft.events);
  if (inventoryError) {
    return fail(
      `Denne endringen gir negativt lager for ${inventoryError.category} (${inventoryError.quantity}).`,
    );
  }

  appState = draft;
  persistState(appState);
  notify();

  return ok();
}

function notify(): void {
  for (const listener of listeners) {
    listener(getState());
  }
}

function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createDefaultState(null);
    }

    const parsed: unknown = JSON.parse(raw);
    return sanitizeState(parsed);
  } catch {
    return createDefaultState(null);
  }
}

function persistState(nextState: AppState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
}

function sanitizeState(input: unknown): AppState {
  const fallback = createDefaultState(null);
  if (!isRecord(input)) {
    return fallback;
  }

  const settingsInput = isRecord(input.settings) ? input.settings : {};
  const authInput = isRecord(input.auth) ? input.auth : {};

  const settings = {
    defaultPurchasePrice: isPositiveAmount(settingsInput.defaultPurchasePrice)
      ? roundMoney(settingsInput.defaultPurchasePrice)
      : DEFAULT_PURCHASE_PRICE,
    defaultSalePrice: isPositiveAmount(settingsInput.defaultSalePrice)
      ? roundMoney(settingsInput.defaultSalePrice)
      : DEFAULT_SALE_PRICE,
  };

  const auth = {
    pinHash: typeof authInput.pinHash === 'string' && authInput.pinHash ? authInput.pinHash : null,
  };

  const eventsInput = Array.isArray(input.events) ? input.events : [];
  const events = eventsInput
    .map((rawEvent) => sanitizeEvent(rawEvent, settings.defaultPurchasePrice, settings.defaultSalePrice))
    .filter((event): event is LedgerEvent => Boolean(event));

  const normalized: AppState = {
    version: 1,
    settings,
    auth,
    events,
  };

  reconcileState(normalized);
  return normalized;
}

function sanitizeEvent(
  rawEvent: unknown,
  defaultPurchasePrice: number,
  defaultSalePrice: number,
): LedgerEvent | null {
  if (!isRecord(rawEvent)) {
    return null;
  }

  const kindCandidate =
    typeof rawEvent.kind === 'string'
      ? rawEvent.kind
      : typeof rawEvent.type === 'string'
        ? rawEvent.type
        : '';

  const kind = normalizeKind(kindCandidate);
  if (!kind) {
    return null;
  }

  const now = new Date().toISOString();
  const base = {
    id: typeof rawEvent.id === 'string' && rawEvent.id ? rawEvent.id : generateId(kind),
    kind,
    occurredAt: toIsoOrNow(rawEvent.occurredAt),
    note: typeof rawEvent.note === 'string' ? normalizeNote(rawEvent.note) : '',
    createdAt: toIsoOrNow(rawEvent.createdAt ?? now),
    updatedAt: toIsoOrNow(rawEvent.updatedAt ?? now),
  };

  if (kind === 'pickup') {
    const category =
      typeof rawEvent.category === 'string' && normalizeCategory(rawEvent.category)
        ? normalizeCategory(rawEvent.category)
        : 'Ukjent type';

    const quantity = isPositiveInteger(rawEvent.quantity) ? Math.floor(rawEvent.quantity) : 1;
    const costPerItem = isPositiveAmount(rawEvent.costPerItem)
      ? roundMoney(rawEvent.costPerItem)
      : defaultPurchasePrice;
    const rawPaidQuantity = isPositiveInteger(rawEvent.paidQuantity)
      ? Math.floor(rawEvent.paidQuantity)
      : Boolean(rawEvent.paid)
        ? quantity
        : 0;

    return {
      ...base,
      kind: 'pickup',
      category,
      quantity,
      costPerItem,
      paidQuantity: Math.max(0, Math.min(quantity, rawPaidQuantity)),
      paid: false,
    };
  }

  if (kind === 'sale') {
    const category =
      typeof rawEvent.category === 'string' && normalizeCategory(rawEvent.category)
        ? normalizeCategory(rawEvent.category)
        : 'Ukjent type';

    const quantity = isPositiveInteger(rawEvent.quantity) ? Math.floor(rawEvent.quantity) : 1;
    const salePricePerItem = isPositiveAmount(rawEvent.salePricePerItem)
      ? roundMoney(rawEvent.salePricePerItem)
      : defaultSalePrice;

    const costPerItem = isPositiveAmount(rawEvent.costPerItem)
      ? roundMoney(rawEvent.costPerItem)
      : defaultPurchasePrice;

    return {
      ...base,
      kind: 'sale',
      category,
      quantity,
      salePricePerItem,
      costPerItem,
    };
  }

  const allocations = Array.isArray(rawEvent.allocations)
    ? rawEvent.allocations
        .map((allocation) =>
          isRecord(allocation) &&
          typeof allocation.pickupId === 'string' &&
          allocation.pickupId &&
          isPositiveInteger(allocation.quantity)
            ? {
                pickupId: allocation.pickupId,
                quantity: Math.floor(allocation.quantity),
              }
            : null,
        )
        .filter((allocation): allocation is PaymentAllocation => Boolean(allocation))
    : [];

  const legacyPickupIds = Array.isArray(rawEvent.pickupIds)
    ? rawEvent.pickupIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
    : [];

  const normalizedAllocations = allocations.length
    ? allocations
    : legacyPickupIds.map((pickupId) => ({
        pickupId,
        quantity: Number.MAX_SAFE_INTEGER,
      }));

  return {
    ...base,
    kind: 'payment',
    allocations: normalizedAllocations,
  };
}

function reconcileState(draft: AppState): void {
  draft.settings.defaultPurchasePrice = roundMoney(
    isPositiveAmount(draft.settings.defaultPurchasePrice)
      ? draft.settings.defaultPurchasePrice
      : DEFAULT_PURCHASE_PRICE,
  );
  draft.settings.defaultSalePrice = roundMoney(
    isPositiveAmount(draft.settings.defaultSalePrice)
      ? draft.settings.defaultSalePrice
      : DEFAULT_SALE_PRICE,
  );

  reconcilePaymentLinks(draft.events);
  draft.events.sort(compareEvents);
}

function reconcilePaymentLinks(events: LedgerEvent[]): void {
  const pickupById = new Map<string, PickupEvent>();

  for (const event of events) {
    if (event.kind === 'pickup') {
      event.paidQuantity = 0;
      event.paid = false;
      pickupById.set(event.id, event);
    }
  }

  const paymentEvents = events
    .filter((event): event is PaymentEvent => event.kind === 'payment')
    .sort((left, right) =>
      new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime(),
    );

  for (const payment of paymentEvents) {
    const allocationByPickup = new Map<string, number>();

    for (const allocation of payment.allocations) {
      if (!allocation.pickupId || allocation.quantity <= 0) {
        continue;
      }
      allocationByPickup.set(
        allocation.pickupId,
        (allocationByPickup.get(allocation.pickupId) ?? 0) + Math.floor(allocation.quantity),
      );
    }

    const validAllocations: PaymentAllocation[] = [];

    for (const [pickupId, requestedQty] of allocationByPickup) {
      const pickup = pickupById.get(pickupId);
      if (!pickup || requestedQty <= 0) {
        continue;
      }

      const remainingQty = Math.max(0, pickup.quantity - pickup.paidQuantity);
      if (remainingQty <= 0) {
        continue;
      }

      const appliedQty = Math.min(remainingQty, requestedQty);
      pickup.paidQuantity += appliedQty;

      if (appliedQty > 0) {
        validAllocations.push({
          pickupId,
          quantity: appliedQty,
        });
      }
    }

    payment.allocations = validAllocations;
  }

  for (const pickup of pickupById.values()) {
    pickup.paidQuantity = Math.max(0, Math.min(pickup.quantity, pickup.paidQuantity));
    pickup.paid = pickup.paidQuantity >= pickup.quantity;
  }

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === 'payment' && event.allocations.length === 0) {
      events.splice(index, 1);
    }
  }
}

function buildInventory(events: LedgerEvent[]): InventoryRow[] {
  const stock = new Map<string, number>();

  for (const event of events) {
    if (event.kind === 'pickup') {
      stock.set(event.category, (stock.get(event.category) ?? 0) + event.quantity);
    }

    if (event.kind === 'sale') {
      stock.set(event.category, (stock.get(event.category) ?? 0) - event.quantity);
    }
  }

  return Array.from(stock.entries())
    .filter(([, quantity]) => quantity > 0)
    .map(([category, quantity]) => ({ category, quantity }))
    .sort((left, right) => left.category.localeCompare(right.category, 'nb-NO'));
}

function buildCategories(events: LedgerEvent[]): string[] {
  const categories = new Set<string>();

  for (const event of events) {
    if ((event.kind === 'pickup' || event.kind === 'sale') && event.category) {
      categories.add(event.category);
    }
  }

  return Array.from(categories).sort((left, right) => left.localeCompare(right, 'nb-NO'));
}

function getUnpaidPickups(events: LedgerEvent[]): PickupEvent[] {
  return events
    .filter(
      (event): event is PickupEvent =>
        event.kind === 'pickup' && Math.max(0, event.quantity - event.paidQuantity) > 0,
    )
    .sort(compareEvents);
}

function buildPaymentSummaries(events: LedgerEvent[]): PaymentSummary[] {
  const payments = events.filter((event): event is PaymentEvent => event.kind === 'payment').sort(compareEvents);

  return payments.map((payment) => ({
    payment,
    amount: getPaymentAmount(payment, events),
    pickupCount: new Set(payment.allocations.map((allocation) => allocation.pickupId)).size,
    unitCount: payment.allocations.reduce((sum, allocation) => sum + allocation.quantity, 0),
  }));
}

function buildDashboardMetrics(
  events: LedgerEvent[],
  inventory: InventoryRow[],
  payments: PaymentSummary[],
): DashboardMetrics {
  let soldRevenue = 0;
  let soldQuantity = 0;
  let totalProfit = 0;

  for (const event of events) {
    if (event.kind === 'sale') {
      soldRevenue += event.quantity * event.salePricePerItem;
      soldQuantity += event.quantity;
      totalProfit += event.quantity * (event.salePricePerItem - event.costPerItem);
    }
  }

  const outstandingAmount = events.reduce((sum, event) => {
    if (event.kind !== 'pickup') {
      return sum;
    }

    const remainingQty = Math.max(0, event.quantity - event.paidQuantity);
    return sum + remainingQty * event.costPerItem;
  }, 0);

  const totalPaid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const inventoryTotal = inventory.reduce((sum, item) => sum + item.quantity, 0);

  return {
    inventoryTotal,
    outstandingAmount,
    soldRevenue,
    soldQuantity,
    totalProfit,
    totalPaid,
  };
}

function findNegativeInventory(events: LedgerEvent[]): { category: string; quantity: number } | null {
  const stock = new Map<string, number>();

  for (const event of events) {
    if (event.kind === 'pickup') {
      stock.set(event.category, (stock.get(event.category) ?? 0) + event.quantity);
    }

    if (event.kind === 'sale') {
      stock.set(event.category, (stock.get(event.category) ?? 0) - event.quantity);
    }
  }

  for (const [category, quantity] of stock) {
    if (quantity < 0) {
      return { category, quantity };
    }
  }

  return null;
}

function getStockForCategory(events: LedgerEvent[], category: string): number {
  return events.reduce((sum, event) => {
    if (event.kind === 'pickup' && event.category === category) {
      return sum + event.quantity;
    }

    if (event.kind === 'sale' && event.category === category) {
      return sum - event.quantity;
    }

    return sum;
  }, 0);
}

function compareEvents(left: LedgerEvent, right: LedgerEvent): number {
  const occurredDiff = new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime();
  if (occurredDiff !== 0) {
    return occurredDiff;
  }

  const updatedDiff = new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
  if (updatedDiff !== 0) {
    return updatedDiff;
  }

  return right.id.localeCompare(left.id, 'nb-NO');
}

function createDefaultState(pinHash: string | null): AppState {
  return {
    version: 1,
    settings: {
      defaultPurchasePrice: DEFAULT_PURCHASE_PRICE,
      defaultSalePrice: DEFAULT_SALE_PRICE,
    },
    auth: {
      pinHash,
    },
    events: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeKind(value: string): EventKind | null {
  if (value === 'pickup' || value === 'sale' || value === 'payment') {
    return value;
  }

  return null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isPositiveAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function toIsoOrNow(value: unknown): string {
  if (typeof value !== 'string') {
    return new Date().toISOString();
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }

  return parsed.toISOString();
}

function isValidPin(pin: string): boolean {
  return /^\d{4,12}$/.test(pin);
}

function ok(): ActionResult {
  return { ok: true };
}

function fail(error: string): ActionResult {
  return { ok: false, error };
}

