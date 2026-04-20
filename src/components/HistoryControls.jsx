import React from "react";
import styles from "./HistoryControls.module.css";
import { SceneContext } from "../context/SceneContext";

export default function HistoryControls() {
  const { historyState, undo, redo } = React.useContext(SceneContext);

  return (
    <div className={styles.container}>
      <button
        type="button"
        className={styles.button}
        onClick={() => {
          undo();
        }}
        disabled={!historyState.canUndo}
      >
        <span className={styles.arrow}>{"<"}</span>
        <span>Undo</span>
      </button>
      <div className={styles.status}>
        <span>{historyState.undoCount}</span>
        <span className={styles.divider}>/</span>
        <span>{historyState.redoCount}</span>
      </div>
      <button
        type="button"
        className={styles.button}
        onClick={() => {
          redo();
        }}
        disabled={!historyState.canRedo}
      >
        <span>Redo</span>
        <span className={styles.arrow}>{">"}</span>
      </button>
    </div>
  );
}
