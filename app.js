"use strict";

const STORAGE_KEY = "pettyCashBook.v1";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateDisplay = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const weekdayDisplay = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
});

const state = {
  transactions: [],
  editingId: null,
  toastTimer: null,
  lastSubmitAt: 0,
};

let needsMigration = false;

const els = {
  form: document.getElementById("entryForm"),
  date: document.getElementById("date"),
  dateWeekday: document.getElementById("dateWeekday"),
  customer: document.getElementById("customer"),
  debitCredit: document.getElementById("debitCredit"),
  cash: document.getElementById("cash"),
  expenseName: document.getElementById("expenseName"),
  expenseAmount: document.getElementById("expenseAmount"),
  formTitle: document.getElementById("formTitle"),
  submitBtn: document.getElementById("submitBtn"),
  cancelEditBtn: document.getElementById("cancelEditBtn"),
  formError: document.getElementById("formError"),
  totalDebitCredit: document.getElementById("totalDebitCredit"),
  totalExpenses: document.getElementById("totalExpenses"),
  totalCash: document.getElementById("totalCash"),
  cashBalance: document.getElementById("cashBalance"),
  totalCustomers: document.getElementById("totalCustomers"),
  balanceMeta: document.getElementById("balanceMeta"),
  txnCount: document.getElementById("txnCount"),
  txnBody: document.getElementById("txnBody"),
  tableWrap: document.querySelector(".table-wrap"),
  emptyState: document.getElementById("emptyState"),
  emptyAddBtn: document.getElementById("emptyAddBtn"),
  todayLabel: document.getElementById("todayLabel"),
  toast: document.getElementById("toast"),
  printSummaryBtn: document.getElementById("printSummaryBtn"),
  printTransactionsBtn: document.getElementById("printTransactionsBtn"),
  exportBtn: document.getElementById("exportBtn"),
  importBtn: document.getElementById("importBtn"),
  importFile: document.getElementById("importFile"),
  printSubtitle: document.getElementById("printSubtitle"),
  printDate: document.getElementById("printDate"),
  calcOpenBtn: document.getElementById("calcOpenBtn"),
  calcToggleLabel: document.getElementById("calcToggleLabel"),
  calcPanel: document.getElementById("calcPanel"),
  calcDisplay: document.getElementById("calcDisplay"),
  calcExpression: document.getElementById("calcExpression"),
  calcKeys: document.getElementById("calcKeys"),
};

const formInputs = [
  els.date,
  els.customer,
  els.debitCredit,
  els.cash,
  els.expenseName,
  els.expenseAmount,
];

/* ---------- Helpers ---------- */

function todayISO() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function newId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "txn-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function formatMoney(value) {
  return money.format(value);
}

function formatDate(iso) {
  const parsed = new Date(iso + "T00:00:00");
  return Number.isNaN(parsed.getTime()) ? iso : dateDisplay.format(parsed);
}

function updateDateWeekday() {
  if (!els.dateWeekday) return;
  const parsed = new Date(els.date.value + "T00:00:00");
  els.dateWeekday.textContent =
    els.date.value && !Number.isNaN(parsed.getTime()) ? weekdayDisplay.format(parsed) : "";
}

function formatReportTimestamp(date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function sortChronologically(a, b) {
  return (
    a.date.localeCompare(b.date) ||
    a.createdAt - b.createdAt ||
    a.id.localeCompare(b.id)
  );
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toCents(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100);
}

function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    els.toast.classList.remove("show");
  }, 2200);
}

/* ---------- Storage ---------- */

function readStoredAmount(value) {
  if (value === undefined || value === null || value === "") return 0;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return roundMoney(amount);
}

function normalizeTransaction(raw) {
  if (!raw || typeof raw !== "object") return null;

  const date = typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null;
  const customer = Number(raw.customer);
  const createdAt = Number(raw.createdAt);

  if (!date) return null;
  if (!Number.isInteger(customer) || customer < 1) return null;

  let debitCredit = 0;
  let cash = 0;

  if (raw.debitCredit !== undefined) {
    // Current schema.
    debitCredit = readStoredAmount(raw.debitCredit);
    cash = readStoredAmount(raw.cash);
    if (debitCredit === null || cash === null) return null;
    if (raw.expenseName === undefined || raw.expenseAmount === undefined) needsMigration = true;
  } else if (raw.type === "debit" || raw.type === "credit") {
    // Original schema: a single typed amount.
    needsMigration = true;
    const legacyAmount = Number(raw.amount);
    if (!Number.isFinite(legacyAmount) || legacyAmount < 0) return null;
    debitCredit = roundMoney(legacyAmount);
  } else if (raw.debit !== undefined || raw.credit !== undefined) {
    // Previous schema: separate debit, credit, and cash amounts.
    needsMigration = true;
    const oldDebit = readStoredAmount(raw.debit);
    const oldCredit = readStoredAmount(raw.credit);
    const oldCash = readStoredAmount(raw.cash);
    if (oldDebit === null || oldCredit === null || oldCash === null) return null;
    debitCredit = roundMoney(oldDebit + oldCredit);
    cash = oldCash;
  } else {
    return null;
  }

  const expenseAmount = readStoredAmount(raw.expenseAmount);
  if (expenseAmount === null) return null;
  const expenseName = typeof raw.expenseName === "string" ? raw.expenseName.trim().slice(0, 80) : "";

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    date,
    customer,
    debitCredit,
    cash,
    expenseName,
    expenseAmount,
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
  };
}

function loadTransactions() {
  needsMigration = false;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeTransaction).filter(Boolean);
  } catch (error) {
    console.warn("Could not load petty cash data:", error);
    return [];
  }
}

function saveTransactions() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.transactions));
    return true;
  } catch (error) {
    console.warn("Could not save petty cash data:", error);
    showToast("Could not save — browser storage is unavailable");
    return false;
  }
}

/* ---------- Rendering ---------- */

function calculateTotals(transactions) {
  let totalDebitCreditCents = 0;
  let grossCashCents = 0;
  let totalExpenseCents = 0;
  let totalCustomerCount = 0;

  transactions.forEach((txn) => {
    totalDebitCreditCents += toCents(txn.debitCredit);
    grossCashCents += toCents(txn.cash);
    totalExpenseCents += toCents(txn.expenseAmount);

    const customerCount = Number(txn.customer);
    if (Number.isInteger(customerCount) && customerCount > 0) {
      totalCustomerCount += customerCount;
    }
  });

  const netCashCents = grossCashCents - totalExpenseCents;

  return {
    totalDebitCreditCents,
    grossCashCents,
    totalExpenseCents,
    netCashCents,
    balanceCents: totalDebitCreditCents + netCashCents,
    totalCustomerCount,
  };
}

function render() {
  const ascending = [...state.transactions].sort(sortChronologically);
  const totals = calculateTotals(ascending);
  const count = state.transactions.length;

  els.totalDebitCredit.textContent = formatMoney(totals.totalDebitCreditCents / 100);
  els.totalExpenses.textContent = formatMoney(totals.totalExpenseCents / 100);
  els.totalCash.textContent = formatMoney(totals.netCashCents / 100);
  els.totalCash.classList.toggle("is-negative", totals.netCashCents < 0);
  els.cashBalance.textContent = formatMoney(totals.balanceCents / 100);
  els.cashBalance.classList.toggle("is-negative", totals.balanceCents < 0);
  els.totalCustomers.textContent = String(totals.totalCustomerCount);

  els.txnCount.textContent = count + (count === 1 ? " entry" : " entries");
  els.tableWrap.hidden = count === 0;
  els.emptyState.hidden = count > 0;

  const fragment = document.createDocumentFragment();

  [...ascending].reverse().forEach((txn) => {
    fragment.appendChild(buildRow(txn));
  });

  els.txnBody.replaceChildren(fragment);
}

function buildAmountCell(label, value, kind) {
  const cell = makeEl("td", "num");
  cell.dataset.label = label;

  if (value > 0) {
    cell.appendChild(makeEl("span", "amount " + kind, formatMoney(value)));
  } else {
    cell.appendChild(makeEl("span", "amount zero", "\u2014"));
  }

  return cell;
}

function buildExpenseCell(txn) {
  const cell = makeEl("td", "num");
  cell.dataset.label = "Expense";

  if (txn.expenseAmount > 0) {
    const wrap = makeEl("div", "expense-value");
    wrap.appendChild(makeEl("span", "expense-name", txn.expenseName || "Expense"));
    wrap.appendChild(makeEl("span", "expense-amount", "\u2212" + formatMoney(txn.expenseAmount)));
    cell.appendChild(wrap);
  } else {
    cell.appendChild(makeEl("span", "amount zero", "\u2014"));
  }

  return cell;
}

function buildRow(txn) {
  const row = makeEl("tr");
  row.dataset.id = txn.id;
  if (state.editingId === txn.id) row.classList.add("editing");

  const dateCell = makeEl("td", "date-cell", formatDate(txn.date));
  dateCell.dataset.label = "Date";

  const customerCell = makeEl("td", "customer-cell", String(txn.customer));
  customerCell.dataset.label = "Number of Customer";

  const debitCreditCell = buildAmountCell("Debit/Credit", txn.debitCredit, "in");
  const cashCell = buildAmountCell("Cash", txn.cash, "cash");
  const expenseCell = buildExpenseCell(txn);

  const rowTotalCents =
    toCents(txn.debitCredit) + toCents(txn.cash) - toCents(txn.expenseAmount);
  const totalCell = makeEl("td", "num");
  totalCell.dataset.label = "Total";
  totalCell.appendChild(
    makeEl(
      "span",
      "row-total" + (rowTotalCents < 0 ? " is-negative" : ""),
      formatMoney(rowTotalCents / 100)
    )
  );

  const actionsCell = makeEl("td", "actions-cell");
  actionsCell.dataset.label = "";
  const actions = makeEl("div", "row-actions");

  const editBtn = makeEl("button", "icon-btn edit");
  editBtn.type = "button";
  editBtn.dataset.action = "edit";
  editBtn.setAttribute("aria-label", "Edit transaction from " + formatDate(txn.date));
  editBtn.title = "Edit";
  editBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14.5 7.5 3 3"/></svg>';

  const deleteBtn = makeEl("button", "icon-btn delete");
  deleteBtn.type = "button";
  deleteBtn.dataset.action = "delete";
  deleteBtn.setAttribute("aria-label", "Delete transaction from " + formatDate(txn.date));
  deleteBtn.title = "Delete";
  deleteBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12"/><path d="M10 11v5.5M14 11v5.5"/></svg>';

  actions.append(editBtn, deleteBtn);
  actionsCell.appendChild(actions);

  row.append(
    dateCell,
    customerCell,
    debitCreditCell,
    cashCell,
    expenseCell,
    totalCell,
    actionsCell
  );
  return row;
}

/* ---------- Form ---------- */

function clearValidation() {
  els.formError.hidden = true;
  els.formError.textContent = "";
  formInputs.forEach((input) => {
    input.classList.remove("invalid");
    input.removeAttribute("aria-invalid");
  });
}

function markInvalid(input, message) {
  input.classList.add("invalid");
  input.setAttribute("aria-invalid", "true");
  els.formError.textContent = message;
  els.formError.hidden = false;
  input.focus();
}

function parseFormAmount(input) {
  const raw = input.value.trim();
  if (raw === "") return 0;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;

  const rounded = roundMoney(value);
  return rounded > 0 ? rounded : null;
}

function resetForm() {
  state.editingId = null;
  els.date.value = todayISO();
  els.customer.value = "";
  els.debitCredit.value = "";
  els.cash.value = "";
  els.expenseName.value = "";
  els.expenseAmount.value = "";

  els.formTitle.textContent = "Add transaction";
  els.submitBtn.textContent = "Add Transaction";
  els.submitBtn.classList.remove("is-editing");
  els.cancelEditBtn.hidden = true;
  clearValidation();
  updateDateWeekday();
}

function startEdit(id) {
  const txn = state.transactions.find((item) => item.id === id);
  if (!txn) return;

  state.editingId = id;
  els.date.value = txn.date;
  updateDateWeekday();
  els.customer.value = String(txn.customer);
  els.debitCredit.value = txn.debitCredit > 0 ? txn.debitCredit.toFixed(2) : "";
  els.cash.value = txn.cash > 0 ? txn.cash.toFixed(2) : "";
  els.expenseName.value = txn.expenseName || "";
  els.expenseAmount.value = txn.expenseAmount > 0 ? txn.expenseAmount.toFixed(2) : "";
  els.formTitle.textContent = "Edit transaction";
  els.submitBtn.textContent = "Save Changes";
  els.submitBtn.classList.add("is-editing");
  els.cancelEditBtn.hidden = false;
  clearValidation();
  render();

  const focusTarget =
    [els.debitCredit, els.cash, els.expenseName, els.expenseAmount].find(
      (input) => input.value !== ""
    ) || els.debitCredit;
  document.querySelector(".entry-card").scrollIntoView({ behavior: "smooth", block: "center" });
  focusTarget.focus();
  if (focusTarget.type !== "text") focusTarget.select();
}

function handleSubmit(event) {
  event.preventDefault();

  if (Date.now() - state.lastSubmitAt < 350) return;
  clearValidation();

  const date = els.date.value;
  const customer = Number(els.customer.value);
  const debitCredit = parseFormAmount(els.debitCredit);
  const cash = parseFormAmount(els.cash);
  const expenseAmount = parseFormAmount(els.expenseAmount);
  const expenseName = els.expenseName.value.trim().slice(0, 80);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    markInvalid(els.date, "Please choose a valid date.");
    return;
  }
  if (!Number.isInteger(customer) || customer < 1) {
    markInvalid(els.customer, "Number of customer must be a whole number of 1 or more.");
    return;
  }
  if (debitCredit === null) {
    markInvalid(els.debitCredit, "Debit/Credit must be greater than 0.");
    return;
  }
  if (cash === null) {
    markInvalid(els.cash, "Cash must be greater than 0.");
    return;
  }
  if (expenseAmount === null) {
    markInvalid(els.expenseAmount, "Expense amount must be greater than 0.");
    return;
  }
  if (toCents(debitCredit) + toCents(cash) + toCents(expenseAmount) <= 0) {
    els.formError.textContent = "Enter a debit/credit, cash, or expense amount greater than 0.";
    els.formError.hidden = false;
    const focusTarget =
      [els.debitCredit, els.cash, els.expenseAmount].find(
        (input) => input.value.trim() === ""
      ) || els.debitCredit;
    focusTarget.focus();
    return;
  }

  if (state.editingId) {
    const index = state.transactions.findIndex((item) => item.id === state.editingId);
    if (index === -1) {
      resetForm();
      render();
      els.date.focus();
      return;
    }
    state.transactions[index] = {
      ...state.transactions[index],
      date,
      customer,
      debitCredit,
      cash,
      expenseName,
      expenseAmount,
    };
    saveTransactions();
    resetForm();
    render();
    els.date.focus();
    state.lastSubmitAt = Date.now();
    showToast("Transaction updated");
    return;
  }

  state.transactions.push({
    id: newId(),
    date,
    customer,
    debitCredit,
    cash,
    expenseName,
    expenseAmount,
    createdAt: Date.now(),
  });
  saveTransactions();
  resetForm();
  render();
  els.date.focus();
  state.lastSubmitAt = Date.now();
  showToast("Transaction added");
}

function describeAmounts(txn) {
  const parts = [];
  if (txn.debitCredit > 0) parts.push("debit/credit " + formatMoney(txn.debitCredit));
  if (txn.cash > 0) parts.push("cash " + formatMoney(txn.cash));
  if (txn.expenseAmount > 0) {
    const label = txn.expenseName ? " (" + txn.expenseName + ")" : "";
    parts.push("expense " + formatMoney(txn.expenseAmount) + label);
  }
  return parts.length ? parts.join(", ") : "zero amounts";
}

function deleteTransaction(id) {
  const txn = state.transactions.find((item) => item.id === id);
  if (!txn) return;

  const confirmed = window.confirm(
    "Delete the entry from " + formatDate(txn.date) + " (" + describeAmounts(txn) + ")?"
  );
  if (!confirmed) return;

  const wasEditing = state.editingId === id;
  state.transactions = state.transactions.filter((item) => item.id !== id);
  if (wasEditing) resetForm();
  saveTransactions();
  render();
  if (wasEditing) els.date.focus();
  showToast("Transaction deleted");
}

/* ---------- Calculator ---------- */

const calcState = {
  current: "0",
  previous: null,
  operator: null,
  waiting: false,
  error: false,
  expression: "",
};

const calcSymbols = {
  "+": "+",
  "-": "\u2212",
  "*": "\u00d7",
  "/": "\u00f7",
};

function calcFormat(value) {
  return String(Number(value.toPrecision(12)));
}

function updateCalculator() {
  els.calcDisplay.textContent = calcState.current;
  els.calcExpression.textContent = calcState.expression || "\u00a0";
  els.calcDisplay.classList.toggle("is-error", calcState.error);
}

function resetCalculator() {
  calcState.current = "0";
  calcState.previous = null;
  calcState.operator = null;
  calcState.waiting = false;
  calcState.error = false;
  calcState.expression = "";
  updateCalculator();
}

function calcResult(value) {
  return Number.isFinite(value)
    ? { ok: true, value }
    : { ok: false, divideByZero: false };
}

function calcApply(left, right, operator) {
  if (operator === "+") return calcResult(left + right);
  if (operator === "-") return calcResult(left - right);
  if (operator === "*") return calcResult(left * right);
  if (operator === "/") {
    if (right === 0) return { ok: false, divideByZero: true };
    return calcResult(left / right);
  }
  return { ok: false, divideByZero: false };
}

function setCalcError(divideByZero) {
  calcState.current = divideByZero ? "Cannot divide by zero" : "Error";
  calcState.error = true;
  calcState.expression = "";
  calcState.previous = null;
  calcState.operator = null;
  calcState.waiting = false;
  updateCalculator();
}

function inputCalcDigit(digit) {
  if (calcState.error) resetCalculator();

  if (calcState.waiting) {
    calcState.current = digit;
    calcState.waiting = false;
    if (calcState.operator === null) calcState.expression = "";
  } else if (calcState.current === "0") {
    calcState.current = digit;
  } else if (calcState.current.replace(/[-.]/g, "").length < 12) {
    calcState.current += digit;
  }

  updateCalculator();
}

function inputCalcDecimal() {
  if (calcState.error) resetCalculator();

  if (calcState.waiting) {
    calcState.current = "0.";
    calcState.waiting = false;
    if (calcState.operator === null) calcState.expression = "";
  } else if (!calcState.current.includes(".")) {
    calcState.current += ".";
  }

  updateCalculator();
}

function chooseCalcOperator(operator) {
  if (calcState.error) return;

  if (calcState.operator !== null && !calcState.waiting) {
    const result = calcApply(
      calcState.previous,
      Number(calcState.current),
      calcState.operator
    );
    if (!result.ok) {
      setCalcError(result.divideByZero);
      return;
    }
    calcState.current = calcFormat(result.value);
  }

  calcState.previous = Number(calcState.current);
  calcState.operator = operator;
  calcState.waiting = true;
  calcState.expression =
    calcFormat(calcState.previous) + " " + (calcSymbols[operator] || operator);
  updateCalculator();
}

function evaluateCalculator() {
  if (calcState.error) return;
  if (calcState.operator === null || calcState.previous === null) return;

  const right = Number(calcState.current);
  const result = calcApply(calcState.previous, right, calcState.operator);
  if (!result.ok) {
    setCalcError(result.divideByZero);
    return;
  }

  calcState.expression =
    calcFormat(calcState.previous) +
    " " +
    calcSymbols[calcState.operator] +
    " " +
    calcFormat(right) +
    " =";
  calcState.current = calcFormat(result.value);
  calcState.previous = null;
  calcState.operator = null;
  calcState.waiting = true;
  updateCalculator();
}

function setCalculatorOpen(isOpen) {
  els.calcPanel.hidden = !isOpen;
  els.calcOpenBtn.setAttribute("aria-expanded", String(isOpen));
  els.calcToggleLabel.textContent = isOpen ? "Close" : "Open";
  if (!isOpen) els.calcOpenBtn.focus();
}

function toggleCalculator() {
  setCalculatorOpen(els.calcPanel.hidden);
}

function closeCalculator() {
  if (els.calcPanel.hidden) return;
  setCalculatorOpen(false);
}

const PDF_WIDTHS_REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 500, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
const PDF_WIDTHS_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 556, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];
const PDF_WINANSI_SPECIAL = { "338": 140, "339": 156, "352": 138, "353": 154, "376": 159, "381": 142, "382": 158, "402": 131, "710": 136, "732": 152, "8211": 150, "8212": 151, "8216": 145, "8217": 146, "8218": 130, "8220": 147, "8221": 148, "8222": 132, "8224": 134, "8225": 135, "8226": 149, "8230": 133, "8240": 137, "8249": 139, "8250": 155, "8364": 128, "8482": 153};

/* ---------- Reports and backups ---------- */

const PDF_PAGE = { width: 595.28, height: 841.89, margin: 36, contentBottom: 773.89 };
const PDF_CONTENT_WIDTH = PDF_PAGE.width - PDF_PAGE.margin * 2;
const PDF_COLORS = {
  ink: "#111111",
  body: "#222222",
  green: "#147a4b",
  muted: "#6b746e",
  soft: "#929a94",
  border: "#d7dcd5",
  line: "#e5e8e3",
  panel: "#f3f6f2",
  balance: "#f4fbf7",
  rowAlt: "#fbfcfb",
  red: "#c53030",
  expense: "#b42318",
  white: "#ffffff",
};

const PDF_TXN_COLUMNS = [
  { key: "date", label: "DATE", width: 98, align: "left" },
  { key: "customer", label: "CUSTOMERS", width: 44, align: "right" },
  { key: "debitCredit", label: "DEBIT/CREDIT", width: 62, align: "right" },
  { key: "cash", label: "CASH", width: 56, align: "right" },
  { key: "expenseName", label: "EXPENSE", width: 128, align: "left" },
  { key: "expenseAmount", label: "EXP. AMOUNT", width: 62, align: "right" },
  { key: "total", label: "TOTAL", width: 73.28, align: "right" },
];

const pdfColorCache = {};

function pdfNum(value) {
  return String(Number(value.toFixed(2)));
}

function pdfRgb(hex, isFill) {
  const key = hex + (isFill ? "f" : "s");
  if (!pdfColorCache[key]) {
    const raw = String(hex).replace("#", "");
    const channels = [0, 2, 4].map((offset) =>
      Number((parseInt(raw.slice(offset, offset + 2), 16) / 255).toFixed(3))
    );
    pdfColorCache[key] = channels.join(" ") + (isFill ? " rg" : " RG");
  }
  return pdfColorCache[key];
}

function pdfCleanText(value) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pdfCharCode(codePoint) {
  if ((codePoint >= 32 && codePoint <= 126) || (codePoint >= 160 && codePoint <= 255)) {
    return codePoint;
  }
  return PDF_WINANSI_SPECIAL[codePoint] || 63;
}

function pdfMeasure(text, font, size) {
  const widths = font === "F2" ? PDF_WIDTHS_BOLD : PDF_WIDTHS_REGULAR;
  let total = 0;
  for (const character of text) {
    total += widths[pdfCharCode(character.codePointAt(0)) - 32] || 0;
  }
  return (total * size) / 1000;
}

function pdfEscape(text) {
  let result = "";
  for (const character of text) {
    const code = pdfCharCode(character.codePointAt(0));
    if (code === 92 || code === 40 || code === 41) {
      result += "\\" + String.fromCharCode(code);
    } else if (code < 32 || code > 126) {
      result += "\\" + code.toString(8).padStart(3, "0");
    } else {
      result += String.fromCharCode(code);
    }
  }
  return result;
}

function pdfTruncate(text, font, size, maxWidth) {
  if (pdfMeasure(text, font, size) <= maxWidth) return text;
  const ellipsis = "\u2026";
  let result = "";
  for (const character of Array.from(text)) {
    const candidate = result + character;
    if (pdfMeasure(candidate + ellipsis, font, size) > maxWidth) break;
    result = candidate;
  }
  return result ? result.replace(/\s+$/, "") + ellipsis : ellipsis;
}

function pdfWrapText(value, font, size, maxWidth, maxLines) {
  const words = pdfCleanText(value).split(" ").filter(Boolean);
  if (!words.length) return [];

  const lines = [];
  let current = "";

  words.forEach((word) => {
    const candidate = current ? current + " " + word : word;
    if (pdfMeasure(candidate, font, size) <= maxWidth) {
      current = candidate;
      return;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    if (pdfMeasure(word, font, size) <= maxWidth) {
      current = word;
      return;
    }
    let chunk = "";
    for (const character of Array.from(word)) {
      if (chunk && pdfMeasure(chunk + character, font, size) > maxWidth) {
        lines.push(chunk);
        chunk = character;
      } else {
        chunk += character;
      }
    }
    current = chunk;
  });

  if (current) lines.push(current);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const overflow = lines.slice(maxLines).join(" ");
    kept[maxLines - 1] = pdfTruncate(kept[maxLines - 1] + " " + overflow, font, size, maxWidth);
    return kept;
  }
  return lines;
}

function pdfText(page, value, x, baselineTop, options = {}) {
  let text = pdfCleanText(value);
  if (!text) return 0;

  const font = options.font === "F2" ? "F2" : "F1";
  const color = options.color || PDF_COLORS.ink;
  let size = options.size || 10;
  let width = pdfMeasure(text, font, size);

  if (options.maxWidth && width > options.maxWidth) {
    if (options.truncate) {
      text = pdfTruncate(text, font, size, options.maxWidth);
      width = pdfMeasure(text, font, size);
    } else {
      size = Math.max(4.5, (size * options.maxWidth) / width);
      width = pdfMeasure(text, font, size);
      if (width > options.maxWidth) {
        text = pdfTruncate(text, font, size, options.maxWidth);
        width = pdfMeasure(text, font, size);
      }
    }
  }

  let drawX = x;
  if (options.align === "right") drawX = x - width;
  else if (options.align === "center") drawX = x - width / 2;

  page.ops.push(
    pdfRgb(color, true) +
      " BT /" +
      font +
      " " +
      pdfNum(size) +
      " Tf 1 0 0 1 " +
      pdfNum(drawX) +
      " " +
      pdfNum(PDF_PAGE.height - baselineTop) +
      " Tm (" +
      pdfEscape(text) +
      ") Tj ET"
  );
  return width;
}

function pdfRect(page, x, top, width, height, options = {}) {
  const y = PDF_PAGE.height - top - height;
  const radius = Math.min(options.radius || 0, width / 2, height / 2);
  let path;

  if (radius > 0.01) {
    const k = radius * 0.5522847498;
    path = [
      pdfNum(x + radius) + " " + pdfNum(y) + " m",
      pdfNum(x + width - radius) + " " + pdfNum(y) + " l",
      pdfNum(x + width - radius + k) + " " + pdfNum(y) + " " +
        pdfNum(x + width) + " " + pdfNum(y + radius - k) + " " +
        pdfNum(x + width) + " " + pdfNum(y + radius) + " c",
      pdfNum(x + width) + " " + pdfNum(y + height - radius) + " l",
      pdfNum(x + width) + " " + pdfNum(y + height - radius + k) + " " +
        pdfNum(x + width - radius + k) + " " + pdfNum(y + height) + " " +
        pdfNum(x + width - radius) + " " + pdfNum(y + height) + " c",
      pdfNum(x + radius) + " " + pdfNum(y + height) + " l",
      pdfNum(x + radius - k) + " " + pdfNum(y + height) + " " +
        pdfNum(x) + " " + pdfNum(y + height - radius + k) + " " +
        pdfNum(x) + " " + pdfNum(y + height - radius) + " c",
      pdfNum(x) + " " + pdfNum(y + radius) + " l",
      pdfNum(x) + " " + pdfNum(y + radius - k) + " " +
        pdfNum(x + radius - k) + " " + pdfNum(y) + " " +
        pdfNum(x + radius) + " " + pdfNum(y) + " c",
      "h",
    ].join(" ");
  } else {
    path = pdfNum(x) + " " + pdfNum(y) + " " + pdfNum(width) + " " + pdfNum(height) + " re";
  }

  const parts = ["q"];
  if (options.fill) parts.push(pdfRgb(options.fill, true));
  if (options.stroke) {
    parts.push(pdfRgb(options.stroke, false), pdfNum(options.lineWidth || 1) + " w");
  }
  parts.push(path, options.fill && options.stroke ? "B" : options.fill ? "f" : "S", "Q");
  page.ops.push(parts.join(" "));
}

function pdfLine(page, x1, top1, x2, top2, color, lineWidth = 1) {
  page.ops.push(
    "q " +
      pdfRgb(color, false) +
      " " +
      pdfNum(lineWidth) +
      " w " +
      pdfNum(x1) +
      " " +
      pdfNum(PDF_PAGE.height - top1) +
      " m " +
      pdfNum(x2) +
      " " +
      pdfNum(PDF_PAGE.height - top2) +
      " l S Q"
  );
}

function pdfBookMark(page, x, top, size) {
  pdfRect(page, x, top, size, size, {
    fill: PDF_COLORS.green,
    radius: size * 0.2,
  });

  const inset = size * 0.105;
  const scale = (size - inset * 2) / 24;
  const px = (value) => pdfNum(x + inset + value * scale);
  const py = (value) => pdfNum(PDF_PAGE.height - (top + inset + value * scale));
  const path = [
    px(5) + " " + py(4.5) + " m",
    px(16) + " " + py(4.5) + " l",
    px(18) + " " + py(6.5) + " l",
    px(18) + " " + py(20) + " l",
    px(6.5) + " " + py(20) + " l",
    px(5) + " " + py(18.5) + " l",
    "h",
    px(5) + " " + py(17.5) + " m",
    px(18) + " " + py(17.5) + " l",
    px(9) + " " + py(8) + " m",
    px(14) + " " + py(8) + " l",
    px(9) + " " + py(11.5) + " m",
    px(14) + " " + py(11.5) + " l",
  ].join(" ");

  page.ops.push(
    "q 1 1 1 RG " + pdfNum(size * 0.043) + " w 1 j 1 J " + path + " S Q"
  );
}

function pdfDrawReportHeader(page, subtitle, timestamp, compact) {
  const margin = PDF_PAGE.margin;
  const right = PDF_PAGE.width - margin;

  if (compact) {
    pdfBookMark(page, margin, 31, 24);
    pdfText(page, "Petty Cash Book", margin + 32, 44, {
      font: "F2",
      size: 12.5,
      color: PDF_COLORS.ink,
    });
    pdfText(page, subtitle.toUpperCase() + " - CONTINUED", margin + 32, 56, {
      font: "F2",
      size: 6.4,
      color: PDF_COLORS.muted,
    });
    pdfText(page, timestamp, right, 46, {
      font: "F1",
      size: 8,
      color: PDF_COLORS.muted,
      align: "right",
    });
    pdfLine(page, margin, 66, right, 66, PDF_COLORS.green, 1.3);
    return 82;
  }

  pdfBookMark(page, margin, 36, 38);
  pdfText(page, "Petty Cash Book", margin + 48, 53, {
    font: "F2",
    size: 19,
    color: PDF_COLORS.ink,
  });
  pdfText(page, subtitle.toUpperCase(), margin + 48, 68, {
    font: "F2",
    size: 7.4,
    color: PDF_COLORS.muted,
  });
  pdfText(page, "GENERATED", right, 48, {
    font: "F2",
    size: 6.8,
    color: PDF_COLORS.soft,
    align: "right",
  });
  pdfText(page, timestamp, right, 62, {
    font: "F2",
    size: 9.2,
    color: "#333333",
    align: "right",
  });
  pdfLine(page, margin, 86, right, 86, PDF_COLORS.green, 1.5);
  return 102;
}

function pdfDrawSummaryCards(page, top, totals) {
  const margin = PDF_PAGE.margin;
  const gap = 8;
  const cardWidth = (PDF_CONTENT_WIDTH - gap * 4) / 5;
  const cardHeight = 62;
  const cards = [
    {
      label: "Total Debit/Credit",
      value: formatMoney(totals.totalDebitCreditCents / 100),
      meta: "Added to balance",
    },
    {
      label: "Total Expenses",
      value: formatMoney(totals.totalExpenseCents / 100),
      meta: "Sum of all expenses",
      color: PDF_COLORS.expense,
    },
    {
      label: "Total Cash",
      value: formatMoney(totals.netCashCents / 100),
      meta: "After expenses",
      negative: totals.netCashCents < 0,
    },
    {
      label: "Current Balance",
      value: formatMoney(totals.balanceCents / 100),
      meta: "D/C + net cash",
      negative: totals.balanceCents < 0,
      tinted: true,
    },
    {
      label: "Total Customers",
      value: String(totals.totalCustomerCount),
      meta: "Sum of customer counts",
    },
  ];

  cards.forEach((card, index) => {
    const x = margin + index * (cardWidth + gap);
    pdfRect(page, x, top, cardWidth, cardHeight, {
      fill: card.tinted ? PDF_COLORS.balance : PDF_COLORS.white,
      stroke: PDF_COLORS.border,
      radius: 6,
      lineWidth: 0.8,
    });
    pdfText(page, card.label.toUpperCase(), x + 8, top + 16, {
      font: "F2",
      size: 6.3,
      color: PDF_COLORS.muted,
      maxWidth: cardWidth - 16,
    });
    pdfText(page, card.value, x + 8, top + 37, {
      font: "F2",
      size: 13.5,
      color: card.negative ? PDF_COLORS.red : card.color || PDF_COLORS.ink,
      maxWidth: cardWidth - 16,
    });
    pdfText(page, card.meta, x + 8, top + 52, {
      font: "F1",
      size: 6.9,
      color: PDF_COLORS.muted,
      maxWidth: cardWidth - 16,
    });
  });

  return top + cardHeight;
}

function pdfTxnColumns() {
  let x = PDF_PAGE.margin;
  return PDF_TXN_COLUMNS.map((column) => {
    const position = x;
    x += column.width;
    return { ...column, x: position, right: position + column.width };
  });
}

function pdfDrawTableHeader(page, top, columns) {
  const headerHeight = 22;
  pdfRect(page, PDF_PAGE.margin, top, PDF_CONTENT_WIDTH, headerHeight, {
    fill: PDF_COLORS.panel,
  });
  pdfLine(page, PDF_PAGE.margin, top, PDF_PAGE.width - PDF_PAGE.margin, top, PDF_COLORS.green, 1.2);

  columns.forEach((column) => {
    const x = column.align === "right" ? column.right - 5 : column.x + 5;
    pdfText(page, column.label, x, top + 14.2, {
      font: "F2",
      size: 6.45,
      color: PDF_COLORS.muted,
      align: column.align,
      maxWidth: column.width - 10,
    });
  });

  return top + headerHeight;
}

function assemblePdf(pages) {
  const pageCount = pages.length;
  const catalogId = 1;
  const pagesId = 2;
  const regularFontId = 3;
  const boldFontId = 4;
  const firstPageId = 5;
  const firstContentId = firstPageId + pageCount;
  const objects = [];

  objects[catalogId] = "<< /Type /Catalog /Pages " + pagesId + " 0 R >>";
  objects[pagesId] =
    "<< /Type /Pages /Kids [" +
    pages.map((_, index) => firstPageId + index + " 0 R").join(" ") +
    "] /Count " +
    pageCount +
    " >>";
  objects[regularFontId] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[boldFontId] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";

  pages.forEach((page, index) => {
    const pageId = firstPageId + index;
    const contentId = firstContentId + index;
    const stream = page.ops.join("\n");
    objects[pageId] =
      "<< /Type /Page /Parent " +
      pagesId +
      " 0 R /MediaBox [0 0 " +
      PDF_PAGE.width +
      " " +
      PDF_PAGE.height +
      "] /Resources << /Font << /F1 " +
      regularFontId +
      " 0 R /F2 " +
      boldFontId +
      " 0 R >> >> /Contents " +
      contentId +
      " 0 R >>";
    objects[contentId] = "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream";
  });

  let pdf = "%PDF-1.4\n%----\n";
  const offsets = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = pdf.length;
    pdf += id + " 0 obj\n" + objects[id] + "\nendobj\n";
  }

  const objectCount = objects.length - 1;
  const xrefOffset = pdf.length;
  pdf += "xref\n0 " + (objectCount + 1) + "\n0000000000 65535 f \n";
  for (let id = 1; id <= objectCount; id++) {
    pdf += String(offsets[id]).padStart(10, "0") + " 00000 n \n";
  }
  pdf +=
    "trailer\n<< /Size " +
    (objectCount + 1) +
    " /Root " +
    catalogId +
    " 0 R >>\nstartxref\n" +
    xrefOffset +
    "\n%%EOF\n";

  return new Blob([pdf], { type: "application/pdf" });
}

function buildReportPdf(mode) {
  const isSummary = mode === "summary";
  const subtitle = isSummary ? "Summary report" : "Transaction report";
  const timestamp = formatReportTimestamp(new Date());
  const ascending = [...state.transactions].sort(sortChronologically);
  const totals = calculateTotals(ascending);
  const pages = [];
  const margin = PDF_PAGE.margin;
  const width = PDF_PAGE.width;

  function newPage(compact) {
    const nextPage = { ops: [] };
    pages.push(nextPage);
    return {
      page: nextPage,
      top: pdfDrawReportHeader(nextPage, subtitle, timestamp, compact),
    };
  }

  let current = newPage(false);
  let page = current.page;
  let y = current.top;

  y = pdfDrawSummaryCards(page, y, totals) + 22;

  if (isSummary) {
    pdfText(page, "Summary breakdown", margin, y + 11, {
      font: "F2",
      size: 11.5,
      color: PDF_COLORS.ink,
    });
    pdfText(page, "All amounts in USD", width - margin, y + 11, {
      font: "F1",
      size: 7.4,
      color: PDF_COLORS.soft,
      align: "right",
    });

    const tableTop = y + 20;
    const headerHeight = 20;
    const rowHeight = 20;
    pdfRect(page, margin, tableTop, PDF_CONTENT_WIDTH, headerHeight, {
      fill: PDF_COLORS.panel,
    });
    pdfText(page, "ITEM", margin + 10, tableTop + 13.2, {
      font: "F2",
      size: 6.5,
      color: PDF_COLORS.muted,
    });
    pdfText(page, "AMOUNT / COUNT", width - margin - 10, tableTop + 13.2, {
      font: "F2",
      size: 6.5,
      color: PDF_COLORS.muted,
      align: "right",
    });

    const breakdownRows = [
      {
        label: "Total Debit/Credit",
        value: formatMoney(totals.totalDebitCreditCents / 100),
      },
      {
        label: "Gross cash received",
        value: formatMoney(totals.grossCashCents / 100),
      },
      {
        label: "Total Expenses",
        value:
          (totals.totalExpenseCents > 0 ? "-" : "") + formatMoney(totals.totalExpenseCents / 100),
        color: totals.totalExpenseCents > 0 ? PDF_COLORS.expense : PDF_COLORS.ink,
      },
      {
        label: "Total Cash (net after expenses)",
        value: formatMoney(totals.netCashCents / 100),
        negative: totals.netCashCents < 0,
      },
      {
        label: "Current Balance (D/C + net cash)",
        value: formatMoney(totals.balanceCents / 100),
        negative: totals.balanceCents < 0,
      },
      {
        label: "Total Customers",
        value: String(totals.totalCustomerCount),
      },
      {
        label: "Transactions Recorded",
        value: String(state.transactions.length),
      },
      {
        label: "Report Generated",
        value: timestamp,
      },
    ];

    let rowTop = tableTop + headerHeight;
    breakdownRows.forEach((row, index) => {
      if (index % 2 === 1) {
        pdfRect(page, margin, rowTop, PDF_CONTENT_WIDTH, rowHeight, {
          fill: PDF_COLORS.rowAlt,
        });
      }
      pdfText(page, row.label, margin + 10, rowTop + 13.2, {
        font: "F1",
        size: 8.6,
        color: PDF_COLORS.ink,
        maxWidth: PDF_CONTENT_WIDTH * 0.58,
      });
      pdfText(page, row.value, width - margin - 10, rowTop + 13.2, {
        font: "F2",
        size: 8.8,
        color: row.negative ? PDF_COLORS.red : row.color || PDF_COLORS.ink,
        align: "right",
        maxWidth: PDF_CONTENT_WIDTH * 0.36,
      });
      pdfLine(page, margin, rowTop + rowHeight, width - margin, rowTop + rowHeight, PDF_COLORS.line, 0.5);
      rowTop += rowHeight;
    });

    const noteTop = rowTop + 24;
    const noteHeight = 66;
    pdfRect(page, margin, noteTop, PDF_CONTENT_WIDTH, noteHeight, {
      fill: PDF_COLORS.balance,
      stroke: "#dcebe2",
      radius: 6,
      lineWidth: 0.7,
    });
    pdfText(page, "How totals are calculated", margin + 12, noteTop + 17, {
      font: "F2",
      size: 8.2,
      color: PDF_COLORS.green,
    });
    [
      "Total Cash = all cash entries - all expenses. It can be negative.",
      "Current Balance = Total Debit/Credit + Total Cash. It can be negative.",
      "Transaction Total = Debit/Credit + Cash - Expense. It can be negative.",
    ].forEach((line, index) => {
      pdfText(page, line, margin + 12, noteTop + 30 + index * 11.5, {
        font: "F1",
        size: 7.7,
        color: "#4d5751",
        maxWidth: PDF_CONTENT_WIDTH - 24,
      });
    });
  } else {
    const count = state.transactions.length;
    pdfText(page, "Transactions", margin, y + 11, {
      font: "F2",
      size: 11.5,
      color: PDF_COLORS.ink,
    });
    pdfText(
      page,
      count + (count === 1 ? " entry" : " entries") + ", newest first",
      width - margin,
      y + 11,
      {
        font: "F1",
        size: 7.4,
        color: PDF_COLORS.soft,
        align: "right",
      }
    );
    y += 20;

    const columns = pdfTxnColumns();

    if (count === 0) {
      const emptyTop = y;
      const emptyHeight = 92;
      pdfRect(page, margin, emptyTop, PDF_CONTENT_WIDTH, emptyHeight, {
        fill: "#f8faf8",
        stroke: PDF_COLORS.border,
        radius: 6,
        lineWidth: 0.8,
      });
      pdfText(page, "No transactions yet", width / 2, emptyTop + 40, {
        font: "F2",
        size: 11,
        color: PDF_COLORS.ink,
        align: "center",
      });
      pdfText(
        page,
        "Add your first entry in the app and open this report again.",
        width / 2,
        emptyTop + 58,
        {
          font: "F1",
          size: 8,
          color: PDF_COLORS.muted,
          align: "center",
          maxWidth: PDF_CONTENT_WIDTH - 40,
        }
      );
    } else {
      y = pdfDrawTableHeader(page, y, columns);
      const rows = [...ascending].reverse();

      rows.forEach((txn, index) => {
        const hasExpense = txn.expenseAmount > 0;
        const expenseLines = hasExpense
          ? pdfWrapText(txn.expenseName || "Expense", "F1", 7.3, columns[4].width - 10, 2)
          : [];
        const rowHeight = Math.max(20, expenseLines.length > 1 ? 28 : 20);

        if (y + rowHeight > PDF_PAGE.contentBottom) {
          current = newPage(true);
          page = current.page;
          y = pdfDrawTableHeader(page, current.top, columns);
        }

        if (index % 2 === 1) {
          pdfRect(page, margin, y, PDF_CONTENT_WIDTH, rowHeight, {
            fill: PDF_COLORS.rowAlt,
          });
        }

        const centerY = y + rowHeight / 2;
        const baseline = centerY + 2.6;
        const lineBottom = y + rowHeight;

        let column = columns[0];
        pdfText(page, formatDate(txn.date), column.x + 5, baseline, {
          font: "F1",
          size: 7.5,
          color: PDF_COLORS.body,
          maxWidth: column.width - 10,
        });

        column = columns[1];
        pdfText(page, String(txn.customer), column.right - 5, baseline, {
          font: "F1",
          size: 7.5,
          color: PDF_COLORS.body,
          align: "right",
          maxWidth: column.width - 10,
        });

        column = columns[2];
        pdfText(
          page,
          txn.debitCredit > 0 ? formatMoney(txn.debitCredit) : "\u2014",
          column.right - 5,
          baseline,
          {
            font: "F1",
            size: 7.5,
            color: txn.debitCredit > 0 ? PDF_COLORS.body : PDF_COLORS.soft,
            align: "right",
            maxWidth: column.width - 10,
          }
        );

        column = columns[3];
        pdfText(
          page,
          txn.cash > 0 ? formatMoney(txn.cash) : "\u2014",
          column.right - 5,
          baseline,
          {
            font: "F1",
            size: 7.5,
            color: txn.cash > 0 ? PDF_COLORS.body : PDF_COLORS.soft,
            align: "right",
            maxWidth: column.width - 10,
          }
        );

        column = columns[4];
        if (hasExpense) {
          if (expenseLines.length === 1) {
            pdfText(page, expenseLines[0], column.x + 5, baseline, {
              font: "F1",
              size: 7.3,
              color: PDF_COLORS.body,
              maxWidth: column.width - 10,
            });
          } else {
            pdfText(page, expenseLines[0], column.x + 5, centerY - 1.5, {
              font: "F1",
              size: 7.3,
              color: PDF_COLORS.body,
              maxWidth: column.width - 10,
            });
            pdfText(page, expenseLines[1], column.x + 5, centerY + 7.6, {
              font: "F1",
              size: 7.3,
              color: PDF_COLORS.body,
              maxWidth: column.width - 10,
            });
          }
        } else {
          pdfText(page, "\u2014", column.x + 5, baseline, {
            font: "F1",
            size: 7.5,
            color: PDF_COLORS.soft,
          });
        }

        column = columns[5];
        pdfText(
          page,
          hasExpense ? "-" + formatMoney(txn.expenseAmount) : "\u2014",
          column.right - 5,
          baseline,
          {
            font: "F1",
            size: 7.5,
            color: hasExpense ? PDF_COLORS.expense : PDF_COLORS.soft,
            align: "right",
            maxWidth: column.width - 10,
          }
        );

        const rowTotalCents =
          toCents(txn.debitCredit) + toCents(txn.cash) - toCents(txn.expenseAmount);
        column = columns[6];
        pdfText(page, formatMoney(rowTotalCents / 100), column.right - 5, baseline, {
          font: "F2",
          size: 7.5,
          color: rowTotalCents < 0 ? PDF_COLORS.red : PDF_COLORS.ink,
          align: "right",
          maxWidth: column.width - 10,
        });

        pdfLine(page, margin, lineBottom, width - margin, lineBottom, PDF_COLORS.line, 0.5);
        y = lineBottom;
      });

      pdfLine(page, margin, y, width - margin, y, PDF_COLORS.green, 0.9);
      y += 16;
      if (y + 10 < PDF_PAGE.contentBottom) {
        pdfText(
          page,
          "Transaction Total = Debit/Credit + Cash - Expense. Negative totals are shown in red.",
          margin,
          y + 8,
          {
            font: "F1",
            size: 7.2,
            color: PDF_COLORS.muted,
            maxWidth: PDF_CONTENT_WIDTH,
          }
        );
      }
    }
  }

  pages.forEach((item, index) => {
    const footerLineTop = PDF_PAGE.height - 44;
    const footerBaseline = PDF_PAGE.height - 29;
    pdfLine(item, margin, footerLineTop, width - margin, footerLineTop, PDF_COLORS.line, 0.6);
    pdfText(item, "Petty Cash Book", margin, footerBaseline, {
      font: "F1",
      size: 7.2,
      color: PDF_COLORS.soft,
    });
    pdfText(item, subtitle, width / 2, footerBaseline, {
      font: "F1",
      size: 7.2,
      color: PDF_COLORS.soft,
      align: "center",
    });
    pdfText(item, "Page " + (index + 1) + " of " + pages.length, width - margin, footerBaseline, {
      font: "F1",
      size: 7.2,
      color: PDF_COLORS.soft,
      align: "right",
    });
  });

  return assemblePdf(pages);
}

function isIOSDevice() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function openPdfInBrowser(blob, fileName) {
  const url = URL.createObjectURL(blob);
  let opened = null;
  try {
    opened = window.open(url, "_blank");
  } catch (error) {
    opened = null;
  }

  if (opened) {
    try {
      opened.opener = null;
    } catch (error) {
      // Ignore cross-window access issues.
    }
  } else {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function sharePdfReport(blob, fileName, title) {
  let file = null;
  try {
    file = new File([blob], fileName, { type: "application/pdf" });
  } catch (error) {
    file = null;
  }

  let canShareFiles = false;
  if (
    file &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    try {
      canShareFiles = navigator.canShare({ files: [file] });
    } catch (error) {
      canShareFiles = false;
    }
  }

  if (canShareFiles) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (error) {
      if (error && error.name === "AbortError") return "cancelled";
    }
  }

  openPdfInBrowser(blob, fileName);
  showToast("PDF opened \u2014 tap Share, then Print");
  return "opened";
}

function printPdfReport(mode) {
  const isSummary = mode === "summary";
  const fileName =
    "petty-cash-" + (isSummary ? "summary" : "transactions") + "-" + todayISO() + ".pdf";
  const title =
    "Petty Cash Book - " + (isSummary ? "Summary report" : "Transaction report");
  const blob = buildReportPdf(mode);

  sharePdfReport(blob, fileName, title).catch((error) => {
    console.warn("Could not share PDF report:", error);
    openPdfInBrowser(blob, fileName);
    showToast("PDF opened \u2014 tap Share, then Print");
  });
}

let printPreviousTitle = document.title;

function printView(mode) {
  if (isIOSDevice() || typeof window.print !== "function") {
    try {
      printPdfReport(mode);
      return;
    } catch (error) {
      console.warn("Could not create PDF report, trying browser print:", error);
    }
  }

  const isSummary = mode === "summary";
  const now = new Date();

  document.body.classList.remove("print-summary", "print-transactions");
  document.body.classList.add(isSummary ? "print-summary" : "print-transactions");

  els.printSubtitle.textContent = isSummary ? "Summary report" : "Transaction report";
  els.printDate.textContent = formatReportTimestamp(now);

  printPreviousTitle = document.title;
  document.title =
    "Petty Cash Book - " +
    (isSummary ? "Summary" : "Transactions") +
    " - " +
    todayISO();

  if (typeof window.print === "function") window.print();
}

function clearPrintMode() {
  document.body.classList.remove("print-summary", "print-transactions");
  els.printSubtitle.textContent = "Transaction report";
  document.title = printPreviousTitle || "Petty Cash Book";
}

function exportBackup() {
  const payload = {
    app: "petty-cash-book",
    version: 1,
    exportedAt: new Date().toISOString(),
    transactions: state.transactions,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "petty-cash-backup-" + todayISO() + ".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Backup exported");
}

function importBackup(file) {
  if (!file) return;

  const reader = new FileReader();

  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result).replace(/^\uFEFF/, ""));
      const source = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.transactions)
          ? parsed.transactions
          : null;

      if (!source) {
        throw new Error("This is not a valid Petty Cash Book backup.");
      }

      const imported = source.map(normalizeTransaction);
      if (imported.some((txn) => !txn)) {
        throw new Error("The backup contains invalid transaction records.");
      }
      if (imported.length === 0) {
        throw new Error("The backup does not contain any transactions.");
      }

      const seenIds = new Set();
      imported.forEach((txn) => {
        if (seenIds.has(txn.id)) txn.id = newId();
        seenIds.add(txn.id);
      });

      const currentCount = state.transactions.length;
      const confirmed = window.confirm(
        "Import " +
          imported.length +
          " transaction" +
          (imported.length === 1 ? "" : "s") +
          "? This will replace your current " +
          currentCount +
          " transaction" +
          (currentCount === 1 ? "" : "s") +
          "."
      );
      if (!confirmed) return;

      state.transactions = imported;
      state.editingId = null;
      state.lastSubmitAt = 0;
      const saved = saveTransactions();
      resetForm();
      render();
      els.date.focus();
      showToast(saved ? "Backup imported" : "Imported, but browser storage is unavailable");
    } catch (error) {
      window.alert("Could not import backup: " + error.message);
    } finally {
      els.importFile.value = "";
    }
  };

  reader.onerror = () => {
    els.importFile.value = "";
    window.alert("Could not read the selected backup file.");
  };

  reader.readAsText(file);
}

/* ---------- Events ---------- */

els.form.addEventListener("submit", handleSubmit);

els.printSummaryBtn.addEventListener("click", () => printView("summary"));
els.printTransactionsBtn.addEventListener("click", () => printView("transactions"));
els.exportBtn.addEventListener("click", exportBackup);
els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const file = els.importFile.files && els.importFile.files[0];
  if (file) importBackup(file);
});
window.addEventListener("beforeprint", () => {
  els.printDate.textContent = formatReportTimestamp(new Date());
});
window.addEventListener("afterprint", clearPrintMode);

formInputs.forEach((input) => {
  input.addEventListener("input", () => {
    state.lastSubmitAt = 0;
    input.classList.remove("invalid");
    input.removeAttribute("aria-invalid");
    if (!els.formError.hidden) {
      els.formError.hidden = true;
      els.formError.textContent = "";
    }
  });
});

els.form.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;

  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !formInputs.includes(target)) return;

  event.preventDefault();
  const index = formInputs.indexOf(target);

  if (index === formInputs.length - 1) {
    if (typeof els.form.requestSubmit === "function") {
      els.form.requestSubmit();
    } else {
      els.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
    return;
  }

  formInputs[index + 1].focus();
});

els.date.addEventListener("input", updateDateWeekday);
els.date.addEventListener("change", () => {
  updateDateWeekday();
  if (els.date.value) els.customer.focus();
});

els.cancelEditBtn.addEventListener("click", () => {
  resetForm();
  render();
  els.date.focus();
});

els.emptyAddBtn.addEventListener("click", () => {
  els.date.focus();
  document.querySelector(".entry-card").scrollIntoView({ behavior: "smooth", block: "center" });
});

els.txnBody.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = button.closest("tr");
  if (!row) return;

  if (button.dataset.action === "edit") startEdit(row.dataset.id);
  if (button.dataset.action === "delete") deleteTransaction(row.dataset.id);
});

window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY) return;
  state.transactions = loadTransactions();
  if (needsMigration) saveTransactions();
  if (state.editingId && !state.transactions.some((item) => item.id === state.editingId)) {
    resetForm();
  }
  render();
});

els.calcOpenBtn.addEventListener("click", toggleCalculator);

els.calcKeys.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-calc]");
  if (!button) return;

  const key = button.dataset.calc;
  if (key === "clear") {
    resetCalculator();
  } else if (key === "=") {
    evaluateCalculator();
  } else if (key === ".") {
    inputCalcDecimal();
  } else if (/^\d$/.test(key)) {
    inputCalcDigit(key);
  } else if (["+", "-", "*", "/"].includes(key)) {
    chooseCalcOperator(key);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !els.calcPanel.hidden) {
    event.preventDefault();
    closeCalculator();
  }
});

/* ---------- Init ---------- */

els.date.value = todayISO();
updateDateWeekday();
els.customer.value = "";
els.debitCredit.value = "";
els.cash.value = "";
els.expenseName.value = "";
els.expenseAmount.value = "";
els.todayLabel.textContent = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  year: "numeric",
}).format(new Date());
els.printDate.textContent = formatReportTimestamp(new Date());

state.transactions = loadTransactions();
if (needsMigration) saveTransactions();
render();
updateCalculator();
