"use strict";

const STORAGE_KEY = "pettyCashBook.v1";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateDisplay = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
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
}

function startEdit(id) {
  const txn = state.transactions.find((item) => item.id === id);
  if (!txn) return;

  state.editingId = id;
  els.date.value = txn.date;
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

/* ---------- Reports and backups ---------- */

let printPreviousTitle = document.title;

function printView(mode) {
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

  window.print();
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

els.date.addEventListener("change", () => {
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
