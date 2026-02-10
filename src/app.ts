import type {
  ActionResult,
  EventKind,
  InventoryRow,
  LedgerEvent,
  PaymentAllocation,
  PickupEvent,
  SaleEvent,
  StoreSnapshot,
} from './types';
import {
  DEFAULT_PURCHASE_PRICE,
  DEFAULT_SALE_PRICE,
  addPickup,
  addSale,
  changePin,
  deleteEvent,
  exportCsv,
  exportState,
  getPaymentAmount,
  getSnapshot,
  hasPin,
  importState,
  markPickupsPaid,
  resetLedgerData,
  setPin,
  subscribe,
  updateEvent,
  updateSettings,
  verifyPin,
} from './store';
import {
  downloadFile,
  escapeHtml,
  formatCurrency,
  formatDateTime,
  formatInt,
  fromLocalDateTimeInput,
  nowLocalDateTimeInput,
  parsePositiveInt,
  parsePositiveNumber,
  toLocalDateTimeInput,
} from './utils';

type TabId = 'dashboard' | 'inventory' | 'history' | 'payments' | 'settings';
type ToastKind = 'success' | 'error' | 'info';

type ModalState =
  | {
      kind: 'pickup';
      occurredAt: string;
      category: string;
      quantity: number;
      costPerItem: number;
      note: string;
    }
  | {
      kind: 'sale';
      occurredAt: string;
      category: string;
      quantity: number;
      salePricePerItem: number;
      note: string;
    }
  | {
      kind: 'edit';
      eventId: string;
    };

interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

interface UIState {
  activeTab: TabId;
  modal: ModalState | null;
  toast: ToastMessage | null;
  inventorySearch: string;
  quickAmount: number;
  selectedCategory: string | null;
  historyKind: EventKind | 'all';
  historyCategory: string | 'all';
  historyFrom: string;
  historyTo: string;
  paymentSelection: Map<string, number>;
  paymentOccurredAt: string;
  paymentNote: string;
}

interface PaymentCategoryGroup {
  category: string;
  remainingQty: number;
  outstandingAmount: number;
  pickupCount: number;
}

const SESSION_UNLOCK_KEY = 'thorw.session.unlocked';
const TOAST_DURATION_MS = 2_800;
const FIXED_INVENTORY_CATEGORIES = ['Marlboro Gold', 'Marlboro Rød', 'Prince Rød'] as const;

const uiState: UIState = {
  activeTab: 'dashboard',
  modal: null,
  toast: null,
  inventorySearch: '',
  quickAmount: 1,
  selectedCategory: null,
  historyKind: 'all',
  historyCategory: 'all',
  historyFrom: '',
  historyTo: '',
  paymentSelection: new Map<string, number>(),
  paymentOccurredAt: nowLocalDateTimeInput(),
  paymentNote: '',
};

let rootElement: HTMLElement | null = null;
let unlocked = sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1';
let toastTimeoutId: number | null = null;

export function mountApp(root: HTMLElement): void {
  rootElement = root;
  root.addEventListener('click', onRootClick);
  root.addEventListener('submit', onRootSubmit);
  root.addEventListener('change', onRootChange);
  root.addEventListener('input', onRootInput);

  subscribe(() => {
    const snapshot = getSnapshot();
    syncUiState(snapshot);
    render();
  });

  render();
}

function render(): void {
  if (!rootElement) {
    return;
  }

  if (!hasPin()) {
    unlocked = false;
    sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    rootElement.innerHTML = `${renderPinSetup()}${renderToast()}`;
    return;
  }

  if (!unlocked) {
    rootElement.innerHTML = `${renderPinUnlock()}${renderToast()}`;
    return;
  }

  const snapshot = getSnapshot();
  syncUiState(snapshot);

  rootElement.innerHTML = `
    <div class="app-shell">
      <header class="app-header">
        <div class="header-main">
          <p class="eyebrow">Kommisjon Studio</p>
          <h1>Regnskap og lager</h1>
          <div class="header-pills">
            <span class="status-pill status-pill--warn">Skyldig: ${formatCurrency(snapshot.metrics.outstandingAmount)}</span>
            <span class="status-pill">På lager: ${formatInt(snapshot.metrics.inventoryTotal)} stk</span>
            <span class="status-pill status-pill--profit">Fortjeneste: ${formatCurrency(snapshot.metrics.totalProfit)}</span>
          </div>
        </div>
        <div class="header-actions">
          <button class="btn btn--ghost" data-action="open-pickup-modal" type="button">+ Hentet</button>
          <button class="btn btn--primary" data-action="open-sale-modal" type="button">+ Solgt</button>
        </div>
      </header>

      <div class="app-layout">
        <nav class="app-nav" aria-label="Hovednavigasjon">
          ${renderNavButton('dashboard', 'Dashboard')}
          ${renderNavButton('inventory', 'Lager')}
          ${renderNavButton('history', 'Historikk')}
          ${renderNavButton('payments', 'Betalinger')}
          ${renderNavButton('settings', 'Innstillinger')}
        </nav>

        <main class="app-main">
          ${renderActiveTab(snapshot)}
        </main>
      </div>
    </div>

    ${renderModal(snapshot)}
    ${renderToast()}
  `;
}

function renderPinSetup(): string {
  return `
    <section class="lock-screen">
      <div class="lock-card">
        <p class="eyebrow">Første gang</p>
        <h1>Sett PIN for appen</h1>
        <p class="subtle">Dette er en enkel lokal lås (ikke ekte sikkerhet), men skjuler data fra tilfeldige innsyn.</p>

        <form data-form="setup-pin" class="form-grid">
          <label class="field">
            <span>PIN (4-12 sifre)</span>
            <input class="input" type="password" name="pin" inputmode="numeric" minlength="4" maxlength="12" required />
          </label>

          <label class="field">
            <span>Bekreft PIN</span>
            <input class="input" type="password" name="confirmPin" inputmode="numeric" minlength="4" maxlength="12" required />
          </label>

          <button class="btn btn--primary" type="submit">Lagre PIN</button>
        </form>
      </div>
    </section>
  `;
}

function renderPinUnlock(): string {
  return `
    <section class="lock-screen">
      <div class="lock-card">
        <p class="eyebrow">Låst</p>
        <h1>Skriv PIN for å åpne</h1>

        <form data-form="unlock-pin" class="form-grid">
          <label class="field">
            <span>PIN</span>
            <input class="input" type="password" name="pin" inputmode="numeric" minlength="4" maxlength="12" required autofocus />
          </label>
          <button class="btn btn--primary" type="submit">Lås opp</button>
        </form>
      </div>
    </section>
  `;
}

function renderNavButton(tab: TabId, label: string): string {
  const activeClass = tab === uiState.activeTab ? 'is-active' : '';
  return `<button class="nav-btn ${activeClass}" type="button" data-tab="${tab}">${label}</button>`;
}

function renderActiveTab(snapshot: StoreSnapshot): string {
  if (uiState.activeTab === 'inventory') {
    return renderInventory(snapshot);
  }

  if (uiState.activeTab === 'history') {
    return renderHistory(snapshot);
  }

  if (uiState.activeTab === 'payments') {
    return renderPayments(snapshot);
  }

  if (uiState.activeTab === 'settings') {
    return renderSettings(snapshot);
  }

  return renderDashboard(snapshot);
}

function renderDashboard(snapshot: StoreSnapshot): string {
  const { metrics, inventory } = snapshot;
  const inventoryRows = buildInventoryRowsWithFixed(inventory)
    .slice(0, 8)
    .map(
      (item) => `
        <li>
          <span>${escapeHtml(item.category)}</span>
          <strong>${formatInt(item.quantity)}</strong>
        </li>
      `,
    )
    .join('');

  return `
    <section class="panel">
      <h2>Dashboard</h2>
      <div class="metrics-grid">
        <article class="metric-card">
          <p>På lager</p>
          <strong>${formatInt(metrics.inventoryTotal)}</strong>
        </article>
        <article class="metric-card metric-card--warn">
          <p>Utestående til Thor</p>
          <strong>${formatCurrency(metrics.outstandingAmount)}</strong>
        </article>
        <article class="metric-card">
          <p>Totalt solgt</p>
          <strong>${formatCurrency(metrics.soldRevenue)}</strong>
          <small>${formatInt(metrics.soldQuantity)} Sigg</small>
        </article>
        <article class="metric-card metric-card--profit">
          <p>Total fortjeneste</p>
          <strong>${formatCurrency(metrics.totalProfit)}</strong>
        </article>
      </div>

      <div class="quick-actions">
        <button class="btn btn--primary" type="button" data-action="open-pickup-modal">+ Hentet</button>
        <button class="btn btn--secondary" type="button" data-action="open-sale-modal">+ Solgt</button>
        <button class="btn btn--ghost" type="button" data-action="go-payments">Marker som betalt</button>
      </div>
    </section>

    <section class="panel">
      <h3>Lager per type</h3>
      ${
        inventoryRows
          ? `<ul class="line-list">${inventoryRows}</ul>`
          : '<p class="empty">Ingen varer på lager ennå.</p>'
      }
    </section>
  `;
}

function renderInventory(snapshot: StoreSnapshot): string {
  const query = uiState.inventorySearch.trim().toLocaleLowerCase('nb-NO');
  const inventoryRows = buildInventoryRowsWithFixed(snapshot.inventory);
  const filtered = inventoryRows.filter((item) =>
    item.category.toLocaleLowerCase('nb-NO').includes(query),
  );

  const rows = filtered
    .map(
      (item) => {
        const saleDisabled = item.quantity <= 0 ? 'disabled' : '';

        return `
        <li>
          <button class="inventory-main-btn" type="button" data-action="select-category" data-category="${escapeHtml(item.category)}">
            <span>${escapeHtml(item.category)}</span>
            <strong>${formatInt(item.quantity)}</strong>
          </button>
          <div class="inventory-quick-actions">
            <button class="quick-sign-btn quick-sign-btn--minus" type="button" data-action="quick-sale" data-category="${escapeHtml(item.category)}" aria-label="Marker ${uiState.quickAmount} solgt for ${escapeHtml(item.category)}" ${saleDisabled}>-</button>
            <button class="quick-sign-btn quick-sign-btn--plus" type="button" data-action="quick-pickup" data-category="${escapeHtml(item.category)}" aria-label="Marker ${uiState.quickAmount} inn for ${escapeHtml(item.category)}">+</button>
          </div>
        </li>
      `;
      },
    )
    .join('');

  const saleCandidates = filtered.filter((item) => item.quantity > 0);

  const saleChecklistRows = saleCandidates
    .map(
      (item, index) => `
        <label class="check-row check-row--sale">
          <input type="checkbox" name="saleRow" value="${index}" />
          <span>
            <strong>${escapeHtml(item.category)}</strong>
            <small>På lager: ${formatInt(item.quantity)}</small>
          </span>
          <input class="input sale-qty-input" type="number" min="1" max="${item.quantity}" name="saleQty:${index}" value="${Math.min(uiState.quickAmount, item.quantity)}" />
          <input type="hidden" name="saleCategory:${index}" value="${escapeHtml(item.category)}" />
        </label>
      `,
    )
    .join('');

  const selectedCategory = uiState.selectedCategory;
  const selectedHistory = selectedCategory
    ? snapshot.state.events
        .filter(
          (event): event is PickupEvent | SaleEvent =>
            (event.kind === 'pickup' || event.kind === 'sale') &&
            event.category === selectedCategory,
        )
        .slice(0, 25)
    : [];

  const categoryHistoryRows = selectedHistory
    .map((event) => {
      const quantityPrefix = event.kind === 'pickup' ? '+' : '-';
      return `
        <li>
          <span>${formatDateTime(event.occurredAt)}</span>
          <strong>${quantityPrefix}${formatInt(event.quantity)}</strong>
          <small>${event.kind === 'pickup' ? 'Hentet' : 'Solgt'}</small>
        </li>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <h2>Lager</h2>
      <label class="field">
        <span>Søk type</span>
        <input class="input" data-role="inventory-search" value="${escapeHtml(uiState.inventorySearch)}" placeholder="f.eks. Portrett" />
      </label>
      <div class="inventory-speed-row">
        <span>Hurtigantall per trykk</span>
        <div class="quick-stepper">
          <button class="quick-stepper-btn" type="button" data-action="decrease-quick-amount" aria-label="Reduser hurtigantall">-</button>
          <strong>${formatInt(uiState.quickAmount)}</strong>
          <button class="quick-stepper-btn" type="button" data-action="increase-quick-amount" aria-label="Ok hurtigantall">+</button>
        </div>
      </div>
      <p class="subtle">Fast inventar: <strong>${FIXED_INVENTORY_CATEGORIES.join(', ')}</strong>. Nye typer kan fortsatt legges til.</p>
      <p class="subtle">Trykk minus for solgt og pluss for kommet inn.</p>

      ${rows ? `<ul class="inventory-list">${rows}</ul>` : '<p class="empty">Ingen typer matcher søket.</p>'}
    </section>

    <section class="panel">
      <h3>Huk av som solgt</h3>
      ${
        saleChecklistRows
          ? `<form data-form="batch-sale" class="form-grid">
              <p class="subtle">Velg type(r), sett antall, og marker som solgt.</p>
              <div class="check-list">${saleChecklistRows}</div>
              <button class="btn btn--secondary" type="submit">Marker valgte som solgt</button>
            </form>`
          : '<p class="empty">Ingen varer på lager å huke av ennå.</p>'
      }
    </section>

    <section class="panel">
      <div class="panel-header-inline">
        <h3>Typehistorikk</h3>
        ${
          selectedCategory
            ? `<button class="btn btn--ghost" data-action="clear-selected-category" type="button">Nullstill</button>`
            : ''
        }
      </div>
      ${
        selectedCategory
          ? `
            <p class="subtle">Valgt type: <strong>${escapeHtml(selectedCategory)}</strong></p>
            ${
              categoryHistoryRows
                ? `<ul class="line-list">${categoryHistoryRows}</ul>`
                : '<p class="empty">Ingen historikk på valgt type.</p>'
            }
          `
          : '<p class="empty">Trykk på en type over for å se historikk.</p>'
      }
    </section>
  `;
}
function renderHistory(snapshot: StoreSnapshot): string {
  const filteredEvents = filterHistoryEvents(snapshot.state.events);
  const paymentAmounts = new Map<string, number>();
  const knownCategories = getKnownCategories(snapshot.categories);

  for (const payment of snapshot.payments) {
    paymentAmounts.set(payment.payment.id, payment.amount);
  }

  const rows = filteredEvents
    .map((event) => renderHistoryCard(event, paymentAmounts.get(event.id) ?? 0))
    .join('');

  const typeOptions = [
    '<option value="all">Alle typer</option>',
    ...knownCategories.map(
      (category) =>
        `<option value="${escapeHtml(category)}" ${
          uiState.historyCategory === category ? 'selected' : ''
        }>${escapeHtml(category)}</option>`,
    ),
  ].join('');

  return `
    <section class="panel">
      <h2>Historikk / Regnskap</h2>
      <div class="filters-grid">
        <label class="field">
          <span>Hendelsestype</span>
          <select class="input" data-filter="history-kind">
            <option value="all" ${uiState.historyKind === 'all' ? 'selected' : ''}>Alle</option>
            <option value="pickup" ${uiState.historyKind === 'pickup' ? 'selected' : ''}>Hentet</option>
            <option value="sale" ${uiState.historyKind === 'sale' ? 'selected' : ''}>Solgt</option>
            <option value="payment" ${uiState.historyKind === 'payment' ? 'selected' : ''}>Betaling</option>
          </select>
        </label>

        <label class="field">
          <span>Type</span>
          <select class="input" data-filter="history-category">${typeOptions}</select>
        </label>

        <label class="field">
          <span>Fra dato</span>
          <input class="input" type="date" data-filter="history-from" value="${uiState.historyFrom}" />
        </label>

        <label class="field">
          <span>Til dato</span>
          <input class="input" type="date" data-filter="history-to" value="${uiState.historyTo}" />
        </label>
      </div>

      ${rows ? `<div class="timeline">${rows}</div>` : '<p class="empty">Ingen hendelser matcher filtrene.</p>'}
    </section>
  `;
}

function renderHistoryCard(event: LedgerEvent, paymentAmount: number): string {
  if (event.kind === 'pickup') {
    const remainingQty = Math.max(0, event.quantity - event.paidQuantity);
    const statusText =
      remainingQty === 0
        ? 'Betalt'
        : event.paidQuantity > 0
          ? `Delbetalt (${formatInt(event.paidQuantity)}/${formatInt(event.quantity)})`
          : 'Ikke betalt';

    return `
      <article class="timeline-card">
        <div class="timeline-top">
          <p><strong>Hentet</strong> ${formatInt(event.quantity)} ${escapeHtml(event.category)}</p>
          <span class="badge ${remainingQty === 0 ? 'badge--ok' : 'badge--warn'}">${statusText}</span>
        </div>
        <p class="subtle">${formatDateTime(event.occurredAt)} - Kost ${formatCurrency(event.costPerItem)} pr stk</p>
        ${event.note ? `<p class="note">${escapeHtml(event.note)}</p>` : ''}
        <div class="timeline-actions">
          <button class="btn btn--ghost" data-action="open-edit" data-id="${event.id}" type="button">Rediger</button>
          <button class="btn btn--danger" data-action="delete-event" data-id="${event.id}" type="button">Slett</button>
        </div>
      </article>
    `;
  }

  if (event.kind === 'sale') {
    return `
      <article class="timeline-card">
        <div class="timeline-top">
          <p><strong>Solgt</strong> ${formatInt(event.quantity)} ${escapeHtml(event.category)}</p>
          <span class="badge badge--profit">${formatCurrency(event.salePricePerItem)} pr stk</span>
        </div>
        <p class="subtle">${formatDateTime(event.occurredAt)} - Fortjeneste ${formatCurrency(
          event.quantity * (event.salePricePerItem - event.costPerItem),
        )}</p>
        ${event.note ? `<p class="note">${escapeHtml(event.note)}</p>` : ''}
        <div class="timeline-actions">
          <button class="btn btn--ghost" data-action="open-edit" data-id="${event.id}" type="button">Rediger</button>
          <button class="btn btn--danger" data-action="delete-event" data-id="${event.id}" type="button">Slett</button>
        </div>
      </article>
    `;
  }

  return `
    <article class="timeline-card">
      <div class="timeline-top">
        <p><strong>Betaling</strong> til kamerat</p>
        <span class="badge badge--ok">${formatCurrency(paymentAmount)}</span>
      </div>
      <p class="subtle">${formatDateTime(event.occurredAt)} - ${formatInt(event.allocations.reduce((sum, allocation) => sum + allocation.quantity, 0))} stk</p>
      ${event.note ? `<p class="note">${escapeHtml(event.note)}</p>` : ''}
      <div class="timeline-actions">
        <button class="btn btn--ghost" data-action="open-edit" data-id="${event.id}" type="button">Rediger</button>
        <button class="btn btn--danger" data-action="delete-event" data-id="${event.id}" type="button">Slett</button>
      </div>
    </article>
  `;
}

function renderPayments(snapshot: StoreSnapshot): string {
  const paymentGroups = buildPaymentCategoryGroups(snapshot.unpaidPickups);
  const payableGroups = paymentGroups.filter((group) => group.remainingQty > 0);
  const selectionByKey = new Map(
    Array.from(uiState.paymentSelection.entries()).map(([category, quantity]) => [
      toCategoryKey(category),
      quantity,
    ] as const),
  );
  const allocationPreview = buildPaymentAllocations(snapshot.unpaidPickups, uiState.paymentSelection);
  const selectedAmount = allocationPreview.amount;
  const selectedUnits = allocationPreview.unitCount;
  const allSelected =
    payableGroups.length > 0 &&
    payableGroups.every(
      (group) =>
        (selectionByKey.get(toCategoryKey(group.category)) ?? 0) >= group.remainingQty,
    );
  const latestPayment = snapshot.payments[0];
  const pickupLookup = new Map(
    snapshot.state.events
      .filter((event): event is PickupEvent => event.kind === 'pickup')
      .map((pickup) => [pickup.id, pickup] as const),
  );

  const unpaidRows = paymentGroups
    .map((group) => {
      const selectedQty = selectionByKey.get(toCategoryKey(group.category)) ?? 0;
      const clampedSelectedQty = Math.max(0, Math.min(group.remainingQty, selectedQty));
      const controlsDisabled = group.remainingQty <= 0 ? 'disabled' : '';

      return `
        <article class="check-row check-row--payment">
          <span>
            <strong>${escapeHtml(group.category)}</strong>
            <small>
              ${
                group.remainingQty > 0
                  ? `Gjenstår ${formatInt(group.remainingQty)} stk fordelt pa ${formatInt(group.pickupCount)} hentinger`
                  : 'Ingen utestående i denne typen'
              }
            </small>
            <small>Utestående i type: ${formatCurrency(group.outstandingAmount)}</small>
            <small>Valgt nå: ${formatInt(clampedSelectedQty)} stk</small>
          </span>
          <div class="payment-stepper">
            <button class="quick-stepper-btn" type="button" data-action="decrease-payment-qty" data-category="${escapeHtml(group.category)}" aria-label="Reduser valgt antall for ${escapeHtml(group.category)}" ${controlsDisabled}>-</button>
            <input
              class="input payment-qty-input"
              type="number"
              min="0"
              max="${group.remainingQty}"
              value="${clampedSelectedQty}"
              data-role="pickup-pay-qty"
              data-category="${escapeHtml(group.category)}"
              ${controlsDisabled}
            />
            <button class="quick-stepper-btn" type="button" data-action="increase-payment-qty" data-category="${escapeHtml(group.category)}" aria-label="Ok valgt antall for ${escapeHtml(group.category)}" ${controlsDisabled}>+</button>
          </div>
          <button class="btn btn--ghost payment-max-btn" type="button" data-action="set-payment-max" data-category="${escapeHtml(group.category)}" ${controlsDisabled}>
            Alt
          </button>
        </article>
      `;
    })
    .join('');

  const paymentRows = snapshot.payments
    .map((payment) => {
      const categories = Array.from(
        new Set(
          payment.payment.allocations
            .map((allocation) => pickupLookup.get(allocation.pickupId)?.category)
            .filter((category): category is string => Boolean(category)),
        ),
      );

      const categorySummary = categories.length > 0 ? categories.join(', ') : 'Ukjent';

      return `
        <li>
          <span>
            ${formatDateTime(payment.payment.occurredAt)} - ${formatInt(payment.unitCount)} stk fra ${formatInt(payment.pickupCount)} hentinger
            <small>${escapeHtml(categorySummary)}</small>
          </span>
          <strong>${formatCurrency(payment.amount)}</strong>
        </li>
      `;
    })
    .join('');

  const unpaidUnitCount = snapshot.unpaidPickups.reduce(
    (sum, pickup) => sum + Math.max(0, pickup.quantity - pickup.paidQuantity),
    0,
  );

  return `
    <section class="panel panel--outstanding">
      <h2>Betalinger / Utestående</h2>
      <p class="outstanding-text">DU SKYLDIG NÅ: <strong>${formatCurrency(snapshot.metrics.outstandingAmount)}</strong></p>
      <p class="subtle">Totalt betalt historisk: <strong>${formatCurrency(snapshot.metrics.totalPaid)}</strong></p>
      <div class="metrics-grid">
        <article class="metric-card">
          <p>Ubetalte enheter</p>
          <strong>${formatInt(unpaidUnitCount)}</strong>
        </article>
        <article class="metric-card">
          <p>Registrerte betalinger</p>
          <strong>${formatInt(snapshot.payments.length)}</strong>
        </article>
      </div>
      <p class="subtle">
        Siste betaling:
        <strong>${
          latestPayment
            ? `${formatDateTime(latestPayment.payment.occurredAt)} (${formatCurrency(latestPayment.amount)})`
            : 'Ingen betaling registrert ennå'
        }</strong>
      </p>
    </section>

    <section class="panel">
      <div class="panel-header-inline">
        <h3>Utestående per type</h3>
        <div class="inline-actions">
          <button class="btn btn--ghost" type="button" data-action="toggle-select-all-unpaid">${
            allSelected ? 'Fjern alle valg' : 'Velg alle'
          }</button>
          <button class="btn btn--ghost" type="button" data-action="clear-payment-selection">Tom valg</button>
        </div>
      </div>

      <form data-form="mark-paid" class="form-grid">
        <label class="field">
          <span>Betalingsdato</span>
          <input class="input" type="datetime-local" name="paymentOccurredAt" value="${uiState.paymentOccurredAt}" required />
        </label>

        <label class="field">
          <span>Notat (valgfritt)</span>
          <input class="input" name="paymentNote" value="${escapeHtml(uiState.paymentNote)}" placeholder="f.eks. Vipps 09:30" />
        </label>

        <div class="check-list">${unpaidRows}</div>

        <button class="btn btn--primary" type="submit" ${
          selectedAmount <= 0 ? 'disabled' : ''
        }>
          Marker valgt som betalt (${formatInt(selectedUnits)} stk / ${formatCurrency(selectedAmount)})
        </button>
      </form>
    </section>

    <section class="panel">
      <h3>Betalingshistorikk</h3>
      ${paymentRows ? `<ul class="line-list">${paymentRows}</ul>` : '<p class="empty">Ingen betalinger registrert ennå.</p>'}
    </section>
  `;
}
function renderSettings(snapshot: StoreSnapshot): string {
  const purchase = snapshot.state.settings.defaultPurchasePrice;
  const sale = snapshot.state.settings.defaultSalePrice;

  return `
    <section class="panel">
      <h2>Innstillinger</h2>
      <form data-form="settings-prices" class="form-grid">
        <label class="field">
          <span>Standard innkjøpspris per bilde</span>
          <input class="input" type="number" step="1" min="1" name="defaultPurchasePrice" value="${purchase}" required />
        </label>

        <label class="field">
          <span>Standard salgspris per bilde</span>
          <input class="input" type="number" step="1" min="1" name="defaultSalePrice" value="${sale}" required />
        </label>

        <button class="btn btn--primary" type="submit">Lagre priser</button>
      </form>
    </section>

    <section class="panel">
      <h3>Import / eksport</h3>
      <div class="inline-actions">
        <button class="btn btn--secondary" type="button" data-action="export-json">Eksporter JSON</button>
        <button class="btn btn--secondary" type="button" data-action="export-csv">Eksporter CSV</button>
      </div>

      <label class="field">
        <span>Importer JSON-backup</span>
        <input class="input" type="file" accept="application/json,.json" id="import-json-input" data-role="import-json" />
      </label>
    </section>

    <section class="panel">
      <h3>Sikkerhet</h3>
      <form data-form="change-pin" class="form-grid">
        <label class="field">
          <span>Nåværende PIN</span>
          <input class="input" type="password" name="currentPin" inputmode="numeric" minlength="4" maxlength="12" required />
        </label>

        <label class="field">
          <span>Ny PIN (4-12 sifre)</span>
          <input class="input" type="password" name="nextPin" inputmode="numeric" minlength="4" maxlength="12" required />
        </label>

        <label class="field">
          <span>Bekreft ny PIN</span>
          <input class="input" type="password" name="confirmNextPin" inputmode="numeric" minlength="4" maxlength="12" required />
        </label>

        <button class="btn btn--primary" type="submit">Bytt PIN</button>
      </form>

      <button class="btn btn--ghost" type="button" data-action="logout">Logg ut</button>
    </section>

    <section class="panel panel--danger">
      <h3>Nullstill data</h3>
      <p class="subtle">Sletter alle hendelser og setter standardpriser tilbake til ${DEFAULT_PURCHASE_PRICE}/${DEFAULT_SALE_PRICE}.</p>
      <button class="btn btn--danger" type="button" data-action="reset-data">Nullstill data</button>
    </section>
  `;
}

function renderModal(snapshot: StoreSnapshot): string {
  if (!uiState.modal) {
    return '';
  }

  if (uiState.modal.kind === 'pickup') {
    return renderPickupModal(snapshot, uiState.modal);
  }

  if (uiState.modal.kind === 'sale') {
    return renderSaleModal(snapshot, uiState.modal);
  }

  return renderEditModal(snapshot, uiState.modal.eventId);
}

function renderPickupModal(
  snapshot: StoreSnapshot,
  modal: Extract<ModalState, { kind: 'pickup' }>,
): string {
  const categoryOptions = renderCategoryOptions(getKnownCategories(snapshot.categories));

  return `
    <div class="modal-overlay" role="dialog" aria-modal="true">
      <section class="modal-card">
        <div class="panel-header-inline">
          <h3>Registrer hentet</h3>
          <button class="btn btn--ghost" type="button" data-action="close-modal">Lukk</button>
        </div>

        <form data-form="pickup" class="form-grid">
          <label class="field">
            <span>Dato/tid</span>
            <input class="input" type="datetime-local" name="occurredAt" value="${modal.occurredAt}" required />
          </label>

          <label class="field">
            <span>Antall</span>
            <input class="input" type="number" min="1" step="1" name="quantity" value="${modal.quantity}" required />
          </label>

          <label class="field">
            <span>Type/kategori</span>
            <input class="input" list="known-categories" name="category" value="${escapeHtml(modal.category)}" required />
          </label>

          <label class="field">
            <span>Innkjopspris per stk</span>
            <input class="input" type="number" min="1" step="1" name="costPerItem" value="${modal.costPerItem}" required />
          </label>

          <label class="field">
            <span>Notat (valgfritt)</span>
            <input class="input" name="note" value="${escapeHtml(modal.note)}" />
          </label>

          <button class="btn btn--primary" type="submit">Lagre henting</button>
        </form>

        <datalist id="known-categories">${categoryOptions}</datalist>
      </section>
    </div>
  `;
}

function renderSaleModal(
  snapshot: StoreSnapshot,
  modal: Extract<ModalState, { kind: 'sale' }>,
): string {
  const categoryOptions = renderCategoryOptions(getKnownCategories(snapshot.categories));

  return `
    <div class="modal-overlay" role="dialog" aria-modal="true">
      <section class="modal-card">
        <div class="panel-header-inline">
          <h3>Registrer solgt</h3>
          <button class="btn btn--ghost" type="button" data-action="close-modal">Lukk</button>
        </div>

        <form data-form="sale" class="form-grid">
          <label class="field">
            <span>Dato/tid</span>
            <input class="input" type="datetime-local" name="occurredAt" value="${modal.occurredAt}" required />
          </label>

          <label class="field">
            <span>Antall</span>
            <input class="input" type="number" min="1" step="1" name="quantity" value="${modal.quantity}" required />
          </label>

          <label class="field">
            <span>Type/kategori</span>
            <input class="input" list="known-categories" name="category" value="${escapeHtml(modal.category)}" required />
          </label>

          <label class="field">
            <span>Salgspris per stk</span>
            <input class="input" type="number" min="1" step="1" name="salePricePerItem" value="${modal.salePricePerItem}" required />
          </label>

          <label class="field">
            <span>Notat (valgfritt)</span>
            <input class="input" name="note" value="${escapeHtml(modal.note)}" />
          </label>

          <button class="btn btn--primary" type="submit">Lagre salg</button>
        </form>

        <datalist id="known-categories">${categoryOptions}</datalist>
      </section>
    </div>
  `;
}

function renderEditModal(snapshot: StoreSnapshot, eventId: string): string {
  const event = snapshot.state.events.find((candidate) => candidate.id === eventId);

  if (!event) {
    return '';
  }

  const categoryOptions = renderCategoryOptions(getKnownCategories(snapshot.categories));

  if (event.kind === 'pickup') {
    return renderPickupEditModal(event, categoryOptions);
  }

  if (event.kind === 'sale') {
    return renderSaleEditModal(event, categoryOptions);
  }

  const paymentAmount = getPaymentAmount(event, snapshot.state.events);

  return `
    <div class="modal-overlay" role="dialog" aria-modal="true">
      <section class="modal-card">
        <div class="panel-header-inline">
          <h3>Rediger betaling</h3>
          <button class="btn btn--ghost" type="button" data-action="close-modal">Lukk</button>
        </div>

        <form data-form="edit-event" class="form-grid">
          <input type="hidden" name="eventId" value="${event.id}" />
          <input type="hidden" name="eventKind" value="payment" />

          <label class="field">
            <span>Dato/tid</span>
            <input class="input" type="datetime-local" name="occurredAt" value="${toLocalDateTimeInput(event.occurredAt)}" required />
          </label>

          <p class="subtle">Belop: <strong>${formatCurrency(paymentAmount)}</strong> (${formatInt(event.allocations.reduce((sum, allocation) => sum + allocation.quantity, 0))} stk)</p>

          <label class="field">
            <span>Notat</span>
            <input class="input" name="note" value="${escapeHtml(event.note)}" />
          </label>

          <button class="btn btn--primary" type="submit">Lagre endringer</button>
        </form>
      </section>
    </div>
  `;
}

function renderPickupEditModal(event: PickupEvent, categoryOptions: string): string {
  return `
    <div class="modal-overlay" role="dialog" aria-modal="true">
      <section class="modal-card">
        <div class="panel-header-inline">
          <h3>Rediger henting</h3>
          <button class="btn btn--ghost" type="button" data-action="close-modal">Lukk</button>
        </div>

        <form data-form="edit-event" class="form-grid">
          <input type="hidden" name="eventId" value="${event.id}" />
          <input type="hidden" name="eventKind" value="pickup" />

          <label class="field">
            <span>Dato/tid</span>
            <input class="input" type="datetime-local" name="occurredAt" value="${toLocalDateTimeInput(event.occurredAt)}" required />
          </label>

          <label class="field">
            <span>Antall</span>
            <input class="input" type="number" min="1" step="1" name="quantity" value="${event.quantity}" required />
          </label>

          <label class="field">
            <span>Type/kategori</span>
            <input class="input" list="known-categories" name="category" value="${escapeHtml(event.category)}" required />
          </label>

          <label class="field">
            <span>Innkjopspris per stk</span>
            <input class="input" type="number" min="1" step="1" name="costPerItem" value="${event.costPerItem}" required />
          </label>

          <label class="field">
            <span>Notat</span>
            <input class="input" name="note" value="${escapeHtml(event.note)}" />
          </label>

          <p class="subtle">Status: <strong>${event.paid ? 'Betalt' : event.paidQuantity > 0 ? `Delbetalt ${formatInt(event.paidQuantity)}/${formatInt(event.quantity)}` : 'Ikke betalt'}</strong></p>
          <button class="btn btn--primary" type="submit">Lagre endringer</button>
        </form>

        <datalist id="known-categories">${categoryOptions}</datalist>
      </section>
    </div>
  `;
}

function renderSaleEditModal(event: Extract<LedgerEvent, { kind: 'sale' }>, categoryOptions: string): string {
  return `
    <div class="modal-overlay" role="dialog" aria-modal="true">
      <section class="modal-card">
        <div class="panel-header-inline">
          <h3>Rediger salg</h3>
          <button class="btn btn--ghost" type="button" data-action="close-modal">Lukk</button>
        </div>

        <form data-form="edit-event" class="form-grid">
          <input type="hidden" name="eventId" value="${event.id}" />
          <input type="hidden" name="eventKind" value="sale" />

          <label class="field">
            <span>Dato/tid</span>
            <input class="input" type="datetime-local" name="occurredAt" value="${toLocalDateTimeInput(event.occurredAt)}" required />
          </label>

          <label class="field">
            <span>Antall</span>
            <input class="input" type="number" min="1" step="1" name="quantity" value="${event.quantity}" required />
          </label>

          <label class="field">
            <span>Type/kategori</span>
            <input class="input" list="known-categories" name="category" value="${escapeHtml(event.category)}" required />
          </label>

          <label class="field">
            <span>Salgspris per stk</span>
            <input class="input" type="number" min="1" step="1" name="salePricePerItem" value="${event.salePricePerItem}" required />
          </label>

          <label class="field">
            <span>Notat</span>
            <input class="input" name="note" value="${escapeHtml(event.note)}" />
          </label>

          <button class="btn btn--primary" type="submit">Lagre endringer</button>
        </form>

        <datalist id="known-categories">${categoryOptions}</datalist>
      </section>
    </div>
  `;
}

function renderCategoryOptions(categories: string[]): string {
  return categories
    .map((category) => `<option value="${escapeHtml(category)}"></option>`)
    .join('');
}

function toCategoryKey(category: string): string {
  return category.toLocaleLowerCase('nb-NO');
}

function toFixedAliasKey(category: string): string {
  return toCategoryKey(category).replaceAll('ø', 'o').replaceAll('å', 'a').replaceAll('æ', 'ae');
}

function getFixedCategoryLabel(category: string): string | null {
  const key = toFixedAliasKey(category);
  for (const fixedCategory of FIXED_INVENTORY_CATEGORIES) {
    if (toFixedAliasKey(fixedCategory) === key) {
      return fixedCategory;
    }
  }

  return null;
}

function getKnownCategories(categories: string[]): string[] {
  const seenKeys = new Set<string>();
  const orderedCategories: string[] = [];

  const pushCategory = (category: string): void => {
    const normalizedCategory = getFixedCategoryLabel(category) ?? category;
    const key = toCategoryKey(normalizedCategory);
    if (seenKeys.has(key)) {
      return;
    }

    seenKeys.add(key);
    orderedCategories.push(normalizedCategory);
  };

  for (const category of FIXED_INVENTORY_CATEGORIES) {
    pushCategory(category);
  }

  const dynamicCategories = [...categories].sort((left, right) => left.localeCompare(right, 'nb-NO'));
  for (const category of dynamicCategories) {
    pushCategory(category);
  }

  return orderedCategories;
}

function buildInventoryRowsWithFixed(inventory: InventoryRow[]): InventoryRow[] {
  const byCategoryKey = new Map<string, InventoryRow>();

  for (const row of inventory) {
    const normalizedCategory = getFixedCategoryLabel(row.category) ?? row.category;
    const key = toCategoryKey(normalizedCategory);
    const existing = byCategoryKey.get(key);
    if (!existing) {
      byCategoryKey.set(key, { category: normalizedCategory, quantity: row.quantity });
      continue;
    }

    existing.quantity += row.quantity;
  }

  const rows: InventoryRow[] = [];

  for (const fixedCategory of FIXED_INVENTORY_CATEGORIES) {
    const key = toCategoryKey(fixedCategory);
    const matchingRow = byCategoryKey.get(key);
    rows.push({
      category: fixedCategory,
      quantity: matchingRow?.quantity ?? 0,
    });
    byCategoryKey.delete(key);
  }

  const extraRows = Array.from(byCategoryKey.values()).sort((left, right) =>
    left.category.localeCompare(right.category, 'nb-NO'),
  );

  return [...rows, ...extraRows];
}

function getDefaultSaleCategory(inventory: InventoryRow[]): string {
  const rows = buildInventoryRowsWithFixed(inventory);
  const inStock = rows.find((row) => row.quantity > 0);
  return inStock?.category ?? FIXED_INVENTORY_CATEGORIES[0];
}

function buildPaymentCategoryGroups(unpaidPickups: PickupEvent[]): PaymentCategoryGroup[] {
  const groupByKey = new Map<string, PaymentCategoryGroup>();

  for (const fixedCategory of FIXED_INVENTORY_CATEGORIES) {
    groupByKey.set(toCategoryKey(fixedCategory), {
      category: fixedCategory,
      remainingQty: 0,
      outstandingAmount: 0,
      pickupCount: 0,
    });
  }

  for (const pickup of unpaidPickups) {
    const remainingQty = Math.max(0, pickup.quantity - pickup.paidQuantity);
    if (remainingQty <= 0) {
      continue;
    }

    const normalizedCategory = getFixedCategoryLabel(pickup.category) ?? pickup.category;
    const key = toCategoryKey(normalizedCategory);
    const existing = groupByKey.get(key);
    if (existing) {
      existing.remainingQty += remainingQty;
      existing.outstandingAmount += remainingQty * pickup.costPerItem;
      existing.pickupCount += 1;
      continue;
    }

    groupByKey.set(key, {
      category: normalizedCategory,
      remainingQty,
      outstandingAmount: remainingQty * pickup.costPerItem,
      pickupCount: 1,
    });
  }

  const fixedGroups = FIXED_INVENTORY_CATEGORIES.map((category) => {
    const key = toCategoryKey(category);
    return (
      groupByKey.get(key) ?? {
        category,
        remainingQty: 0,
        outstandingAmount: 0,
        pickupCount: 0,
      }
    );
  });

  const extraGroups = Array.from(groupByKey.entries())
    .filter(([key, group]) => !FIXED_INVENTORY_CATEGORIES.some((category) => toCategoryKey(category) === key) && group.remainingQty > 0)
    .map(([, group]) => group)
    .sort((left, right) => left.category.localeCompare(right.category, 'nb-NO'));

  return [...fixedGroups, ...extraGroups];
}

function buildPaymentAllocations(
  unpaidPickups: PickupEvent[],
  selection: Map<string, number>,
): { allocations: PaymentAllocation[]; unitCount: number; amount: number } {
  const allocations: PaymentAllocation[] = [];
  let unitCount = 0;
  let amount = 0;

  const pickupsByCategoryKey = new Map<string, PickupEvent[]>();
  const orderedPickups = [...unpaidPickups].sort(
    (left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime(),
  );

  for (const pickup of orderedPickups) {
    const normalizedCategory = getFixedCategoryLabel(pickup.category) ?? pickup.category;
    const key = toCategoryKey(normalizedCategory);
    const list = pickupsByCategoryKey.get(key) ?? [];
    list.push(pickup);
    pickupsByCategoryKey.set(key, list);
  }

  for (const [selectedCategory, requestedQty] of selection.entries()) {
    let qtyToAllocate = Math.max(0, Math.floor(requestedQty));
    if (qtyToAllocate <= 0) {
      continue;
    }

    const pickups = pickupsByCategoryKey.get(toCategoryKey(selectedCategory)) ?? [];
    for (const pickup of pickups) {
      if (qtyToAllocate <= 0) {
        break;
      }

      const remainingQty = Math.max(0, pickup.quantity - pickup.paidQuantity);
      if (remainingQty <= 0) {
        continue;
      }

      const appliedQty = Math.min(remainingQty, qtyToAllocate);
      if (appliedQty <= 0) {
        continue;
      }

      allocations.push({
        pickupId: pickup.id,
        quantity: appliedQty,
      });
      unitCount += appliedQty;
      amount += appliedQty * pickup.costPerItem;
      qtyToAllocate -= appliedQty;
    }
  }

  return {
    allocations,
    unitCount,
    amount,
  };
}

function renderToast(): string {
  if (!uiState.toast) {
    return '';
  }

  return `<aside class="toast toast--${uiState.toast.kind}" role="status">${escapeHtml(uiState.toast.text)}</aside>`;
}

function onRootClick(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }

  const navButton = target.closest<HTMLElement>('[data-tab]');
  if (navButton && navButton.dataset.tab) {
    uiState.activeTab = navButton.dataset.tab as TabId;
    render();
    return;
  }

  const actionElement = target.closest<HTMLElement>('[data-action]');
  if (!actionElement) {
    return;
  }

  const action = actionElement.dataset.action;
  if (!action) {
    return;
  }

  if (action === 'open-pickup-modal') {
    const snapshot = getSnapshot();
    const defaultCategory = uiState.selectedCategory ?? FIXED_INVENTORY_CATEGORIES[0];
    uiState.modal = {
      kind: 'pickup',
      occurredAt: nowLocalDateTimeInput(),
      category: defaultCategory,
      quantity: 1,
      costPerItem: snapshot.state.settings.defaultPurchasePrice,
      note: '',
    };
    render();
    return;
  }

  if (action === 'open-sale-modal') {
    const snapshot = getSnapshot();
    const defaultCategory =
      uiState.selectedCategory ?? getDefaultSaleCategory(snapshot.inventory);
    uiState.modal = {
      kind: 'sale',
      occurredAt: nowLocalDateTimeInput(),
      category: defaultCategory,
      quantity: 1,
      salePricePerItem: snapshot.state.settings.defaultSalePrice,
      note: '',
    };
    render();
    return;
  }

  if (action === 'decrease-quick-amount') {
    uiState.quickAmount = Math.max(1, uiState.quickAmount - 1);
    render();
    return;
  }

  if (action === 'increase-quick-amount') {
    uiState.quickAmount = Math.min(99, uiState.quickAmount + 1);
    render();
    return;
  }

  if (action === 'quick-sale' || action === 'quick-pickup') {
    const category = actionElement.dataset.category;
    if (!category) {
      return;
    }

    const quickActionKind = action === 'quick-sale' ? 'sale' : 'pickup';
    handleQuickInventoryAction(quickActionKind, category);
    return;
  }

  if (action === 'go-payments') {
    uiState.activeTab = 'payments';
    render();
    return;
  }

  if (action === 'close-modal') {
    uiState.modal = null;
    render();
    return;
  }

  if (action === 'select-category') {
    const category = actionElement.dataset.category;
    if (category) {
      uiState.selectedCategory = category;
      render();
    }
    return;
  }

  if (action === 'clear-selected-category') {
    uiState.selectedCategory = null;
    render();
    return;
  }

  if (action === 'open-edit') {
    const id = actionElement.dataset.id;
    if (id) {
      uiState.modal = { kind: 'edit', eventId: id };
      render();
    }
    return;
  }

  if (action === 'delete-event') {
    const id = actionElement.dataset.id;
    if (id) {
      handleDeleteEvent(id);
    }
    return;
  }

  if (
    action === 'increase-payment-qty' ||
    action === 'decrease-payment-qty' ||
    action === 'set-payment-max'
  ) {
    const rawCategory = actionElement.dataset.category;
    if (!rawCategory) {
      return;
    }

    const snapshot = getSnapshot();
    const groups = buildPaymentCategoryGroups(snapshot.unpaidPickups);
    const group = groups.find(
      (candidate) => toCategoryKey(candidate.category) === toCategoryKey(rawCategory),
    );
    if (!group || group.remainingQty <= 0) {
      for (const category of Array.from(uiState.paymentSelection.keys())) {
        if (toCategoryKey(category) === toCategoryKey(rawCategory)) {
          uiState.paymentSelection.delete(category);
        }
      }
      render();
      return;
    }

    const categoryKey = toCategoryKey(group.category);
    let currentQty = 0;
    for (const [category, quantity] of uiState.paymentSelection.entries()) {
      if (toCategoryKey(category) === categoryKey) {
        currentQty = quantity;
        break;
      }
    }

    let nextQty = currentQty;
    if (action === 'increase-payment-qty') {
      nextQty = currentQty + 1;
    } else if (action === 'decrease-payment-qty') {
      nextQty = currentQty - 1;
    } else if (action === 'set-payment-max') {
      nextQty = group.remainingQty;
    }

    const clampedQty = Math.max(0, Math.min(group.remainingQty, Math.floor(nextQty)));
    for (const category of Array.from(uiState.paymentSelection.keys())) {
      if (toCategoryKey(category) === categoryKey) {
        uiState.paymentSelection.delete(category);
      }
    }

    if (clampedQty > 0) {
      uiState.paymentSelection.set(group.category, clampedQty);
    }

    render();
    return;
  }

  if (action === 'toggle-select-all-unpaid') {
    const groups = buildPaymentCategoryGroups(getSnapshot().unpaidPickups).filter(
      (group) => group.remainingQty > 0,
    );
    const selectionByKey = new Map(
      Array.from(uiState.paymentSelection.entries()).map(([category, quantity]) => [
        toCategoryKey(category),
        quantity,
      ] as const),
    );
    const shouldSelectAll = groups.some(
      (group) => (selectionByKey.get(toCategoryKey(group.category)) ?? 0) < group.remainingQty,
    );

    uiState.paymentSelection.clear();
    if (shouldSelectAll) {
      for (const group of groups) {
        uiState.paymentSelection.set(group.category, group.remainingQty);
      }
    }

    render();
    return;
  }

  if (action === 'clear-payment-selection') {
    uiState.paymentSelection.clear();
    render();
    return;
  }

  if (action === 'export-json') {
    handleExportJson();
    return;
  }

  if (action === 'export-csv') {
    handleExportCsv();
    return;
  }

  if (action === 'logout') {
    unlocked = false;
    sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    uiState.modal = null;
    showToast('Logget ut.', 'info');
    render();
    return;
  }

  if (action === 'reset-data') {
    handleResetData();
  }
}

function onRootSubmit(event: Event): void {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  const formType = form.dataset.form;
  if (!formType) {
    return;
  }

  event.preventDefault();

  if (formType === 'setup-pin') {
    const formData = new FormData(form);
    const pin = String(formData.get('pin') ?? '').trim();
    const confirmPin = String(formData.get('confirmPin') ?? '').trim();

    if (pin !== confirmPin) {
      showToast('PIN og bekreftelse må være like.', 'error');
      return;
    }

    const result = setPin(pin);
    if (!result.ok) {
      showToast(result.error, 'error');
      return;
    }

    unlocked = true;
    sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
    showToast('PIN lagret.', 'success');
    render();
    return;
  }

  if (formType === 'unlock-pin') {
    const formData = new FormData(form);
    const pin = String(formData.get('pin') ?? '').trim();

    if (!verifyPin(pin)) {
      showToast('Feil PIN.', 'error');
      return;
    }

    unlocked = true;
    sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
    showToast('Låst opp.', 'success');
    render();
    return;
  }

  if (formType === 'batch-sale') {
    const formData = new FormData(form);
    const snapshot = getSnapshot();
    const selectedRows = formData.getAll('saleRow').map((value) => String(value));

    if (selectedRows.length === 0) {
      showToast('Velg minst en type som skal markeres som solgt.', 'error');
      return;
    }

    const availableByCategory = new Map(
      snapshot.inventory.map((item) => [item.category, item.quantity] as const),
    );

    const operations: Array<{ category: string; quantity: number }> = [];

    for (const rowId of selectedRows) {
      const category = String(formData.get(`saleCategory:${rowId}`) ?? '').trim();
      const quantity = parsePositiveInt(String(formData.get(`saleQty:${rowId}`) ?? ''), 1);

      if (!category) {
        continue;
      }

      const available = availableByCategory.get(category) ?? 0;
      if (quantity > available) {
        showToast(`Kan ikke selge ${quantity} i ${category}. På lager: ${available}.`, 'error');
        return;
      }

      availableByCategory.set(category, available - quantity);
      operations.push({ category, quantity });
    }

    if (operations.length === 0) {
      showToast('Ingen gyldige typer ble valgt.', 'error');
      return;
    }

    let soldTotal = 0;

    for (const operation of operations) {
      const result = addSale({
        occurredAt: new Date().toISOString(),
        category: operation.category,
        quantity: operation.quantity,
        salePricePerItem: snapshot.state.settings.defaultSalePrice,
        note: 'Batch solgt',
      });

      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }

      soldTotal += operation.quantity;
    }

    showToast(`Solgt ${soldTotal} fordelt på ${operations.length} typer.`, 'success');
    render();
    return;
  }

  if (formType === 'pickup') {
    const formData = new FormData(form);
    const snapshot = getSnapshot();

    const quantity = parsePositiveInt(String(formData.get('quantity') ?? ''), 1);
    const costPerItem = parsePositiveNumber(
      String(formData.get('costPerItem') ?? ''),
      snapshot.state.settings.defaultPurchasePrice,
    );

    const result = addPickup({
      occurredAt: fromLocalDateTimeInput(String(formData.get('occurredAt') ?? '')),
      category: String(formData.get('category') ?? ''),
      quantity,
      costPerItem,
      note: String(formData.get('note') ?? ''),
    });

    if (result.ok) {
      uiState.modal = null;
    }

    handleResult(result, `Lagt til ${quantity} hentet.`);
    return;
  }

  if (formType === 'sale') {
    const formData = new FormData(form);
    const snapshot = getSnapshot();

    const quantity = parsePositiveInt(String(formData.get('quantity') ?? ''), 1);
    const salePricePerItem = parsePositiveNumber(
      String(formData.get('salePricePerItem') ?? ''),
      snapshot.state.settings.defaultSalePrice,
    );

    const result = addSale({
      occurredAt: fromLocalDateTimeInput(String(formData.get('occurredAt') ?? '')),
      category: String(formData.get('category') ?? ''),
      quantity,
      salePricePerItem,
      note: String(formData.get('note') ?? ''),
    });

    if (result.ok) {
      uiState.modal = null;
    }

    handleResult(result, `Solgt ${quantity}.`);
    return;
  }

  if (formType === 'mark-paid') {
    const formData = new FormData(form);
    const snapshot = getSnapshot();
    const groups = buildPaymentCategoryGroups(snapshot.unpaidPickups);
    const groupByKey = new Map(
      groups.map((group) => [toCategoryKey(group.category), group] as const),
    );
    const inputSelection = new Map<string, number>();

    const quantityInputs = form.querySelectorAll<HTMLInputElement>(
      'input[data-role="pickup-pay-qty"][data-category]',
    );
    for (const input of quantityInputs) {
      const rawCategory = input.dataset.category;
      if (!rawCategory) {
        continue;
      }

      const group = groupByKey.get(toCategoryKey(rawCategory));
      if (!group || group.remainingQty <= 0) {
        continue;
      }

      const parsedQty = Number.parseInt(input.value, 10);
      const safeQty = Number.isFinite(parsedQty) ? parsedQty : 0;
      const quantity = Math.max(0, Math.min(group.remainingQty, Math.floor(safeQty)));
      if (quantity > 0) {
        inputSelection.set(group.category, quantity);
      }
    }

    uiState.paymentSelection.clear();
    for (const [category, quantity] of inputSelection) {
      uiState.paymentSelection.set(category, quantity);
    }

    const allocationPlan = buildPaymentAllocations(snapshot.unpaidPickups, inputSelection);

    const result = markPickupsPaid({
      occurredAt: fromLocalDateTimeInput(String(formData.get('paymentOccurredAt') ?? '')),
      allocations: allocationPlan.allocations,
      note: String(formData.get('paymentNote') ?? ''),
    });

    if (result.ok) {
      uiState.paymentSelection.clear();
      uiState.paymentOccurredAt = nowLocalDateTimeInput();
      uiState.paymentNote = '';
    }

    handleResult(result, `Markert som betalt (${formatInt(allocationPlan.unitCount)} stk).`);
    return;
  }

  if (formType === 'settings-prices') {
    const formData = new FormData(form);
    const snapshot = getSnapshot();

    const purchase = parsePositiveNumber(
      String(formData.get('defaultPurchasePrice') ?? ''),
      snapshot.state.settings.defaultPurchasePrice,
    );
    const sale = parsePositiveNumber(
      String(formData.get('defaultSalePrice') ?? ''),
      snapshot.state.settings.defaultSalePrice,
    );

    handleResult(updateSettings(purchase, sale), 'Standardpriser lagret.');
    return;
  }

  if (formType === 'change-pin') {
    const formData = new FormData(form);
    const currentPin = String(formData.get('currentPin') ?? '').trim();
    const nextPin = String(formData.get('nextPin') ?? '').trim();
    const confirm = String(formData.get('confirmNextPin') ?? '').trim();

    if (nextPin !== confirm) {
      showToast('Ny PIN og bekreftelse må være like.', 'error');
      return;
    }

    const result = changePin(currentPin, nextPin);
    if (result.ok) {
      form.reset();
    }

    handleResult(result, 'PIN byttet.');
    return;
  }

  if (formType === 'edit-event') {
    const formData = new FormData(form);
    const eventId = String(formData.get('eventId') ?? '');
    const eventKind = String(formData.get('eventKind') ?? '');
    const occurredAt = fromLocalDateTimeInput(String(formData.get('occurredAt') ?? ''));
    const note = String(formData.get('note') ?? '');

    let result: ActionResult = { ok: false, error: 'Ugyldig oppdatering.' };

    if (eventKind === 'pickup') {
      result = updateEvent({
        id: eventId,
        occurredAt,
        note,
        category: String(formData.get('category') ?? ''),
        quantity: parsePositiveInt(String(formData.get('quantity') ?? ''), 1),
        costPerItem: parsePositiveNumber(String(formData.get('costPerItem') ?? ''), DEFAULT_PURCHASE_PRICE),
      });
    }

    if (eventKind === 'sale') {
      result = updateEvent({
        id: eventId,
        occurredAt,
        note,
        category: String(formData.get('category') ?? ''),
        quantity: parsePositiveInt(String(formData.get('quantity') ?? ''), 1),
        salePricePerItem: parsePositiveNumber(
          String(formData.get('salePricePerItem') ?? ''),
          DEFAULT_SALE_PRICE,
        ),
      });
    }

    if (eventKind === 'payment') {
      result = updateEvent({
        id: eventId,
        occurredAt,
        note,
      });
    }

    if (result.ok) {
      uiState.modal = null;
    }

    handleResult(result, 'Hendelse oppdatert.');
  }
}

function onRootChange(event: Event): void {
  const target = event.target;

  if (target instanceof HTMLSelectElement && target.dataset.filter === 'history-kind') {
    const value = target.value;
    if (value === 'all' || value === 'pickup' || value === 'sale' || value === 'payment') {
      uiState.historyKind = value;
      render();
    }
    return;
  }

  if (target instanceof HTMLSelectElement && target.dataset.filter === 'history-category') {
    uiState.historyCategory = target.value || 'all';
    render();
    return;
  }

  if (target instanceof HTMLInputElement && target.dataset.filter === 'history-from') {
    uiState.historyFrom = target.value;
    render();
    return;
  }

  if (target instanceof HTMLInputElement && target.dataset.filter === 'history-to') {
    uiState.historyTo = target.value;
    render();
    return;
  }

  if (target instanceof HTMLInputElement && target.dataset.role === 'pickup-pay-qty') {
    const rawCategory = target.dataset.category;
    if (!rawCategory) {
      return;
    }

    const snapshot = getSnapshot();
    const groups = buildPaymentCategoryGroups(snapshot.unpaidPickups);
    const group = groups.find(
      (candidate) => toCategoryKey(candidate.category) === toCategoryKey(rawCategory),
    );
    if (!group || group.remainingQty <= 0) {
      for (const category of Array.from(uiState.paymentSelection.keys())) {
        if (toCategoryKey(category) === toCategoryKey(rawCategory)) {
          uiState.paymentSelection.delete(category);
        }
      }
      render();
      return;
    }

    const parsedQty = Number.parseInt(target.value, 10);
    const safeQty = Number.isFinite(parsedQty) ? parsedQty : 0;
    const nextQty = Math.max(0, Math.min(group.remainingQty, Math.floor(safeQty)));
    target.value = String(nextQty);

    const categoryKey = toCategoryKey(group.category);
    for (const category of Array.from(uiState.paymentSelection.keys())) {
      if (toCategoryKey(category) === categoryKey) {
        uiState.paymentSelection.delete(category);
      }
    }

    if (nextQty > 0) {
      uiState.paymentSelection.set(group.category, nextQty);
    }

    render();
    return;
  }

  if (target instanceof HTMLInputElement && target.dataset.role === 'import-json') {
    const file = target.files?.[0];
    if (!file) {
      return;
    }

    void handleImportFile(file, target);
    return;
  }

  if (target instanceof HTMLInputElement && target.name === 'paymentOccurredAt') {
    uiState.paymentOccurredAt = target.value;
    return;
  }

  if (target instanceof HTMLInputElement && target.name === 'paymentNote') {
    uiState.paymentNote = target.value;
  }
}

function onRootInput(event: Event): void {
  const target = event.target;

  if (target instanceof HTMLInputElement && target.dataset.role === 'inventory-search') {
    uiState.inventorySearch = target.value;
    render();
    return;
  }

  if (target instanceof HTMLInputElement && target.name === 'paymentNote') {
    uiState.paymentNote = target.value;
  }

  if (target instanceof HTMLInputElement && target.name === 'paymentOccurredAt') {
    uiState.paymentOccurredAt = target.value;
  }
}

function filterHistoryEvents(events: LedgerEvent[]): LedgerEvent[] {
  return events.filter((event) => {
    if (uiState.historyKind !== 'all' && event.kind !== uiState.historyKind) {
      return false;
    }

    if (uiState.historyCategory !== 'all') {
      if (event.kind === 'payment') {
        return false;
      }

      if (event.category !== uiState.historyCategory) {
        return false;
      }
    }

    const dateKey = toLocalDateKey(event.occurredAt);

    if (uiState.historyFrom && dateKey < uiState.historyFrom) {
      return false;
    }

    if (uiState.historyTo && dateKey > uiState.historyTo) {
      return false;
    }

    return true;
  });
}

function syncUiState(snapshot: StoreSnapshot): void {
  uiState.quickAmount = Math.max(1, Math.min(99, Math.floor(uiState.quickAmount)));
  const knownCategories = getKnownCategories(snapshot.categories);
  const paymentGroups = buildPaymentCategoryGroups(snapshot.unpaidPickups);
  const groupByKey = new Map(
    paymentGroups.map((group) => [toCategoryKey(group.category), group] as const),
  );
  const nextPaymentSelection = new Map<string, number>();

  for (const [category, selectedQty] of uiState.paymentSelection.entries()) {
    const group = groupByKey.get(toCategoryKey(category));
    if (!group || group.remainingQty <= 0) {
      continue;
    }

    const clampedQty = Math.max(1, Math.min(group.remainingQty, Math.floor(selectedQty)));
    nextPaymentSelection.set(group.category, clampedQty);
  }

  uiState.paymentSelection.clear();
  for (const [category, quantity] of nextPaymentSelection) {
    uiState.paymentSelection.set(category, quantity);
  }

  if (uiState.selectedCategory && !knownCategories.includes(uiState.selectedCategory)) {
    uiState.selectedCategory = null;
  }

  if (uiState.historyCategory !== 'all' && !knownCategories.includes(uiState.historyCategory)) {
    uiState.historyCategory = 'all';
  }
}

function handleQuickInventoryAction(kind: 'sale' | 'pickup', category: string): void {
  const snapshot = getSnapshot();
  const quantity = uiState.quickAmount;
  uiState.selectedCategory = category;

  if (kind === 'sale') {
    const saleResult = addSale({
      occurredAt: new Date().toISOString(),
      category,
      quantity,
      salePricePerItem: snapshot.state.settings.defaultSalePrice,
      note: 'Hurtigregistrering',
    });

    handleResult(saleResult, `Solgt ${quantity} fra ${category}.`);
    return;
  }

  const pickupResult = addPickup({
    occurredAt: new Date().toISOString(),
    category,
    quantity,
    costPerItem: snapshot.state.settings.defaultPurchasePrice,
    note: 'Hurtigregistrering',
  });

  handleResult(pickupResult, `Lagt til ${quantity} inn på ${category}.`);
}

function handleResult(result: ActionResult, successMessage: string): void {
  if (!result.ok) {
    showToast(result.error, 'error');
    return;
  }

  showToast(successMessage, 'success');
  render();
}

function showToast(text: string, kind: ToastKind): void {
  uiState.toast = {
    id: Date.now(),
    kind,
    text,
  };

  if (toastTimeoutId !== null) {
    window.clearTimeout(toastTimeoutId);
  }

  toastTimeoutId = window.setTimeout(() => {
    uiState.toast = null;
    render();
  }, TOAST_DURATION_MS);
}

function handleDeleteEvent(id: string): void {
  const snapshot = getSnapshot();
  const event = snapshot.state.events.find((candidate) => candidate.id === id);

  if (!event) {
    showToast('Fant ikke hendelsen.', 'error');
    return;
  }

  const isPayment = event.kind === 'payment';
  const message = isPayment
    ? 'Slette denne betalingen? Tilknyttede hentinger blir ubetalte.'
    : 'Slette denne hendelsen?';

  if (!window.confirm(message)) {
    return;
  }

  const result = deleteEvent(id);
  if (result.ok && uiState.modal?.kind === 'edit' && uiState.modal.eventId === id) {
    uiState.modal = null;
  }

  handleResult(result, 'Hendelse slettet.');
}

function handleExportJson(): void {
  const stamp = new Date().toISOString().slice(0, 10);
  const payload = JSON.stringify(exportState(), null, 2);
  downloadFile(`bildekommisjon-backup-${stamp}.json`, payload, 'application/json;charset=utf-8');
  showToast('JSON eksportert.', 'success');
  render();
}

function handleExportCsv(): void {
  const stamp = new Date().toISOString().slice(0, 10);
  const payload = exportCsv();
  downloadFile(`bildekommisjon-historikk-${stamp}.csv`, payload, 'text/csv;charset=utf-8');
  showToast('CSV eksportert.', 'success');
  render();
}

async function handleImportFile(file: File, input: HTMLInputElement): Promise<void> {
  try {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    const result = importState(parsed);

    if (result.ok) {
      uiState.paymentSelection.clear();
      uiState.selectedCategory = null;
      uiState.modal = null;
    }

    handleResult(result, 'Data importert.');
  } catch {
    showToast('Kunne ikke lese filen. Bruk en gyldig JSON-backup.', 'error');
    render();
  } finally {
    input.value = '';
  }
}

function handleResetData(): void {
  const firstConfirm = window.confirm(
    'Dette sletter alle hendelser og nullstiller priser. Vil du fortsette?',
  );

  if (!firstConfirm) {
    return;
  }

  const secondConfirm = window.prompt('Skriv RESET for å bekrefte:');
  if (secondConfirm !== 'RESET') {
    showToast('Nullstilling avbrutt.', 'info');
    render();
    return;
  }

  const result = resetLedgerData();
  if (result.ok) {
    uiState.paymentSelection.clear();
    uiState.selectedCategory = null;
    uiState.modal = null;
    uiState.historyCategory = 'all';
  }

  handleResult(result, 'Data nullstilt.');
}

function toLocalDateKey(iso: string): string {
  const date = new Date(iso);
  const tzOffsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - tzOffsetMs).toISOString().slice(0, 10);
}




