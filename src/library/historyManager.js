const DEFAULT_HISTORY_LIMIT = 50;

const isPlainObject = (value) =>
  Object.prototype.toString.call(value) === "[object Object]";

const cloneValue = (value) => {
  if (value == null) {
    return value;
  }

  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
};

const isEqual = (left, right) => {
  if (Object.is(left, right)) {
    return true;
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }

    return left.every((item, index) => isEqual(item, right[index]));
  }

  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);

    if (leftKeys.length !== rightKeys.length) {
      return false;
    }

    return leftKeys.every((key) => isEqual(left[key], right[key]));
  }

  return false;
};

const createSetOperation = (path, value) => ({
  type: "set",
  path: [...path],
  value: cloneValue(value),
});

const createDeleteOperation = (path) => ({
  type: "delete",
  path: [...path],
});

/**
 * Creates a delta patch between two serializable values.
 *
 * @param {*} before
 * @param {*} after
 * @param {Array<string|number>} [path=[]]
 * @returns {Array<{type:"set"|"delete", path:Array<string|number>, value?:*}>}
 */
export const createDeltaPatch = (before, after, path = []) => {
  if (isEqual(before, after)) {
    return [];
  }

  if (Array.isArray(before) || Array.isArray(after)) {
    return [createSetOperation(path, after)];
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const operations = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);

    keys.forEach((key) => {
      if (!(key in after)) {
        operations.push(createDeleteOperation([...path, key]));
        return;
      }

      if (!(key in before)) {
        operations.push(createSetOperation([...path, key], after[key]));
        return;
      }

      operations.push(...createDeltaPatch(before[key], after[key], [...path, key]));
    });

    return operations;
  }

  return [createSetOperation(path, after)];
};

const getParentContainer = (root, path) => {
  let current = root;

  for (let index = 0; index < path.length - 1; index += 1) {
    const key = path[index];
    const nextKey = path[index + 1];

    if (current[key] == null) {
      current[key] = typeof nextKey === "number" ? [] : {};
    }

    current = current[key];
  }

  return current;
};

/**
 * Applies a delta patch to a serializable value.
 *
 * @param {*} state
 * @param {Array<{type:"set"|"delete", path:Array<string|number>, value?:*}>} patch
 * @returns {*}
 */
export const applyDeltaPatch = (state, patch = []) => {
  let result = cloneValue(state);

  patch.forEach((operation) => {
    const { path, type, value } = operation;

    if (path.length === 0) {
      result = type === "delete" ? undefined : cloneValue(value);
      return;
    }

    const parent = getParentContainer(result, path);
    const key = path[path.length - 1];

    if (type === "delete") {
      if (Array.isArray(parent)) {
        parent.splice(Number(key), 1);
      } else {
        delete parent[key];
      }
      return;
    }

    parent[key] = cloneValue(value);
  });

  return result;
};

const createEntry = (beforeState, afterState, metadata = {}) => {
  const undoPatch = createDeltaPatch(afterState, beforeState);
  const redoPatch = createDeltaPatch(beforeState, afterState);

  if (undoPatch.length === 0 && redoPatch.length === 0) {
    return null;
  }

  return {
    label: metadata.label || "Update",
    timestamp: metadata.timestamp || Date.now(),
    metadata: cloneValue(metadata),
    undoPatch,
    redoPatch,
  };
};

/**
 * Small delta-based history manager used by CharacterManager.
 */
export class HistoryManager {
  constructor(options = {}) {
    const { limit = DEFAULT_HISTORY_LIMIT, initialState = null } = options;

    this.limit = Math.max(1, limit);
    this.undoStack = [];
    this.redoStack = [];
    this.transactions = [];
    this.currentState = initialState == null ? null : cloneValue(initialState);
    this.listeners = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getStatus());

    return () => {
      this.listeners.delete(listener);
    };
  }

  _notify() {
    const status = this.getStatus();
    this.listeners.forEach((listener) => {
      listener(status);
    });
  }

  getStatus() {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      limit: this.limit,
      transactionDepth: this.transactions.length,
    };
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  hasActiveTransaction() {
    return this.transactions.length > 0;
  }

  setLimit(limit) {
    this.limit = Math.max(1, limit);

    if (this.undoStack.length > this.limit) {
      this.undoStack = this.undoStack.slice(this.undoStack.length - this.limit);
    }

    this._notify();
  }

  replaceCurrentState(state) {
    this.currentState = state == null ? null : cloneValue(state);
    this._notify();
  }

  clear(options = {}) {
    const { preserveCurrentState = true } = options;

    this.undoStack = [];
    this.redoStack = [];
    this.transactions = [];

    if (!preserveCurrentState) {
      this.currentState = null;
    }

    this._notify();
  }

  beginTransaction(metadata = {}) {
    const seedState = this.currentState == null ? null : cloneValue(this.currentState);

    this.transactions.push({
      beforeState: seedState,
      afterState: seedState,
      metadata: {
        label: metadata.label || "Transaction",
        ...cloneValue(metadata),
      },
    });

    this._notify();
  }

  commitTransaction(metadata = {}) {
    if (!this.transactions.length) {
      return false;
    }

    const transaction = this.transactions.pop();
    const beforeState = transaction.beforeState;
    const afterState =
      metadata.afterState != null
        ? cloneValue(metadata.afterState)
        : cloneValue(transaction.afterState ?? this.currentState);

    const mergedMetadata = {
      ...transaction.metadata,
      ...cloneValue(metadata),
      label: metadata.label || transaction.metadata.label,
    };

    if (this.transactions.length) {
      const parent = this.transactions[this.transactions.length - 1];
      parent.beforeState = parent.beforeState == null ? beforeState : parent.beforeState;
      parent.afterState = afterState;
      this.currentState = afterState;
      this._notify();
      return false;
    }

    return this._pushEntry(beforeState, afterState, mergedMetadata);
  }

  rollbackTransaction(options = {}) {
    if (!this.transactions.length) {
      return false;
    }

    const transaction = this.transactions.pop();
    const restoreState =
      options.restoreState != null
        ? cloneValue(options.restoreState)
        : cloneValue(transaction.beforeState);

    this.currentState = restoreState;
    this._notify();
    return true;
  }

  _pushEntry(beforeState, afterState, metadata = {}) {
    const entry = createEntry(beforeState, afterState, metadata);
    this.currentState = cloneValue(afterState);

    if (entry == null) {
      this._notify();
      return false;
    }

    this.undoStack.push(entry);

    if (this.undoStack.length > this.limit) {
      this.undoStack = this.undoStack.slice(this.undoStack.length - this.limit);
    }

    this.redoStack = [];
    this._notify();
    return true;
  }

  recordTransition(beforeState, afterState, metadata = {}) {
    const beforeSnapshot = cloneValue(beforeState);
    const afterSnapshot = cloneValue(afterState);

    if (this.transactions.length) {
      const transaction = this.transactions[this.transactions.length - 1];
      transaction.beforeState =
        transaction.beforeState == null ? beforeSnapshot : transaction.beforeState;
      transaction.afterState = afterSnapshot;
      transaction.metadata = {
        ...transaction.metadata,
        ...cloneValue(metadata),
        label: metadata.label || transaction.metadata.label,
      };
      this.currentState = afterSnapshot;
      this._notify();
      return !isEqual(beforeSnapshot, afterSnapshot);
    }

    return this._pushEntry(beforeSnapshot, afterSnapshot, metadata);
  }

  peekUndoState() {
    if (!this.canUndo()) {
      return null;
    }

    const entry = this.undoStack[this.undoStack.length - 1];
    return applyDeltaPatch(this.currentState, entry.undoPatch);
  }

  peekRedoState() {
    if (!this.canRedo()) {
      return null;
    }

    const entry = this.redoStack[this.redoStack.length - 1];
    return applyDeltaPatch(this.currentState, entry.redoPatch);
  }

  undo() {
    if (!this.canUndo()) {
      return null;
    }

    const entry = this.undoStack.pop();
    const targetState = applyDeltaPatch(this.currentState, entry.undoPatch);
    this.redoStack.push(entry);
    this.currentState = cloneValue(targetState);
    this._notify();
    return cloneValue(targetState);
  }

  redo() {
    if (!this.canRedo()) {
      return null;
    }

    const entry = this.redoStack.pop();
    const targetState = applyDeltaPatch(this.currentState, entry.redoPatch);
    this.undoStack.push(entry);
    this.currentState = cloneValue(targetState);
    this._notify();
    return cloneValue(targetState);
  }

  exportHistory() {
    return {
      limit: this.limit,
      currentState: cloneValue(this.currentState),
      undoStack: cloneValue(this.undoStack),
      redoStack: cloneValue(this.redoStack),
    };
  }

  serialize(value = this.exportHistory()) {
    return JSON.stringify(value);
  }

  deserialize(serialized) {
    const parsed =
      typeof serialized === "string" ? JSON.parse(serialized) : cloneValue(serialized);

    this.limit = Math.max(1, parsed.limit || DEFAULT_HISTORY_LIMIT);
    this.currentState = cloneValue(parsed.currentState);
    this.undoStack = cloneValue(parsed.undoStack || []);
    this.redoStack = cloneValue(parsed.redoStack || []);
    this.transactions = [];
    this._notify();

    return this.exportHistory();
  }
}
